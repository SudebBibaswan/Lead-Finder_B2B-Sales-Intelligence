"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, X, Loader2, CalendarCheck, RotateCcw } from "lucide-react";
import { diffWords } from "diff";
import clsx from "clsx";
import { Button, post, toast } from "@/components/client";
import { Empty, LinkButton, Pill, Quote, ScoreBar, TextLink, deduction } from "@/components/ui";
import type { Evidence, SignalScore } from "@/lib/types";

export type ReviewItem = {
  id: string;
  kind: "outreach" | "reply";
  subject: string;
  body: string;
  thread_id: string | null;
  pending_action: { type: string; start?: string; slots?: string[] } | null;
  corrections_used: string[];
  prompt_meta: { hook_used?: string; classification?: { intent: string; summary: string } };
  companies: { id: string; name: string; domain: string; funding_stage: string | null; segment: string | null; score: number | null; signals: SignalScore[]; evidence: Evidence };
  contacts: { first_name: string | null; last_name: string | null; email: string; position: string | null; ladder_rung: number | null } | null;
  messages: { direction: string; body: string; created_at: string }[];
};

const TAGS = ["Too generic", "Wrong angle", "Too pushy", "Too long", "Factual error", "Wrong person", "Bad timing", "Tone"];

type Edit = { subject: string; body: string };
const who = (c: ReviewItem["contacts"]) => [c?.first_name, c?.last_name].filter(Boolean).join(" ");

export function ReviewQueue({ items, timezone, goesTo, start }: { items: ReviewItem[]; timezone: string; goesTo: string | null; start?: string }) {
  const router = useRouter();
  const first = items.find((i) => i.id === start);
  const [tab, setTab] = useState<"outreach" | "reply">(first?.kind || (items.some((i) => i.kind === "outreach") || !items.length ? "outreach" : "reply"));
  const list = useMemo(() => items.filter((i) => i.kind === tab), [items, tab]);
  const [activeId, setActiveId] = useState<string | null>(first?.id || list[0]?.id || null);
  const active = list.find((i) => i.id === activeId) || list[0] || null;

  // Edits are kept per draft, so moving to another one and back doesn't lose them.
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const subject = active ? (edits[active.id]?.subject ?? active.subject) : "";
  const body = active ? (edits[active.id]?.body ?? active.body) : "";
  const change = (patch: Partial<Edit>) => active && setEdits((x) => ({ ...x, [active.id]: { subject, body, ...patch } }));
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "approve" | "reject" | "redraft">(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { setTags([]); setNote(""); setError(null); setRejecting(false); }, [active?.id]);

  const edited = !!active && (subject !== active.subject || body !== active.body);
  const words = body.trim() ? body.trim().split(/\s+/).length : 0;

  async function act(kind: "approve" | "reject" | "redraft") {
    if (!active) return;
    setBusy(kind); setError(null);
    try {
      if (kind === "approve") await post(`/api/drafts/${active.id}/approve`, { subject, body, tags, note });
      else await post(`/api/drafts/${active.id}/reject`, { tags, note, redraft: kind === "redraft" });
      toast(kind === "approve" ? `Sent to ${goesTo || active.contacts?.email}` : kind === "redraft" ? `Rejected. A new draft for ${active.companies.name} is ready.` : `Draft for ${active.companies.name} rejected`);
      const idx = list.findIndex((i) => i.id === active.id);
      setActiveId(list[idx + 1]?.id || list[idx - 1]?.id || null);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // keyboard: J/K move, A approve, E edit, R reject. Ignored while typing or while a dialog is open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (["TEXTAREA", "INPUT", "SELECT"].includes(t.tagName) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
      const idx = list.findIndex((i) => i.id === active?.id);
      if (e.key === "j") setActiveId(list[Math.min(list.length - 1, idx + 1)]?.id || null);
      if (e.key === "k") setActiveId(list[Math.max(0, idx - 1)]?.id || null);
      if (e.key === "e") { e.preventDefault(); bodyRef.current?.focus(); }
      if (e.key === "a" && !busy && !rejecting) act("approve");
      if (e.key === "r") setRejecting(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const counts = { outreach: items.filter((i) => i.kind === "outreach").length, reply: items.filter((i) => i.kind === "reply").length };
  const pos = active ? list.findIndex((i) => i.id === active.id) + 1 : 0;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Draft type" className="inline-flex gap-0.5 rounded-[10px] bg-sunken p-1">
          {(["outreach", "reply"] as const).map((k) => (
            <button
              key={k}
              aria-pressed={tab === k}
              onClick={() => { setTab(k); setActiveId(items.find((i) => i.kind === k)?.id || null); }}
              className={clsx("h-8 rounded-[7px] px-3 text-[14px] transition-colors duration-150 max-md:h-10", tab === k ? "bg-surface font-medium text-ink shadow-[var(--shadow-card)]" : "text-muted hover:text-ink")}
            >
              {k === "outreach" ? "First emails" : "Agent replies"} <span className="tabular ml-0.5 text-muted">{counts[k]}</span>
            </button>
          ))}
        </div>
        {active && <span className="text-[14px] text-muted" role="status">{pos} of {list.length}</span>}
        <span className="ml-auto hidden items-center gap-3 text-[13px] text-muted lg:flex">
          <span className="flex items-center gap-1"><span className="kbd">J</span><span className="kbd">K</span> move</span>
          <span className="flex items-center gap-1"><span className="kbd">E</span> edit</span>
          <span className="flex items-center gap-1"><span className="kbd">A</span> send</span>
          <span className="flex items-center gap-1"><span className="kbd">R</span> reject</span>
        </span>
      </div>

      {!active ? (
        <div className="rounded-[12px] border border-line bg-surface">
          <Empty title={tab === "outreach" ? "No drafts to review" : "No agent replies waiting"} action={<LinkButton href={tab === "outreach" ? "/companies?view=qualified" : "/conversations"}>{tab === "outreach" ? "See qualified companies" : "Open conversations"}</LinkButton>}>
            {tab === "outreach" ? "Drafts appear here once a qualified company has a decision-maker." : "When a prospect replies, the agent drafts the next message here for your approval."}
          </Empty>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[232px_minmax(0,1fr)_336px]">
          <ol aria-label="Drafts" className="-mx-4 flex gap-2 overflow-x-auto px-4 lg:col-span-2 lg:mx-0 lg:px-0 xl:col-span-1 xl:block xl:max-h-[calc(100dvh-220px)] xl:self-start xl:overflow-y-auto xl:rounded-[12px] xl:border xl:border-line xl:bg-surface">
            {list.map((i) => {
              const on = i.id === active.id;
              return (
                <li key={i.id} className="shrink-0 xl:border-b xl:border-line xl:last:border-0">
                  <button onClick={() => setActiveId(i.id)} aria-current={on ? "true" : undefined} className={clsx("w-[200px] rounded-[10px] border px-3.5 py-2.5 text-left transition-colors duration-150 xl:w-full xl:rounded-none xl:border-0", on ? "border-accent bg-accent-soft" : "border-line bg-surface hover:bg-paper")}>
                    <span className="flex items-center gap-2"><span className={clsx("min-w-0 flex-1 truncate font-medium", on && "text-accent")}>{i.companies.name}</span>{edits[i.id] && (edits[i.id].body !== i.body || edits[i.id].subject !== i.subject) ? <span className="text-[12px] text-hold">Edited</span> : i.companies.score != null && <span className="tabular text-[13px] text-muted">{i.companies.score}</span>}</span>
                    <span className="block truncate text-[13px] text-muted">{i.kind === "reply" ? i.prompt_meta.classification?.intent?.replace(/_/g, " ") : i.contacts?.position}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="min-w-0">
            {active.kind === "reply" && active.messages.length > 0 && (
              <section aria-label="Conversation so far" className="mb-3 flex max-h-[260px] flex-col gap-2 overflow-y-auto rounded-[12px] border border-line bg-surface p-3" tabIndex={0}>
                {active.messages.map((m, i) => (
                  <div key={i} className={clsx("max-w-[88%] rounded-[10px] px-3.5 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]", m.direction === "inbound" ? "self-start bg-mark-soft" : "self-end bg-sunken")}>
                    <div className="mb-0.5 text-[13px] font-medium text-muted">{m.direction === "inbound" ? who(active.contacts) || "Prospect" : "You"}</div>
                    {m.body.slice(0, 800)}{m.body.length > 800 && "…"}
                  </div>
                ))}
              </section>
            )}

            <div className="overflow-hidden rounded-[12px] border border-line-strong bg-surface">
              <div className="border-b border-line px-4 py-3 md:px-6">
                <div className="flex gap-3"><span className="w-14 shrink-0 text-muted">To</span><span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{who(active.contacts)}</span> <span className="text-muted">{active.contacts?.email}</span></span></div>
                <label className="mt-1 flex items-center gap-3">
                  <span className="w-14 shrink-0 text-muted">Subject</span>
                  <input value={subject} onChange={(e) => change({ subject: e.target.value })} className="-ml-2 min-w-0 flex-1 rounded-[6px] border border-transparent bg-transparent px-2 py-1 font-medium hover:border-line-strong" />
                </label>
              </div>
              <textarea
                ref={bodyRef}
                value={body}
                onChange={(e) => change({ body: e.target.value })}
                rows={12}
                aria-label="Email body"
                style={{ fieldSizing: "content" } as React.CSSProperties}
                className="letter block min-h-[280px] w-full resize-y bg-transparent px-4 py-5 !outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)] md:px-6"
              />
              <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-[13px] text-muted md:px-6">
                <span className="tabular">{words} words</span>
                {edited && <button className="inline-flex h-7 items-center gap-1.5 font-medium text-accent hover:underline" onClick={() => setEdits((x) => { const y = { ...x }; delete y[active.id]; return y; })}><RotateCcw className="size-3.5" aria-hidden />Undo my edits</button>}
              </div>
              {active.pending_action?.type === "book_meeting" && active.pending_action.start && (
                <div className="flex items-center gap-2 border-t border-line bg-accent-soft px-4 py-3 text-accent md:px-6">
                  <CalendarCheck className="size-4 shrink-0" aria-hidden /> Sending also books a meeting for {new Intl.DateTimeFormat("en-GB", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(active.pending_action.start))}.
                </div>
              )}
            </div>

            {edited && <DiffPreview before={`${active.subject}\n\n${active.body}`} after={`${subject}\n\n${body}`} />}

            {(edited || rejecting) && (
              <fieldset className="mt-3 rounded-[12px] border border-line bg-surface px-4 py-4 md:px-5">
                <legend className="sr-only">Feedback</legend>
                <p className="font-medium">{rejecting ? "What's wrong with it?" : "Why did you change it? (optional)"}</p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {TAGS.map((t) => (
                    <button key={t} aria-pressed={tags.includes(t)} onClick={() => setTags((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))} className={clsx("inline-flex h-8 items-center gap-1 rounded-full border px-3 text-[13px] transition-colors duration-150 max-md:h-10", tags.includes(t) ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong text-muted hover:border-faint hover:text-ink")}>
                      {tags.includes(t) && <Check className="size-3.5" aria-hidden />}{t}
                    </button>
                  ))}
                </div>
                <label className="mt-3 block text-[13px] text-muted">Note for the next draft
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lead with the hiring news, not the funding" className="field mt-1" />
                </label>
              </fieldset>
            )}

            <div className="sticky bottom-[calc(60px+env(safe-area-inset-bottom))] z-10 -mx-4 mt-3 border-t border-line bg-paper px-4 py-3 md:bottom-0 md:mx-0 md:px-0">
              {error && <p role="alert" className="mb-2 text-stop">{error}</p>}
              {!rejecting ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <Button variant="primary" disabled={!!busy} onClick={() => act("approve")}>
                    {busy === "approve" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
                    {edited ? "Send edited version" : "Approve and send"}
                  </Button>
                  <Button variant="danger" disabled={!!busy} onClick={() => setRejecting(true)}><X className="size-4" aria-hidden />Reject</Button>
                  <p className={clsx("min-w-0 flex-[1_1_200px] text-[13px] [overflow-wrap:anywhere]", goesTo ? "text-hold" : "text-muted")}>{goesTo ? `Test: goes to ${goesTo}, not to the prospect.` : `Goes to ${active.contacts?.email} right away.`}</p>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {active.kind === "outreach" && (
                    <Button variant="primary" disabled={!!busy || (!tags.length && !note)} title={!tags.length && !note ? "Pick a reason or write a note first" : undefined} onClick={() => act("redraft")}>
                      {busy === "redraft" && <Loader2 className="size-4 animate-spin" aria-hidden />}Reject and write a new draft
                    </Button>
                  )}
                  <Button variant="danger" disabled={!!busy} onClick={() => act("reject")}>
                    {busy === "reject" && <Loader2 className="size-4 animate-spin" aria-hidden />}{active.kind === "outreach" ? "Reject, don't contact" : "Reject, I'll reply myself"}
                  </Button>
                  <Button variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button>
                </div>
              )}
            </div>
          </div>

          <Dossier item={active} />
        </div>
      )}
    </div>
  );
}

function DiffPreview({ before, after }: { before: string; after: string }) {
  const parts = diffWords(before, after);
  return (
    <div className="mt-3 rounded-[12px] border border-line bg-surface px-4 py-3 md:px-5">
      <h3 className="mb-1.5 text-[14px] font-medium">Your changes</h3>
      <p className="text-[13px] leading-relaxed whitespace-pre-wrap">
        {parts.map((p, i) => (
          <span key={i} className={clsx(p.added && "bg-go-soft text-go underline", p.removed && "bg-stop-soft text-stop line-through", !p.added && !p.removed && "text-muted")}>
            {!p.added && !p.removed && p.value.length > 90 ? `${i === 0 ? "" : p.value.slice(0, 35)} … ${i === parts.length - 1 ? "" : p.value.slice(-35)}` : p.value}
          </span>
        ))}
      </p>
    </div>
  );
}

/** Everything needed to judge the draft without leaving the page. */
function Dossier({ item }: { item: ReviewItem }) {
  const c = item.companies;
  const ev = c.evidence || {};
  const split = [...(c.signals || [])].sort((a, b) => b.points - a.points);
  const off = deduction(c.signals, c.score, ev.flags);
  const quotes = Array.from(
    new Map(
      [...(ev.hooks || []).map((h) => ({ q: h.quote || h.fact, url: h.url })), ...(ev.funding?.quote ? [{ q: ev.funding.quote, url: ev.funding.url }] : [])]
        .map((x) => [x.q.trim().toLowerCase(), x] as const),
    ).values(),
  ).slice(0, 4);
  const intent = item.prompt_meta.classification?.intent.replace(/_/g, " ");
  return (
    <aside aria-label="Background" className="self-start rounded-[12px] border border-line bg-surface [&>section]:border-t [&>section]:border-line [&>section]:px-4 [&>section]:py-4 [&>section:first-child]:border-0">
      {item.kind === "reply" && item.prompt_meta.classification && (
        <section>
          <h2 className="mb-1.5 text-[15px] font-semibold">How the agent read the reply</h2>
          <Pill tone="accent">{intent ? intent[0].toUpperCase() + intent.slice(1) : "Unclear"}</Pill>
          <p className="mt-1.5 text-muted">{item.prompt_meta.classification.summary}</p>
        </section>
      )}
      {item.kind === "outreach" && (
        <section>
          <h2 className="text-[15px] font-semibold">Check the claims</h2>
          <p className="mt-0.5 text-[13px] text-muted">These are the exact words found. Cut any claim that isn&apos;t here.</p>
          {quotes.length ? <ul className="mt-3 flex flex-col gap-3">{quotes.map((h, i) => <li key={i}><Quote text={h.q} url={h.url} /></li>)}</ul> : <p className="mt-2 text-stop">No quotes were saved for this company. Check the facts yourself before sending.</p>}
          {item.prompt_meta.hook_used && <p className="mt-3 text-[13px] text-muted"><b className="font-medium text-ink">Opener used:</b> {item.prompt_meta.hook_used}</p>}
        </section>
      )}
      <section>
        <h2 className="text-[15px] font-semibold"><TextLink href={`/companies/${c.id}`}>{c.name}</TextLink></h2>
        <p className="text-[13px] text-muted">{[c.funding_stage || "Stage unknown", c.segment, c.domain].filter(Boolean).join(" · ")}</p>
        {ev.product_summary && <p className="mt-2 text-ink-2">{ev.product_summary}</p>}
        <div className="mt-3"><ScoreBar signals={c.signals || []} score={c.score} /></div>
        {split.length > 0 && <ul className="mt-2 text-[13px]">{split.map((s) => <li key={s.key} className="flex justify-between gap-3 py-0.5"><span className="text-muted">{s.label}</span><span className="tabular font-medium">{s.points}/{s.max}</span></li>)}{off && <li className="flex justify-between gap-3 py-0.5"><span className="text-muted">{off.why}</span><span className="tabular font-medium text-stop">{off.text}</span></li>}</ul>}
      </section>
      <section className="text-[13px] text-muted">
        {item.corrections_used.length ? `Written using ${item.corrections_used.length} of your past corrections from similar companies.` : "No similar corrections yet. Your edits here become the first."}
      </section>
    </aside>
  );
}
