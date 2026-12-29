"use client";

import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Building2, Ellipsis, Inbox, LayoutGrid, LineChart, ListChecks, ListTodo, MessagesSquare, Pause, Play, Radio, Search, Settings } from "lucide-react";
import clsx from "clsx";
import { StatusPill } from "./ui";
import { Toaster } from "./client";
import { ThemePicker } from "./theme";
import { UndoBars, sendTime, useOutbox } from "./outbox";

type Item = { href: string; label: string; short?: string; icon: typeof Search; countKey?: "review" | "attention"; hint?: string };
const WORK: Item[] = [
  { href: "/", label: "Overview", icon: LayoutGrid },
  { href: "/companies", label: "Companies", icon: Building2 },
  { href: "/review", label: "Review", icon: Inbox, countKey: "review", hint: "to review" },
  { href: "/conversations", label: "Conversations", short: "Replies", icon: MessagesSquare, countKey: "attention", hint: "need you" },
];
const MORE: Item[] = [
  { href: "/live", label: "Live", icon: Radio },
  { href: "/learning", label: "Learning", icon: LineChart },
  { href: "/tests", label: "Tests", icon: ListChecks },
  { href: "/setup", label: "Setup", icon: ListTodo },
  { href: "/settings", label: "Settings", icon: Settings },
];
const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-[8px]">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden><rect width="26" height="26" rx="7" className="fill-accent" /><rect x="6" y="14.5" width="14" height="5" rx="1" className="fill-[#ffd873]" /><path d="M6 11h14M6 7h9" className="stroke-on-accent" strokeWidth="2" strokeLinecap="round" /></svg>
      <span className="text-[15px] font-semibold tracking-[-0.01em]">Outreach <span className="font-normal text-muted max-[400px]:hidden">for Sprinto</span></span>
    </Link>
  );
}

function Count({ n, hint }: { n: number; hint?: string }) {
  if (!n) return null;
  return <span className="tabular min-w-[22px] rounded-full bg-mark px-1.5 text-center text-[12px] leading-5 font-semibold text-ink">{n}<span className="sr-only"> {hint}</span></span>;
}

function SideLink({ item, active, count }: { item: Item; active: boolean; count: number }) {
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} className={clsx("flex h-9 items-center gap-2.5 rounded-[8px] px-2.5 text-[14px] transition-colors duration-150", active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:bg-sunken hover:text-ink")}>
      <item.icon className="size-[17px]" strokeWidth={1.8} aria-hidden />
      <span className="flex-1">{item.label}</span>
      <Count n={count} hint={item.hint} />
    </Link>
  );
}

/** Where approved emails go right now. Always on screen, because it is the one fact that must never be a surprise. */
function SendMode({ testMode, demoInbox }: { testMode: boolean; demoInbox?: string | null }) {
  const live = !demoInbox && !testMode;
  return (
    <p className={clsx("flex items-start gap-2 rounded-[8px] px-2.5 py-2 text-[12.5px] leading-snug [overflow-wrap:anywhere]", live ? "bg-go-soft text-go" : "bg-hold-soft text-hold")}>
      <span className={clsx("mt-[5px] size-1.5 shrink-0 rounded-full", live ? "bg-go" : "bg-hold")} aria-hidden />
      {demoInbox ? `Demo mode: every email goes to ${demoInbox}.` : testMode ? "Test mode: every email goes to your test inbox." : "Live: approved emails go to prospects."}
    </p>
  );
}

/** On every page: one press stops every email, including the ones already approved. */
function PauseButton({ className, short }: { className?: string; short?: boolean }) {
  const { pause, setPaused, busy } = useOutbox();
  const Icon = pause.paused ? Play : Pause;
  return (
    <button disabled={busy === "pause"} onClick={() => setPaused(!pause.paused)} className={clsx("flex items-center gap-2 rounded-[8px] border font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-60", pause.paused ? "border-accent bg-accent text-on-accent hover:bg-accent-hover" : "border-stop/40 bg-surface text-stop hover:bg-stop-soft", className)}>
      <Icon className="size-4 shrink-0" aria-hidden />
      {pause.paused ? (short ? "Resume" : "Resume sending") : short ? <>Pause<span className="sr-only"> all sending</span></> : "Pause all sending"}
    </button>
  );
}

function PausedBanner() {
  const { pause, items, timezone } = useOutbox();
  if (!pause.paused) return null;
  const n = items.filter((i) => i.status === "approved").length;
  return (
    <div role="alert" className="mb-5 rounded-[10px] border border-stop/25 bg-stop-soft px-4 py-3 text-[14px] text-stop [overflow-wrap:anywhere]">
      <b className="font-semibold">Sending is paused.</b> {pause.reason && `${pause.reason.replace(/\.$/, "")}${pause.at ? `, ${sendTime(pause.at, timezone)}` : ""}. `}{n ? `${n} approved email${n === 1 ? " is" : "s are"} waiting and will go out after you resume.` : "You can still review and approve."}
    </div>
  );
}

type Hit = { id: string; name: string; domain: string; status: string; people: string };

/** Jump to any page, company or person. */
function JumpDialog({ dialog, opened }: { dialog: React.RefObject<HTMLDialogElement | null>; opened: number }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [companies, setCompanies] = useState<Hit[] | null>(null);
  const [failed, setFailed] = useState(false);

  // Reload the names each time it opens, so new companies show up.
  useEffect(() => {
    if (!opened) return;
    setQ(""); setAt(0); setFailed(false);
    fetch("/api/search")
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((j) => setCompanies(j.companies))
      .catch(() => setFailed(true));
  }, [opened]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const pages = [...WORK, ...MORE].filter((p) => p.label.toLowerCase().includes(t)).map((p) => ({ href: p.href, item: p, hit: null as Hit | null }));
    const found = (companies || []).filter((c) => `${c.name} ${c.domain} ${c.people}`.toLowerCase().includes(t)).slice(0, 8).map((c) => ({ href: `/companies/${c.id}`, item: null as Item | null, hit: c as Hit | null }));
    return t ? [...found, ...pages] : [...pages, ...found.slice(0, 5)];
  }, [q, companies]);
  const go = (href: string) => { dialog.current?.close(); router.push(href); };

  return (
    <dialog
      ref={dialog}
      aria-label="Jump to a page or company"
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      className="mx-auto mt-[10vh] mb-auto w-[min(560px,calc(100vw-24px))] rounded-[14px] bg-surface text-ink shadow-[var(--shadow-pop)]"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-4 shrink-0 text-faint" aria-hidden />
        <input
          role="combobox" aria-expanded aria-controls="jump-list" aria-activedescendant={rows[at] ? `jump-${at}` : undefined} aria-label="Search companies, people and pages"
          autoFocus value={q} placeholder="Search companies, people and pages"
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setAt((x) => Math.min(rows.length - 1, x + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setAt((x) => Math.max(0, x - 1)); }
            if (e.key === "Enter" && !e.nativeEvent.isComposing && rows[at]) { e.preventDefault(); go(rows[at].href); }
          }}
          className="h-13 min-w-0 flex-1 bg-transparent text-[15px] !outline-none placeholder:text-faint"
        />
        <span className="kbd max-md:hidden">Esc</span>
      </div>
      <ul id="jump-list" role="listbox" aria-label="Results" className="max-h-[52vh] overflow-y-auto p-1.5">
        {rows.map((r, i) => (
          <li key={r.href} id={`jump-${i}`} role="option" aria-selected={i === at} ref={(el) => { if (i === at) el?.scrollIntoView({ block: "nearest" }); }}
            onMouseMove={() => setAt(i)} onClick={() => go(r.href)}
            className={clsx("flex min-h-11 cursor-pointer items-center gap-3 rounded-[8px] px-3 py-1.5", i === at && "bg-accent-soft")}>
            {r.item ? <><r.item.icon className="size-4 text-faint" strokeWidth={1.8} aria-hidden /><span>{r.item.label}</span></> : r.hit && <>
              <Building2 className="size-4 shrink-0 text-faint" strokeWidth={1.8} aria-hidden />
              <span className="min-w-0 flex-1 truncate"><span className="font-medium">{r.hit.name}</span> <span className="text-[13px] text-muted">{[r.hit.domain, r.hit.people].filter(Boolean).join(" · ")}</span></span>
              <StatusPill status={r.hit.status} />
            </>}
          </li>
        ))}
        {!rows.length && <li className="px-3 py-6 text-center text-muted">{companies || failed ? `Nothing matches “${q}”.` : "Loading companies…"}</li>}
      </ul>
      {failed && <p role="alert" className="border-t border-line px-4 py-2.5 text-[13px] text-stop">Companies could not be loaded. Pages still work.</p>}
    </dialog>
  );
}

export function Shell({ counts, testMode, demoInbox, who, children }: { counts: Record<string, number>; testMode: boolean; demoInbox?: string | null; who: string; children: React.ReactNode }) {
  const path = usePathname();
  const jump = useRef<HTMLDialogElement>(null);
  const more = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(0);
  const openJump = () => { jump.current?.showModal(); setOpened((n) => n + 1); };
  useEffect(() => { more.current?.close(); }, [path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (!document.querySelector("dialog:modal")) openJump(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const count = (i: Item) => (i.countKey ? counts[i.countKey] || 0 : 0);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[232px_minmax(0,1fr)]">
      <a href="#main" className="sr-only z-50 rounded-[8px] bg-accent px-4 py-2 text-on-accent focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to content</a>

      <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-r border-line bg-paper px-3 py-5 md:flex">
        <div className="mb-5 px-2"><Logo /></div>
        <button onClick={openJump} className="mb-5 flex h-9 items-center gap-2.5 rounded-[8px] border border-line-strong bg-surface px-2.5 text-[14px] text-muted transition-colors duration-150 hover:border-faint">
          <Search className="size-4" aria-hidden /><span className="flex-1 text-left">Jump to…</span><span className="kbd" aria-hidden>⌘K</span>
        </button>
        <nav aria-label="Main" className="flex flex-col gap-0.5">
          {WORK.map((i) => <SideLink key={i.href} item={i} active={isActive(path, i.href)} count={count(i)} />)}
          <hr className="mx-2.5 my-3 border-line" />
          {MORE.map((i) => <SideLink key={i.href} item={i} active={isActive(path, i.href)} count={0} />)}
        </nav>
        <div className="mt-auto flex flex-col gap-2 pt-6">
          <PauseButton className="h-9 justify-center px-2.5 text-[14px]" />
          <SendMode testMode={testMode} demoInbox={demoInbox} />
          <ThemePicker />
          <p className="truncate px-2.5 text-[12.5px] text-faint" title={who}>{who}</p>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line bg-paper px-4 md:hidden">
          <Logo />
          <span className="flex items-center gap-1">
            <PauseButton short className="h-9 px-3 text-[13px]" />
            <button aria-label="Search" onClick={openJump} className="-mr-2 grid size-11 place-items-center rounded-[8px] text-muted"><Search className="size-5" aria-hidden /></button>
          </span>
        </header>
        <main id="main" tabIndex={-1} className="px-4 pt-5 pb-28 outline-none md:px-8 md:pt-8 md:pb-12 xl:px-10">
          <div className="mx-auto max-w-[1280px]"><PausedBanner />{children}</div>
        </main>
      </div>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        {WORK.map((i) => {
          const active = isActive(path, i.href);
          return (
            <Link key={i.href} href={i.href} aria-current={active ? "page" : undefined} className={clsx("relative flex h-15 flex-col items-center justify-center gap-1 text-[12px]", active ? "font-medium text-accent" : "text-muted")}>
              <i.icon className="size-5" strokeWidth={1.8} aria-hidden />{i.short || i.label}
              {count(i) > 0 && <span className="absolute top-1 left-1/2 ml-1.5"><Count n={count(i)} hint={i.hint} /></span>}
            </Link>
          );
        })}
        <button onClick={() => more.current?.showModal()} className={clsx("flex h-15 flex-col items-center justify-center gap-1 text-[12px]", MORE.some((i) => isActive(path, i.href)) ? "font-medium text-accent" : "text-muted")}>
          <Ellipsis className="size-5" aria-hidden />More
        </button>
      </nav>

      <dialog ref={more} aria-label="More" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }} className="mx-0 mt-auto mb-0 w-full max-w-none rounded-t-[18px] bg-surface text-ink">
        <div className="flex flex-col gap-1 p-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          {MORE.map((i) => <Link key={i.href} href={i.href} className={clsx("flex h-12 items-center gap-3 rounded-[8px] px-3 text-[16px]", isActive(path, i.href) && "bg-accent-soft font-medium text-accent")}><i.icon className="size-5 text-muted" strokeWidth={1.8} aria-hidden />{i.label}</Link>)}
          <div className="mt-2"><ThemePicker big /></div>
          <div className="mt-2"><SendMode testMode={testMode} demoInbox={demoInbox} /></div>
          <button onClick={() => more.current?.close()} className="mt-2 h-11 rounded-[8px] border border-line-strong text-[15px] font-medium">Close</button>
        </div>
      </dialog>
      <JumpDialog dialog={jump} opened={opened} />
      <Toaster><UndoBars /></Toaster>
    </div>
  );
}
