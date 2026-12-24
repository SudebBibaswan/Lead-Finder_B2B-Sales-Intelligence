"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronUp, Download, Search, X } from "lucide-react";
import { ActionButton, Button } from "@/components/client";
import { Empty, LinkButton, Pill, Quote, ScoreBar, SignalList, SourceLink, StatusPill, cx, deduction, fit } from "@/components/ui";
import type { Evidence, SignalScore } from "@/lib/types";

export type Row = {
  id: string; name: string; domain: string | null; funding_stage: string | null; funding_amount: string | null; funding_date: string | null; segment: string | null;
  status: string; status_reason: string | null; score: number | null; tier: string | null; signals: SignalScore[] | null; evidence: Evidence | null; headcount_estimate: number | null; updated_at: string;
  contacts: { first_name: string | null; last_name: string | null; position: string | null; email: string | null; verification: string | null; is_primary: boolean }[] | null;
};

const VIEWS: Record<string, { label: string; statuses: string[] | null }> = {
  all: { label: "All", statuses: null },
  attention: { label: "Needs a decision", statuses: ["flagged", "needs_triage", "blocked", "failed"] },
  qualified: { label: "Qualified", statuses: ["scored", "finding_contact", "contact_found", "drafting", "in_review"] },
  sent: { label: "Contacted", statuses: ["sent", "replied", "meeting", "closed"] },
  queued: { label: "Queued", statuses: ["discovered", "researching"] },
  dropped: { label: "Dropped", statuses: ["dropped", "rejected"] },
};
const FITS = [["qualify", "Strong fit"], ["review", "Possible fit"], ["drop", "Weak fit"]] as const;
/** "s:<key>" sorts by the points of one scoring signal. */
type SortKey = "score" | "name" | "updated" | `s:${string}`;
const PAGE = 50;

const primary = (r: Row) => r.contacts?.find((c) => c.is_primary) || r.contacts?.[0] || null;
const person = (c: ReturnType<typeof primary>) => [c?.first_name, c?.last_name].filter(Boolean).join(" ");
const points = (r: Row, key: string) => r.signals?.find((s) => s.key === key)?.points;
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));

export function CompanyTable({ rows }: { rows: Row[] }) {
  const path = usePathname();
  // Filters live in the address, so a view can be bookmarked and Back restores it.
  // The local copy answers each keystroke at once; the address follows.
  const address = useSearchParams();
  const [query, setQuery] = useState(address.toString());
  useEffect(() => setQuery(window.location.search.slice(1)), [address]);
  const params = new URLSearchParams(query);
  const f = {
    view: VIEWS[params.get("view") || ""] ? params.get("view")! : "all",
    q: params.get("q") || "", stage: params.get("stage") || "", fit: params.get("fit") || "", contact: params.get("contact") || "",
    show: params.get("show") === "scores" ? "scores" : "details",
    sort: (params.get("sort") || "updated") as SortKey, dir: params.get("dir") === "asc" ? "asc" : "desc",
  };
  const set = useCallback((patch: Record<string, string>) => {
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k);
    setQuery(p.toString());
    window.history.replaceState(null, "", p.size ? `${path}?${p}` : path);
  }, [path]);

  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);

  const stages = useMemo(() => Array.from(new Set(rows.map((r) => r.funding_stage).filter(Boolean) as string[])).sort(), [rows]);
  // The rubric can change in Settings, so the columns come from the scores themselves.
  const signals = useMemo(() => {
    const m = new Map<string, { key: string; label: string; max: number }>();
    for (const r of rows) for (const s of r.signals || []) if (!m.has(s.key)) m.set(s.key, { key: s.key, label: s.label, max: s.max });
    return Array.from(m.values());
  }, [rows]);
  // Everything except the view tabs, so each tab can show how many it holds right now.
  const matching = useMemo(() => {
    const t = f.q.trim().toLowerCase();
    return rows.filter((r) =>
      (!t || [r.name, r.domain, r.segment, r.status_reason, person(primary(r)), primary(r)?.position].join(" ").toLowerCase().includes(t)) &&
      (!f.stage || r.funding_stage === f.stage) &&
      (!f.fit || (r.score != null && r.tier === f.fit)) &&
      (!f.contact || (f.contact === "yes") === !!primary(r)));
  }, [rows, f.q, f.stage, f.fit, f.contact]);
  const list = useMemo(() => {
    const st = VIEWS[f.view].statuses;
    const s = f.dir === "asc" ? 1 : -1;
    return matching.filter((r) => !st || st.includes(r.status)).sort((a, b) => {
      if (f.sort === "name") return s * a.name.localeCompare(b.name);
      if (f.sort === "score") {
        if (a.score == null || b.score == null) return Number(a.score == null) - Number(b.score == null); // unscored always last
        return s * (a.score - b.score);
      }
      if (f.sort.startsWith("s:")) {
        const x = points(a, f.sort.slice(2)), y = points(b, f.sort.slice(2));
        if (x == null || y == null) return Number(x == null) - Number(y == null);
        return s * (x - y) || (b.score ?? 0) - (a.score ?? 0);
      }
      return s * a.updated_at.localeCompare(b.updated_at);
    });
  }, [matching, f.view, f.sort, f.dir]);

  const applied = [
    f.q && { k: "q", label: `Search: ${f.q}` }, f.stage && { k: "stage", label: f.stage },
    f.fit && { k: "fit", label: FITS.find((x) => x[0] === f.fit)?.[1] || f.fit }, f.contact && { k: "contact", label: f.contact === "yes" ? "Has a contact" : "No contact yet" },
  ].filter(Boolean) as { k: string; label: string }[];
  const clear = () => set({ q: "", stage: "", fit: "", contact: "" });

  const idx = list.findIndex((r) => r.id === openId);
  const open = idx >= 0 ? list[idx] : null;

  function sortBtn(key: SortKey, label: string) {
    const on = f.sort === key;
    const Icon = !on ? ArrowUpDown : f.dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <button onClick={() => set({ sort: key, dir: on ? (f.dir === "asc" ? "desc" : "asc") : key === "name" ? "asc" : "desc" })} className={cx("-mx-1.5 inline-flex min-h-7 items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-left hover:bg-sunken hover:text-ink", on && "text-ink")}>
        {label}<Icon className={cx("size-3.5 shrink-0", !on && "opacity-50")} aria-hidden />
      </button>
    );
  }
  const ariaSort = (key: SortKey) => (f.sort === key ? (f.dir === "asc" ? "ascending" : "descending") : undefined);

  return (
    <>
      <nav aria-label="Company views" className="-mx-4 mb-4 overflow-x-auto border-b border-line px-4 md:mx-0 md:px-0">
        <ul className="flex gap-5">
          {Object.entries(VIEWS).map(([k, v]) => {
            const on = k === f.view;
            const n = matching.filter((r) => !v.statuses || v.statuses.includes(r.status)).length;
            return (
              <li key={k}>
                <button aria-pressed={on} onClick={() => { set({ view: k === "all" ? "" : k }); setLimit(PAGE); }} className={cx("flex h-11 items-center gap-1.5 border-b-2 text-[14px] whitespace-nowrap transition-colors duration-150", on ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-ink")}>
                  {v.label}<span className="tabular text-[13px] font-normal">{n}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="mb-3 grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center">
        <label className="relative col-span-2 md:w-[280px]">
          <span className="sr-only">Search companies</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <input type="search" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Name, person, industry or reason" className="field !pl-9" />
        </label>
        <Select label="Funding stage" value={f.stage} onChange={(v) => set({ stage: v })} options={[["", "Any stage"], ...stages.map((s) => [s, s] as [string, string])]} />
        <Select label="Fit" value={f.fit} onChange={(v) => set({ fit: v })} options={[["", "Any fit"], ...FITS.map(([k, l]) => [k, l] as [string, string])]} />
        <Select label="Contact" value={f.contact} onChange={(v) => set({ contact: v })} options={[["", "Any contact"], ["yes", "Has a contact"], ["no", "No contact yet"]]} />
        <div role="group" aria-label="What the list shows" className="col-span-2 flex rounded-[10px] bg-sunken p-1 max-md:order-last md:ml-auto">
          {([["details", "Details"], ["scores", "Score breakdown"]] as const).map(([k, l]) => (
            <button key={k} aria-pressed={f.show === k} onClick={() => set({ show: k === "scores" ? k : "", ...(k === "details" && f.sort.startsWith("s:") ? { sort: "", dir: "" } : {}) })} className={cx("h-9 flex-1 rounded-[7px] px-3 text-[14px] font-medium whitespace-nowrap md:h-7 md:text-[13px]", f.show === k ? "bg-surface text-ink shadow-[var(--shadow-card)]" : "text-muted hover:text-ink")}>{l}</button>
          ))}
        </div>
        <Button disabled={!list.length} onClick={() => exportCsv(list, signals)} title="Download the companies shown below"><Download className="size-4" aria-hidden />Export CSV</Button>
      </div>

      <div className="mb-3 flex min-h-8 flex-wrap items-center gap-2 text-[13px] text-muted">
        <span role="status">{list.length === rows.length ? `${rows.length} companies` : `${list.length} of ${rows.length} companies`}</span>
        {applied.map((a) => (
          <button key={a.k} onClick={() => set({ [a.k]: "" })} aria-label={`Remove filter ${a.label}`} className="inline-flex h-7 max-w-full items-center gap-1 rounded-full bg-accent-soft pr-2 pl-3 font-medium text-accent">
            <span className="truncate">{a.label}</span><X className="size-3.5 shrink-0" aria-hidden />
          </button>
        ))}
        {applied.length > 1 && <button onClick={clear} className="h-7 px-1 font-medium text-accent hover:underline">Clear all</button>}
      </div>

      <div className="overflow-hidden rounded-[12px] border border-line bg-surface shadow-[var(--shadow-card)]">
        {!list.length ? (
          rows.length ? (
            <Empty title={applied.length ? "No companies match these filters" : `Nothing in ${VIEWS[f.view].label.toLowerCase()}`} action={applied.length ? <Button onClick={clear}>Clear filters</Button> : <Button onClick={() => set({ view: "" })}>Show all companies</Button>} />
          ) : (
            <Empty title="No companies yet" action={<LinkButton href="/" primary>Find new companies</LinkButton>}>Search funding news from Overview, or add domains you already have.</Empty>
          )
        ) : (
          <>
            {/* Desktop: a table to compare in */}
            {f.show === "scores" ? (
            <div className="hidden max-h-[calc(100dvh-290px)] min-h-[320px] overflow-auto md:block">
              <table className="w-full min-w-[960px] text-[14px]">
                <caption className="sr-only">Points each company got for every part of its ICP score</caption>
                <thead>
                  <tr>
                    <th scope="col" className="th left-0 !z-[2] border-b border-line px-5 py-2 align-bottom" aria-sort={ariaSort("name")}>{sortBtn("name", "Company")}</th>
                    <th scope="col" className="th border-b border-line px-3 py-2 align-bottom" aria-sort={ariaSort("score")}>{sortBtn("score", "ICP score")}</th>
                    {signals.map((s) => (
                      <th key={s.key} scope="col" className="th w-[118px] border-b border-line px-3 py-2 align-bottom" aria-sort={ariaSort(`s:${s.key}`)}>{sortBtn(`s:${s.key}`, s.label)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, limit).map((r) => {
                    const off = deduction(r.signals, r.score, r.evidence?.flags);
                    return (
                    <tr key={r.id} onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button")) setOpenId(r.id); }} className={cx("group cursor-pointer border-b border-line transition-colors duration-100 last:border-0", r.id === openId ? "bg-accent-soft" : "hover:bg-paper")}>
                      <th scope="row" className={cx("sticky left-0 z-[1] max-w-[220px] px-5 py-2.5 text-left font-normal", r.id === openId ? "bg-accent-soft" : "bg-surface group-hover:bg-paper")}>
                        <button onClick={() => setOpenId(r.id)} className="text-left font-medium text-ink underline-offset-2 hover:underline">{r.name}</button>
                      </th>
                      <td className="px-3 py-2.5 whitespace-nowrap">{r.score == null ? <span className="text-[13px] text-faint">Not scored</span> : <><span className="tabular text-[15px] font-semibold">{r.score}</span><span className="text-[13px] text-muted">/100</span><div className="text-[13px] text-muted">{fit(r.score, r.tier).label}</div>{off && <div className="text-[13px] text-stop">{off.text}, {off.why.toLowerCase()}</div>}</>}</td>
                      {signals.map(({ key }) => {
                        const s = r.signals?.find((x) => x.key === key);
                        return <td key={key} className="px-3 py-2.5" title={s?.reason}>{s ? <Points s={s} /> : <span className="text-faint"><span aria-hidden>–</span><span className="sr-only">Not scored</span></span>}</td>;
                      })}
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            ) : (
            <div className="hidden max-h-[calc(100dvh-290px)] min-h-[320px] overflow-auto md:block">
              <table className="w-full min-w-[820px] text-[14px]">
                <thead>
                  <tr>
                    <th scope="col" className="th border-b border-line px-5 py-2" aria-sort={ariaSort("name")}>{sortBtn("name", "Company")}</th>
                    <th scope="col" className="th border-b border-line px-3 py-2" aria-sort={ariaSort("score")}>{sortBtn("score", "ICP score")}</th>
                    <th scope="col" className="th border-b border-line px-3 py-2">Funding</th>
                    <th scope="col" className="th border-b border-line px-3 py-2">Decision-maker</th>
                    <th scope="col" className="th border-b border-line px-3 py-2">Status</th>
                    <th scope="col" className="th border-b border-line px-5 py-2 text-right" aria-sort={ariaSort("updated")}>{sortBtn("updated", "Updated")}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, limit).map((r) => {
                    const c = primary(r);
                    return (
                      <tr key={r.id} onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button")) setOpenId(r.id); }} className={cx("cursor-pointer border-b border-line align-top transition-colors duration-100 last:border-0", r.id === openId ? "bg-accent-soft" : "hover:bg-paper")}>
                        <td className="px-5 py-3">
                          <button onClick={() => setOpenId(r.id)} className="text-left font-medium text-ink underline-offset-2 hover:underline">{r.name}</button>
                          <div className="text-[13px] text-muted">{[r.domain, r.segment].filter(Boolean).join(" · ")}</div>
                        </td>
                        <td className="px-3 py-3"><ScoreBar compact signals={r.signals || []} score={r.score} tier={r.tier} />{r.score != null && <div className="mt-0.5 pl-[38px] text-[13px] text-muted">{fit(r.score, r.tier).label}</div>}</td>
                        <td className="px-3 py-3 text-[13px] whitespace-nowrap">{r.funding_stage || <span className="text-faint">Unknown</span>}<div className="max-w-[120px] truncate text-muted" title={r.funding_amount || ""}>{r.funding_amount}</div></td>
                        <td className="px-3 py-3 text-[13px]">{c ? <>{person(c) || c.email}<div className="max-w-[180px] truncate text-muted" title={c.position || ""}>{c.position}</div></> : <span className="text-faint">Not found yet</span>}</td>
                        <td className="max-w-[230px] px-3 py-3"><StatusPill status={r.status} />{r.status_reason && <div className="mt-1 line-clamp-2 text-[13px] text-muted" title={r.status_reason}>{r.status_reason}</div>}</td>
                        <td className="tabular px-5 py-3 text-right text-[13px] whitespace-nowrap text-muted">{day(r.updated_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
            {/* Phone: the same facts as cards */}
            <ul className="md:hidden">
              {list.slice(0, limit).map((r) => {
                const c = primary(r);
                const off = deduction(r.signals, r.score, r.evidence?.flags);
                return (
                  <li key={r.id} className="border-b border-line last:border-0">
                    <button onClick={() => setOpenId(r.id)} className="block w-full px-4 py-3.5 text-left">
                      <span className="flex items-start justify-between gap-3"><span className="min-w-0 text-[16px] font-medium">{r.name}</span><StatusPill status={r.status} /></span>
                      <span className="block text-[13px] text-muted">{[r.funding_stage, r.funding_amount, r.segment].filter(Boolean).join(" · ") || r.domain}</span>
                      <span className="mt-2 block"><ScoreBar compact signals={r.signals || []} score={r.score} tier={r.tier} /></span>
                      {f.show === "scores" && !!r.signals?.length && (
                        <span className="mt-2.5 grid gap-1.5">
                          {r.signals.map((s) => <span key={s.key} className="flex items-center gap-3 text-[13px]"><span className="min-w-0 flex-1 text-muted">{s.label}</span><Points s={s} inline /></span>)}
                          {off && <span className="flex justify-between text-[13px]"><span className="text-muted">{off.why}</span><span className="tabular font-semibold text-stop">{off.text}</span></span>}
                        </span>
                      )}
                      {f.show === "details" && (c || r.status_reason) && <span className="mt-1.5 line-clamp-2 text-[13px] text-muted">{r.status_reason || [person(c), c?.position].filter(Boolean).join(", ")}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            {list.length > limit && <div className="border-t border-line p-3 text-center"><Button variant="ghost" onClick={() => setLimit((n) => n + PAGE)}>Show {Math.min(PAGE, list.length - limit)} more</Button></div>}
          </>
        )}
      </div>

      <Peek row={open} onClose={() => setOpenId(null)} onPrev={idx > 0 ? () => setOpenId(list[idx - 1].id) : undefined} onNext={idx >= 0 && idx < list.length - 1 ? () => setOpenId(list[idx + 1].id) : undefined} />
    </>
  );
}

/** One signal's points out of its maximum. */
function Points({ s, inline }: { s: SignalScore; inline?: boolean }) {
  return (
    <span className={cx("flex", inline ? "flex-row-reverse items-center gap-3" : "flex-col gap-1")}>
      <span className={cx("tabular text-[13px] text-muted", inline && "w-10 text-right")}><b className="text-[14px] font-semibold text-ink">{s.points}</b>/{s.max}</span>
      <span className="h-1.5 w-16 overflow-hidden rounded-[2px] bg-sunken" aria-hidden><span className="block h-full bg-accent" style={{ width: `${(s.points / s.max) * 100}%` }} /></span>
    </span>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={cx("field md:!w-auto", value && "!border-accent font-medium !text-accent")}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

/** Side panel: the whole case for one company, with the table still in view beside it. */
function Peek({ row, onClose, onPrev, onNext }: { row: Row | null; onClose: () => void; onPrev?: () => void; onNext?: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const id = row?.id;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (id && !d.open) {
      opener.current = document.activeElement as HTMLElement;
      // On a phone it covers the page, so it is modal there; on desktop the table stays usable.
      if (window.matchMedia("(max-width: 767px)").matches) d.showModal(); else d.show();
      title.current?.focus();
    }
    if (!id && d.open) { d.close(); opener.current?.focus(); }
    if (id) body.current?.scrollTo(0, 0);
  }, [id]);
  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) || e.metaKey || e.ctrlKey || document.querySelector("dialog:modal:not(.peek)")) return;
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      if (e.key === "j") { if (onNext) { e.preventDefault(); onNext(); } }
      if (e.key === "k") { if (onPrev) { e.preventDefault(); onPrev(); } }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, onClose, onPrev, onNext]);

  const c = row ? primary(row) : null;
  const ev = row?.evidence || {};
  const signals = [...(row?.signals || [])].sort((a, b) => b.points - a.points);
  const canRelease = row && ["flagged", "blocked", "needs_triage"].includes(row.status);
  return (
    <dialog ref={ref} aria-label={row ? `${row.name} summary` : "Company summary"} onCancel={(e) => { e.preventDefault(); onClose(); }} className="peek fixed inset-y-0 right-0 left-auto z-40 m-0 h-dvh max-h-none w-full max-w-none border-l border-line bg-surface text-ink shadow-[var(--shadow-pop)] md:w-[460px]">
      {row && (
        <div className="flex h-full flex-col">
          <div className="flex items-start gap-1 border-b border-line py-3 pr-3 pl-5">
            <div className="min-w-0 flex-1 pt-1">
              <h2 ref={title} tabIndex={-1} className="text-[19px] leading-6 font-semibold !outline-none">{row.name}</h2>
              {row.domain && <SourceLink url={`https://${row.domain}`} className="!text-[13px]" />}
            </div>
            <Button variant="ghost" className="!w-9 !px-0 max-md:!w-11" disabled={!onPrev} onClick={onPrev} aria-label="Previous company"><ChevronUp className="size-4" aria-hidden /></Button>
            <Button variant="ghost" className="!w-9 !px-0 max-md:!w-11" disabled={!onNext} onClick={onNext} aria-label="Next company"><ChevronDown className="size-4" aria-hidden /></Button>
            <Button variant="ghost" className="!w-9 !px-0 max-md:!w-11" onClick={onClose} aria-label="Close summary"><X className="size-4" aria-hidden /></Button>
          </div>

          <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="flex flex-wrap items-center gap-2"><StatusPill status={row.status} />{row.score != null && <Pill tone={fit(row.score, row.tier).tone}>{fit(row.score, row.tier).label}</Pill>}</div>
            {row.status_reason && <p className="mt-2 text-[14px] text-ink-2">{row.status_reason}</p>}
            {ev.product_summary && <p className="mt-2 text-[14px] text-muted">{ev.product_summary}</p>}

            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-y border-line py-4 text-[14px]">
              <div><dt className="text-[13px] text-muted">Funding</dt><dd>{[row.funding_stage, row.funding_amount].filter(Boolean).join(", ") || "Unknown"}</dd></div>
              <div><dt className="text-[13px] text-muted">People</dt><dd>{row.headcount_estimate ?? "Unknown"}</dd></div>
              <div><dt className="text-[13px] text-muted">Certified already?</dt><dd>{ev.already_certified?.value ? `Yes, ${(ev.already_certified.certs || []).join(", ") || "certification found"}` : ev.already_certified?.value === false ? "None named on pages read" : "Not checked"}</dd></div>
              <div><dt className="text-[13px] text-muted">Last updated</dt><dd>{day(row.updated_at)}</dd></div>
              <div className="col-span-2"><dt className="text-[13px] text-muted">Decision-maker</dt><dd>{c ? <>{[person(c), c.position].filter(Boolean).join(", ")}{c.email && <span className="block text-[13px] text-muted [overflow-wrap:anywhere]">{c.email}{c.verification ? `, ${c.verification === "valid" ? "verified" : c.verification === "manual" ? "added by you" : c.verification.replace("_", " ")}` : ""}</span>}</> : "Not found yet"}</dd></div>
            </dl>

            <h3 className="mt-4 text-[15px] font-semibold">ICP score breakdown</h3>
            {signals.length ? <><div className="my-2"><ScoreBar signals={row.signals || []} score={row.score} tier={row.tier} /></div><SignalList dense signals={signals} score={row.score} flags={ev.flags} /></> : <p className="mt-1 text-muted">Not scored yet. The agent scores a company after reading its site.</p>}
            {ev.funding?.quote && <><h3 className="mt-4 mb-1 text-[15px] font-semibold">Where it was found</h3><Quote text={ev.funding.quote} url={ev.funding.url} /></>}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 pb-[max(12px,env(safe-area-inset-bottom))]">
            {canRelease && <ActionButton url={`/api/companies/${row.id}`} body={{ action: "release" }} variant="primary" done={`${row.name} moves on to the next step`} confirm={`Continue ${row.name} to contact discovery and drafting?`}>Continue anyway</ActionButton>}
            {row.status === "failed" && <ActionButton url={`/api/companies/${row.id}`} body={{ action: "retry" }} variant="primary" done={`${row.name} is back in the queue`}>Retry</ActionButton>}
            {row.status === "in_review" && <LinkButton primary href="/review">Review draft</LinkButton>}
            <LinkButton href={`/companies/${row.id}`}>Full profile</LinkButton>
            {(canRelease || row.status === "failed") && <span className="ml-auto"><ActionButton url={`/api/companies/${row.id}`} body={{ action: "drop" }} variant="ghost" done={`${row.name} dropped`} confirm={`Drop ${row.name}? The agent won't contact them.`}>Drop</ActionButton></span>}
          </div>
        </div>
      )}
    </dialog>
  );
}

/** Values starting with = + - @ would run as formulas in a spreadsheet, so they get a leading apostrophe. */
function exportCsv(list: Row[], signals: { key: string; label: string; max: number }[]) {
  const cell = (v: unknown) => { const s = String(v ?? ""); return `"${(typeof v !== "number" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const head = ["Company", "Domain", "Segment", "Stage", "Amount", "ICP score", ...signals.map((s) => `${s.label} (of ${s.max})`), "Points taken off", "Fit", "Status", "Reason", "Contact", "Title", "Email", "Email check"];
  const body = list.map((r) => { const c = primary(r); return [r.name, r.domain, r.segment, r.funding_stage, r.funding_amount, r.score, ...signals.map((s) => points(r, s.key)), deduction(r.signals, r.score)?.points, r.score == null ? "" : fit(r.score, r.tier).label, r.status, r.status_reason, person(c), c?.position, c?.email, c?.verification]; });
  const url = URL.createObjectURL(new Blob(["\ufeff" + [head, ...body].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `companies-${new Date().toISOString().slice(0, 10)}.csv` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
