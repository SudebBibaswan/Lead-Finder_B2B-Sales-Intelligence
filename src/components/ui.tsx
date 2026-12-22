import clsx from "clsx";
import Link from "next/link";
import { STATUS_LABEL, type SignalScore, type AgentState } from "@/lib/types";

export function cx(...a: Parameters<typeof clsx>) {
  return clsx(...a);
}

const TONE: Record<string, string> = {
  go: "bg-go-soft text-go",
  hold: "bg-hold-soft text-hold",
  stop: "bg-stop-soft text-stop",
  accent: "bg-accent-soft text-accent",
  plain: "bg-sunken text-muted",
};
const DOT: Record<string, string> = { go: "bg-go", hold: "bg-hold", stop: "bg-stop", accent: "bg-accent", plain: "bg-faint" };

export function statusTone(status: string) {
  if (["scored", "contact_found", "sent", "replied", "meeting", "approved"].includes(status)) return "go";
  if (["flagged", "needs_triage", "in_review", "drafting", "finding_contact", "researching"].includes(status)) return "hold";
  if (["dropped", "blocked", "failed", "rejected"].includes(status)) return "stop";
  return "plain";
}

export function Pill({ tone = "plain", children, className }: { tone?: keyof typeof TONE | string; children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-[12px] font-medium whitespace-nowrap", TONE[tone] || TONE.plain, className)}>
      <span className={cx("size-1.5 rounded-full", DOT[tone] || DOT.plain)} aria-hidden />
      {children}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  return <Pill tone={statusTone(status)}>{STATUS_LABEL[status] || status}</Pill>;
}

/** Six segments, one per rubric signal, widths proportional to each signal's max points. */
export function ScoreBar({ signals, score, compact }: { signals: SignalScore[]; score: number | null; compact?: boolean }) {
  if (score == null) return <span className="text-faint">—</span>;
  const tone = score >= 70 ? "bg-go" : score >= 40 ? "bg-hold" : "bg-stop";
  return (
    <div className="flex items-center gap-2">
      <span className="tabular w-7 text-right text-[13px] font-semibold text-ink">{score}</span>
      <div className={cx("flex gap-[2px]", compact ? "w-24" : "w-40")} aria-label={`Score ${score} of 100`}>
        {(signals.length ? signals : [{ key: "x", max: 100, points: score, label: "", reason: "" } as SignalScore]).map((s) => (
          <div key={s.key} className="h-1.5 overflow-hidden rounded-full bg-sunken" style={{ flexGrow: s.max }} title={`${s.label}: ${s.points}/${s.max}`}>
            <div className={cx("h-full", tone)} style={{ width: `${(s.points / s.max) * 100}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function Quote({ text, url }: { text?: string | null; url?: string | null }) {
  if (!text) return null;
  return (
    <span className="text-[13px] leading-relaxed text-ink">
      <span className="mark">“{text}”</span>
      {url && (
        <a href={url} target="_blank" rel="noreferrer" className="ml-1.5 text-[12px] text-faint underline decoration-line-strong underline-offset-2 hover:text-accent hover:decoration-accent">
          {hostPath(url)}
        </a>
      )}
    </span>
  );
}

export function hostPath(url: string) {
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, "") + (u.pathname === "/" ? "" : u.pathname)).slice(0, 48);
  } catch {
    return url.slice(0, 48);
  }
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[20px] leading-7 font-semibold tracking-[-0.015em] text-ink">{title}</h1>
        {sub && <p className="mt-1 max-w-[68ch] text-[13.5px] leading-relaxed text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Panel({ title, children, className, aside }: { title?: string; children: React.ReactNode; className?: string; aside?: React.ReactNode }) {
  return (
    <section className={cx("overflow-hidden rounded-[10px] border border-line bg-surface shadow-[var(--shadow-card)]", className)}>
      {title && (
        <div className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
          <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
          {aside && <div className="text-[12.5px]">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      <div className="mx-auto mb-3 grid size-9 place-items-center rounded-full bg-sunken text-faint" aria-hidden>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M2.5 8h11M8 2.5v11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
      </div>
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-[50ch] text-[13px] text-muted">{children}</div>}
    </div>
  );
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="text-accent underline-offset-2 hover:underline">{children}</Link>;
}

export function stateTone(s: AgentState) {
  if (s.taken_over) return { tone: "accent", label: "You're handling it" };
  if (s.escalated) return { tone: "stop", label: "Needs you" };
  if (s.meeting_status === "confirmed") return { tone: "go", label: "Meeting booked" };
  if (s.meeting_status === "pending_confirmation") return { tone: "accent", label: "Times proposed" };
  if (s.reply_status === "not_interested" || s.reply_status === "unsubscribe") return { tone: "plain", label: "Closed" };
  if (s.reply_status === "no_reply") return { tone: "plain", label: "Waiting for reply" };
  return { tone: "hold", label: s.reply_status.replace("_", " ") };
}

