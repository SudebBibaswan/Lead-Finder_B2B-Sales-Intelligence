import "server-only";
import { db } from "../db";
import { getSettings } from "../settings";
import { getPause, setPause } from "../state";
import { alert } from "../integrations/resend";
import { cancelWaiting } from "../pipeline/outbox";
import { parseBounce, tooManyBounces, type BounceMail } from "./bounce-rules";
import type { AgentState } from "../types";

/** Records one delivery failure: marks the send, stops writing to the address, and stops everything if there are too many. */
export async function recordBounce(m: BounceMail & { id: string; date: number }, threadId?: string | null): Promise<"bounced" | "delayed" | "unknown"> {
  const b = parseBounce(m);
  if (!b) return "unknown";
  if (!b.permanent) return "delayed"; // Gmail keeps trying by itself
  // The report must match an email this app really sent.
  let q = db().from("sends").select("id,company_id,contact_id,thread_id,to_email,intended_email,test_mode,created_at").is("bounced_at", null).lte("created_at", new Date(m.date + 60_000).toISOString());
  if (b.address) q = q.eq("to_email", b.address);
  else if (threadId) q = q.eq("thread_id", threadId);
  else return "unknown";
  const { data } = await q.order("created_at", { ascending: false }).limit(20);
  const send = (data || []).find((x) => threadId && x.thread_id === threadId) || data?.[0];
  if (!send) return "unknown";

  await db().from("sends").update({ bounced_at: new Date(m.date).toISOString(), bounce_reason: b.reason }).eq("id", send.id);
  if (send.thread_id) {
    await cancelWaiting(send.thread_id);
    await db().from("messages").upsert({
      thread_id: send.thread_id, direction: "inbound", from_email: m.from, body: `Delivery failed: ${b.reason}`, gmail_message_id: m.id, processed: true,
      classification: { intent: "bounce", summary: b.reason, risk: null }, created_at: new Date(m.date).toISOString(),
    }, { onConflict: "gmail_message_id" });
    const { data: t } = await db().from("threads").select("state").eq("id", send.thread_id).single();
    await db().from("threads").update({ needs_attention: true, state: { ...(t?.state as AgentState), escalated: true, escalation_reason: `The email bounced: ${b.reason}` } }).eq("id", send.thread_id);
  }
  // In test mode the address that failed is your own inbox, so the prospect isn't blamed for it.
  if (!send.test_mode) {
    const address = (send.intended_email || send.to_email).toLowerCase();
    await db().from("suppression_list").upsert({ email_or_domain: address, reason: "Email bounced" });
    if (send.contact_id) await db().from("contacts").update({ verification: "invalid" }).eq("id", send.contact_id);
    await db().from("companies").update({ status: "needs_triage", status_reason: `The email to ${address} bounced. Add another contact.` }).eq("id", send.company_id).eq("status", "sent");
  }
  await stopIfTooMany();
  return "bounced";
}

/** Pauses all sending when too many emails bounce. Bounces from before you last resumed don't count again. */
export async function stopIfTooMany() {
  const pause = await getPause();
  if (pause.paused) return false;
  const s = await getSettings();
  const since = new Date(Math.max(Date.now() - 14 * 86400_000, pause.at ? Date.parse(pause.at) : 0)).toISOString();
  const [{ count: bounced }, { count: sent }] = await Promise.all([
    db().from("sends").select("id", { count: "exact", head: true }).gte("bounced_at", since),
    db().from("sends").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 14 * 86400_000).toISOString()),
  ]);
  if (!tooManyBounces(bounced || 0, sent || 0, s)) return false;
  const reason = `Stopped automatically: ${bounced} of the last ${sent} emails bounced. Check the contacts before you resume.`;
  await setPause(true, reason);
  await alert("Sending stopped: too many bounces", [reason], "/review");
  return true;
}
