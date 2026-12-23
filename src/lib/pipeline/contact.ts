import "server-only";
import { db } from "../db";
import { getSettings, Settings, blockedMatch } from "../settings";
import { sizeFromBand, sizeVerdict } from "./size";
import { domainSearch, verifyEmail, HunterEmail } from "../integrations/hunter";
import { crmBlockReason, crmConfigured, upsertCompany, upsertContact } from "../integrations/crm";

const JUNIOR = /\b(intern|associate|analyst|junior|jr\.?|trainee|assistant|coordinator|specialist|executive assistant)\b/i;
const SENIOR = /\b(head|director|vp|vice president|chief|ciso|cto|ceo|founder|co-?founder|lead|manager|principal)\b/i;

function rungFor(position: string | null, s: Settings): number | null {
  if (!position) return null;
  const p = position.toLowerCase();
  if (JUNIOR.test(p)) return null; // hard boundary: never go lower than the ladder
  for (const r of s.ladder) {
    if (r.patterns.some((pat) => new RegExp(`\\b${pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(p))) {
      if (r.rung <= 2 && !SENIOR.test(p)) return null; // "Security Engineer" is not "Head of Security"
      return r.rung;
    }
  }
  return null;
}

function headcountFromHunter(h?: string): number | null {
  if (!h) return null;
  const m = h.match(/(\d+)\s*-\s*(\d+)/);
  if (m) return Number(m[2]);
  const n = parseInt(h, 10);
  return isNaN(n) ? null : n;
}

/** Rubric 3: decision-maker ladder via Hunter.io (public sources only). */
export async function findContact(companyId: string) {
  const s = await getSettings();
  const { data: c } = await db().from("companies").select("*").eq("id", companyId).single();
  if (!c) throw new Error("company not found");
  await db().from("companies").update({ status: "finding_contact" }).eq("id", companyId);

  const res = await domainSearch(c.domain, { companyId });
  const headcount = c.headcount_estimate ?? headcountFromHunter(res.headcount);
  const size = sizeVerdict(c.headcount_estimate ?? sizeFromBand(res.headcount, s.sizeMin, s.sizeMax), s.sizeMin, s.sizeMax);
  if (!size.ok) {
    await db().from("companies").update({ status: "dropped", tier: "drop", status_reason: size.note, headcount_estimate: headcount }).eq("id", companyId);
    return;
  }
  const early = headcount != null && headcount < s.earlyStageHeadcount;
  // Early-stage rule: under ~50 people, go to CTO or Founder first.
  const order = early ? [3, 4, 1, 2] : [1, 2, 3, 4];

  const ranked = res.emails
    .map((e) => ({ e, rung: rungFor(e.position, s) }))
    .filter((x): x is { e: HunterEmail; rung: number } => x.rung != null && x.e.confidence >= 40)
    .sort((a, b) => order.indexOf(a.rung) - order.indexOf(b.rung) || b.e.confidence - a.e.confidence);

  let chosen: { e: HunterEmail; rung: number; verification: string } | null = null;
  for (const cand of ranked.slice(0, 3)) {
    let verification = cand.e.verification?.status || "unknown";
    if (s.verifyEmails) {
      try {
        verification = (await verifyEmail(cand.e.value, { companyId })).status;
      } catch { /* keep hunter status */ }
    }
    if (verification === "invalid" || verification === "disposable") continue;
    chosen = { ...cand, verification };
    break;
  }

  if (!chosen) {
    await db().from("companies").update({
      status: "needs_triage", headcount_estimate: headcount,
      status_reason: res.emails.length ? "Nobody on the decision-maker ladder found. Not going lower than the ladder." : "Hunter found no public emails for this domain.",
    }).eq("id", companyId);
    return;
  }

  const { data: contact } = await db().from("contacts").insert({
    company_id: companyId,
    first_name: chosen.e.first_name, last_name: chosen.e.last_name, email: chosen.e.value, position: chosen.e.position,
    ladder_rung: chosen.rung, hunter_confidence: chosen.e.confidence, verification: chosen.verification,
    source_urls: (chosen.e.sources || []).slice(0, 3).map((x) => x.uri),
  }).select().single();

  // ---- Hard rules (code, never learned) ----
  const block = await hardRules(c.domain, chosen.e.value, s, companyId);
  if (block) {
    await db().from("companies").update({ status: "blocked", status_reason: block, headcount_estimate: headcount }).eq("id", companyId);
    return;
  }

  // ---- CRM sync on qualify ----
  if ((await crmConfigured())) {
    try {
      const crmAccount = await upsertCompany(c.domain, {
        name: c.name, icp_score: c.score, icp_tier: c.tier, outreach_status: "qualified",
        evidence_summary: (c.signals || []).map((x: { label: string; points: number; reason: string }) => `${x.label}: ${x.points} — ${x.reason}`).join("\n"),
      }, c.crm_account_id, { companyId });
      const crmContact = await upsertContact(
        { email: chosen.e.value, firstname: chosen.e.first_name, lastname: chosen.e.last_name, jobtitle: chosen.e.position },
        crmAccount, { companyId });
      await db().from("companies").update({ crm_account_id: crmAccount }).eq("id", companyId);
      await db().from("contacts").update({ crm_contact_id: crmContact }).eq("id", contact!.id);
    } catch (e) {
      await db().from("crm_pending").insert({ company_id: companyId, action: "upsert_company_contact", payload: { contactId: contact!.id }, last_error: String(e).slice(0, 300) });
    }
  }

  await db().from("companies").update({ status: "contact_found", headcount_estimate: headcount, status_reason: null }).eq("id", companyId);
}

export async function hardRules(domain: string, email: string, s: Settings, companyId: string): Promise<string | null> {
  const comp = blockedMatch(s, null, domain) || blockedMatch(s, null, email.split("@")[1]);
  if (comp) return `Competitor or excluded company (${comp})`;
  const { data: sup } = await db().from("suppression_list").select("email_or_domain").in("email_or_domain", [email.toLowerCase(), domain]);
  if (sup?.length) return "On the suppression list";
  const { data: prev } = await db().from("sends").select("id, company_id").neq("company_id", companyId).eq("intended_email", email.toLowerCase()).limit(1);
  if (prev?.length) return "This person was already emailed from another company record";
  if (s.crmCheck && (await crmConfigured())) {
    try {
      const r = await crmBlockReason(domain, email, s.recontactDays, { companyId });
      if (r) return r;
    } catch (e) {
      // Can't prove it's safe → don't email. A human can release it.
      return `Zoho CRM check failed (${String(e).slice(0, 80)}). Held until checked.`;
    }
  }
  return null;
}
