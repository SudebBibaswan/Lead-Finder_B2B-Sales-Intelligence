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
  if (["flagged", "needs_triage", "in_review"].includes(status)) return "hold";
  if (["drafting", "finding_contact", "researching"].includes(status)) return "accent";
  if (["blocked", "failed"].includes(status)) return "stop";
  return "plain";
}

export function Pill({ tone = "plain", children, className }: { tone?: keyof typeof TONE | string; children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full px-2 text-[12px] font-medium whitespace-nowrap", TONE[tone] || TONE.plain, className)}>
      <span className={cx("size-1.5 rounded-full", DOT[tone] || DOT.plain)} aria-hidden />
      {children}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  return <Pill tone={statusTone(status)}>{STATUS_LABEL[status] || status}</Pill>;
}

/** The pipeline's own verdict (tier) decides the word, so it follows the thresholds in Settings. The score is only a fallback. */
export function fit(score: number | null, tier?: string | null) {
  if (score == null) return { label: "Not scored", tone: "plain", bar: "bg-faint" };
  const t = tier || (score >= 70 ? "qualify" : score >= 40 ? "review" : "drop");
  if (t === "qualify") return { label: "Strong fit", tone: "go", bar: "bg-go" };
  if (t === "review") return { label: "Possible fit", tone: "hold", bar: "bg-hold" };
  return { label: "Weak fit", tone: "stop", bar: "bg-stop" };
}

/** Six segments, one per rubric signal, widths proportional to each signal's max points. */
export function ScoreBar({ signals, score, tier, compact, bare }: { signals: SignalScore[]; score: number | null; tier?: string | null; compact?: boolean; bare?: boolean }) {
  if (score == null) return <span className="text-[13px] text-faint">Not scored</span>;
  const { bar, label } = fit(score, tier);
  return (
    <div className="flex items-center gap-2.5">
      {!bare && <span className="tabular w-7 text-right text-[15px] font-semibold text-ink">{score}</span>}
      <div className={cx("flex gap-[2px]", compact ? "w-24" : "w-44")} role="img" aria-label={`Score ${score} of 100, ${label.toLowerCase()}`}>
        {(signals.length ? signals : [{ key: "x", max: 100, points: score, label: "Score", reason: "" } as SignalScore]).map((s) => (
          <div key={s.key} className="h-2 overflow-hidden rounded-[2px] bg-sunken" style={{ flexGrow: s.max, flexBasis: 0 }} title={`${s.label}: ${s.points}/${s.max}`}>
            <div className={cx("h-full", bar)} style={{ width: `${(s.points / s.max) * 100}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Points taken off after the signals are added up. The pipeline takes 10 when no page confirms the funding stage. */
export function deduction(signals: SignalScore[] | null, score: number | null, flags?: string[] | null) {
  if (score == null || !signals?.length) return null;
  const points = score - signals.reduce((t, s) => t + s.points, 0);
  if (!points) return null;
  return { points, text: `${points < 0 ? "−" : "+"}${Math.abs(points)}`, why: flags?.some((x) => x.startsWith("Stage not confirmed")) ? "Stage not confirmed" : "Adjustment" };
}

/** Each signal with its points, the reason, and the words on the page that back it up. */
export function SignalList({ signals, score, flags, dense }: { signals: SignalScore[]; score: number | null; flags?: string[] | null; dense?: boolean }) {
  const off = deduction(signals, score, flags);
  const row = cx("flex items-center justify-between border-t border-line", dense ? "py-2.5" : "px-4 py-3 md:px-5");
  return (
    <ul>
      {signals.map((s) => (
        <li key={s.key} className={cx("border-t border-line first:border-0", dense ? "py-2.5" : "px-4 py-3.5 md:px-5")}>
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1 font-medium">{s.label}</span>
            <span className="h-2 w-16 shrink-0 overflow-hidden rounded-[2px] bg-sunken" aria-hidden><span className={cx("block h-full", s.points ? "bg-accent" : "")} style={{ width: `${(s.points / s.max) * 100}%` }} /></span>
            <span className="tabular w-12 shrink-0 text-right text-[13px] text-muted"><b className="font-semibold text-ink">{s.points}</b>/{s.max}</span>
          </div>
          <p className="mt-0.5 max-w-[68ch] text-[13px] text-muted">{s.reason}</p>
          {s.points > 0 && s.quote && <div className="mt-1.5"><Quote text={s.quote} url={s.url} /></div>}
        </li>
      ))}
      {off && <li className={row}><span className="font-medium">{off.why}</span><span className="tabular text-[13px] font-semibold text-stop">{off.text}</span></li>}
      {score != null && <li className={row}><span className="font-semibold">Total</span><span className="tabular text-[13px] text-muted"><b className="text-[15px] font-semibold text-ink">{score}</b>/{signals.reduce((t, s) => t + s.max, 0)}</span></li>}
    </ul>
  );
}

export function Quote({ text, url }: { text?: string | null; url?: string | null }) {
  if (!text) return null;
  return (
    <span className="text-[13px] leading-relaxed text-ink [overflow-wrap:anywhere]">
      <span className="mark">“{text}”</span>
      {url && <SourceLink url={url} className="ml-1.5" />}
    </span>
  );
}

export function SourceLink({ url, className, children }: { url: string; className?: string; children?: React.ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className={cx("text-[12.5px] text-accent underline decoration-line-strong underline-offset-2 [overflow-wrap:anywhere] hover:decoration-accent", className)}>
      {children || hostPath(url)}
    </a>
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

export function PageHeader({ title, sub, actions }: { title: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 flex-[1_1_360px]">
        <h1 className="text-[24px] leading-8 font-semibold tracking-[-0.015em] text-ink">{title}</h1>
        {sub && <div className="mt-1 max-w-[68ch] text-[14px] leading-relaxed text-muted">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Panel({ title, children, className, aside, id }: { title?: string; children: React.ReactNode; className?: string; aside?: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={cx("min-w-0 overflow-hidden rounded-[12px] border border-line bg-surface shadow-[var(--shadow-card)]", className)}>
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pt-4 pb-3 md:px-5">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          {aside && <div className="text-[13px]">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Notice({ tone, children, className, role }: { tone: "go" | "hold" | "stop" | "plain"; children: React.ReactNode; className?: string; role?: string }) {
  const t = { go: "border-go/25 bg-go-soft text-go", hold: "border-hold/25 bg-hold-soft text-hold", stop: "border-stop/25 bg-stop-soft text-stop", plain: "border-line bg-surface text-muted" }[tone];
  return <div role={role} className={cx("mb-5 rounded-[10px] border px-4 py-3 text-[14px] [overflow-wrap:anywhere]", t, className)}>{children}</div>;
}

export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="text-[15px] font-medium text-ink">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-[50ch] text-[14px] text-muted">{children}</div>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="font-medium text-accent underline-offset-2 hover:underline">{children}</Link>;
}

const LINK = "inline-flex h-9 items-center justify-center gap-1.5 rounded-[8px] px-3.5 text-[14px] font-medium whitespace-nowrap transition-colors duration-150 max-md:h-11";
export function LinkButton({ href, children, primary, external }: { href: string; children: React.ReactNode; primary?: boolean; external?: boolean }) {
  const cls = cx(LINK, primary ? "bg-accent text-on-accent hover:bg-accent-hover" : "border border-line-strong bg-surface text-ink hover:bg-sunken");
  return external ? <a href={href} className={cls}>{children}</a> : <Link href={href} className={cls}>{children}</Link>;
}

export function Breadcrumb({ href, parent, here }: { href: string; parent: string; here: string }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-2 text-[13px] text-muted">
      <Link href={href} className="inline-block py-1 underline-offset-2 hover:text-ink hover:underline">{parent}</Link> <span aria-hidden>/</span> <span aria-current="page">{here}</span>
    </nav>
  );
}

export function stateTone(s: AgentState) {
  if (s.taken_over) return { tone: "accent", label: "You're handling it" };
  if (s.escalated) return { tone: "stop", label: "Needs you" };
  if (s.meeting_status === "confirmed") return { tone: "go", label: "Meeting booked" };
  if (s.meeting_status === "pending_confirmation") return { tone: "accent", label: "Times proposed" };
  if (s.reply_status === "not_interested" || s.reply_status === "unsubscribe") return { tone: "plain", label: "Closed" };
  if (s.reply_status === "no_reply") return { tone: "plain", label: "Waiting for reply" };
  const words = s.reply_status.replace(/_/g, " ");
  return { tone: "hold", label: words[0].toUpperCase() + words.slice(1) };
}
