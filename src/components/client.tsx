"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { CircleAlert, CircleCheck, Loader2, Search, X } from "lucide-react";
import clsx from "clsx";

export async function post<T = unknown>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json as T;
}

export function Button({
  children, onClick, variant = "secondary", disabled, type = "button", className, title, ...aria
}: {
  children: React.ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean; type?: "button" | "submit"; className?: string; title?: string; "aria-label"?: string; "aria-expanded"?: boolean;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      {...aria}
      className={clsx(
        "inline-flex h-9 items-center justify-center gap-1.5 rounded-[8px] px-3.5 text-[14px] font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 max-md:h-11",
        variant === "primary" && "bg-accent text-on-accent enabled:hover:bg-accent-hover",
        variant === "secondary" && "border border-line-strong bg-surface text-ink enabled:hover:bg-sunken",
        variant === "danger" && "border border-stop/40 bg-surface text-stop enabled:hover:bg-stop-soft",
        variant === "ghost" && "text-muted enabled:hover:bg-sunken enabled:hover:text-ink",
        className,
      )}
    >
      {children}
    </button>
  );
}

/* ---------- toasts: confirmations fade, errors stay until dismissed ---------- */

type Toast = { id: number; text: string; tone: "go" | "stop" };
let push: ((t: Toast) => void) | null = null;
export function toast(text: string, tone: "go" | "stop" = "go") {
  push?.({ id: Date.now() + Math.random(), text, tone });
}

export function Toaster({ children }: { children?: React.ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    push = (t) => {
      setList((x) => [...x.slice(-2), t]);
      if (t.tone === "go") setTimeout(() => setList((x) => x.filter((y) => y.id !== t.id)), 5000);
    };
    return () => { push = null; };
  }, []);
  return (
    <div className="pointer-events-none fixed inset-x-4 top-16 z-50 flex flex-col items-center gap-2 md:top-auto md:right-6 md:bottom-6 md:left-auto md:w-[400px] md:items-end">
      {children}
      <div role="status" aria-live="polite" className="flex w-full flex-col items-center gap-2 md:items-end empty:hidden">
      {list.map((t) => (
        <div key={t.id} className="toast pointer-events-auto flex max-w-[480px] items-center gap-2.5 rounded-[10px] bg-ink py-1.5 pr-1.5 pl-3.5 text-[14px] text-paper shadow-[var(--shadow-pop)]">
          {t.tone === "go" ? <CircleCheck className="size-4 shrink-0" aria-hidden /> : <CircleAlert className="size-4 shrink-0" aria-hidden />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{t.text}</span>
          <button aria-label="Dismiss message" onClick={() => setList((x) => x.filter((y) => y.id !== t.id))} className="grid size-8 shrink-0 place-items-center rounded-[6px] hover:bg-paper/15"><X className="size-4" aria-hidden /></button>
        </div>
      ))}
      </div>
    </div>
  );
}

/** Button that POSTs and refreshes the page. With `confirm`, it asks first in a dialog that repeats the action's name. */
export function ActionButton({ url, body, children, variant, confirm, done }: { url: string; body?: unknown; children: React.ReactNode; variant?: "primary" | "secondary" | "danger" | "ghost"; confirm?: string; done?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [, start] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);

  async function run() {
    dialog.current?.close();
    setBusy(true);
    try {
      await post(url, body);
      if (done) toast(done);
      start(() => router.refresh());
    } catch (e) {
      toast((e as Error).message, "stop");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant={variant} disabled={busy} onClick={() => (confirm ? dialog.current?.showModal() : run())}>
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
        {children}
      </Button>
      {confirm && (
        <dialog ref={dialog} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }} className="m-auto w-[min(420px,calc(100vw-32px))] rounded-[14px] bg-surface text-ink shadow-[var(--shadow-pop)]">
          <div className="p-5 text-left whitespace-normal">
            <p className="text-[15px] leading-relaxed">{confirm}</p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
              <Button variant={variant === "primary" ? "primary" : "danger"} onClick={run}>{children}</Button>
            </div>
          </div>
        </dialog>
      )}
    </>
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
      setState((s) => ({ ...s, line: `${total} step${total === 1 ? "" : "s"} done, ${remaining} ${remaining === 1 ? "company" : "companies"} left in the queue${r.errors.length ? `, ${r.errors.length} error${r.errors.length === 1 ? "" : "s"}` : ""}.` }));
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
    <div className="flex flex-col gap-2 md:items-end">
      <div className="flex flex-wrap gap-2">
        {queued > 0 && <Button disabled={state.busy} onClick={() => run(false)}>Process {queued} queued</Button>}
        <Button variant="primary" disabled={state.busy} onClick={() => run(true)}>
          {state.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}
          Find new companies
        </Button>
      </div>
      <p role="status" className={clsx("max-w-[52ch] text-[13px] empty:hidden md:text-right", state.error ? "text-stop" : "text-muted")}>
        {state.error || state.line}
      </p>
    </div>
  );
}
