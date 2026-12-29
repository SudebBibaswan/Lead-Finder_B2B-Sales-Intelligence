import "server-only";
import { db } from "../db";
import type { Evidence } from "../types";
import { factsOf, planChanges, type Finding } from "./facts";

/** Adds what was just learned to the company's dated history. Old values stay, marked as no longer current. */
export async function recordFindings(companyId: string, ev: Evidence, score?: number | null) {
  const { data, error } = await db().from("findings").select("id,field,value").eq("company_id", companyId).eq("is_current", true);
  if (error) { console.error("findings not saved", error.message); return { added: 0 }; }
  const plan = planChanges((data || []) as (Finding & { id: string })[], factsOf(ev, score));
  const now = new Date().toISOString();
  if (plan.same.length) await db().from("findings").update({ last_seen_at: now }).in("id", plan.same);
  if (plan.gone.length) await db().from("findings").update({ is_current: false }).in("id", plan.gone);
  if (plan.added.length) await db().from("findings").insert(plan.added.map((f) => ({ ...f, company_id: companyId, first_seen_at: now, last_seen_at: now })));
  return { added: plan.added.length };
}
