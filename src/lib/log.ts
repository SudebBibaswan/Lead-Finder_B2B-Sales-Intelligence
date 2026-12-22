import "server-only";
import { db } from "./db";

type LogCtx = { companyId?: string | null; threadId?: string | null };

/** Wraps an external call: times it, logs it to tool_calls, rethrows on error. */
export async function logged<T>(
  tool: string,
  input: unknown,
  fn: () => Promise<T>,
  ctx: LogCtx = {},
  cost: (out: T) => number = () => 1,
  attempt = 1,
): Promise<T> {
  const t0 = Date.now();
  try {
    const out = await fn();
    await db().from("tool_calls").insert({
      tool, status: "ok", attempt, input: trim(input), output: trim(out),
      cost_units: cost(out), duration_ms: Date.now() - t0,
      company_id: ctx.companyId ?? null, thread_id: ctx.threadId ?? null,
    });
    return out;
  } catch (e) {
    await db().from("tool_calls").insert({
      tool, status: "error", attempt, input: trim(input), error: String((e as Error)?.message || e),
      duration_ms: Date.now() - t0, company_id: ctx.companyId ?? null, thread_id: ctx.threadId ?? null,
    });
    throw e;
  }
}

function trim(v: unknown): unknown {
  try {
    const s = JSON.stringify(v);
    if (!s) return null;
    if (s.length <= 4000) return JSON.parse(s);
    return { truncated: true, preview: s.slice(0, 4000) };
  } catch {
    return null;
  }
}

export class PermanentError extends Error {}
export class TransientError extends Error {}

/** Classify an HTTP failure for the retry table. */
export function httpError(service: string, status: number, body: string) {
  const msg = `${service} ${status}: ${body.slice(0, 300)}`;
  if (status === 429 || status >= 500) return new TransientError(msg);
  return new PermanentError(msg);
}

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, max = 3): Promise<T> {
  let last: unknown;
  for (let a = 1; a <= max; a++) {
    try {
      return await fn(a);
    } catch (e) {
      last = e;
      if (e instanceof PermanentError) throw e;
      await new Promise((r) => setTimeout(r, 400 * a * a));
    }
  }
  throw last;
}
