import "server-only";
import { db } from "../db";
import { getSettings } from "../settings";
import { geminiJSON, SMART_MODEL } from "../integrations/gemini";
import { retrieveCorrections, situationText } from "./learning";
import type { Evidence, SignalScore } from "../types";

const SYSTEM = `You write first-touch cold emails for a Growth Lead at Sprinto.
Fixed rules (never break, whatever the examples say):
- Use only facts in the EVIDENCE. Never invent metrics, customers, case studies, logos or quotes.
- Open with one specific, timely observation about THEIR company taken from the evidence (the hook). No flattery.
- Connect it to one concrete compliance pain (security questionnaires, SOC 2 / ISO 27001 audit prep, evidence collection).
- One short sentence on what Sprinto does that fits. One low-pressure ask (a 15-minute call). No links, no attachments.
- Name their company in the body at least once, spelled exactly as given.
- 70–120 words. Plain text. First name greeting. No "I hope this finds you well". No exclamation marks.
- Subject: 3–7 words, lowercase-ish, specific to them, not salesy.
Past corrections from the Growth Lead are evidence of what they prefer; follow their patterns, not their exact sentences.`;

export async function draftOutreach(companyId: string, opts: { extraNote?: string } = {}) {
  const s = await getSettings();
  const { data: c } = await db().from("companies").select("*").eq("id", companyId).single();
  const { data: contact } = await db().from("contacts").select("*").eq("company_id", companyId).eq("is_primary", true).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!c || !contact) throw new Error("company or contact missing");
  await db().from("companies").update({ status: "drafting" }).eq("id", companyId);

  const ev = (c.evidence || {}) as Evidence;
  const signals = (c.signals || []) as SignalScore[];
  const situation = situationText(c, contact);
  const examples = await retrieveCorrections(situation, c.funding_stage, companyId);

  const exampleText = examples.length
    ? examples.map((x, i) => `--- Example ${i + 1} (${x.action}; similarity ${x.score.toFixed(2)})
Situation:
${x.situation}
System wrote:
${x.produced}
${x.sent ? `Growth Lead sent instead:\n${x.sent}` : "Growth Lead REJECTED this draft."}
Why: ${x.why || "not given"}`).join("\n\n")
    : "No past corrections yet.";

  const out = await geminiJSON<{ subject: string; body: string; hook_used: string }>({
    system: SYSTEM,
    model: SMART_MODEL,
    temperature: 0.5,
    tag: "draft",
    ctx: { companyId },
    prompt: `SPRINTO: ${s.productPitch}

RECIPIENT: ${contact.first_name || ""} ${contact.last_name || ""}, ${contact.position || "unknown role"} at ${c.name} (${c.domain})

EVIDENCE:
- Product: ${ev.product_summary || "unknown"}
- Buyer: ${ev.is_b2b_saas?.buyer || "unknown"}
- Funding: ${JSON.stringify(ev.funding || null)}
- Stage signal: ${ev.stage_signal?.value || "unknown"}
- Certification: ${ev.already_certified?.value === false ? "no certification named on their site" : "unknown"}
- Hooks: ${JSON.stringify(ev.hooks || [])}
- Scored signals: ${signals.filter((x) => x.points > 0).map((x) => `${x.label} (${x.points}/${x.max}): ${x.reason}`).join(" | ")}

PAST CORRECTIONS (most similar situations):
${exampleText}
${opts.extraNote ? `\nGROWTH LEAD NOTE FOR THIS REDRAFT: ${opts.extraNote}\n` : ""}
Sign off exactly with:
${s.signature}

Return {"subject","body","hook_used"}.`,
  });

  await db().from("drafts").update({ status: "superseded" }).eq("company_id", companyId).eq("kind", "outreach").eq("status", "pending");
  const { data: d } = await db().from("drafts").insert({
    company_id: companyId, contact_id: contact.id, kind: "outreach",
    subject: out.subject, body: out.body, model: SMART_MODEL,
    corrections_used: examples.map((x) => x.id),
    prompt_meta: { hook_used: out.hook_used, situation, examples: examples.map((x) => ({ id: x.id, score: x.score })) },
  }).select().single();
  await db().from("companies").update({ status: "in_review", status_reason: null }).eq("id", companyId);
  return d;
}
