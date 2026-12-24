import { formatDistanceToNow } from "date-fns";
import { db } from "@/lib/db";
import { Empty, Notice, PageHeader, Panel, Pill } from "@/components/ui";
import { ActionButton } from "@/components/client";
import type { CaseResult } from "@/lib/evals/run";

export const metadata = { title: "Tests" };

export default async function TestsPage() {
  const { data } = await db().from("tool_calls").select("output, created_at").eq("tool", "evals.run").order("created_at", { ascending: false }).limit(1);
  const results = ((data?.[0]?.output as { results?: CaseResult[] } | null)?.results || []) as CaseResult[];
  const groups = Array.from(new Set(results.map((r) => r.group)));
  const critical = results.filter((r) => r.severity === "Critical");
  const failedCritical = critical.filter((r) => !r.pass).length;
  return (
    <>
      <PageHeader title="Tests" sub="Runs the agent's real reply reading and company rules on fixed cases. No email is sent. A single Critical failure means it isn't ready."
        actions={<ActionButton url="/api/tests" variant="primary" done="Tests finished">Run tests</ActionButton>} />
      {!results.length ? <Panel><Empty title="Not run yet">Press Run tests. It takes under a minute.</Empty></Panel> : (
        <>
          <Notice tone={failedCritical ? "stop" : results.every((r) => r.pass) ? "go" : "hold"}>
            <b className="font-semibold">{results.filter((r) => r.pass).length} of {results.length} passed.</b> {failedCritical ? `${failedCritical} Critical failed, so it isn't ready.` : `All ${critical.length} Critical cases passed.`} Run {formatDistanceToNow(new Date(data![0].created_at), { addSuffix: true })}.
          </Notice>
          {groups.map((g) => (
            <Panel key={g} title={g} className="mb-5">
              <ul>{results.filter((r) => r.group === g).sort((a, b) => Number(a.pass) - Number(b.pass)).map((r) => (
                <li key={r.id} className={`grid gap-x-4 gap-y-1 border-t border-line px-4 py-3 md:grid-cols-[72px_minmax(0,1.1fr)_90px_minmax(0,1.6fr)] md:px-5 ${r.pass ? "" : "bg-stop-soft"}`}>
                  <span><Pill tone={r.pass ? "go" : "stop"}>{r.pass ? "Pass" : "Fail"}</Pill></span>
                  <span className="font-medium">{r.name}</span>
                  <span className={`text-[13px] md:pt-px ${r.severity === "Critical" ? "font-medium text-ink" : "text-muted"}`}>{r.severity}</span>
                  <span className="text-[13px] text-muted [overflow-wrap:anywhere] md:pt-px">Expected {r.expected}. Got {r.got}.</span>
                </li>
              ))}</ul>
            </Panel>
          ))}
        </>
      )}
    </>
  );
}
