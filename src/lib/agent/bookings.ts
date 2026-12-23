import "server-only";
import { db } from "../db";
import { getSettings } from "../settings";
import { calConfigured, upcomingBookings } from "../integrations/cal";
import { alert } from "../integrations/resend";
import { updateCrm } from "./tools";
import type { AgentState } from "../types";

/**
 * Checks Cal.com for bookings made from a link in any email the app sent.
 * Match order: the thread id stored on the booking (metadata) → the prospect's email
 * (or the test inbox in test mode, only when exactly one conversation is waiting on a booking).
 */
export async function syncCalBookings() {
  if (!calConfigured()) return { checked: false, booked: 0 };
  const s = await getSettings();
  const bookings = await upcomingBookings();
  const { data: known } = await db().from("meetings").select("calendar_event_id").like("calendar_event_id", "cal:%");
  const seen = new Set((known || []).map((m) => m.calendar_event_id));

  const { data: waiting } = await db()
    .from("threads")
    .select("id, company_id, state, contacts(email, first_name, last_name), companies(name)")
    .neq("state->>meeting_status", "confirmed");
  const threads = waiting || [];
  let booked = 0;

  for (const b of bookings) {
    if (seen.has(`cal:${b.uid}`)) continue;
    const emails = (b.attendees || []).map((a) => a.email?.toLowerCase()).filter(Boolean);
    let t = threads.find((x) => x.id === b.metadata?.threadId);
    if (!t) {
      const byContact = threads.filter((x) => emails.includes(((x.contacts as unknown as { email?: string } | null)?.email || "").toLowerCase()));
      const byTest = s.testInbox && emails.includes(s.testInbox.toLowerCase()) ? threads : [];
      const pool = byContact.length ? byContact : byTest;
      if (pool.length === 1) t = pool[0];
    }
    if (!t) continue;

    await db().from("meetings").insert({ thread_id: t.id, company_id: t.company_id, start_at: b.start, end_at: b.end, calendar_event_id: `cal:${b.uid}` });
    seen.add(`cal:${b.uid}`);
    const co = (t.companies as unknown as { name?: string } | null)?.name || "the company";
    const crm = await updateCrm({ companyId: t.company_id, note: `Meeting booked via Cal.com for ${b.start}.`, deal: `${co} — Sprinto intro` });
    const state = { ...(t.state as AgentState), meeting_status: "confirmed" as const, crm_logged: crm === "ok", escalated: false, escalation_reason: null };
    await db().from("threads").update({ state, needs_attention: crm === "queued", last_message_at: new Date().toISOString() }).eq("id", t.id);
    await db().from("companies").update({ status: "meeting", status_reason: null }).eq("id", t.company_id);
    await db().from("drafts").update({ status: "superseded" }).eq("thread_id", t.id).eq("status", "pending");
    await alert(`Meeting booked: ${co}`, [`Booked on Cal.com for ${new Date(b.start).toUTCString()}.`], `/conversations/${t.id}`);
    booked++;
  }
  return { checked: true, booked };
}
