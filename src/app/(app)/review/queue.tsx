"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, X, Loader2, CalendarCheck, RotateCcw } from "lucide-react";
import { diffWords } from "diff";
import clsx from "clsx";
import { Button, post } from "@/components/client";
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

export function ReviewQueue({ items, timezone }: { items: ReviewItem[]; timezone: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<"outreach" | "reply">(items.some((i) => i.kind === "outreach") || !items.length ? "outreach" : "reply");
  const list = useMemo(() => items.filter((i) => i.kind === tab), [items, tab]);
  const [activeId, setActiveId] = useState<string | null>(list[0]?.id || null);
  const active = list.find((i) => i.id === activeId) || list[0] || null;

  const [subject, setSubject] = useState(active?.subject || "");
  const [body, setBody] = useState(active?.body || "");
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "approve" | "reject" | "redraft">(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setSubject(active?.subject || "");
    setBody(active?.body || "");
    setTags([]); setNote(""); setError(null); setRejecting(false);
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const edited = !!active && (subject !== active.subject || body !== active.body);

  async function act(kind: "approve" | "reject" | "redraft") {
    if (!active) return;
    setBusy(kind); setError(null);
    try {
      if (kind === "approve") await post(`/api/drafts/${active.id}/approve`, { subject, body, tags, note });
      else await post(`/api/drafts/${active.id}/reject`, { tags, note, redraft: kind === "redraft" });
      const idx = list.findIndex((i) => i.id === active.id);
      setActiveId(list[idx + 1]?.id || list[idx - 1]?.id || null);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // keyboard: J/K move, A approve, E edit, R reject — ignored while typing
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || e.metaKey || e.ctrlKey) return;
      const idx = list.findIndex((i) => i.id === active?.id);
      if (e.key === "j") setActiveId(list[Math.min(list.length - 1, idx + 1)]?.id || null);
      if (e.key === "k") setActiveId(list[Math.max(0, idx - 1)]?.id || null);
      if (e.key === "e") { e.preventDefault(); bodyRef.current?.focus(); }
      if (e.key === "a" && !busy) act("approve");
      if (e.key === "r") setRejecting(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const counts = { outreach: items.filter((i) => i.kind === "outreach").length, reply: items.filter((i) => i.kind === "reply").length };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Draft type" className="inline-flex gap-0.5 rounded-[9px] bg-sunken p-0.5">
          {(["outreach", "reply"] as const).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => { setTab(k); setActiveId(items.find((i) => i.kind === k)?.id || null); }}
              className={clsx("rounded-[7px] px-3 py-1 text-[13px] transition-colors duration-100", tab === k ? "bg-surface font-medium text-ink shadow-[var(--shadow-card)]" : "text-muted hover:text-ink")}
            >
              {k === "outreach" ? "First emails" : "Agent replies"} <span className="tabular ml-0.5 text-faint">{counts[k]}</span>
            </button>
          ))}
        </div>
        <span className="ml-auto hidden items-center gap-3 text-[12px] text-faint md:flex">
          <span className="flex items-center gap-1"><span className="kbd">J</span><span className="kbd">K</span> move</span>
          <span className="flex items-center gap-1"><span className="kbd">E</span> edit</span>
          <span className="flex items-center gap-1"><span className="kbd">A</span> approve</span>
          <span className="flex items-center gap-1"><span className="kbd">R</span> reject</span>
        </span>
      </div>

      {!active ? (
        <div className="rounded-[10px] border border-line bg-surface px-6 py-16 text-center shadow-[var(--shadow-card)]">
          <p className="font-medium">{tab === "outreach" ? "No drafts to review" : "No agent replies waiting"}</p>
          <p className="mx-auto mt-1 max-w-[50ch] text-muted">
            {tab === "outreach" ? "Drafts appear here once a qualified company has a verified decision-maker." : "When a prospect replies, the agent drafts the next message here for your approval."}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[220px_minmax(0,1fr)_320px]">
          {/* list */}
          <ol className="flex max-h-[70vh] gap-2 self-start overflow-x-auto lg:col-span-2 xl:col-span-1 xl:block xl:overflow-hidden xl:overflow-y-auto xl:rounded-[10px] xl:border xl:border-line xl:bg-surface">
            {list.map((i) => (
              <li key={i.id}>
                <button onClick={() => setActiveId(i.id)} aria-current={i.id === active.id ? "true" : undefined} className={clsx("relative w-full min-w-[180px] rounded-[8px] border border-line px-3.5 py-2.5 text-left xl:rounded-none xl:border-0 xl:border-b", i.id === active.id ? "bg-accent-soft before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r before:bg-accent" : "bg-surface hover:bg-paper")}>
                  <div className="truncate text-[13px] font-medium">{i.companies.name}</div>
                  <div className="truncate text-[12px] text-muted">{i.kind === "reply" ? i.prompt_meta.classification?.intent?.replace("_", " ") : i.contacts?.position}</div>
                </button>
              </li>
            ))}
          </ol>

          {/* letter */}
          <div className="min-w-0">
            {active.kind === "reply" && active.messages.length > 0 && (
              <div className="mb-3 rounded-[10px] border border-line bg-surface">
                <div className="border-b border-line px-4 py-2 text-[12px] text-muted">Thread so far</div>
                <div className="max-h-[220px] overflow-y-auto">
                  {active.messages.map((m, i) => (
                    <div key={i} className={clsx("border-b border-line px-4 py-2.5 text-[13px] whitespace-pre-wrap last:border-0", m.direction === "inbound" && "bg-mark-soft")}>
                      <div className="mb-0.5 text-[11px] font-medium text-muted">{m.direction === "inbound" ? "Prospect" : "You"}</div>
                      {m.body.slice(0, 800)}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="overflow-hidden rounded-[12px] border border-line bg-surface shadow-[var(--shadow-pop)]">
              <div className="border-b border-line bg-paper/60 px-6 py-3 text-[13px]">
                <div className="flex gap-2"><span className="w-14 text-faint">To</span><span>{[active.contacts?.first_name, active.contacts?.last_name].filter(Boolean).join(" ")} &lt;{active.contacts?.email}&gt;</span></div>
                <label className="mt-1.5 flex items-center gap-2">
                  <span className="w-14 text-faint">Subject</span>
                  <input value={subject} onChange={(e) => setSubject(e.target.value)} className="min-w-0 flex-1 rounded border border-transparent px-1 py-0.5 font-medium hover:border-line focus:border-line-strong" />
                </label>
              </div>
              <textarea
                ref={bodyRef}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={14}
                aria-label="Email body"
                style={{ fieldSizing: "content" } as React.CSSProperties}
                className="letter block min-h-[320px] w-full resize-y px-6 py-5 outline-none"
              />
              {active.pending_action?.type === "book_meeting" && active.pending_action.start && (
                <div className="flex items-center gap-2 border-t border-line bg-accent-soft px-5 py-2.5 text-[13px] text-accent">
                  <CalendarCheck className="size-4" /> Approving also sends a calendar invite for {new Intl.DateTimeFormat("en-GB", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(active.pending_action.start))}.
                </div>
              )}
            </div>

            {edited && <DiffPreview before={`${active.subject}\n\n${active.body}`} after={`${subject}\n\n${body}`} />}

            <div className="mt-3 rounded-[10px] border border-line bg-surface px-4 py-3">
              <div className="text-[13px] font-medium">{rejecting ? "Why are you rejecting it?" : "What did you change, and why? (optional)"}</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {TAGS.map((t) => (
                  <button key={t} aria-pressed={tags.includes(t)} onClick={() => setTags((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))} className={clsx("rounded-full border px-2.5 py-0.5 text-[12px] transition-colors duration-100", tags.includes(t) ? "border-ink bg-ink text-white" : "border-line-strong bg-surface text-muted hover:border-faint hover:text-ink")}>
                    {t}
                  </button>
                ))}
              </div>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note the next draft should learn from" className="mt-2 w-full rounded-[7px] border border-line-strong px-2.5 py-1.5 text-[13px] focus:border-accent focus:outline-none" />
            </div>

            {error && <p className="mt-2 text-[13px] text-stop">{error}</p>}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!rejecting ? (
                <>
                  <Button variant="primary" disabled={!!busy} onClick={() => act("approve")}>
                    {busy === "approve" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                    {edited ? "Send edited version" : "Approve and send"}
                    <span className="ml-1 rounded-[4px] bg-white/15 px-1 text-[11px] leading-[16px]" aria-hidden>A</span>
                  </Button>
                  {edited && <Button variant="ghost" onClick={() => { setSubject(active.subject); setBody(active.body); }}><RotateCcw className="size-3.5" />Undo edits</Button>}
                  <Button variant="danger" className="ml-auto" disabled={!!busy} onClick={() => setRejecting(true)}><X className="size-3.5" />Reject<span className="kbd ml-1 border-stop/25 text-stop" aria-hidden>R</span></Button>
                </>
              ) : (
                <>
                  {active.kind === "outreach" && (
                    <Button variant="primary" disabled={!!busy || (!tags.length && !note)} onClick={() => act("redraft")}>
                      {busy === "redraft" && <Loader2 className="size-3.5 animate-spin" />}Reject and write a new draft
                    </Button>
                  )}
                  <Button variant="danger" disabled={!!busy} onClick={() => act("reject")}>
                    {busy === "reject" && <Loader2 className="size-3.5 animate-spin" />}{active.kind === "outreach" ? "Reject, don't contact" : "Reject, I'll reply myself"}
                  </Button>
                  <Button variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button>
                </>
              )}
            </div>
          </div>

          {/* dossier */}
          <aside className="flex flex-col gap-3">
            <Dossier item={active} />
          </aside>
        </div>
      )}
    </div>
  );
}

function DiffPreview({ before, after }: { before: string; after: string }) {
  const parts = diffWords(before, after);
  return (
    <div className="mt-3 rounded-[10px] border border-line bg-surface px-4 py-3">
      <div className="mb-1.5 text-[12px] text-muted">Your changes</div>
      <p className="text-[13px] leading-relaxed whitespace-pre-wrap">
        {parts.map((p, i) => (
          <span key={i} className={clsx(p.added && "bg-go-soft text-go", p.removed && "bg-stop-soft text-stop line-through", !p.added && !p.removed && "text-muted")}>
            {!p.added && !p.removed && p.value.length > 90 ? `${i === 0 ? "" : p.value.slice(0, 35)} … ${i === parts.length - 1 ? "" : p.value.slice(-35)}` : p.value}
          </span>
        ))}
      </p>
    </div>
  );
}

function Dossier({ item }: { item: ReviewItem }) {
  const c = item.companies;
  const ev = c.evidence || {};
  const top = (c.signals || []).filter((s) => s.points > 0).sort((a, b) => b.points - a.points).slice(0, 3);
  return (
    <>
      <div className="rounded-[10px] border border-line bg-surface px-4 py-3">
        <a href={`/companies/${c.id}`} className="font-semibold hover:underline">{c.name}</a>
        <div className="text-[12px] text-faint">{c.domain} · {c.funding_stage || "stage unknown"}{c.segment ? ` · ${c.segment}` : ""}</div>
        {ev.product_summary && <p className="mt-2 text-[13px] text-muted">{ev.product_summary}</p>}
        <div className="mt-2 text-[13px]"><span className="tabular font-semibold">{c.score ?? "—"}</span> <span className="text-muted">ICP score</span></div>
      </div>

      {item.kind === "reply" && item.prompt_meta.classification && (
        <div className="rounded-[10px] border border-line bg-surface px-4 py-3 text-[13px]">
          <div className="font-medium">Agent read the reply as: {item.prompt_meta.classification.intent.replace("_", " ")}</div>
          <p className="mt-1 text-muted">{item.prompt_meta.classification.summary}</p>
        </div>
      )}

      {item.kind === "outreach" && (
        <div className="rounded-[10px] border border-line bg-surface px-4 py-3">
          <div className="mb-1.5 text-[13px] font-medium">What the email is built on</div>
          {item.prompt_meta.hook_used && <p className="mb-2 text-[13px] text-muted">Opener: {item.prompt_meta.hook_used}</p>}
          <ul className="flex flex-col gap-2.5">
            {Array.from(
              new Map(
                [...(ev.hooks || []).map((h) => ({ q: h.quote || h.fact, url: h.url })), ...(ev.funding?.quote ? [{ q: ev.funding.quote, url: ev.funding.url }] : [])]
                  .map((x) => [x.q.trim().toLowerCase(), x] as const),
              ).values(),
            ).slice(0, 4).map((h, i) => (
              <li key={i} className="text-[13px]">
                <span className="mark">“{h.q}”</span>
                {h.url && <a href={h.url} target="_blank" rel="noreferrer" className="ml-1 text-[12px] text-accent hover:underline">source</a>}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[12px] text-faint">Check every claim in the draft against these quotes. If a claim isn&apos;t here, cut it.</p>
        </div>
      )}

      {top.length > 0 && (
        <div className="rounded-[10px] border border-line bg-surface px-4 py-3">
          <div className="mb-1 text-[13px] font-medium">Strongest signals</div>
          {top.map((s) => (
            <div key={s.key} className="py-1 text-[13px]"><span className="tabular font-semibold">{s.points}/{s.max}</span> <span className="text-muted">{s.label}</span></div>
          ))}
        </div>
      )}

      <div className="rounded-[10px] border border-line bg-surface px-4 py-3 text-[13px] text-muted">
        {item.corrections_used.length ? `Written using ${item.corrections_used.length} of your past corrections from similar companies.` : "No similar past corrections yet. Your edits here become the first."}
      </div>
    </>
  );
}
