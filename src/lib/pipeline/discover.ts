import "server-only";
import { db } from "../db";
import { getSettings, blockedMatch } from "../settings";
import { tavilySearch, TavilyResult } from "../integrations/tavily";
import { geminiJSON } from "../integrations/gemini";
import { rssFundingNews } from "../integrations/rss";
import { untrusted, UNTRUSTED_RULE } from "../untrusted";
import type { Evidence } from "../types";

const NEWS_HOSTS = [
  "techcrunch.com", "crunchbase.com", "linkedin.com", "twitter.com", "x.com", "facebook.com", "youtube.com",
  "wikipedia.org", "bloomberg.com", "reuters.com", "forbes.com", "businesswire.com", "prnewswire.com",
  "yourstory.com", "inc42.com", "economictimes.indiatimes.com", "vccircle.com", "entrackr.com", "medium.com",
  "pitchbook.com", "tracxn.com", "dealroom.co", "glassdoor.com", "g2.com", "github.com", "finsmes.com",
  "tavily.com", "google.com", "apple.com", "wellfound.com", "angel.co", "ycombinator.com", "producthunt.com", "instagram.com",
  "techfundingnews.com", "siliconangle.com", "venturebeat.com", "axios.com", "fortune.com", "cnbc.com", "wsj.com", "ft.com",
];

export function normDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  try {
    const u = new URL(input.includes("://") ? input : `https://${input}`);
    const h = u.hostname.toLowerCase().replace(/^www\./, "");
    return h.includes(".") ? h : null;
  } catch {
    return null;
  }
}

type Found = {
  name: string;
  domain: string | null;
  funding_stage: string | null;
  amount: string | null;
  announced_date: string | null;
  is_b2b_software: boolean | null;
  segment: string | null;
  source_url: string;
  quote: string | null;
};

const SYSTEM = `You extract startup funding announcements from news search results.
Return ONLY facts stated in the text. Never guess a domain you are not confident about (use null).
Normalise funding_stage to one of: "Pre-seed","Seed","Series A","Series B","Series C","Series D+","Unknown".${UNTRUSTED_RULE}`;

async function extractCompanies(results: TavilyResult[]): Promise<Found[]> {
  const items = results.map((r, i) => `[${i}] ${r.title}\nURL: ${r.url}\nDate: ${r.published_date || "?"}\n${(r.content || "").slice(0, 900)}`).join("\n\n");
  const out = await geminiJSON<{ companies?: Found[] } | Found[]>({
    system: SYSTEM,
    tag: "discover_extract",
    prompt: `From these results, list each company that RAISED a funding round.
For each: {"name","domain"(company website domain or null),"funding_stage","amount","announced_date"(YYYY-MM-DD or null),
"is_b2b_software"(true if it sells software/SaaS to businesses, false if consumer/hardware/services, null if unclear),
"segment"(e.g. fintech, healthtech, HR tech, devtools),"source_url","quote"(<=25 words from the result proving the round)}.
Return {"companies":[...]}. Skip investors, acquirers and companies that did not raise.

${untrusted("news search results", items)}`,
  });
  return Array.isArray(out) ? out : out.companies || [];
}

const STOP = new Set(["inc", "ltd", "llc", "the", "labs", "lab", "technologies", "technology", "tech", "hq", "app", "io", "co", "group", "software", "security", "systems", "platform", "pvt", "private", "limited"]);

function nameTokens(name: string) {
  const words = name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const core = words.filter((w) => !STOP.has(w) && w.length >= 3);
  return { compact: words.join(""), core: core.length ? core : words };
}

/** Strict: the domain's main label is the company name, optionally with a common prefix/suffix (getpliant, modelml, companycam, rematiqhq). */
export function domainMatches(name: string, domain: string) {
  const parts = domain.split(".");
  const label = (parts.length > 2 && ["co", "com", "org", "net"].includes(parts[parts.length - 2]) ? parts[parts.length - 3] : parts[parts.length - 2] || "").replace(/[^a-z0-9]/g, "");
  const { compact, core } = nameTokens(name);
  if (!label) return false;
  const bases = Array.from(new Set([compact, core.join("")]));
  const pre = ["", "get", "try", "use", "join", "go", "hello", "with"];
  const suf = ["", "hq", "ai", "app", "labs", "io", "inc", "tech", "security", "software", "group"];
  return bases.some((b) => pre.some((p) => suf.some((x) => label === `${p}${b}${x}`)));
}

async function resolveDomain(name: string, context: string): Promise<string | null> {
  const res = await tavilySearch(`${name} ${context} official website`, { maxResults: 8, excludeDomains: NEWS_HOSTS });
  const candidates = res
    .map((r) => ({ domain: normDomain(r.url), title: r.title, snippet: (r.content || "").slice(0, 160) }))
    .filter((c): c is { domain: string; title: string; snippet: string } => !!c.domain && !NEWS_HOSTS.some((h) => c.domain!.endsWith(h)));
  const direct = candidates.find((c) => domainMatches(name, c.domain));
  if (direct) return direct.domain;
  if (!candidates.length) return null;
  try {
    const out = await geminiJSON<{ domain: string | null }>({
      system: "You identify a company's own website domain from search results. The site must be the company itself (not a namesake, directory, news or partner). If unsure, return null." + UNTRUSTED_RULE,
      tag: "resolve_domain",
      prompt: `Company: ${name.slice(0, 100)} (${context.slice(0, 100)})\nResults:\n${untrusted("search results", candidates.map((c) => `- ${c.domain} | ${c.title} | ${c.snippet}`).join("\n"))}\nReturn {"domain": "example.com" | null}`,
    });
    const d = normDomain(out.domain);
    return d && candidates.some((c) => c.domain === d) ? d : null;
  } catch {
    return null;
  }
}

/** Rubric 1 (qualifying): stage, B2B software, funded recently. Returns null if it passes. */
export function rubric1(f: Found, allowed: string[], months: number): string | null {
  if (!f.funding_stage || !allowed.includes(f.funding_stage)) return `Stage ${f.funding_stage || "unknown"} is outside ${allowed.join(", ")}`;
  if (f.is_b2b_software === false) return "Not B2B software";
  if (f.announced_date) {
    const age = (Date.now() - Date.parse(f.announced_date)) / (30 * 86400_000);
    if (age > months) return `Funded ${Math.round(age)} months ago`;
  }
  return null;
}

export async function discover(runId: string) {
  const s = await getSettings();
  const all: TavilyResult[] = [];
  for (const q of s.discoveryQueries) {
    try {
      all.push(...(await tavilySearch(q, { topic: "news", days: s.discoveryDays, maxResults: 10 })));
    } catch (e) {
      console.error("discover query failed", q, e);
    }
  }
  if (s.rssEnabled) {
    try {
      all.push(...(await rssFundingNews(s.discoveryQueries, s.discoveryDays)));
    } catch (e) {
      console.error("rss failed", e);
    }
  }
  const unique = Array.from(new Map(all.map((r) => [r.url, r])).values()).slice(0, 72);
  const found: Found[] = [];
  for (let i = 0; i < unique.length; i += 12) found.push(...(await extractCompanies(unique.slice(i, i + 12))));

  const stats = { results: unique.length, extracted: found.length, rubric1_pass: 0, rubric1_fail: 0, duplicates: 0, added: 0, no_domain: 0 };
  const seen = new Set<string>();
  for (const f of found) {
    if (stats.added >= s.dailyCompanyCap) break;
    const reason = rubric1(f, s.allowedStages, s.fundingRecencyMonths);
    if (reason) { stats.rubric1_fail++; continue; }
    stats.rubric1_pass++;
    let domain = normDomain(f.domain);
    if (!domain || NEWS_HOSTS.some((h) => domain!.endsWith(h)) || !domainMatches(f.name, domain)) domain = await resolveDomain(f.name, [f.segment, "startup"].filter(Boolean).join(" "));
    if (!domain) { stats.no_domain++; continue; }
    if (seen.has(domain)) { stats.duplicates++; continue; }
    seen.add(domain);
    if (blockedMatch(s, f.name, domain)) { stats.rubric1_fail++; continue; }
    const { data: exists } = await db().from("companies").select("id").eq("domain", domain).maybeSingle();
    if (exists) { stats.duplicates++; continue; }
    const evidence: Evidence = {
      funding: { stage: f.funding_stage, amount: f.amount, date: f.announced_date, quote: f.quote, url: f.source_url },
      stage_signal: { value: f.funding_stage, quote: f.quote, url: f.source_url },
      segment: f.segment,
    };
    const { error } = await db().from("companies").insert({
      run_id: runId, name: f.name, domain, source: "tavily_news", source_url: f.source_url,
      funding_stage: f.funding_stage, funding_amount: f.amount,
      funding_date: f.announced_date && !isNaN(Date.parse(f.announced_date)) ? f.announced_date : null,
      segment: f.segment, evidence,
    });
    if (!error) stats.added++;
  }
  return stats;
}

export async function addManual(domains: string[], runId: string | null) {
  let added = 0;
  for (const raw of domains) {
    const domain = normDomain(raw.trim());
    if (!domain) continue;
    const { error } = await db().from("companies").insert({
      run_id: runId, name: domain.split(".")[0].replace(/^\w/, (c) => c.toUpperCase()), domain, source: "manual", evidence: {},
    });
    if (!error) added++;
  }
  return added;
}
