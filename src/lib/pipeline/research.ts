import "server-only";
import { db } from "../db";
import { getSettings, blockedMatch } from "../settings";
import { tavilyExtract, tavilyMap, plainFetch, dedupeLines } from "../integrations/tavily";
import { geminiJSON } from "../integrations/gemini";
import { hardStop, sizeVerdict, stageOutside } from "./size";
import { findHiring } from "../integrations/jobboards";
import { recordFindings } from "./findings";
import { validZone } from "./hours";
import { untrusted, UNTRUSTED_RULE } from "../untrusted";
import type { Evidence, SignalScore } from "../types";

type Page = { url: string; text: string };

/** Evidence Map (Session 2): each question, where it lives, and how many fetches it is worth. */
const QUESTIONS = {
  already_certified: { paths: ["/security", "/trust", "trust.", "/compliance", "/legal/security"], limit: 1 },
  is_b2b_saas: { paths: ["/product", "/platform", "/about", "/solutions", "/features"], limit: 1 },
  stage_signal: { paths: ["/careers", "/jobs", "/pricing", "/customers", "/about"], limit: 2 },
} as const;
type Q = keyof typeof QUESTIONS;

const CACHE_DAYS = 7;

/** Reads a page, reusing a copy fetched in the last 7 days so re-research costs no Tavily credits. */
async function fetchPage(url: string, companyId: string): Promise<Page | null> {
  const since = new Date(Date.now() - CACHE_DAYS * 86400_000).toISOString();
  const { data: hit } = await db().from("page_cache").select("text").eq("url", url).gte("fetched_at", since).maybeSingle();
  if (hit?.text) {
    await db().from("tool_calls").insert({ company_id: companyId, tool: "cache.page", status: "ok", input: { url }, cost_units: 0 });
    return { url, text: hit.text };
  }
  let text: string | null = null;
  try {
    const r = await tavilyExtract([url], { companyId });
    const raw = r[0]?.raw_content;
    if (raw && raw.length > 200) text = dedupeLines(raw, 7000);
  } catch { /* fall through */ }
  if (!text) {
    try {
      const t = await plainFetch(url);
      if (t.length > 200) text = t.slice(0, 7000);
    } catch { /* ignore */ }
  }
  if (!text) return null;
  await db().from("page_cache").upsert({ url, text, fetched_at: new Date().toISOString() });
  return { url, text };
}

const EXTRACT_SYSTEM = `You fill an evidence map about a company for a compliance-software sales team.
Rules: use ONLY the page text given. Every non-null value needs a verbatim quote (<=30 words) and the page URL it came from.
If the text does not state it, the value is null. Do not infer certifications from vague words like "secure".${UNTRUSTED_RULE}`;

async function extractEvidence(name: string, pages: Page[], prior: Evidence, companyId: string): Promise<Evidence> {
  const text = pages.map((p) => untrusted(`page ${p.url}`, p.text.slice(0, 5000))).join("\n\n");
  const out = await geminiJSON<Evidence>({
    system: EXTRACT_SYSTEM,
    tag: "extract_evidence",
    ctx: { companyId },
    prompt: `Company: ${name}
Known funding: ${untrusted("funding news", prior.funding || null)}

Return JSON:
{
 "already_certified": {"value": true|false|null, "certs": ["SOC 2 Type II", ...], "quote", "url"},   // true only if a named certification (SOC 2, ISO 27001, HIPAA attestation...) is claimed as achieved. false only if a trust/security page exists and names none.
 "is_b2b_saas": {"value": true|false|null, "buyer": "who buys it, e.g. 'HR teams at mid-size companies'", "quote", "url"},
 "stage_signal": {"value": "e.g. 'Series B', '14 open roles', 'Enterprise plan on pricing page'" | null, "quote", "url"},
 "headcount": {"value": number|null, "quote", "url"},
 "hq": {"value": "city and country the company is based in" | null, "timezone": "IANA timezone of that city, e.g. America/New_York" | null, "quote", "url"},
 "segment": "fintech | healthtech | HR tech | devtools | ... | null",
 "product_summary": "one plain sentence on what they sell and to whom",
 "hooks": [{"fact": "specific, recent, verifiable thing useful to open an email (enterprise launch, compliance hire, new market, big customer, SOC 2 in progress)", "quote", "url"}]   // max 4
}

${text}`,
  });
  return out;
}

function pickUrl(q: Q, domain: string, mapped: string[], fetched: Set<string>): string | null {
  for (const p of QUESTIONS[q].paths) {
    const hit = mapped.find((u) => u.toLowerCase().includes(p) && !fetched.has(u));
    if (hit) return hit;
  }
  for (const p of QUESTIONS[q].paths) {
    if (!p.startsWith("/")) continue;
    const u = `https://${domain}${p}`;
    if (!fetched.has(u)) return u;
  }
  return null;
}

function answered(e: Evidence, q: Q) {
  const f = e[q] as { value: unknown } | undefined;
  return f != null && f.value !== null && f.value !== undefined && f.value !== "";
}

function merge(prev: Evidence, next: Evidence): Evidence {
  const out: Evidence = { ...prev };
  for (const k of ["already_certified", "is_b2b_saas", "stage_signal", "headcount", "hq"] as const) {
    const n = next[k] as { value: unknown } | undefined;
    if (n && n.value !== null && n.value !== undefined) (out as Record<string, unknown>)[k] = n;
    else if (!out[k] && n) (out as Record<string, unknown>)[k] = n;
  }
  out.segment = next.segment || prev.segment || null;
  out.product_summary = next.product_summary || prev.product_summary || null;
  const hooks = [...(prev.hooks || []), ...(next.hooks || [])];
  out.hooks = Array.from(new Map(hooks.map((h) => [h.fact, h])).values()).slice(0, 6);
  if (out.hq) out.hq = { ...out.hq, timezone: validZone(out.hq.timezone) };
  return out;
}

/** The research loop: homepage → check named fields in code → fetch the page that answers the gap → cap. */
export async function research(companyId: string) {
  const s = await getSettings();
  const { data: c } = await db().from("companies").select("*").eq("id", companyId).single();
  if (!c) throw new Error("company not found");
  const blocked = blockedMatch(s, c.name, c.domain);
  if (blocked) {
    await finish(companyId, { status: "blocked", status_reason: `Competitor or excluded company (${blocked}). Never contacted.` });
    return;
  }
  await db().from("companies").update({ status: "researching", updated_at: new Date().toISOString() }).eq("id", companyId);

  const fetched = new Set<string>();
  const pages: Page[] = [];
  const home = `https://${c.domain}`;
  const homePage = await fetchPage(home, companyId);
  fetched.add(home);
  if (!homePage) {
    await finish(companyId, { status: "needs_triage", status_reason: "Website could not be read (blocked or empty). Check it manually.", pages_fetched: [home] });
    return;
  }
  pages.push(homePage);
  const mapped = await tavilyMap(home, { companyId });

  let ev: Evidence = merge(c.evidence || {}, await extractEvidence(c.name, pages, c.evidence || {}, companyId));
  const tries: Record<string, number> = { already_certified: 0, is_b2b_saas: 0, stage_signal: 0 };
  let extra = 0;

  while (extra < s.maxExtraFetches) {
    // short-circuits
    if (ev.already_certified?.value === true) break;
    if (ev.is_b2b_saas?.value === false) break;
    const missing = (Object.keys(QUESTIONS) as Q[]).filter((q) => !answered(ev, q) && tries[q] < QUESTIONS[q].limit);
    if (!missing.length) break;
    const q = missing[0];
    tries[q]++;
    const url = pickUrl(q, c.domain, mapped, fetched);
    if (!url) continue;
    fetched.add(url);
    extra++;
    const page = await fetchPage(url, companyId);
    if (!page) continue;
    pages.push(page);
    ev = merge(ev, await extractEvidence(c.name, [page], ev, companyId));
  }
  ev.tries = tries;

  // Open security roles on their own job board. Free, and a board being down never stops research.
  if (s.jobBoardsEnabled) {
    try {
      const hiring = await findHiring({ name: c.name, domain: c.domain, links: [...mapped, ...pages.map((p) => p.text)] }, { companyId });
      if (hiring) ev.hiring = hiring;
    } catch { /* keep what was known */ }
  }
  await recordFindings(companyId, ev);

  const flags: string[] = [];
  // Short-circuit outcomes
  const stop = hardStop(ev);
  if (stop) {
    await finish(companyId, { status: "dropped", tier: "drop", status_reason: stop, evidence: ev, pages_fetched: [...fetched] });
    return;
  }
  // Known size or stage far outside the ICP ends it here
  const size = sizeVerdict(typeof ev.headcount?.value === "number" ? ev.headcount.value : null, s.sizeMin, s.sizeMax);
  if (!size.ok) {
    await finish(companyId, { status: "dropped", tier: "drop", status_reason: size.note, evidence: ev, pages_fetched: [...fetched], headcount_estimate: ev.headcount?.value });
    return;
  }
  if (!c.funding_stage && stageOutside(ev.stage_signal?.value as string | null, s.allowedStages)) {
    await finish(companyId, { status: "dropped", tier: "drop", status_reason: `Stage ${ev.stage_signal?.value} is outside ${s.allowedStages.join(", ")}`, evidence: ev, pages_fetched: [...fetched] });
    return;
  }
  flags.push(size.note);
  // If-unanswered rules
  if (!answered(ev, "already_certified")) flags.push("Certification status unknown — treated as not certified");
  if (!answered(ev, "is_b2b_saas")) flags.push("B2B SaaS not confirmed — manual review");
  if (!answered(ev, "stage_signal")) flags.push("Stage not confirmed — ranked lower");
  ev.flags = flags;

  const signals = await scoreSignals(c.name, ev, pages, companyId);
  let score = signals.reduce((a, b) => a + b.points, 0);
  if (!answered(ev, "stage_signal")) score = Math.max(0, score - 10);
  let tier = score >= s.qualifyThreshold ? "qualify" : score >= s.reviewThreshold ? "review" : "drop";
  if (!answered(ev, "is_b2b_saas") && tier === "qualify") tier = "review";

  const headcount = typeof ev.headcount?.value === "number" ? ev.headcount.value : null;
  await recordFindings(companyId, ev, score);
  await finish(companyId, {
    status: tier === "qualify" ? "scored" : tier === "review" ? "flagged" : "dropped",
    status_reason: tier === "qualify" ? null : tier === "review" ? `Score ${score}: moderate fit — spot-check before contacting` : `Score ${score}: below ${s.reviewThreshold}`,
    score, tier, signals, evidence: ev, pages_fetched: [...fetched], segment: ev.segment || c.segment, headcount_estimate: headcount,
  });
}

const SCORE_SYSTEM = `You score a company against an ICP rubric for Sprinto (compliance automation: SOC 2, ISO 27001, GDPR).
Score each signal from 0 to its max using ONLY the evidence and page text. Cite a verbatim quote and URL for any points above 0.
No evidence = 0 points (except certification_gap, which gets full points only when a security/trust page exists and names no certification, and half points when unknown).
The "hiring" field lists open roles read from the company's own job board: a security, compliance or privacy role there is strong evidence for compliance_intent. Quote the role title.${UNTRUSTED_RULE}`;

async function scoreSignals(name: string, ev: Evidence, pages: Page[], companyId: string): Promise<SignalScore[]> {
  const s = await getSettings();
  const rubric = s.signals.map((x) => `- ${x.key} (max ${x.max}): ${x.label}. ${x.guide}`).join("\n");
  const text = pages.map((p) => untrusted(`page ${p.url}`, p.text.slice(0, 2500))).join("\n\n");
  type Sig = { key: string; points: number; reason: string; quote?: string; url?: string };
  const out = await geminiJSON<{ signals?: Sig[] } | Sig[]>({
    system: SCORE_SYSTEM,
    tag: "score",
    ctx: { companyId },
    prompt: `Company: ${name}
Rubric:
${rubric}

Evidence map:
${untrusted("facts read from their pages and job board", { ...ev, tries: undefined })}

Pages:
${text}

Return {"signals":[{"key","points","reason"(one sentence),"quote","url"}]} with one entry per rubric key.`,
  });
  // Gemini sometimes returns a bare array instead of {"signals": [...]}
  const list: Sig[] = Array.isArray(out) ? out : out.signals || [];
  return s.signals.map((def) => {
    const got = list.find((x) => x.key === def.key);
    const pts = Math.max(0, Math.min(def.max, Math.round(Number(got?.points) || 0)));
    return { key: def.key, label: def.label, max: def.max, points: pts, reason: got?.reason || "No evidence found", quote: got?.quote || null, url: got?.url || null };
  });
}

async function finish(companyId: string, patch: Record<string, unknown>) {
  await db().from("companies").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", companyId);
}
