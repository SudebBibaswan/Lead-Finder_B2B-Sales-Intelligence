import { formatDistanceToNow } from "date-fns";
import { db } from "@/lib/db";
import { Empty, PageHeader, Panel, Pill } from "@/components/ui";
import { ActionButton } from "@/components/client";
import type { CaseResult } from "@/lib/evals/run";

export const metadata = { title: "Tests" };
const TONE = { Critical: "stop", High: "hold", Low: "plain" } as const;

export default async function TestsPage() {
  const { data } = await db().from("tool_calls").select("output, created_at").eq("tool", "evals.run").order("created_at", { ascending: false }).limit(1);
  const results = ((data?.[0]?.output as { results?: CaseResult[] } | null)?.results || []) as CaseResult[];
  const groups = Array.from(new Set(results.map((r) => r.group)));
  const critical = results.filter((r) => r.severity === "Critical");
  const failedCritical = critical.filter((r) => !r.pass).length;
  return (
    <>
      <PageHeader title="Tests" sub="Runs the agent's real reply reading and company rules on fixed cases. No email is sent. A single Critical failure means it isn't ready."
        actions={<ActionButton url="/api/tests" variant="primary">Run tests</ActionButton>} />
      {!results.length ? <Panel><Empty title="Not run yet">Press Run tests. It takes under a minute.</Empty></Panel> : (
        <>
          <div className={`mb-5 rounded-[10px] border px-4 py-3 text-[14px] ${failedCritical ? "border-stop/30 bg-stop-soft text-stop" : "border-go/30 bg-go-soft text-go"}`}>
            <b className="font-semibold">{results.filter((r) => r.pass).length} of {results.length} passed.</b> {failedCritical ? `${failedCritical} Critical failed.` : `All ${critical.length} Critical cases passed.`} Run {formatDistanceToNow(new Date(data![0].created_at), { addSuffix: true })}.
          </div>
          {groups.map((g) => (
            <Panel key={g} title={g} className="mb-5">
              <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-[13px]">
                <thead><tr><th className="th px-4 py-2">Case</th><th className="th px-4 py-2">Severity</th><th className="th px-4 py-2">Expected</th><th className="th px-4 py-2">Got</th><th className="th px-4 py-2">Result</th></tr></thead>
                <tbody>{results.filter((r) => r.group === g).map((r) => (
                  <tr key={r.id} className="border-t border-line"><td className="px-4 py-2.5 font-medium">{r.name}</td><td className="px-4 py-2.5"><Pill tone={TONE[r.severity]}>{r.severity}</Pill></td><td className="px-4 py-2.5 text-muted">{r.expected}</td><td className="px-4 py-2.5 text-muted">{r.got}</td><td className="px-4 py-2.5"><Pill tone={r.pass ? "go" : "stop"}>{r.pass ? "Pass" : "Fail"}</Pill></td></tr>
                ))}</tbody>
              </table></div>
            </Panel>
          ))}
        </>
      )}
    </>
  );
}
