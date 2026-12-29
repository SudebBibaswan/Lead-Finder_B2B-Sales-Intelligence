"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Undo2 } from "lucide-react";
import { Button, post, toast } from "./client";
import type { OutboxItem } from "@/lib/pipeline/outbox";
import type { Pause } from "@/lib/state";

type Settled = { id: string; status: string; error: string | null };
type Ctx = { items: OutboxItem[]; pause: Pause; now: number; timezone: string; refresh: () => Promise<void>; undo: (id: string) => Promise<void>; setPaused: (on: boolean) => Promise<void>; busy: string | null };
const OutboxContext = createContext<Ctx | null>(null);
export function useOutbox() {
  const c = useContext(OutboxContext);
  if (!c) throw new Error("useOutbox is used outside the app shell");
  return c;
}

const SOON = 11 * 60_000;

/** Keeps the pause switch and the emails waiting to go out up to date on every page, and sends the ones whose undo time is over. */
export function OutboxProvider({ initial, initialPause, timezone, children }: { initial: OutboxItem[]; initialPause: Pause; timezone: string; children: React.ReactNode }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [pause, setPause] = useState(initialPause);
  const [now, setNow] = useState(0); // 0 until mounted, so server and browser agree on the first render
  const [busy, setBusy] = useState<string | null>(null);
  const seen = useRef(new Map(initial.map((i) => [i.id, i] as const)));
  const undone = useRef(new Set<string>());
  const loading = useRef(false), again = useRef(false), flushing = useRef(false);

  const refresh = useCallback(async () => {
    if (loading.current) { again.current = true; return; }
    loading.current = true;
    try {
      const watching = Array.from(seen.current.keys());
      const res = await fetch(`/api/outbox?watch=${watching.join(",")}`, { cache: "no-store" });
      if (!res.ok) return;
      const j = (await res.json()) as { items: OutboxItem[]; pause: Pause; settled: Settled[] };
      let changed = false;
      for (const x of j.settled) {
        const was = seen.current.get(x.id);
        if (!was || undone.current.delete(x.id)) continue;
        changed = true;
        if (x.status === "sent") toast(`Sent: ${was.company}`);
        else if (x.status === "pending") toast(`${was.company} was not sent: ${x.error || "it is back in Review"}`, "stop");
        else if (x.status === "superseded") toast(`${was.company} replied, so the waiting email was cancelled`);
      }
      seen.current = new Map(j.items.map((i) => [i.id, i]));
      setItems(j.items);
      setPause((p) => { if (p.paused !== j.pause.paused) changed = true; return p.paused === j.pause.paused && p.reason === j.pause.reason ? p : j.pause; });
      if (changed) router.refresh();
    } catch { /* offline: tried again on the next beat */ } finally {
      loading.current = false;
      if (again.current) { again.current = false; void refresh(); }
    }
  }, [router]);

  const soon = items.some((i) => i.status === "sending" || (i.status === "approved" && i.sendAt && Date.parse(i.sendAt) - Date.now() < SOON));
  useEffect(() => {
    void refresh();
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, soon && !pause.paused ? 4_000 : 30_000);
    const onShow = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [refresh, soon, pause.paused]);
  useEffect(() => {
    setNow(Date.now());
    if (!soon) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [soon]);

  // The page itself asks for the send when the time is up, so it also works where nothing runs in the background.
  const due = !pause.paused && now > 0 && items.some((i) => i.status === "approved" && i.sendAt && Date.parse(i.sendAt) <= now);
  useEffect(() => {
    if (!due || flushing.current) return;
    flushing.current = true;
    post("/api/outbox/flush").catch(() => {}).finally(() => { flushing.current = false; void refresh(); });
  }, [due, refresh]);

  const undo = useCallback(async (id: string) => {
    setBusy(id);
    undone.current.add(id);
    try { await post(`/api/drafts/${id}/undo`); toast("Not sent. It's back in Review."); router.refresh(); }
    catch (e) { undone.current.delete(id); toast((e as Error).message, "stop"); }
    finally { setBusy(null); void refresh(); }
  }, [refresh, router]);

  const setPaused = useCallback(async (on: boolean) => {
    setBusy("pause");
    try {
      setPause(await post<Pause>(on ? "/api/pause" : "/api/resume"));
      toast(on ? "Paused. No email leaves the app until you resume." : "Sending is back on");
      router.refresh();
    } catch (e) { toast((e as Error).message, "stop"); } finally { setBusy(null); void refresh(); }
  }, [refresh, router]);

  const value = useMemo(() => ({ items, pause, now, timezone, refresh, undo, setPaused, busy }), [items, pause, now, timezone, refresh, undo, setPaused, busy]);
  return <OutboxContext.Provider value={value}>{children}</OutboxContext.Provider>;
}

export function sendTime(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

/** One line per email that is about to leave, with the way back. Shown on every page. */
export function UndoBars() {
  const { items, now, pause, undo, busy } = useOutbox();
  if (!now || pause.paused) return null;
  const near = items.filter((i) => i.status === "sending" || (i.status === "approved" && !i.note && i.sendAt && Date.parse(i.sendAt) - now < SOON));
  if (!near.length) return null;
  return (
    <>
      {near.slice(0, 3).map((i) => {
        const left = i.sendAt ? Math.ceil((Date.parse(i.sendAt) - now) / 1000) : 0;
        const going = i.status === "sending" || left <= 0;
        return (
          <div key={i.id} className="toast pointer-events-auto flex min-h-11 w-full max-w-[480px] items-center gap-3 rounded-[10px] border border-line-strong bg-surface py-1.5 pr-1.5 pl-3.5 text-[14px] text-ink shadow-[var(--shadow-pop)]">
            <span className="min-w-0 flex-1 truncate">{going ? "Sending to" : "Goes to"} <b className="font-medium">{i.company}</b>{!going && <span className="tabular text-muted" aria-hidden> in {left < 90 ? `${left}s` : `${Math.ceil(left / 60)} min`}</span>}</span>
            {going ? <Loader2 className="mr-2 size-4 animate-spin text-muted" aria-label="Sending" /> : <Button disabled={busy === i.id} onClick={() => undo(i.id)}><Undo2 className="size-4" aria-hidden />Undo</Button>}
          </div>
        );
      })}
      {near.length > 3 && <p className="pointer-events-auto rounded-full bg-ink px-3 py-1 text-[13px] text-paper">and {near.length - 3} more</p>}
    </>
  );
}
