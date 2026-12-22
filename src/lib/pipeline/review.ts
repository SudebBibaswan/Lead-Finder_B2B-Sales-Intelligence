import "server-only";
import { db } from "../db";
import { getSettings, liveLocked } from "../settings";
import { gmailSend, googleStatus } from "../integrations/google";
import { sendTestEmail, alert } from "../integrations/resend";
import { crmConfigured, logEmail } from "../integrations/crm";
import { captureCorrection, editRatio, situationText } from "./learning";
import { draftOutreach } from "./draft";
import { bookMeeting, updateCrm } from "../agent/tools";
import { bookingLink, calConfigured, withBookingLink } from "../integrations/cal";
import type { AgentState } from "../types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Decision = { subject: string; body: string; tags: string[]; note?: string };

async function load(draftId: string) {
  const { data: d } = await db().from("drafts").select("*").eq("id", draftId).single();
  if (!d) throw new Error("Draft not found");
  if (d.status !== "pending") throw new Error(`Draft is already ${d.status}`);
  const { data: c } = await db().from("companies").select("*").eq("id", d.company_id).single();
  const { data: contact } = d.contact_id ? await db().from("contacts").select("*").eq("id", d.contact_id).single() : { data: null };
  return { d, c, contact };
}

function whyText(tags: string[], note?: string) {
  return [tags.length ? `Tags: ${tags.join(", ")}` : "", note ? `Note: ${note}` : ""].filter(Boolean).join(". ") || null;
}

/** Approve (with or without edits): capture the correction, then send. */
export async function approveDraft(draftId: string, dec: Decision) {
  const s = await getSettings();
  if (liveLocked()) s.testMode = true; // safety lock: never email real prospects unless explicitly unlocked
  const { d, c, contact } = await load(draftId);
  const produced = `Subject: ${d.subject}\n\n${d.body}`;
  const sent = `Subject: ${dec.subject}\n\n${dec.body}`;
  const ratio = editRatio(produced, sent);
  const action = ratio === 0 ? "approved" : "edited";

  await db().from("drafts").update({
    status: "approved", final_subject: dec.subject, final_body: dec.body,
    edit_ratio: ratio, disagreement: Math.round(ratio * 100), reason_tags: dec.tags, reviewed_at: new Date().toISOString(),
  }).eq("id", draftId);

  await captureCorrection({
    draftId, companyId: c.id, action, produced, sent: action === "approved" ? null : sent, why: whyText(dec.tags, dec.note),
    situation: situationText(c, contact, d.kind), segment: c.segment, stage: c.funding_stage, rung: contact?.ladder_rung ?? null,
  });

  try {
    if (d.kind === "outreach") await sendOutreach(d, c, contact, dec, s.testMode, s.testInbox, s.senderName);
    else await sendReply(d, c, contact, dec, s.testMode, s.testInbox, s.senderName);
    await db().from("drafts").update({ status: "sent" }).eq("id", draftId);
    return { ok: true, action };
  } catch (e) {
    await db().from("drafts").update({ status: "failed", reject_reason: String((e as Error).message).slice(0, 300) }).eq("id", draftId);
    throw e;
  }
}

async function deliver(
  a: { to: string; subject: string; body: string; fromName: string; threadId?: string | null; inReplyTo?: string | null; testMode: boolean; companyId: string },
) {
  const s = await getSettings();
  const since = new Date(); since.setHours(0, 0, 0, 0);
  const { count } = await db().from("messages").select("id", { count: "exact", head: true }).eq("direction", "outbound").gte("created_at", since.toISOString());
  if ((count || 0) >= s.dailySendCap) throw new Error(`Daily send limit reached (${s.dailySendCap}). This protects your Gmail account; change it in Settings if needed.`);
  const g = await googleStatus();
  if (g.connected) {
    const r = await gmailSend({ to: a.to, subject: a.subject, body: a.body, fromName: a.fromName, threadId: a.threadId, inReplyTo: a.inReplyTo }, { companyId: a.companyId });
    return { provider: "gmail", id: r.id, threadId: r.threadId };
  }
  if (a.testMode) {
    const r = await sendTestEmail(a.to, a.subject, a.body, { companyId: a.companyId });
    return { provider: "resend_test", id: r.id, threadId: null as string | null };
  }
  throw new Error("Live sending needs Gmail. Connect Google in Settings, or turn test mode on.");
}

async function sendOutreach(
  d: Row, c: Row, contact: Row | null, dec: Decision,
  testMode: boolean, testInbox: string, fromName: string,
) {
  if (!contact?.email) throw new Error("No contact email");
  if (testMode && !testInbox) throw new Error("Test mode is on but no test inbox is set. Add one in Settings.");
  const to = testMode ? testInbox : contact.email;
  const subject = testMode ? `[TEST → ${contact.email}] ${dec.subject}` : dec.subject;

  // Thread first, so the booking link can carry its id and the booking is matched to it later.
  const { data: thread } = await db().from("threads").insert({
    company_id: c.id, contact_id: contact.id, subject, last_message_at: new Date().toISOString(),
  }).select().single();
  const s = await getSettings();
  let body = dec.body;
  if (calConfigured()) {
    const name = [contact.first_name, contact.last_name].filter(Boolean).join(" ") || null;
    body = withBookingLink(body, bookingLink({ threadId: thread!.id, email: to, name }), s.signature, s.meetingMinutes);
  }
  let r: Awaited<ReturnType<typeof deliver>>;
  try {
    r = await deliver({ to, subject, body, fromName, testMode, companyId: c.id });
  } catch (e) {
    await db().from("threads").delete().eq("id", thread!.id);
    throw e;
  }
  await db().from("threads").update({ gmail_thread_id: r.threadId }).eq("id", thread!.id);
  await db().from("messages").insert({ thread_id: thread!.id, direction: "outbound", from_email: "me", body, gmail_message_id: r.provider === "gmail" ? r.id : null, processed: true });
  await db().from("sends").insert({
    draft_id: d.id, company_id: c.id, contact_id: contact.id, thread_id: thread!.id, provider: r.provider, to_email: to,
    intended_email: contact.email.toLowerCase(), subject, provider_message_id: r.id, gmail_thread_id: r.threadId, test_mode: testMode,
  });
  await db().from("drafts").update({ thread_id: thread!.id }).eq("id", d.id);
  await db().from("companies").update({ status: "sent", status_reason: testMode ? "Sent to test inbox" : null }).eq("id", c.id);

  if ((await crmConfigured()) && c.crm_account_id && contact.crm_contact_id) {
    try {
      await logEmail({ contactId: contact.crm_contact_id, companyId: c.crm_account_id, subject, body }, { companyId: c.id });
    } catch (e) {
      await db().from("crm_pending").insert({ company_id: c.id, action: "log_email", payload: { subject }, last_error: String(e).slice(0, 300) });
    }
  }
}

async function sendReply(
  d: Row, c: Row, contact: Row | null, dec: Decision,
  testMode: boolean, testInbox: string, fromName: string,
) {
  const { data: thread } = await db().from("threads").select("*").eq("id", d.thread_id).single();
  if (!thread) throw new Error("Thread not found");
  const state = thread.state as AgentState;
  const to = testMode ? testInbox : contact?.email;
  if (!to) throw new Error("No recipient");
  const { data: lastIn } = await db().from("messages").select("rfc_message_id").eq("thread_id", thread.id).eq("direction", "inbound").order("created_at", { ascending: false }).limit(1).maybeSingle();

  const action = d.pending_action as { type: string; start?: string; slots?: string[] } | null;
  let next: AgentState = { ...state, escalated: false, escalation_reason: null };

  // book_meeting runs BEFORE the confirmation goes out: if the invite fails we abort and don't confirm a time we can't hold.
  if (action?.type === "book_meeting" && action.start) {
    try {
      await bookMeeting({
        start: action.start, attendee: to, companyName: c.name,
        contactName: [contact?.first_name, contact?.last_name].filter(Boolean).join(" ") || "prospect",
        threadId: thread.id, companyId: c.id,
      });
    } catch (e) {
      await db().from("threads").update({ needs_attention: true, state: { ...state, escalated: true, escalation_reason: "book_meeting failed — aborted, confirmation not sent" } }).eq("id", thread.id);
      await alert(`Booking failed: ${c.name}`, [`The calendar invite could not be created, so the confirmation was not sent.`, String(e).slice(0, 200)], `/conversations/${thread.id}`);
      throw new Error(`book_meeting failed (aborted, nothing sent): ${String((e as Error).message).slice(0, 160)}`);
    }
    next = { ...next, meeting_status: "confirmed" };
  }

  let body = dec.body;
  if (calConfigured() && next.meeting_status !== "confirmed") {
    const s = await getSettings();
    const name = [contact?.first_name, contact?.last_name].filter(Boolean).join(" ") || null;
    body = withBookingLink(body, bookingLink({ threadId: thread.id, email: to, name }), s.signature, s.meetingMinutes);
  }
  const r = await deliver({ to, subject: dec.subject, body, fromName, threadId: thread.gmail_thread_id, inReplyTo: lastIn?.rfc_message_id, testMode, companyId: c.id });
  await db().from("messages").insert({ thread_id: thread.id, direction: "outbound", from_email: "me", body, gmail_message_id: r.provider === "gmail" ? r.id : null, processed: true });

  if (next.meeting_status === "confirmed") {
    const crm = await updateCrm({ companyId: c.id, note: `Meeting booked for ${action!.start}.`, deal: `${c.name} — Sprinto intro` });
    next.crm_logged = crm === "ok";
    await db().from("companies").update({ status: "meeting", status_reason: null }).eq("id", c.id);
    await alert(`Meeting booked: ${c.name}`, [`Invite sent for ${new Date(action!.start!).toUTCString()}.`], `/conversations/${thread.id}`);
  }
  await db().from("threads").update({ state: next, needs_attention: false, last_message_at: new Date().toISOString() }).eq("id", thread.id);
}

/** Reject: capture it (disagreement = 100). Optionally redraft with the note. */
export async function rejectDraft(draftId: string, a: { tags: string[]; note?: string; redraft?: boolean }) {
  const { d, c, contact } = await load(draftId);
  await db().from("drafts").update({
    status: "rejected", reject_reason: a.note || null, reason_tags: a.tags, disagreement: 100, edit_ratio: 1, reviewed_at: new Date().toISOString(),
  }).eq("id", draftId);
  await captureCorrection({
    draftId, companyId: c.id, action: "rejected", produced: `Subject: ${d.subject}\n\n${d.body}`, sent: null,
    why: whyText(a.tags, a.note), situation: situationText(c, contact, d.kind), segment: c.segment, stage: c.funding_stage, rung: contact?.ladder_rung ?? null,
  });
  if (d.kind === "outreach") {
    if (a.redraft) return { redraft: await draftOutreach(c.id, { extraNote: [a.tags.join(", "), a.note].filter(Boolean).join(" — ") }) };
    await db().from("companies").update({ status: "rejected", status_reason: a.note || a.tags.join(", ") || "Rejected in review" }).eq("id", c.id);
  } else {
    const { data: t } = await db().from("threads").select("state").eq("id", d.thread_id).single();
    await db().from("threads").update({ needs_attention: true, state: { ...(t?.state || {}), escalated: true, escalation_reason: "Reply draft rejected — handle manually" } }).eq("id", d.thread_id);
  }
  return { ok: true };
}
