import "server-only";
import { db } from "./db";

/** The pause switch. It has its own row, so saving Settings can never switch sending back on. */
export type Pause = { paused: boolean; reason: string | null; at: string | null };

/** If the switch can't be read, sending counts as paused. */
export async function getPause(): Promise<Pause> {
  const { data, error } = await db().from("app_state").select("value").eq("key", "pause").maybeSingle();
  if (error) return { paused: true, reason: "The pause switch could not be read, so nothing is sent. Has the database update (0002) been run?", at: null };
  const v = (data?.value || {}) as Partial<Pause>;
  return { paused: !!v.paused, reason: v.reason || null, at: v.at || null };
}

export async function setPause(paused: boolean, reason: string | null = null) {
  const value: Pause = { paused, reason: paused ? reason : null, at: new Date().toISOString() };
  const { error } = await db().from("app_state").upsert({ key: "pause", value, updated_at: value.at });
  if (error) throw new Error(`Could not ${paused ? "pause" : "resume"} sending: ${error.message}`);
  return value;
}

export type JobState = { startedAt?: string; finishedAt?: string; ok?: boolean; detail?: string };

/** Takes a job if nobody else is on it. The lock runs out by itself, so a crash can't block the job for good. */
export async function claimJob(name: string, lockMs: number): Promise<boolean> {
  const key = `job:${name}`, now = new Date();
  const lock = { locked_until: new Date(now.getTime() + lockMs).toISOString(), updated_at: now.toISOString() };
  const { data: free } = await db().from("app_state").update(lock).eq("key", key).lt("locked_until", now.toISOString()).select("key");
  if (free?.length) return true;
  const { error } = await db().from("app_state").insert({ key, value: {}, ...lock });
  return !error; // the row exists and is locked: someone else has it
}

export async function finishJob(name: string, value: JobState) {
  await db().from("app_state").update({ value, locked_until: new Date(0).toISOString(), updated_at: new Date().toISOString() }).eq("key", `job:${name}`);
}

export async function jobStates(): Promise<Record<string, JobState>> {
  const { data } = await db().from("app_state").select("key,value").like("key", "job:%");
  return Object.fromEntries((data || []).map((r) => [String(r.key).slice(4), (r.value || {}) as JobState]));
}
