import { handler } from "@/lib/api";
import { db } from "@/lib/db";
import { runEvals } from "@/lib/evals/run";
export const maxDuration = 300;
export const POST = handler(async () => {
  const results = await runEvals();
  const { error } = await db().from("tool_calls").insert({ tool: "evals.run", status: "ok", output: { results }, cost_units: 0 });
  if (error) throw new Error(error.message);
  return { passed: results.filter((r) => r.pass).length, total: results.length };
});
