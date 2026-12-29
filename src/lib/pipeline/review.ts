import "server-only";
import { db } from "../db";
import { getSettings, checkRules } from "../settings";
import { captureCorrection, editRatio, situationText } from "./learning";
import { draftOutreach } from "./draft";
import { checkEmail, type EmailKind } from "./checks";
import { assertCanSend, assertNotSuppressed, plannedTime, routeTo, whyText } from "./outbox";

type Decision = { subject: string; body: string; tags: string[]; note?: string };

async function load(draftId: string) {
  const { data: d } = await db().from("drafts").select("*").eq("id", draftId).single();
  if (!d) throw new Error("Draft not found");
  if (d.status !== "pending") throw new Error(`Draft is already ${d.status}`);
  const { data: c } = await db().from("companies").select("*").eq("id", d.company_id).single();
  const { data: contact } = d.contact_id ? await db().from("contacts").select("*").eq("id", d.contact_id).single() : { data: null };
  return { d, c, contact };
}

/** Approve (with or without edits). It is checked now, waits out the undo time, and is then sent by sendDue. */
export async function approveDraft(draftId: string, dec: Decision) {
  const s = await getSettings();
  const { d, c, contact } = await load(draftId);
  const dest = routeTo(s, contact?.email);
  await assertCanSend(s);
  if (d.pending_action?.type !== "close") await assertNotSuppressed(contact?.email, c.domain);
  const problems = checkEmail({ subject: dec.subject, body: dec.body, kind: d.kind as EmailKind }, checkRules(s));
  if (problems.length) throw new Error(`Not approved. ${problems.map((p) => p.text).join(". ")}`);

  const ratio = editRatio(`Subject: ${d.subject}\n\n${d.body}`, `Subject: ${dec.subject}\n\n${dec.body}`);
  const hold = Math.max(0, Math.min(600, dest.mode === "demo" ? Math.min(5, s.undoSeconds) : s.undoSeconds));
  const plan = plannedTime(s, d.kind, dest.mode, new Date(Date.now() + hold * 1000), contact, c);
  const { data: claimed, error } = await db().from("drafts").update({
    status: "approved", send_at: plan.at.toISOString(), final_subject: dec.subject, final_body: dec.body,
    edit_ratio: ratio, disagreement: Math.round(ratio * 100), reason_tags: dec.tags, reviewed_at: new Date().toISOString(),
    prompt_meta: { ...(d.prompt_meta || {}), note: dec.note || null, send_mode: dest.mode, send_error: null, waiting: plan.at.getTime() - Date.now() > (hold + 5) * 1000 ? "Waiting for office hours where they are" : null },
  }).eq("id", draftId).eq("status", "pending").select("id");
  if (error) throw new Error(error.message);
  if (!claimed?.length) throw new Error("Someone else already decided on this draft");
  if (d.kind === "outreach") await db().from("companies").update({ status: "approved", status_reason: null }).eq("id", c.id).eq("status", "in_review");
  return { ok: true, action: ratio === 0 ? "approved" : "edited", sendAt: plan.at.toISOString() };
}

/** Takes an approved email back before it goes. Your edits are kept. */
export async function undoApproval(draftId: string) {
  const { data } = await db().from("drafts")
    .update({ status: "pending", send_at: null, disagreement: null, edit_ratio: null, reviewed_at: null })
    .eq("id", draftId).eq("status", "approved").select("company_id,kind");
  if (!data?.length) throw new Error("Too late to undo: it has already gone out");
  if (data[0].kind === "outreach") await db().from("companies").update({ status: "in_review" }).eq("id", data[0].company_id).eq("status", "approved");
  return { ok: true };
}

/** For a send Gmail never confirmed: you looked, and say whether it went. */
export async function settleUnsure(draftId: string, wasSent: boolean) {
  const { data } = await db().from("drafts").update({ status: "sending", sending_at: new Date().toISOString() }).eq("id", draftId).eq("status", "failed").select("*");
  const d = data?.[0];
  if (!d) throw new Error("Already handled");
  if (wasSent) {
    if (d.thread_id) {
      await db().from("messages").insert({ thread_id: d.thread_id, direction: "outbound", from_email: "me", body: d.final_body || d.body, processed: true });
      await db().from("threads").update({ last_message_at: new Date().toISOString() }).eq("id", d.thread_id);
    }
    if (d.kind === "outreach") await db().from("companies").update({ status: "sent", status_reason: null }).eq("id", d.company_id);
    await db().from("drafts").update({ status: "sent", sending_at: null }).eq("id", draftId);
    return { ok: true };
  }
  await db().from("sends").delete().eq("draft_id", draftId);
  const orphan = d.kind === "outreach" ? d.thread_id : null;
  await db().from("drafts").update({ status: "pending", sending_at: null, send_at: null, disagreement: null, edit_ratio: null, reviewed_at: null, reject_reason: null, ...(orphan ? { thread_id: null } : {}) }).eq("id", draftId);
  if (orphan) await db().from("threads").delete().eq("id", orphan);
  if (d.kind === "outreach") await db().from("companies").update({ status: "in_review" }).eq("id", d.company_id);
  return { ok: true };
}

/** Reject: capture it (disagreement = 100). Optionally redraft with the note. */
export async function rejectDraft(draftId: string, a: { tags: string[]; note?: string; redraft?: boolean }) {
  const { d, c, contact } = await load(draftId);
  const { data: claimed } = await db().from("drafts").update({
    status: "rejected", reject_reason: a.note || null, reason_tags: a.tags, disagreement: 100, edit_ratio: 1, reviewed_at: new Date().toISOString(),
  }).eq("id", draftId).eq("status", "pending").select("id");
  if (!claimed?.length) throw new Error("Someone else already decided on this draft");
  await captureCorrection({
    draftId, companyId: c.id, action: "rejected", produced: `Subject: ${d.subject}\n\n${d.body}`, sent: null,
    why: whyText(a.tags, a.note), situation: situationText(c, contact, d.kind), segment: c.segment, stage: c.funding_stage, rung: contact?.ladder_rung ?? null,
  });
  if (d.kind === "outreach") {
    if (a.redraft) return { redraft: await draftOutreach(c.id, { extraNote: [a.tags.join(", "), a.note].filter(Boolean).join(" — ") }) };
    await db().from("companies").update({ status: "rejected", status_reason: a.note || a.tags.join(", ") || "Rejected in review" }).eq("id", c.id);
  } else if (d.kind === "follow_up") {
    // Saying no to a follow-up ends the follow-ups for this person (see followups.ts), or writes this one again.
    if (a.redraft) {
      const { draftFollowUp } = await import("./followups");
      return { redraft: await draftFollowUp(d.thread_id, { extraNote: [a.tags.join(", "), a.note].filter(Boolean).join(" — "), replaces: draftId }) };
    }
  } else {
    const { data: t } = await db().from("threads").select("state").eq("id", d.thread_id).single();
    await db().from("threads").update({ needs_attention: true, state: { ...(t?.state || {}), escalated: true, escalation_reason: "Reply draft rejected — handle manually" } }).eq("id", d.thread_id);
  }
  return { ok: true };
}
