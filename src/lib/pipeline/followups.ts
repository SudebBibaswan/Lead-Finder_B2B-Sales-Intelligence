import "server-only";
import { db } from "../db";
import { checkRules, getSettings, sendMode, type Settings } from "../settings";
import { geminiJSON, SMART_MODEL } from "../integrations/gemini";
import { untrusted, UNTRUSTED_RULE } from "../untrusted";
import { checkEmail, type Problem } from "./checks";
import { addWorkingDays } from "./hours";
import type { AgentState, Evidence } from "../types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const SYSTEM = `You write short follow-up emails for a Growth Lead at Sprinto, to someone who has not answered an earlier email in the same thread.
Fixed rules (never break):
- 35–80 words. Plain text. First name greeting. No links, no attachments, no exclamation marks.
- Add one new, useful point from the EVIDENCE that the earlier emails did not make. Use only facts in the EVIDENCE. Never invent anything.
- Never complain about the silence, never write "just following up", "checking in", "bumping this", "circling back" or "touching base".
- One low-pressure question at the end. The last follow-up says plainly that it is the last one.
- Name their company once, spelled exactly as given.
${UNTRUSTED_RULE}`;

/** Is a follow-up due on this conversation? Returns its number (1, 2…) or null. Pure, so the rules can be tested. */
export function dueStep(a: { state: Pick<AgentState, "reply_status" | "meeting_status" | "taken_over">; companyStatus: string; lastMessageAt: string | null; drafts: { kind: string; status: string }[]; days: number[]; tz: string; now?: Date }): number | null {
  if (a.companyStatus !== "sent" || a.state.reply_status !== "no_reply" || a.state.meeting_status === "confirmed" || a.state.taken_over || !a.lastMessageAt) return null;
  if (a.drafts.some((d) => ["pending", "approved", "sending", "failed"].includes(d.status))) return null;
  const mine = a.drafts.filter((d) => d.kind === "follow_up");
  if (mine.some((d) => d.status === "rejected")) return null; // you said no to one: no more
  const done = mine.filter((d) => d.status === "sent").length;
  const wait = a.days[done];
  if (wait == null) return null;
  return (a.now || new Date()) >= addWorkingDays(new Date(a.lastMessageAt), wait, a.tz) ? done + 1 : null;
}

async function write(s: Settings, prompt: string, companyId: string) {
  let problems: Problem[] = [];
  let out = { body: "" };
  for (let i = 0; i < 2; i++) {
    out = await geminiJSON<{ body: string }>({
      system: SYSTEM, model: SMART_MODEL, tag: "follow_up", ctx: { companyId },
      prompt: `${prompt}${problems.length ? `\n\nYour last version was refused: ${problems.map((p) => p.text).join("; ")}. Fix that.` : ""}`,
    });
    problems = checkEmail({ subject: "Re: x", body: String(out.body || ""), kind: "follow_up" }, checkRules(s));
    if (!problems.length) break;
  }
  return { body: String(out.body || ""), problems };
}

/** Writes the next follow-up for one conversation. It waits in Review like every other email. */
export async function draftFollowUp(threadId: string, opts: { extraNote?: string; replaces?: string } = {}) {
  const s = await getSettings();
  const { data: t } = await db().from("threads").select("*").eq("id", threadId).single();
  if (!t) throw new Error("Conversation not found");
  const { data: c } = await db().from("companies").select("*").eq("id", t.company_id).single();
  const { data: contact } = await db().from("contacts").select("*").eq("id", t.contact_id).maybeSingle();
  if (!c || !contact) throw new Error("The company or contact is gone");
  if (opts.replaces) await db().from("drafts").update({ status: "superseded" }).eq("id", opts.replaces);
  const { data: before } = await db().from("messages").select("body").eq("thread_id", threadId).eq("direction", "outbound").order("created_at");
  const { data: drafts } = await db().from("drafts").select("kind,status").eq("thread_id", threadId);
  const step = (drafts || []).filter((d) => d.kind === "follow_up" && d.status === "sent").length + 1;
  const ev = (c.evidence || {}) as Evidence;
  const { body, problems } = await write(s, `SPRINTO: ${s.productPitch}

RECIPIENT: ${contact.first_name || ""}, ${contact.position || "unknown role"} at ${c.name}
This is follow-up ${step} of ${s.followUpDays.length}.${step >= s.followUpDays.length ? " It is the last one." : ""}

EVIDENCE:
${untrusted(`research on ${c.domain}`, { product: ev.product_summary, buyer: ev.is_b2b_saas?.buyer, funding: ev.funding, stage: ev.stage_signal?.value, hiring: ev.hiring?.roles?.map((r) => r.title), openers: ev.hooks })}

EMAILS ALREADY SENT:
${(before || []).map((m, i) => `--- ${i + 1}\n${m.body.slice(0, 1500)}`).join("\n")}
${opts.extraNote ? `\nGROWTH LEAD NOTE: ${opts.extraNote}\n` : ""}
Sign off exactly with:
${s.signature}

Return {"body"}.`, c.id);
  const { data: d, error } = await db().from("drafts").insert({
    company_id: c.id, contact_id: contact.id, thread_id: threadId, kind: "follow_up",
    subject: /^re:/i.test(t.subject || "") ? t.subject : `Re: ${t.subject || ""}`, body, model: SMART_MODEL,
    prompt_meta: { step, of: s.followUpDays.length, checks: problems },
  }).select().single();
  if (error) throw new Error(error.message);
  return d;
}

/** Looks for conversations with no answer and drafts what is due. */
export async function draftDueFollowUps(limit = 5) {
  const s = await getSettings();
  if (!s.followUpsEnabled || !s.followUpDays.length) return { drafted: 0, errors: [] as string[] };
  const live = sendMode(s) === "live";
  const { data } = await db().from("threads").select("id,state,last_message_at,contact_id,companies(status,domain),contacts(email)").gte("last_message_at", new Date(Date.now() - 60 * 86400_000).toISOString()).order("last_message_at", { ascending: true }).limit(200);
  const quiet = ((data || []) as Row[]).filter((t) => t.state?.reply_status === "no_reply" && t.companies?.status === "sent");
  if (!quiet.length) return { drafted: 0, errors: [] as string[] };
  const ids = quiet.map((t) => t.id);
  const [{ data: drafts }, { data: sends }, { data: never }] = await Promise.all([
    db().from("drafts").select("thread_id,kind,status").in("thread_id", ids),
    db().from("sends").select("thread_id,test_mode,bounced_at").in("thread_id", ids),
    db().from("suppression_list").select("email_or_domain").in("email_or_domain", quiet.flatMap((t) => [t.contacts?.email, t.companies?.domain]).filter(Boolean).map((x: string) => x.toLowerCase())),
  ]);
  const blocked = new Set((never || []).map((x) => x.email_or_domain));
  let drafted = 0;
  const errors: string[] = [];
  for (const t of quiet) {
    if (drafted >= limit) break;
    const mine = (sends || []).filter((x) => x.thread_id === t.id);
    // A test conversation gets follow-ups only while testing, a real one only while live.
    if (!mine.length || mine.some((x) => x.bounced_at || !!x.test_mode === live)) continue;
    if (blocked.has(t.contacts?.email?.toLowerCase()) || blocked.has(t.companies?.domain?.toLowerCase())) continue;
    const step = dueStep({ state: t.state, companyStatus: t.companies.status, lastMessageAt: t.last_message_at, drafts: (drafts || []).filter((x) => x.thread_id === t.id), days: s.followUpDays, tz: s.timezone });
    if (!step) continue;
    try { await draftFollowUp(t.id); drafted++; } catch (e) { errors.push(String((e as Error)?.message || e).slice(0, 160)); }
  }
  return { drafted, errors };
}
