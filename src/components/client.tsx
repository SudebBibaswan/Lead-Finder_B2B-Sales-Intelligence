"use client";

import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Loader2, LayoutGrid, Building2, Inbox, MessagesSquare, LineChart, Settings, Play, Radio, ListChecks } from "lucide-react";
import clsx from "clsx";

export async function post<T = unknown>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json as T;
}

export function Button({
  children, onClick, variant = "secondary", disabled, type = "button", className, title,
}: {
  children: React.ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean; type?: "button" | "submit"; className?: string; title?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={clsx(
        "inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-accent text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(15,94,92,0.3)] hover:bg-accent-hover",
        variant === "secondary" && "border border-line-strong bg-surface text-ink shadow-[var(--shadow-card)] hover:border-faint/60 hover:bg-paper",
        variant === "danger" && "border border-stop/25 bg-surface text-stop hover:bg-stop-soft",
        variant === "ghost" && "text-muted hover:bg-sunken hover:text-ink",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Button that POSTs and refreshes the page. */
export function ActionButton({ url, body, children, variant, confirm, done }: { url: string; body?: unknown; children: React.ReactNode; variant?: "primary" | "secondary" | "danger" | "ghost"; confirm?: string; done?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [, start] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        variant={variant}
        disabled={busy}
        onClick={async () => {
          if (confirm && !window.confirm(confirm)) return;
          setBusy(true); setMsg(null);
          try {
            await post(url, body);
            if (done) setMsg(done);
            start(() => router.refresh());
          } catch (e) {
            setMsg((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy && <Loader2 className="size-3.5 animate-spin" />}
        {children}
      </Button>
      {msg && <span className="text-[12px] text-muted">{msg}</span>}
    </span>
  );
}

const NAV_GROUPS = [
  {
    label: "Work",
    items: [
      { href: "/", label: "Overview", icon: LayoutGrid },
      { href: "/live", label: "Live", icon: Radio },
      { href: "/review", label: "Review", icon: Inbox, countKey: "review", urgent: true },
      { href: "/conversations", label: "Conversations", icon: MessagesSquare, countKey: "attention", urgent: true },
      { href: "/companies", label: "Companies", icon: Building2 },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/learning", label: "Learning", icon: LineChart },
      { href: "/tests", label: "Tests", icon: ListChecks },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
] as const;

export function Nav({ counts, testMode, demoInbox }: { counts: Record<string, number>; testMode: boolean; demoInbox?: string | null }) {
  const path = usePathname();
  return (
    <nav className="flex gap-4 overflow-x-auto md:flex-col md:gap-5" aria-label="Main">
      {NAV_GROUPS.map((g) => (
        <div key={g.label} className="flex gap-0.5 md:flex-col">
          <div className="hidden px-2.5 pb-1 text-[11.5px] font-medium text-faint md:block">{g.label}</div>
          {g.items.map((n) => {
            const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
            const count = "countKey" in n ? counts[n.countKey] : 0;
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "flex h-[30px] shrink-0 items-center gap-2.5 rounded-[7px] px-2.5 text-[13px] transition-colors duration-100",
                  active ? "bg-surface font-medium text-ink shadow-[var(--shadow-card)] ring-1 ring-line" : "text-muted hover:bg-sunken hover:text-ink",
                )}
              >
                <n.icon className={clsx("size-[15px]", active ? "text-accent" : "text-faint")} strokeWidth={1.8} />
                <span className="flex-1">{n.label}</span>
                {count > 0 && (
                  <span className={clsx("tabular min-w-[20px] rounded-full px-1.5 text-center text-[11px] leading-[18px] font-semibold", "urgent" in n && n.urgent ? "bg-mark text-ink" : "bg-sunken text-muted")}>
                    {count}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
      <div className={clsx("hidden items-start gap-2 rounded-[8px] px-2.5 py-2 text-[12px] leading-snug md:flex", testMode ? "bg-hold-soft text-hold" : "bg-go-soft text-go")}>
        <span className={clsx("mt-[5px] size-1.5 shrink-0 rounded-full", testMode ? "bg-hold" : "bg-go")} aria-hidden />
        {demoInbox ? `Demo mode: every email goes to ${demoInbox}.` : testMode ? "Test mode: every email goes to your test inbox." : "Live: approved emails go to prospects."}
      </div>
    </nav>
  );
}

/** Find companies, then work through the queue in small steps until it's empty. */
export function RunControls({ queued }: { queued: number }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; line: string | null; error: string | null }>({ busy: false, line: null, error: null });

  async function processQueue() {
    let remaining = 1, total = 0, guard = 0;
    while (remaining > 0 && guard++ < 40) {
      const r = await post<{ processed: number; remaining: number; errors: string[] }>("/api/pipeline/tick");
      total += r.processed;
      remaining = r.remaining;
      setState((s) => ({ ...s, line: `Researched ${total} step${total === 1 ? "" : "s"} · ${remaining} left in queue${r.errors.length ? ` · ${r.errors.length} errors` : ""}` }));
      router.refresh();
      if (r.processed === 0) break;
    }
  }

  async function run(withDiscovery: boolean) {
    setState({ busy: true, line: withDiscovery ? "Searching funding news…" : "Working through the queue…", error: null });
    try {
      if (withDiscovery) {
        const d = await post<{ stats: { results: number; extracted: number; added: number; rubric1_fail: number; duplicates: number } }>("/api/pipeline/discover");
        setState((s) => ({ ...s, line: `Read ${d.stats.results} articles, found ${d.stats.extracted} funded companies, added ${d.stats.added} new (${d.stats.rubric1_fail} outside Series A–C or not B2B, ${d.stats.duplicates} already known).` }));
        router.refresh();
      }
      await processQueue();
      setState((s) => ({ ...s, busy: false }));
    } catch (e) {
      setState((s) => ({ ...s, busy: false, error: (e as Error).message }));
    }
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex gap-2">
        {queued > 0 && <Button disabled={state.busy} onClick={() => run(false)}>Process {queued} queued</Button>}
        <Button variant="primary" disabled={state.busy} onClick={() => run(true)}>
          {state.busy ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
          Find new companies
        </Button>
      </div>
      {(state.line || state.error) && (
        <p role="status" className={clsx("flex max-w-[60ch] items-center gap-1.5 text-right text-[12px]", state.error ? "text-stop" : "text-muted")}>
          {state.busy && <span className="size-1.5 animate-pulse rounded-full bg-accent" aria-hidden />}
          {state.error || state.line}
        </p>
      )}
    </div>
  );
}
