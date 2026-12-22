import { format } from "date-fns";
import { db } from "@/lib/db";
import { disagreement } from "@/lib/metrics";
import { PageHeader, Panel, Pill, Empty } from "@/components/ui";

function Trend({ weekly, alertAt }: { weekly: { week: string; score: number; n: number }[]; alertAt: number }) {
  const w = 640, h = 180, pad = 28;
  const bw = Math.min(48, (w - pad * 2) / Math.max(1, weekly.length) - 8);
  const y = (v: number) => h - pad - (v / 100) * (h - pad * 2);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-auto w-full" role="img" aria-label="Weekly disagreement score">
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line x1={pad} x2={w - 8} y1={y(v)} y2={y(v)} stroke="#dde2ea" />
          <text x={pad - 6} y={y(v) + 4} textAnchor="end" fontSize="10" fill="#8a93a3">{v}</text>
        </g>
      ))}
      <line x1={pad} x2={w - 8} y1={y(alertAt)} y2={y(alertAt)} stroke="#a63d40" strokeDasharray="4 3" />
      <text x={w - 10} y={y(alertAt) - 4} textAnchor="end" fontSize="10" fill="#a63d40">alert at {alertAt}</text>
      {weekly.map((d, i) => {
        const x = pad + 8 + i * (bw + 8);
        return (
          <g key={d.week}>
            <rect x={x} y={y(d.score)} width={bw} height={Math.max(1, y(0) - y(d.score))} rx="2" fill={d.score > alertAt ? "#a63d40" : "#0f5e5c"}>
              <title>{`${d.week}: ${d.score} (${d.n} drafts)`}</title>
            </rect>
            <text x={x + bw / 2} y={h - 10} textAnchor="middle" fontSize="10" fill="#5b6577">{d.week}</text>
          </g>
        );
      })}
    </svg>
  );
}

export default async function Learning() {
  const d = await disagreement();
  const { data: corr } = await db().from("corrections").select("id,action,produced,sent,why,funding_stage,segment,created_at").neq("action", "approved").order("created_at", { ascending: false }).limit(30);
  const ready = d.n >= d.minN;

  return (
    <>
      <PageHeader
        title="Learning"
        sub="How far the drafts are from what you actually send. Untouched = 0, edited = share of words changed, rejected = 100. It should fall as the system learns your judgement."
      />
      <div className="mb-5 grid grid-cols-3 overflow-hidden rounded-[10px] border border-line bg-surface shadow-[var(--shadow-card)]">
        {[
          ["Disagreement score", ready ? d.overall : "—"],
          ["Drafts edited", ready ? `${d.editRate}%` : "—"],
          ["Drafts rejected", ready ? `${d.rejectRate}%` : "—"],
        ].map(([k, v]) => (
          <div key={k as string} className="border-line px-4 py-4 [&:not(:last-child)]:border-r">
            <div className="tabular text-[28px] leading-none font-semibold">{v}</div>
            <div className="mt-1.5 text-[12px] text-muted">{k}</div>
          </div>
        ))}
      </div>

      {!ready && (
        <div className="mb-5 rounded-[10px] border border-line bg-surface px-4 py-3 text-[13px] text-muted">
          {d.n} of {d.minN} reviews so far. Scores show once there are enough to mean something. A falling score doesn&apos;t mean you can stop reviewing: keep sampling, because your reviews are the only source of corrections.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="By week">
          <div className="px-4 py-3">{d.weekly.length ? <Trend weekly={d.weekly} alertAt={d.alertAt} /> : <Empty title="No reviews yet" />}</div>
        </Panel>
        <Panel title="By kind of case">
          {d.segments.length ? (
            <table className="w-full text-[13px]">
              <tbody>
                {d.segments.map((s) => (
                  <tr key={s.segment} className="border-t border-line">
                    <td className="px-4 py-2.5">{s.segment}</td>
                    <td className="tabular px-4 py-2.5 text-right text-muted">{s.n} drafts</td>
                    <td className={`tabular px-4 py-2.5 text-right font-semibold ${s.n >= d.minN && s.score > d.alertAt ? "text-stop" : ""}`}>{s.n >= d.minN ? s.score : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No segments yet" />}
        </Panel>
      </div>

      <Panel title="Recent corrections" className="mt-5" aside={<span className="text-[12px] text-faint">The five most similar are fed into each new draft</span>}>
        {corr?.length ? corr.map((c) => (
          <details key={c.id} className="group border-t border-line">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-paper">
              <Pill tone={c.action === "rejected" ? "stop" : "hold"}>{c.action}</Pill>
              <span className="min-w-0 flex-1 truncate text-[13px]">{c.why || "No reason given"}</span>
              <span className="text-[12px] text-faint">{c.funding_stage || ""} · {format(new Date(c.created_at), "d MMM")}</span>
            </summary>
            <div className="grid gap-4 px-4 pb-4 md:grid-cols-2">
              <div>
                <div className="mb-1 text-[12px] text-muted">System wrote</div>
                <p className="letter rounded bg-paper p-3 text-[14px] whitespace-pre-wrap">{c.produced}</p>
              </div>
              <div>
                <div className="mb-1 text-[12px] text-muted">{c.sent ? "You sent" : "You rejected it"}</div>
                <p className="letter rounded bg-paper p-3 text-[14px] whitespace-pre-wrap">{c.sent || "—"}</p>
              </div>
            </div>
          </details>
        )) : <Empty title="No corrections yet">Edit or reject a draft in Review and it appears here.</Empty>}
      </Panel>
    </>
  );
}
