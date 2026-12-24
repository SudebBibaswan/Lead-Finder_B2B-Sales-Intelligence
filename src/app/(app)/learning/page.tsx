import { format } from "date-fns";
import { ChevronRight } from "lucide-react";
import { db } from "@/lib/db";
import { disagreement } from "@/lib/metrics";
import { Empty, Notice, PageHeader, Panel, Pill, cx } from "@/components/ui";

const ROLE: Record<string, string> = { 1: "security lead", 2: "IT head", 3: "CTO or VP Engineering", 4: "founder" };

/** One series, one hue. Weeks over the alert line get the warning colour and say so in their label. */
function Trend({ weekly, alertAt }: { weekly: { week: string; score: number; n: number }[]; alertAt: number }) {
  const shown = weekly.slice(-12);
  return (
    <figure>
      <div className="relative ml-8 h-[200px] border-b border-line-strong">
        {[100, 50].map((v) => <div key={v} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${v}%` }}><span className="tabular absolute -left-8 -translate-y-1/2 text-[12px] text-muted">{v}</span></div>)}
        <span className="tabular absolute -bottom-2 -left-8 text-[12px] text-muted">0</span>
        <div className="absolute inset-x-0 z-10 border-t border-dashed border-stop" style={{ bottom: `${alertAt}%` }}><span className="absolute right-0 bottom-0.5 bg-surface pl-1 text-[12px] text-stop">Alert above {alertAt}</span></div>
        <ul className="absolute inset-0 flex items-end gap-2" aria-label="Weekly score">
          {shown.map((d, i) => (
            <li key={d.week} tabIndex={0} className="group relative flex h-full max-w-[56px] flex-1 flex-col items-center justify-end" aria-label={`Week of ${d.week}: ${d.score}${d.score > alertAt ? ", above the alert line" : ""}, ${d.n} drafts`}>
              {i === shown.length - 1 && <span className="tabular text-[13px] font-semibold" aria-hidden>{d.score}</span>}
              <span className={cx("shrink-0 w-full max-w-[28px] rounded-t-[4px]", d.score > alertAt ? "bg-stop" : "bg-accent")} style={{ height: `max(2px, ${d.score}%)` }} aria-hidden />
              <span className="pointer-events-none absolute bottom-full z-20 hidden rounded-[8px] bg-ink px-2.5 py-1.5 text-[13px] whitespace-nowrap text-paper group-hover:block group-focus:block" aria-hidden>Week of {d.week}: {d.score}, {d.n} drafts</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-1.5 ml-8 flex gap-2" aria-hidden>{shown.map((d) => <span key={d.week} className="max-w-[56px] flex-1 text-center text-[12px] text-muted">{d.week}</span>)}</div>
    </figure>
  );
}

export const metadata = { title: "Learning" };

export default async function Learning() {
  const d = await disagreement();
  const { data: corr } = await db().from("corrections").select("id,action,produced,sent,why,funding_stage,segment,created_at").neq("action", "approved").order("created_at", { ascending: false }).limit(30);
  const ready = d.n >= d.minN;

  return (
    <>
      <PageHeader
        title="Learning"
        sub="How far the agent's drafts are from what you actually send. 0 means sent as written, 100 means rejected. It should fall as the agent learns your judgement."
      />
      {!ready && (
        <Notice tone="plain">
          <b className="font-medium text-ink">{d.n} of {d.minN} reviews so far.</b> Scores show once there are enough to mean something. Keep reviewing even when the score falls: your reviews are the only source of corrections.
        </Notice>
      )}
      <dl className="mb-5 grid grid-cols-3 gap-px overflow-hidden rounded-[12px] border border-line bg-line">
        {[
          ["Change score", ready ? d.overall : "–"],
          ["Drafts edited", ready ? `${d.editRate}%` : "–"],
          ["Drafts rejected", ready ? `${d.rejectRate}%` : "–"],
        ].map(([k, v]) => (
          <div key={k as string} className="flex flex-col-reverse justify-end bg-surface px-4 py-4 md:px-5">
            <dt className="text-[13px] text-muted">{k}</dt>
            <dd className="text-[28px] leading-9 font-semibold">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="Score by week">
          <div className="px-4 pt-5 pb-5 md:px-5">{d.weekly.length ? <Trend weekly={d.weekly} alertAt={d.alertAt} /> : <Empty title="No reviews yet" />}</div>
        </Panel>
        <Panel title="Score by kind of company">
          {d.segments.length ? (
            <ul>
              {d.segments.map((x) => (
                <li key={x.segment} className="flex items-center gap-3 border-t border-line px-4 py-2.5 md:px-5">
                  <span className="min-w-0 flex-1">{x.segment.replace(/rung (.)/, (_, r) => ROLE[r] || "contact type unknown")}</span>
                  <span className="tabular text-[13px] text-muted">{x.n} draft{x.n === 1 ? "" : "s"}</span>
                  <span className={cx("tabular w-20 text-right", x.n >= d.minN ? "font-semibold" : "text-[13px] text-muted", x.n >= d.minN && x.score > d.alertAt && "text-stop")}>{x.n >= d.minN ? x.score : "Too few"}</span>
                </li>
              ))}
            </ul>
          ) : <Empty title="No reviews yet" />}
        </Panel>
      </div>

      <Panel title="Your recent corrections" className="mt-5" aside={<span className="text-muted">The most similar ones guide each new draft</span>}>
        {corr?.length ? corr.map((c) => (
          <details key={c.id} className="group border-t border-line">
            <summary className="flex list-none items-center gap-3 px-4 py-3 transition-colors duration-150 hover:bg-paper md:px-5 [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-4 shrink-0 text-faint transition-transform duration-150 group-open:rotate-90" aria-hidden />
              <Pill tone={c.action === "rejected" ? "stop" : "hold"}>{c.action === "rejected" ? "Rejected" : "Edited"}</Pill>
              <span className="min-w-0 flex-1 truncate group-open:whitespace-normal">{c.why || "No reason given"}</span>
              <span className="shrink-0 text-[13px] text-muted">{[c.funding_stage, format(new Date(c.created_at), "d MMM")].filter(Boolean).join(", ")}</span>
            </summary>
            <div className="grid gap-4 px-4 pt-1 pb-5 md:grid-cols-2 md:px-5">
              <div>
                <h3 className="mb-1.5 text-[13px] font-medium text-muted">The agent wrote</h3>
                <p className="letter rounded-[10px] bg-paper p-4 !text-[15px] whitespace-pre-wrap">{c.produced}</p>
              </div>
              <div>
                <h3 className="mb-1.5 text-[13px] font-medium text-muted">{c.sent ? "You sent" : "You rejected it"}</h3>
                {c.sent && <p className="letter rounded-[10px] bg-paper p-4 !text-[15px] whitespace-pre-wrap">{c.sent}</p>}
              </div>
            </div>
          </details>
        )) : <Empty title="No corrections yet">Edit or reject a draft in Review and it appears here.</Empty>}
      </Panel>
    </>
  );
}
