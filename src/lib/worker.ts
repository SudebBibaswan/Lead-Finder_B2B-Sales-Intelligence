import "server-only";
import { db } from "./db";
import { getSettings, type Settings } from "./settings";
import { claimJob, finishJob, jobStates, type JobState } from "./state";
import { googleStatus, readRepliesEnabled } from "./integrations/google";
import { calConfigured } from "./integrations/cal";
import { findHiring } from "./integrations/jobboards";
import { sendDue } from "./pipeline/outbox";
import { draftDueFollowUps } from "./pipeline/followups";
import { recordFindings } from "./pipeline/findings";
import { runDiscovery, tick } from "./pipeline/runner";
import { localParts } from "./agent/time";
import type { Evidence } from "./types";

/**
 * Work that happens by itself while the app is open. Each job says how often it is due; the database decides who runs it,
 * so two open copies never do the same job twice. Nothing here approves an email: sending only covers what you approved.
 */
type Job = { name: string; label: string; every: number; lock: number; ready?: (s: Settings) => Promise<string | null> | string | null; run: (s: Settings) => Promise<string> };
const MIN = 60_000;
const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;

export const JOBS: Job[] = [
  {
    name: "replies", label: "Check for replies and bounces", every: 10 * MIN, lock: 5 * MIN,
    ready: async () => (!readRepliesEnabled() ? "Waiting for reply reading to be turned on" : !(await googleStatus()).connected ? "Waiting for Gmail to be connected" : null),
    run: async () => { const { pollReplies } = await import("./agent/replies"); const r = await pollReplies(); return `${n(r.newMessages, "new reply", "new replies")}${"bounced" in r && r.bounced ? `, ${n(r.bounced, "bounce")}` : ""}`; },
  },
  {
    name: "bookings", label: "Check Cal.com for bookings", every: 15 * MIN, lock: 3 * MIN, ready: () => (calConfigured() ? null : "Cal.com isn't set up"),
    run: async () => { const { syncCalBookings } = await import("./agent/bookings"); return n((await syncCalBookings()).booked, "new booking"); },
  },
  {
    name: "discovery", label: "Look for new companies, once each weekday", every: 60 * MIN, lock: 10 * MIN,
    ready: async (s) => {
      if (!s.backgroundDiscovery) return "Turned off in Settings";
      const p = localParts(new Date(), s.timezone);
      if (p.weekday === "Sat" || p.weekday === "Sun") return "Rests at the weekend";
      if (p.h < s.workdayStart || p.h >= s.workdayEnd) return `Runs between ${s.workdayStart}:00 and ${s.workdayEnd}:00`;
      // The deployed copy also searches once a day on the same database, so a search that already ran today counts. So does a failed one.
      const { data } = await db().from("runs").select("status,kind").gte("started_at", new Date(Date.now() - 20 * 60 * MIN).toISOString());
      if (data?.some((r) => r.status !== "failed")) return "Already done today";
      if (data?.some((r) => r.kind === "background")) return "Today's search failed. It tries again tomorrow, or press Find new companies.";
      return null;
    },
    run: async () => n((await runDiscovery("background")).stats.added, "new company", "new companies"),
  },
  {
    name: "queue", label: "Research, score and draft what's queued", every: 5 * MIN, lock: 10 * MIN,
    run: async () => { const r = await tick(2 * MIN); return r.processed ? `${n(r.processed, "step")} done, ${r.remaining} left${r.errors.length ? `, ${n(r.errors.length, "error")}` : ""}` : "Nothing queued"; },
  },
  {
    name: "followups", label: "Draft follow-ups that are due", every: 60 * MIN, lock: 10 * MIN, ready: (s) => (s.followUpsEnabled ? null : "Turned off in Settings"),
    run: async () => { const r = await draftDueFollowUps(); if (r.errors.length && !r.drafted) throw new Error(r.errors[0]); return `${n(r.drafted, "follow-up")} waiting for your approval`; },
  },
  {
    name: "hiring", label: "Look for security roles on job boards", every: 6 * 60 * MIN, lock: 10 * MIN, ready: (s) => (s.jobBoardsEnabled ? null : "Turned off in Settings"),
    run: async () => { const r = await recheckHiring(); return `${n(r.checked, "company", "companies")} checked, ${n(r.fresh, "new role")}`; },
  },
];

/** Looks again at companies still in play, a few at a time, each at most once a week. Free, so it doesn't touch your credits. */
export async function recheckHiring(limit = 15) {
  const { data } = await db().from("companies").select("id,name,domain,evidence,score").in("status", ["flagged", "scored", "contact_found", "in_review", "needs_triage", "sent"]).not("domain", "is", null).limit(300);
  const week = Date.now() - 7 * 86400_000;
  const at = (e: Evidence) => Date.parse(e.hiring?.checkedAt || e.hiringCheckedAt || "") || 0;
  const due = (data || []).filter((c) => at((c.evidence || {}) as Evidence) < week).sort((a, b) => at(a.evidence || {}) - at(b.evidence || {})).slice(0, limit);
  let fresh = 0;
  for (const c of due) {
    const ev = (c.evidence || {}) as Evidence;
    const hiring = await findHiring({ name: c.name, domain: c.domain, links: ev.hiring ? [ev.hiring.boardUrl] : [] }, { companyId: c.id }).catch(() => null);
    const old = new Set((ev.hiring?.roles || []).map((r) => r.title));
    fresh += (hiring?.roles || []).filter((r) => !old.has(r.title)).length;
    // Read again just before saving, so research that ran meanwhile isn't overwritten.
    const { data: now } = await db().from("companies").select("evidence").eq("id", c.id).single();
    const next: Evidence = { ...((now?.evidence || {}) as Evidence), hiringCheckedAt: new Date().toISOString(), ...(hiring ? { hiring } : {}) };
    await db().from("companies").update({ evidence: next }).eq("id", c.id);
    if (hiring) await recordFindings(c.id, { hiring });
  }
  return { checked: due.length, fresh };
}

export type JobStatus = JobState & { name: string; label: string; nextAt: string | null };
export async function backgroundStatus(): Promise<{ alive: boolean; lastBeat: string | null; jobs: JobStatus[] }> {
  const st = await jobStates();
  const beat = st.heartbeat?.finishedAt || null;
  return {
    alive: !!beat && Date.now() - Date.parse(beat) < 3 * MIN, lastBeat: beat,
    jobs: JOBS.map((j) => ({ ...st[j.name], name: j.name, label: j.label, nextAt: st[j.name]?.finishedAt ? new Date(Date.parse(st[j.name].finishedAt!) + j.every).toISOString() : null })),
  };
}

/** Runs whatever is due, one job after the other. */
export async function runDueJobs() {
  const s = await getSettings();
  if (!s.backgroundEnabled) return;
  const st = await jobStates();
  for (const j of JOBS) {
    const last = st[j.name];
    if (last?.finishedAt && Date.now() - Date.parse(last.finishedAt) < j.every) continue;
    if (!(await claimJob(j.name, j.lock))) continue;
    const startedAt = new Date().toISOString();
    try {
      const wait = j.ready ? await j.ready(s) : null;
      const detail = wait || (await j.run(s));
      await finishJob(j.name, { startedAt, finishedAt: new Date().toISOString(), ok: true, detail });
    } catch (e) {
      await finishJob(j.name, { startedAt, finishedAt: new Date().toISOString(), ok: false, detail: String((e as Error)?.message || e).slice(0, 200) });
    }
  }
}

const g = globalThis as unknown as { __outreachWorker?: boolean };

/** Started once, when the app starts on your computer (instrumentation.ts). */
export function startWorker() {
  if (g.__outreachWorker) return;
  g.__outreachWorker = true;
  const loop = (every: number, fn: () => Promise<unknown>) => {
    const go = async () => {
      try { await fn(); } catch (e) { console.error("background work:", String((e as Error)?.message || e).slice(0, 300)); }
      setTimeout(go, every).unref?.();
    };
    setTimeout(go, 3_000).unref?.();
  };
  // Approved emails leave on their own quick loop, so a long research job never holds them up.
  loop(5_000, () => sendDue());
  loop(30_000, runDueJobs);
  loop(60_000, async () => { if (await claimJob("heartbeat", 30_000)) await finishJob("heartbeat", { finishedAt: new Date().toISOString(), ok: true }); });
  console.log("Background work is on.");
}
