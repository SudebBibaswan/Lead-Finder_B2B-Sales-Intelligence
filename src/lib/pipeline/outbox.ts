import "server-only";
import { db } from "../db";
import { getSettings, checkRules, sendMode, type Settings } from "../settings";
import { getPause } from "../state";
import { gmailSend, googleStatus, mailboxes, readRepliesEnabled, UnsureSentError } from "../integrations/google";
import { sendTestEmail, alert } from "../integrations/resend";
import { crmConfigured, logEmail } from "../integrations/crm";
import { bookingLink, calConfigured, withBookingLink } from "../integrations/cal";
import { bookMeeting, updateCrm } from "../agent/tools";
import { localParts, zoned } from "../agent/time";
import { captureCorrection, situationText } from "./learning";
import { checkEmail, withOptOut, type EmailKind } from "./checks";
import { nextSendTime, recipientZone } from "./hours";
import type { AgentState, Evidence } from "../types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Mode = "demo" | "test" | "live";
type Dest = { to: string; prefix: string; mode: Mode };

/** Not sent, and the draft goes back to Review with the reason. */
export class BackToReview extends Error {}
/** Not sent yet: it stays approved and is tried again at `until`. */
export class SendLater extends Error { constructor(msg: string, public until: Date) { super(msg); } }
/** The conversation moved on, so this email is no longer needed. */
class NoLongerNeeded extends Error {}

const UNSURE = "It may or may not have gone out. Look in your Sent folder before sending it again.";

/** Where an email really goes: the demo inbox in demo mode, your test inbox in test mode, otherwise the prospect. */
export function routeTo(s: Settings, email: string | null | undefined): Dest {
  const mode = sendMode(s);
  if (mode === "demo") return { to: s.demoInbox.trim(), prefix: "", mode };
  if (mode === "test") {
    if (!s.testInbox) throw new BackToReview("Test mode is on but no test inbox is set. Add one in Settings.");
    return { to: s.testInbox, prefix: `[TEST → ${email}] `, mode };
  }
  if (!email) throw new BackToReview("No recipient");
  return { to: email, prefix: "", mode };
}

/** Real emails need the app to be able to see replies, opt-outs and bounces. */
export async function assertCanSend(s: Settings) {
  if (sendMode(s) !== "live") return;
  if (!(await googleStatus()).connected) throw new BackToReview("Live sending needs Gmail. Connect Google in Settings, or turn test mode on.");
  if (!readRepliesEnabled()) throw new BackToReview("Live sending needs reply reading, so replies, opt-outs and bounces are seen. Set GOOGLE_READ_REPLIES=true in outreach-settings.txt, restart, and connect Google again.");
}

/** Never write to anyone on the never-contact list, whoever approved the draft. */
export async function assertNotSuppressed(email: string | null | undefined, domain: string | null | undefined) {
  const keys = [email, domain].filter((x): x is string => !!x).map((x) => x.toLowerCase());
  if (!keys.length) return;
  const { data, error } = await db().from("suppression_list").select("email_or_domain,reason").in("email_or_domain", keys);
  if (error) throw new BackToReview("Could not check the never-contact list, so nothing was sent.");
  if (data?.length) throw new BackToReview(/bounce/i.test(data[0].reason || "") ? "Emails to this address bounce, so nothing was sent. Pick another contact." : "This prospect asked not to be contacted, so nothing was sent.");
}

function startOfDay(s: Settings, addDays = 0, hour = 0) {
  const p = localParts(new Date(Date.now() + addDays * 86400_000), s.timezone);
  return zoned(p.y, p.m, p.d, hour, 0, s.timezone);
}

/** Emails sent today from each mailbox ("" is the test sender). */
export async function sentToday(s: Settings): Promise<Record<string, number>> {
  const { data, error } = await db().from("sends").select("mailbox").gte("created_at", startOfDay(s).toISOString());
  if (error) throw new BackToReview("Could not count today's emails, so nothing was sent.");
  const out: Record<string, number> = {};
  for (const r of data || []) out[r.mailbox || ""] = (out[r.mailbox || ""] || 0) + 1;
  return out;
}

/** Picks the mailbox: the conversation's own one, or for a new conversation the one with the most room left today. */
async function pickSender(s: Settings, mode: Mode, thread: Row | null): Promise<{ provider: "gmail" | "resend_test"; mailbox: string | null }> {
  const cap = mode === "demo" ? s.demoSendCap : s.dailySendCap;
  const used = await sentToday(s);
  const full = () => new SendLater(`Daily send limit reached (${cap}${mode === "live" ? " per mailbox" : ""}). It goes out on the next day.`, startOfDay(s, 1, s.workdayStart));
  const all = await mailboxes();
  const open = all.filter((m) => m.connected);
  if (!open.length) {
    if (mode === "demo") throw new BackToReview("Demo mode needs Gmail: Resend can't reach the demo inbox. Connect Google in Settings.");
    if (mode === "live") throw new BackToReview("Live sending needs Gmail. Connect Google in Settings, or turn test mode on.");
    if ((used[""] || 0) >= cap) throw full();
    return { provider: "resend_test", mailbox: null };
  }
  const own = thread?.mailbox as string | null | undefined;
  if (own || thread?.gmail_thread_id || mode === "demo") {
    const m = own ? open.find((x) => x.email.toLowerCase() === own.toLowerCase()) : open.find((x) => x.primary) || open[0];
    if (!m) throw new BackToReview(`This conversation belongs to ${own}, which isn't connected. Connect it in Settings.`);
    if ((used[m.email] || 0) >= cap) throw full();
    return { provider: "gmail", mailbox: m.email };
  }
  const free = open.filter((m) => (used[m.email] || 0) < cap).sort((a, b) => (used[a.email] || 0) - (used[b.email] || 0));
  if (!free.length) throw full();
  return { provider: "gmail", mailbox: free[0].email };
}

type Mail = { draft: Row; dest: Dest; subject: string; body: string; fromName: string; thread: Row; contact: Row | null; companyId: string; inReplyTo?: string | null };

/**
 * The only place an email to a prospect leaves the app.
 * The row in `sends` is written first. The database allows one per draft, so a second copy is refused before Gmail is asked.
 */
async function deliver(s: Settings, m: Mail) {
  const pause = await getPause();
  if (pause.paused) throw new SendLater("Sending is paused", new Date(Date.now() + 60_000));
  const sender = await pickSender(s, m.dest.mode, m.thread);
  const { data: row, error } = await db().from("sends").insert({
    draft_id: m.draft.id, company_id: m.companyId, contact_id: m.contact?.id ?? null, thread_id: m.thread.id, provider: sender.provider, mailbox: sender.mailbox, kind: m.draft.kind,
    to_email: m.dest.to, intended_email: m.contact?.email?.toLowerCase() ?? null, subject: m.subject, test_mode: m.dest.mode !== "live",
  }).select("id").single();
  if (error && /duplicate|unique/i.test(error.message)) throw new UnsureSentError(`This draft already has a send on record. ${UNSURE}`);
  if (error || !row) throw new BackToReview(`The send could not be recorded, so nothing was sent: ${error?.message}`);
  let id: string, gmailThread: string | null = null;
  try {
    if (sender.provider === "gmail") {
      const r = await gmailSend({ to: m.dest.to, subject: m.subject, body: m.body, fromName: m.fromName, threadId: m.thread.gmail_thread_id, inReplyTo: m.inReplyTo, mailbox: sender.mailbox }, { companyId: m.companyId });
      id = r.id; gmailThread = r.threadId;
    } else {
      try { id = (await sendTestEmail(m.dest.to, m.subject, m.body, { companyId: m.companyId })).id; }
      catch (e) { throw (e as Error).name === "TimeoutError" || /fetch failed/i.test(String(e)) ? new UnsureSentError(UNSURE) : e; }
    }
  } catch (e) {
    if (e instanceof UnsureSentError) throw e.message.includes(UNSURE) ? e : new UnsureSentError(`${e.message}. ${UNSURE}`); // the row stays, so nothing can send it again by itself
    await db().from("sends").delete().eq("id", row.id);
    throw new BackToReview(String((e as Error)?.message || e).slice(0, 300));
  }
  await db().from("sends").update({ provider_message_id: id, gmail_thread_id: gmailThread }).eq("id", row.id);
  return { provider: sender.provider, mailbox: sender.mailbox, id, gmailThread };
}

const nameOf = (c: Row | null) => [c?.first_name, c?.last_name].filter(Boolean).join(" ") || null;

async function logToCrm(c: Row, contact: Row | null, subject: string, body: string) {
  if (!(await crmConfigured()) || !c.crm_account_id || !contact?.crm_contact_id) return;
  try {
    await logEmail({ contactId: contact.crm_contact_id, companyId: c.crm_account_id, subject, body }, { companyId: c.id });
  } catch (e) {
    await db().from("crm_pending").insert({ company_id: c.id, action: "log_email", payload: { subject }, last_error: String(e).slice(0, 300) });
  }
}

type Decided = { subject: string; body: string };

async function sendOutreach(s: Settings, d: Row, c: Row, contact: Row | null, dec: Decided, dest: Dest, done: () => Promise<void>) {
  if (!contact?.email) throw new BackToReview("No contact email");
  await assertNotSuppressed(contact.email, c.domain);
  const subject = `${dest.prefix}${dec.subject}`;
  // Thread first, so the booking link can carry its id and the booking is matched to it later.
  const { data: thread, error } = await db().from("threads").insert({ company_id: c.id, contact_id: contact.id, subject, last_message_at: new Date().toISOString() }).select().single();
  if (error || !thread) throw new BackToReview("The conversation could not be created, so nothing was sent.");
  let body = dec.body;
  // The demo inbox can't tell companies apart unless the email names one.
  if (dest.mode === "demo" && !body.toLowerCase().includes(String(c.name).toLowerCase())) body = `${body.trimEnd()}\n\nP.S. This is about ${c.name}.`;
  if (calConfigured()) body = withBookingLink(body, bookingLink({ threadId: thread.id, email: dest.to, name: nameOf(contact) }), s.signature, s.meetingMinutes);
  body = withOptOut(body, s.optOutLine);
  let r: Awaited<ReturnType<typeof deliver>>;
  try {
    r = await deliver(s, { draft: d, dest, subject, body, fromName: s.senderName, thread, contact, companyId: c.id });
  } catch (e) {
    if (e instanceof UnsureSentError) await db().from("drafts").update({ thread_id: thread.id }).eq("id", d.id);
    else await db().from("threads").delete().eq("id", thread.id);
    throw e;
  }
  await done();
  await db().from("drafts").update({ thread_id: thread.id }).eq("id", d.id);
  await db().from("threads").update({ gmail_thread_id: r.gmailThread, mailbox: r.mailbox }).eq("id", thread.id);
  await db().from("messages").insert({ thread_id: thread.id, direction: "outbound", from_email: "me", body, gmail_message_id: r.provider === "gmail" ? r.id : null, processed: true });
  await db().from("companies").update({ status: "sent", status_reason: dest.mode === "demo" ? "Sent to the demo inbox" : dest.mode === "test" ? "Sent to test inbox" : null }).eq("id", c.id);
  await logToCrm(c, contact, subject, body);
}

async function sendInThread(s: Settings, d: Row, c: Row, contact: Row | null, dec: Decided, dest: Dest, done: () => Promise<void>) {
  const { data: thread } = await db().from("threads").select("*").eq("id", d.thread_id).single();
  if (!thread) throw new BackToReview("Conversation not found");
  const state = thread.state as AgentState;
  const followUp = d.kind === "follow_up";
  const action = d.pending_action as { type: string; start?: string; slots?: string[] } | null;
  if (action?.type !== "close") await assertNotSuppressed(contact?.email, c.domain);

  // A conversation that ran in test mode never continues with the real person.
  if (dest.mode === "live") {
    const { data: firstSend } = await db().from("sends").select("test_mode").eq("thread_id", thread.id).order("created_at", { ascending: true }).limit(1).maybeSingle();
    if (!firstSend || firstSend.test_mode) throw new BackToReview("This conversation was a test, so it can't continue with the real person.");
  }
  // They wrote after this was drafted, so it no longer answers them.
  const { data: newer } = await db().from("messages").select("id").eq("thread_id", thread.id).eq("direction", "inbound").gt("created_at", d.created_at).limit(1);
  if (followUp && (newer?.length || state.reply_status !== "no_reply" || state.taken_over)) throw new NoLongerNeeded("They replied, so the follow-up was cancelled.");
  if (newer?.length) throw new BackToReview("They wrote again after this was drafted. Read the new message first.");

  const { data: lastIn } = await db().from("messages").select("rfc_message_id").eq("thread_id", thread.id).eq("direction", "inbound").order("created_at", { ascending: false }).limit(1).maybeSingle();
  let next: AgentState = { ...state, escalated: false, escalation_reason: null };

  // book_meeting runs BEFORE the confirmation goes out: if the invite fails we abort and don't confirm a time we can't hold.
  if (action?.type === "book_meeting" && action.start) {
    if ((await getPause()).paused) throw new SendLater("Sending is paused", new Date(Date.now() + 60_000));
    const { data: booked } = await db().from("meetings").select("id").eq("thread_id", thread.id).eq("start_at", action.start).limit(1);
    if (!booked?.length) {
      try {
        await bookMeeting({ start: action.start, attendee: dest.to, companyName: c.name, contactName: nameOf(contact) || "prospect", threadId: thread.id, companyId: c.id });
      } catch (e) {
        await db().from("threads").update({ needs_attention: true, state: { ...state, escalated: true, escalation_reason: "book_meeting failed — aborted, confirmation not sent" } }).eq("id", thread.id);
        await alert(`Booking failed: ${c.name}`, [`The calendar invite could not be created, so the confirmation was not sent.`, String(e).slice(0, 200)], `/conversations/${thread.id}`);
        throw new BackToReview(`book_meeting failed (aborted, nothing sent): ${String((e as Error).message).slice(0, 160)}`);
      }
    }
    next = { ...next, meeting_status: "confirmed" };
  }

  let body = dec.body;
  if (calConfigured() && !followUp && next.meeting_status !== "confirmed" && action?.type !== "close" && action?.type !== "hold") {
    body = withBookingLink(body, bookingLink({ threadId: thread.id, email: dest.to, name: nameOf(contact) }), s.signature, s.meetingMinutes);
  }
  if (followUp) body = withOptOut(body, s.optOutLine);
  const r = await deliver(s, { draft: d, dest, subject: dec.subject, body, fromName: s.senderName, thread, contact, companyId: c.id, inReplyTo: lastIn?.rfc_message_id });
  await done();
  await db().from("messages").insert({ thread_id: thread.id, direction: "outbound", from_email: "me", body, gmail_message_id: r.provider === "gmail" ? r.id : null, processed: true });
  const now = new Date().toISOString();
  if (followUp) {
    await db().from("threads").update({ last_message_at: now, mailbox: thread.mailbox || r.mailbox, gmail_thread_id: thread.gmail_thread_id || r.gmailThread }).eq("id", thread.id);
    await logToCrm(c, contact, dec.subject, body);
    return;
  }

  let crmFailed = false;
  if (action?.type === "book_meeting") {
    const crm = await updateCrm({ companyId: c.id, note: `Meeting booked for ${action.start}.`, deal: `${c.name} — Sprinto intro` });
    next.crm_logged = crm === "ok";
    crmFailed = crm === "queued";
    await db().from("companies").update({ status: "meeting", status_reason: null }).eq("id", c.id);
    await alert(`Meeting booked: ${c.name}`, [`Invite sent for ${new Date(action.start!).toUTCString()}.`], `/conversations/${thread.id}`);
  }
  await db().from("threads").update({ state: next, needs_attention: crmFailed, last_message_at: now, mailbox: thread.mailbox || r.mailbox }).eq("id", thread.id);
}

/** Office hours apply to cold emails to real people. Answers to someone who wrote, and test emails, go straight away. */
export function plannedTime(s: Settings, kind: string, mode: Mode, from: Date, contact: Row | null, c: Row): { at: Date; tz: string; known: boolean } {
  const ev = (c.evidence || {}) as Evidence;
  const z = recipientZone({ contact: contact?.timezone, company: ev.hq?.timezone, domain: c.domain, fallback: s.timezone });
  const wait = s.officeHoursOnly && mode === "live" && kind !== "reply";
  return { at: wait ? nextSendTime(from, z.tz, s.sendHourStart, s.sendHourEnd) : from, ...z };
}

/** Sends one claimed draft. Whatever goes wrong, it ends as sent, waiting, back in Review, or marked "check your Sent folder". */
async function sendClaimed(d: Row): Promise<{ ok: true }> {
  const meta = (d.prompt_meta || {}) as Row;
  let delivered = false;
  const { data: c } = await db().from("companies").select("*").eq("id", d.company_id).single();
  const { data: contact } = d.contact_id ? await db().from("contacts").select("*").eq("id", d.contact_id).single() : { data: null };
  const done = async () => {
    delivered = true;
    await db().from("drafts").update({ status: "sent", sending_at: null, prompt_meta: { ...meta, waiting: null, send_error: null } }).eq("id", d.id);
  };
  try {
    if (!c) throw new BackToReview("Company not found");
    const s = await getSettings();
    const dec: Decided = { subject: d.final_subject || d.subject, body: d.final_body || d.body };
    await assertCanSend(s);
    const dest = routeTo(s, contact?.email);
    if (meta.send_mode && meta.send_mode !== dest.mode) throw new BackToReview("The sending mode changed after you approved this. Approve it again to confirm where it goes.");
    const problems = checkEmail({ ...dec, kind: d.kind as EmailKind }, checkRules(s));
    if (problems.length) throw new BackToReview(problems.map((p) => p.text).join(". "));
    const plan = plannedTime(s, d.kind, dest.mode, new Date(), contact, c);
    if (plan.at.getTime() > Date.now() + 60_000) throw new SendLater("Waiting for office hours where they are", plan.at);

    if (d.kind === "outreach") await sendOutreach(s, d, c, contact, dec, dest, done);
    else await sendInThread(s, d, c, contact, dec, dest, done);
  } catch (e) {
    const why = String((e as Error)?.message || e).slice(0, 300);
    if (delivered) console.error("sent, but the records after it failed", d.id, e); // never sent again
    else if (e instanceof SendLater) {
      await db().from("drafts").update({ status: "approved", sending_at: null, send_at: e.until.toISOString(), prompt_meta: { ...meta, waiting: why } }).eq("id", d.id);
      throw e;
    } else if (e instanceof NoLongerNeeded) {
      await db().from("drafts").update({ status: "superseded", sending_at: null, send_at: null, reject_reason: why }).eq("id", d.id);
      throw e;
    } else if (e instanceof BackToReview) {
      await db().from("drafts").update({ status: "pending", sending_at: null, send_at: null, disagreement: null, edit_ratio: null, reviewed_at: null, prompt_meta: { ...meta, auto: undefined, waiting: null, send_error: why } }).eq("id", d.id);
      if (d.kind === "outreach") await db().from("companies").update({ status: "in_review" }).eq("id", d.company_id).eq("status", "approved");
      throw e;
    } else {
      await db().from("drafts").update({ status: "failed", sending_at: null, reject_reason: e instanceof UnsureSentError ? why : `${why}. ${UNSURE}` }).eq("id", d.id);
      throw e;
    }
  }
  // Your decision becomes a lesson only once the email is really out, so an undone approval teaches nothing.
  if (!meta.auto && c) {
    const produced = `Subject: ${d.subject}\n\n${d.body}`, sent = `Subject: ${d.final_subject || d.subject}\n\n${d.final_body || d.body}`;
    const same = !Number(d.edit_ratio);
    try {
      await captureCorrection({
        draftId: d.id, companyId: c.id, action: same ? "approved" : "edited", produced, sent: same ? null : sent, why: whyText(d.reason_tags || [], meta.note),
        situation: situationText(c, contact, d.kind), segment: c.segment, stage: c.funding_stage, rung: contact?.ladder_rung ?? null,
      });
    } catch (e) { console.error("correction not saved", d.id, e); }
  }
  return { ok: true };
}

export function whyText(tags: string[], note?: string | null) {
  return [tags.length ? `Tags: ${tags.join(", ")}` : "", note ? `Note: ${note}` : ""].filter(Boolean).join(". ") || null;
}

/** Demo mode only: send the agent's own reply to the demo inbox without a click. Not counted as a human review. */
export async function autoSendReply(draftId: string) {
  const s = await getSettings();
  if (sendMode(s) !== "demo") throw new Error("Automatic replies are only allowed in demo mode.");
  const { data: d } = await db().from("drafts").select("*").eq("id", draftId).single();
  if (d?.kind !== "reply") throw new Error("First emails always need your approval.");
  if ((await getPause()).paused) throw new Error("Sending is paused");
  // Claim it, so two overlapping checks can't send it twice.
  const { data: claimed } = await db().from("drafts")
    .update({ status: "sending", sending_at: new Date().toISOString(), final_subject: d.subject, final_body: d.body, prompt_meta: { ...(d.prompt_meta || {}), auto: true, send_mode: "demo" } })
    .eq("id", draftId).eq("status", "pending").select("*");
  if (!claimed?.length) return { ok: false };
  return sendClaimed(claimed[0]);
}

/** A send that was cut off (app closed, Mac asleep) is never repeated blindly. */
async function recoverStuck() {
  const old = new Date(Date.now() - 5 * 60_000).toISOString();
  const { data: stuck } = await db().from("drafts").select("id").eq("status", "sending").lt("sending_at", old);
  for (const d of stuck || []) {
    const { data: row } = await db().from("sends").select("id,provider_message_id").eq("draft_id", d.id).limit(1).maybeSingle();
    // No send on record means Gmail was never asked, so it can simply go again.
    const patch = !row ? { status: "approved", sending_at: null } : row.provider_message_id ? { status: "sent", sending_at: null } : { status: "failed", sending_at: null, reject_reason: UNSURE };
    await db().from("drafts").update(patch).eq("id", d.id).eq("status", "sending");
  }
}

let lastCheck = { at: 0, failed: new Set<string>() };

/** Reads the inbox right before sending, so nobody who just answered gets another email. */
async function checkRepliesFirst(s: Settings) {
  if (!readRepliesEnabled() || !(await googleStatus()).connected) return new Set<string>(); // assertCanSend refuses live sends in this case
  if (Date.now() - lastCheck.at > 60_000 || sendMode(s) === "live") {
    const { pollReplies } = await import("../agent/replies");
    const r = await pollReplies();
    lastCheck = { at: Date.now(), failed: new Set("failed" in r ? r.failed : []) };
  }
  return lastCheck.failed;
}

/** Sends every approved email whose undo time has passed. Safe to call from several places at once. */
export async function sendDue(limit = 10) {
  const out = { sent: 0, waiting: 0, errors: [] as string[], paused: false };
  await recoverStuck();
  const due = () => db().from("drafts").select("id,thread_id,prompt_meta").eq("status", "approved").lte("send_at", new Date().toISOString()).order("send_at", { ascending: true }).limit(limit);
  if (!(await due()).data?.length) return out;
  if ((await getPause()).paused) return { ...out, paused: true };
  const s = await getSettings();
  const later = (id: string, meta: Row, why: string) => db().from("drafts")
    .update({ send_at: new Date(Date.now() + 10 * 60_000).toISOString(), prompt_meta: { ...meta, waiting: why } }).eq("id", id).eq("status", "approved");

  let failed: Set<string> | null = null;
  try { failed = await checkRepliesFirst(s); } catch (e) { out.errors.push(`Reply check failed: ${String((e as Error)?.message || e).slice(0, 160)}`); }
  // Read the list again: the check may have cancelled some of them.
  for (const d of (await due()).data || []) {
    if (!failed || (d.thread_id && failed.has(d.thread_id))) { await later(d.id, d.prompt_meta || {}, "Replies couldn't be checked, so it wasn't sent. Trying again in 10 minutes."); out.waiting++; continue; }
    const now = new Date().toISOString();
    const { data: claimed } = await db().from("drafts").update({ status: "sending", sending_at: now }).eq("id", d.id).eq("status", "approved").lte("send_at", now).select("*");
    if (!claimed?.length) continue;
    try { await sendClaimed(claimed[0]); out.sent++; }
    catch (e) {
      if (e instanceof SendLater) out.waiting++;
      else if (!(e instanceof NoLongerNeeded)) out.errors.push(String((e as Error)?.message || e).slice(0, 200));
    }
  }
  return out;
}

/** Drops everything waiting in one conversation. Emails already on their way are not touched. */
export async function cancelWaiting(threadId: string, kinds: EmailKind[] = ["reply", "follow_up"]) {
  await db().from("drafts").update({ status: "superseded", send_at: null }).eq("thread_id", threadId).in("kind", kinds).in("status", ["pending", "approved"]);
}

export type OutboxItem = { id: string; company: string; subject: string; to: string; status: "approved" | "sending" | "failed"; sendAt: string | null; note: string | null };
export async function outbox(): Promise<OutboxItem[]> {
  const { data } = await db().from("drafts").select("id,subject,final_subject,status,send_at,reject_reason,prompt_meta,companies(name),contacts(email)")
    .in("status", ["approved", "sending", "failed"]).order("send_at", { ascending: true }).limit(100);
  return ((data || []) as Row[]).filter((d) => d.status !== "approved" || d.send_at).map((d) => ({
    id: d.id, company: d.companies?.name || "", subject: d.final_subject || d.subject, to: d.contacts?.email || "", status: d.status,
    sendAt: d.send_at, note: d.status === "failed" ? d.reject_reason : d.prompt_meta?.waiting || null,
  }));
}
