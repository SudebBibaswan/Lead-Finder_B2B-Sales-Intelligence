/** Turns what is known about a company into dated facts, and works out what changed. Pure, so it can be tested. */
import type { Evidence } from "../types";

export type Finding = { field: string; value: string; quote: string | null; url: string | null };
export const FIELD_LABEL: Record<string, string> = {
  funding: "Funding", certification: "Certification", b2b_saas: "B2B SaaS", stage: "Stage signal", headcount: "Headcount", hiring: "Security hiring", opener: "News", hq: "Based in", score: "Score",
};
/** Fields that can hold several values at once. The others have one, so a new value replaces the old. */
const MANY = new Set(["hiring", "opener"]);

export function factsOf(ev: Evidence, score?: number | null): Finding[] {
  const out: Finding[] = [];
  const add = (field: string, value: unknown, quote?: string | null, url?: string | null) => {
    if (value === null || value === undefined || value === "") return;
    out.push({ field, value: String(value).slice(0, 500), quote: quote || null, url: url || null });
  };
  const f = ev.funding;
  if (f) add("funding", [f.stage, f.amount, f.date].filter(Boolean).join(", "), f.quote, f.url);
  const cert = ev.already_certified;
  if (cert && typeof cert.value === "boolean") add("certification", cert.value ? (cert.certs || []).join(", ") || "Certified" : "None named on their site", cert.quote, cert.url);
  if (typeof ev.is_b2b_saas?.value === "boolean") add("b2b_saas", ev.is_b2b_saas.value ? "Yes" : "No", ev.is_b2b_saas.quote, ev.is_b2b_saas.url);
  add("stage", ev.stage_signal?.value, ev.stage_signal?.quote, ev.stage_signal?.url);
  add("headcount", ev.headcount?.value, ev.headcount?.quote, ev.headcount?.url);
  add("hq", ev.hq?.value, ev.hq?.quote, ev.hq?.url);
  for (const r of ev.hiring?.roles || []) add("hiring", r.title, null, r.url);
  for (const h of ev.hooks || []) add("opener", h.fact, h.quote, h.url);
  add("score", score);
  return Array.from(new Map(out.map((x) => [`${x.field}|${x.value.toLowerCase()}`, x])).values());
}

/** What to add, what is unchanged, and what no longer holds. A field that wasn't looked at keeps its last value. */
export function planChanges(current: { id: string; field: string; value: string }[], next: Finding[]) {
  const key = (x: { field: string; value: string }) => `${x.field}|${x.value.toLowerCase()}`;
  const had = new Map(current.map((c) => [key(c), c.id]));
  const now = new Set(next.map(key));
  const fields = new Set(next.map((n) => n.field));
  return {
    added: next.filter((n) => !had.has(key(n))),
    same: current.filter((c) => now.has(key(c))).map((c) => c.id),
    gone: current.filter((c) => !now.has(key(c)) && fields.has(c.field) && (!MANY.has(c.field) || c.field === "hiring")).map((c) => c.id),
  };
}
