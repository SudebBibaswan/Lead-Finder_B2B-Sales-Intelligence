"use client";
import { useState } from "react";
import clsx from "clsx";
import { Panel } from "@/components/ui";
import type { DayCount } from "@/lib/series";

const H = 160;
const date = (day: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${day}T12:00:00Z`));
const SERIES = [["sent", "Emails sent", "var(--color-series-1)"], ["replies", "Replies", "var(--color-series-2)"]] as const;

/** Whole numbers only: a tick of 0.5 emails means nothing. */
function ticks(max: number) {
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => max / s <= 4) || Math.ceil(max / 4);
  const top = Math.max(step, Math.ceil(max / step) * step);
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

export function ActivityChart({ days, weeks }: { days: DayCount[]; weeks: DayCount[] }) {
  const [by, setBy] = useState<"day" | "week">("day");
  const [at, setAt] = useState<number | null>(null);
  const data = by === "day" ? days : weeks;
  const yt = ticks(Math.max(1, ...data.map((d) => Math.max(d.sent, d.replies))));
  const top = yt[yt.length - 1];
  const sum = (k: "sent" | "replies") => data.reduce((a, d) => a + d[k], 0);
  const label = (d: DayCount) => (by === "day" ? date(d.day, { weekday: "short", day: "numeric", month: "short" }) : `Week from ${date(d.day, { day: "numeric", month: "short" })}`);
  const every = by === "day" ? 7 : 3;
  const hover = at != null ? data[at] : null;
  return (
    <Panel title="Emails and replies over time" className="mt-5" aside={
      <div role="group" aria-label="Group by" className="inline-flex gap-0.5 rounded-[8px] bg-sunken p-0.5">
        {([["day", "Last 30 days"], ["week", "Last 12 weeks"]] as const).map(([k, l]) => <button key={k} aria-pressed={by === k} onClick={() => { setBy(k); setAt(null); }} className={clsx("h-7 rounded-[6px] px-2.5 max-md:h-9", by === k ? "bg-surface font-medium text-ink shadow-[var(--shadow-card)]" : "text-muted hover:text-ink")}>{l}</button>)}
      </div>}>
      <div className="px-4 pb-4 md:px-5">
        <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
          {SERIES.map(([k, l, c]) => <li key={k} className="flex items-center gap-1.5"><span className="size-2.5 rounded-[2px]" style={{ background: c }} aria-hidden />{l} <b className="tabular font-semibold text-ink">{sum(k)}</b></li>)}
        </ul>
        {/* Arrow keys move through the days, so the numbers can be read without a mouse. */}
        <div className="relative pl-7 focus-visible:outline-offset-4" role="img" tabIndex={0} aria-label={hover ? `${label(hover)}: ${hover.sent} sent, ${hover.replies} replies` : `${sum("sent")} emails sent and ${sum("replies")} replies. Use the arrow keys to read each ${by}, or open the table below.`}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") { e.preventDefault(); setAt((x) => Math.min(data.length - 1, (x ?? -1) + 1)); }
            if (e.key === "ArrowLeft") { e.preventDefault(); setAt((x) => Math.max(0, (x ?? data.length) - 1)); }
            if (e.key === "Escape") setAt(null);
          }} onBlur={() => setAt(null)} onMouseLeave={() => setAt(null)}>
          <div className="relative" style={{ height: H }}>
            {yt.map((t) => <div key={t} className="absolute inset-x-0 border-t border-line" style={{ bottom: (t / top) * H }}><span className="tabular absolute -left-7 w-5 -translate-y-1/2 text-right text-[12px] text-muted">{t}</span></div>)}
            <div className="absolute inset-0 flex">
              {data.map((d, i) => (
                <div key={d.day} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)} className={clsx("flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] px-px", at === i && "bg-sunken/70")}>
                  {SERIES.map(([k, , c]) => <span key={k} className="w-full max-w-[20px] rounded-t-[4px]" style={{ height: (d[k] / top) * H, background: c }} />)}
                </div>
              ))}
            </div>
            {hover && at != null && (
              <div className="pointer-events-none absolute top-0 z-10 rounded-[8px] border border-line bg-surface px-3 py-2 text-[13px] whitespace-nowrap shadow-[var(--shadow-pop)]" style={at < data.length / 2 ? { left: `calc(${((at + 1) / data.length) * 100}% + 6px)` } : { right: `calc(${(1 - at / data.length) * 100}% + 6px)` }}>
                <p className="font-medium text-ink">{label(hover)}</p>
                {SERIES.map(([k, l, c]) => <p key={k} className="flex items-center gap-1.5 text-muted"><span className="size-2 rounded-[2px]" style={{ background: c }} aria-hidden />{l} <b className="tabular ml-auto pl-3 font-semibold text-ink">{hover[k]}</b></p>)}
              </div>
            )}
          </div>
          <div className="mt-1.5 flex text-[12px] text-muted" aria-hidden>
            {data.map((d, i) => <span key={d.day} className="relative h-4 min-w-0 flex-1">{(data.length - 1 - i) % every === 0 && <span className={clsx("absolute whitespace-nowrap", i === data.length - 1 ? "right-0" : i === 0 ? "left-0" : "left-1/2 -translate-x-1/2")}>{date(d.day, { day: "numeric", month: "short" })}</span>}</span>)}
          </div>
        </div>
        <details className="mt-3 text-[13px]">
          <summary className="w-fit text-muted hover:text-ink">Show as a table</summary>
          <div className="mt-2 max-h-64 overflow-y-auto" tabIndex={0} role="region" aria-label="Emails and replies as a table">
            <table className="w-full max-w-[420px]">
              <thead><tr><th className="th py-1">{by === "day" ? "Day" : "Week"}</th><th className="th py-1 !text-right">Sent</th><th className="th py-1 !text-right">Replies</th></tr></thead>
              <tbody>{[...data].reverse().map((d) => <tr key={d.day} className="border-t border-line"><td className="py-1">{label(d)}</td><td className="tabular py-1 text-right">{d.sent}</td><td className="tabular py-1 text-right">{d.replies}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      </div>
    </Panel>
  );
}
