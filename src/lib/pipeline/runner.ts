import "server-only";
import { syncCalBookings } from "../agent/bookings";
import { db } from "../db";
import { research } from "./research";
import { findContact } from "./contact";
import { draftOutreach } from "./draft";
import { discover } from "./discover";
import { alert } from "../integrations/resend";
import { pollReplies } from "../agent/replies";
import { sendDue } from "./outbox";
import { draftDueFollowUps } from "./followups";

const ACTIVE = ["discovered", "scored", "contact_found"];

async function step(companyId: string, status: string) {
  if (status === "discovered") return research(companyId);
  if (status === "scored") return findContact(companyId);
  if (status === "contact_found") return draftOutreach(companyId);
}

/** Companies left mid-step (app closed, Mac asleep, request cut off) go back to the stage they were on. */
async function recoverInterrupted() {
  const now = new Date().toISOString();
  const back: Record<string, string> = { researching: "discovered", finding_contact: "scored", drafting: "contact_found" };
  for (const [stuck, prev] of Object.entries(back)) {
    await db().from("companies").update({ status: prev, locked_until: null }).eq("status", stuck).lt("locked_until", now);
  }
  await db().from("runs").update({ status: "failed", error: "Interrupted before it finished (app closed or connection lost). Run it again.", finished_at: now })
    .eq("status", "running").lt("started_at", new Date(Date.now() - 10 * 60_000).toISOString());
}

/** Advance up to N companies by one stage each, within a time budget. Safe to call repeatedly. */
export async function tick(budgetMs = 45_000) {
  const t0 = Date.now();
  await recoverInterrupted();
  let processed = 0;
  const errors: string[] = [];
  const draftsBefore = await pendingDrafts();
  while (Date.now() - t0 < budgetMs) {
    const now = new Date().toISOString();
    const { data: next } = await db()
      .from("companies")
      .select("id,status,attempts,name")
      .in("status", ACTIVE)
      .or(`locked_until.is.null,locked_until.lt.${now}`)
      .order("created_at", { ascending: true })
      .limit(1);
    const c = next?.[0];
    if (!c) break;
    // lock for 2 minutes so parallel ticks don't double-process
    const { data: locked } = await db().from("companies")
      .update({ locked_until: new Date(Date.now() + 120_000).toISOString(), attempts: c.attempts + 1 })
      .eq("id", c.id).eq("status", c.status).select("id");
    if (!locked?.length) continue;
    try {
      await step(c.id, c.status);
      await db().from("companies").update({ locked_until: null, attempts: 0 }).eq("id", c.id);
    } catch (e) {
      const msg = String((e as Error)?.message || e).slice(0, 300);
      errors.push(`${c.name}: ${msg}`);
      // retry a stage up to 3 times, then park it for a human
      if (c.attempts + 1 >= 3) {
        await db().from("companies").update({ status: "failed", status_reason: msg, locked_until: null }).eq("id", c.id);
      } else {
        // restore the stage we were on (stage functions may have moved it to an in-progress status)
        await db().from("companies").update({ status: c.status, locked_until: new Date(Date.now() + 30_000).toISOString() }).eq("id", c.id);
      }
    }
    processed++;
  }
  const { count: remaining } = await db().from("companies").select("id", { count: "exact", head: true }).in("status", ACTIVE);
  const draftsAfter = await pendingDrafts();
  if (draftsAfter > draftsBefore && (remaining || 0) === 0) {
    await alert(`${draftsAfter} drafts waiting for review`, [`${draftsAfter} outreach drafts are ready for your review.`]);
  }
  return { processed, remaining: remaining || 0, errors };
}

async function pendingDrafts() {
  const { count } = await db().from("drafts").select("id", { count: "exact", head: true }).eq("status", "pending");
  return count || 0;
}

export async function runDiscovery(kind = "discover") {
  await recoverInterrupted();
  const { data: run } = await db().from("runs").insert({ kind }).select().single();
  try {
    const stats = await discover(run!.id);
    await db().from("runs").update({ status: "done", stats, finished_at: new Date().toISOString() }).eq("id", run!.id);
    return { runId: run!.id, stats };
  } catch (e) {
    await db().from("runs").update({ status: "failed", error: String(e).slice(0, 500), finished_at: new Date().toISOString() }).eq("id", run!.id);
    throw e;
  }
}

/** Daily cron: discover, process what fits in the budget, poll replies. */
export async function dailyRun() {
  // Each step stands alone: a failed search must not stop reply checks or emails you already approved.
  const errors: string[] = [];
  const note = (step: string, e: unknown) => { console.error(`daily run, ${step}:`, e); errors.push(`${step}: ${String((e as Error)?.message || e).slice(0, 200)}`); };
  let discovery: unknown = null;
  try { discovery = (await runDiscovery("cron")).stats; } catch (e) { note("search", e); }
  let t: unknown = null;
  try { t = await tick(200_000); } catch (e) { note("queue", e); }
  let replies: { newMessages: number } = { newMessages: 0 };
  try { replies = await pollReplies(); } catch { /* google not connected */ }
  let sent = {};
  try { sent = await sendDue(); } catch { /* tried again next time */ }
  let followUps = {};
  try { followUps = await draftDueFollowUps(); } catch { /* tried again next time */ }
  let meetings = { checked: false, booked: 0 };
  try { meetings = await syncCalBookings(); } catch { /* cal not set up */ }
  return { discovery, tick: t, replies, sent, followUps, meetings, errors };
}
