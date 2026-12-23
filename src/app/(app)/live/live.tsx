"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Send, Radio, CalendarCheck } from "lucide-react";
import clsx from "clsx";
import { Button, post } from "@/components/client";
import { Panel, Pill, StatusPill, hostPath, stateTone } from "@/components/ui";
import type { LiveSnapshot } from "@/lib/live";

const NEED = 3;
const LABEL: Record<string, string> = {
  interested: "Interested", proposed_time: "Proposed a time", question: "Asked a question", ambiguous: "Unclear", not_interested: "Not interested",
  unsubscribe: "Asked to stop", out_of_office: "Out of office", other: "Other",
};
const LABEL_TONE: Record<string, string> = { interested: "go", proposed_time: "go", question: "accent", ambiguous: "hold", not_interested: "stop", unsubscribe: "stop", out_of_office: "plain", other: "plain" };

export function Live({ initial }: { initial: LiveSnapshot }) {
  const [d, setD] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [pass, setPass] = useState<{ busy: boolean; line: string | null }>({ busy: false, line: null });
  const passTried = useRef(false);

  const refresh = useCallback(async () => {
    const r = await fetch("/api/live", { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `The page could not update (${r.status})`);
    setD(j as LiveSnapshot);
  }, []);

  // Show changes every 2 seconds.
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      try { await refresh(); } catch { /* next round tries again */ }
      if (!stop) timer = setTimeout(loop, 2000);
    };
    timer = setTimeout(loop, 1000);
    return () => { stop = true; clearTimeout(timer); };
  }, [refresh]);

  // While demo mode is on, check the inbox every 3 seconds. A check that is still answering doesn't hold up the next one.
  const on = d.demo.on;
  useEffect(() => {
    if (!on) return;
    let running = 0, n = 0;
    const check = async () => {
      if (running >= 3) return;
      running++;
      try {
        const r = await post<{ errors: string[] }>("/api/live/sync", { bookings: n++ % 10 === 0 });
        setProblem(r.errors?.[0] || null);
      } catch (e) { setProblem((e as Error).message); } finally { running--; }
    };
    check();
    const t = setInterval(check, 3000);
    return () => clearInterval(t);
  }, [on]);

  // Finish companies already in the queue, then look for new ones if there are still too few.
  const runPass = useCallback(async (findNew: boolean) => {
    setPass({ busy: true, line: "Working on the queue…" });
    const drain = async () => {
      for (let i = 0; i < 20; i++) {
        const t = await post<{ processed: number; remaining: number }>("/api/pipeline/tick");
        setPass({ busy: true, line: `Researching and scoring, ${t.remaining} left` });
        if (!t.remaining || !t.processed) break;
      }
    };
    try {
      await drain();
      const ready = findNew ? 0 : ((await (await fetch("/api/live", { cache: "no-store" })).json()) as LiveSnapshot).companies.length;
      if (findNew || (on && ready < NEED)) {
        setPass({ busy: true, line: "Looking for more companies…" });
        const r = await post<{ stats: { added: number } }>("/api/pipeline/discover");
        setPass({ busy: true, line: `Found ${r.stats.added} new companies. Researching them…` });
        await drain();
      }
      setPass({ busy: false, line: "Qualification pass finished" });
    } catch (e) { setPass({ busy: false, line: (e as Error).message }); }
  }, [on]);
  const short = d.companies.length < NEED;
  const waiting = d.queued > 0;
  useEffect(() => {
    if ((waiting || (short && on)) && !passTried.current) { passTried.current = true; runPass(false); }
  }, [on, short, waiting, runPass]);

  const readings = d.threads.flatMap((t) => t.messages.filter((m) => m.direction === "inbound").map((m) => ({ ...m, company: t.company })))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  return (
    <>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] leading-7 font-semibold tracking-[-0.015em]">Live</h1>
          <p className="mt-0.5 text-[13px] text-muted">First emails need your click. {on ? "The agent answers replies from the demo inbox by itself." : "Agent replies need your click too, until demo mode is on."}</p>
        </div>
        <DemoSwitch d={d} onChange={refresh} />
      </header>
      {problem && on && <div role="alert" className="mb-4 rounded-[10px] border border-stop/30 bg-stop-soft px-4 py-2.5 text-[13px] text-stop">{problem}</div>}

      <Counters d={d} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Companies that fit" aside={<span className="flex items-center gap-2 text-muted">{pass.line && <span role="status">{pass.line}</span>}<Button disabled={pass.busy} onClick={() => runPass(true)}>{pass.busy && <Loader2 className="size-3.5 animate-spin" />}Find more</Button></span>}>
          <Scroll>
            {d.companies.map((c) => (
              <div key={c.id} className="border-t border-line px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <a href={`/companies/${c.id}`} className="font-semibold hover:underline">{c.name}</a>
                  <span className="tabular text-[13px] font-semibold text-go">{c.score}</span>
                  <span className="text-[12px] text-muted">{[c.stage, c.size ? `${c.size} people` : null].filter(Boolean).join(" · ")}</span>
                  <span className="ml-auto"><StatusPill status={c.status} /></span>
                </div>
                {c.contact && <div className="mt-0.5 text-[13px] text-muted">{c.contact.name}, {c.contact.position} <span className="ml-1 rounded bg-hold-soft px-1.5 py-px text-[11px] font-medium text-hold">Demo only</span></div>}
                <ul className="mt-1.5 flex flex-col gap-1">
                  {c.reasons.map((r) => (
                    <li key={r.label} className="text-[13px]"><span className="font-medium">{r.label}:</span> <span className="text-muted">{r.reason}</span>{r.url && <a href={r.url} target="_blank" rel="noreferrer" className="ml-1.5 text-[12px] text-accent hover:underline">{hostPath(r.url)}</a>}</li>
                  ))}
                </ul>
                {c.source && <a href={c.source} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[12px] text-accent hover:underline">Funding source: {hostPath(c.source)}</a>}
              </div>
            ))}
            {!d.companies.length && <None>No companies are ready yet{d.queued ? `; ${d.queued} are being worked on` : ""}.</None>}
          </Scroll>
        </Panel>

        <Panel title="Review and send" aside={<span className="text-muted">{d.drafts.length} waiting</span>}>
          <Scroll>
            {d.drafts.map((x) => <DraftCard key={x.id} draft={x} onDone={refresh} />)}
            {!d.drafts.length && <None>Nothing to review.</None>}
          </Scroll>
        </Panel>

        <Panel title="Conversations" aside={<span className="text-muted">{d.threads.length}</span>}>
          <Scroll>
            {d.threads.map((t) => <Conversation key={t.id} t={t} />)}
            {!d.threads.length && <None>Emails you send appear here.</None>}
          </Scroll>
        </Panel>

        <Panel title="What the agent read">
          <Scroll>
            {readings.map((m) => {
              const c = m.classification;
              return (
                <div key={m.id} className="border-t border-line px-4 py-3">
                  <div className="flex items-center gap-2">
                    {c ? <Pill tone={LABEL_TONE[c.intent] || "plain"}>{LABEL[c.intent] || c.intent}</Pill> : <Pill tone="hold">Reading…</Pill>}
                    <span className="text-[13px] font-medium">{m.company}</span>
                    <Clock at={m.at} tz={d.timezone} />
                  </div>
                  {c && <p className="mt-1.5 text-[13px] text-muted">{c.reason || c.summary}{c.risk ? ` Risk: ${c.risk.replace(/_/g, " ")}.` : ""}</p>}
                  {c?.quote && <p className="mt-1 text-[13px]"><span className="mark">“{c.quote}”</span></p>}
                </div>
              );
            })}
            {!readings.length && <None>When a reply arrives, the label, the reason and the exact words show here.</None>}
          </Scroll>
        </Panel>

        <Panel title="Action log">
          <Scroll>
            <ol>
              {d.log.map((l) => (
                <li key={l.id} className={clsx("flex items-start gap-2 border-t border-line px-4 py-2 text-[13px]", l.silent && "bg-hold-soft", !l.ok && "text-stop")}>
                  <span className="min-w-0 flex-1 break-words">{l.company && <span className="font-medium">{l.company}: </span>}{l.text}</span>
                  <Clock at={l.at} tz={d.timezone} />
                </li>
              ))}
            </ol>
            {!d.log.length && <None>Every step the agent takes, including when it stays silent.</None>}
          </Scroll>
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel title="Meetings">
            {d.meetings.map((m) => (
              <div key={m.id} className="flex items-start gap-2.5 border-t border-line px-4 py-3">
                <CalendarCheck className="mt-0.5 size-4 shrink-0 text-go" aria-hidden />
                <div className="min-w-0 flex-1 text-[13px]"><div className="font-medium">{[m.person, m.company].filter(Boolean).join(", ")}</div><div className="text-muted">{when(m.start, d.timezone)}</div></div>
                <Pill tone="go">{m.via}</Pill>
              </div>
            ))}
            {!d.meetings.length && <None>No meetings booked yet.</None>}
          </Panel>
          <Panel title="Disagreement score" aside={<a className="text-accent hover:underline" href="/learning">Details</a>}>
            <div className="px-4 pb-4">
              <div className="flex items-baseline gap-2"><span className="tabular text-[28px] font-semibold">{d.disagreement.session ?? d.disagreement.all ?? "–"}</span><span className="text-[13px] text-muted">{d.disagreement.session != null ? `this session, ${d.disagreement.sessionN} reviewed` : `all time, ${d.disagreement.n} reviewed`}</span></div>
              <p className="mt-1 text-[12.5px] text-muted">How much you changed the drafts: 0 is sent as written, 100 is rejected. {d.disagreement.n < 10 && "Too few reviews to show a trend yet."}</p>
              <ul className="mt-2 flex flex-col gap-1.5">
                {d.disagreement.recent.map((r) => (
                  <li key={r.at} className="flex items-center gap-2 text-[12.5px]"><span className="w-28 truncate">{r.company}</span><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken"><span className="block h-full bg-accent" style={{ width: `${r.score}%` }} /></span><span className="tabular w-7 text-right">{r.score}</span></li>
                ))}
              </ul>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function DemoSwitch({ d, onChange }: { d: LiveSnapshot; onChange: () => Promise<void> }) {
  const [inbox, setInbox] = useState(d.demo.inbox);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function set(on: boolean) {
    setBusy(true); setErr(null);
    try { await post("/api/demo", { on, inbox }); await onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {d.demo.on ? (
        <>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-go-soft px-2.5 py-1 text-[12.5px] font-medium text-go"><Radio className="size-3.5 animate-pulse" aria-hidden />All email goes to {d.demo.inbox}</span>
          <Button disabled={busy} onClick={() => set(false)}>Turn demo mode off</Button>
        </>
      ) : (
        <>
          <input type="email" aria-label="Demo inbox" placeholder="Demo inbox address" value={inbox} onChange={(e) => setInbox(e.target.value)} className="h-8 w-64 rounded-[7px] border border-line-strong bg-surface px-2.5 text-[13px] focus:border-accent focus:outline-none" />
          <Button variant="primary" disabled={busy || !inbox} onClick={() => set(true)}>{busy && <Loader2 className="size-3.5 animate-spin" />}Turn demo mode on</Button>
        </>
      )}
      {err && <span role="alert" className="w-full text-right text-[12.5px] text-stop">{err}</span>}
    </div>
  );
}

function Counters({ d }: { d: LiveSnapshot }) {
  const c = d.counters;
  const items: [string, string][] = [
    ["Emails sent", String(c.emails)], ["Replies received", String(c.replies)], ["Meetings booked", String(c.meetings)],
    ["Typical reply time", c.replySeconds == null ? "–" : c.replySeconds < 90 ? `${c.replySeconds}s` : `${Math.round(c.replySeconds / 60)} min`],
  ];
  return (
    <dl className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-line bg-line shadow-[var(--shadow-card)] md:grid-cols-4">
      {items.map(([k, v]) => <div key={k} className="bg-surface px-4 py-3"><dt className="text-[12.5px] text-muted">{k}</dt><dd className="tabular mt-0.5 text-[26px] leading-tight font-semibold">{v}</dd></div>)}
    </dl>
  );
}

function DraftCard({ draft, onDone }: { draft: LiveSnapshot["drafts"][number]; onDone: () => Promise<void> }) {
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const edited = subject !== draft.subject || body !== draft.body;
  return (
    <div className="border-t border-line px-4 py-3">
      <div className="mb-1.5 flex items-center gap-2"><span className="font-semibold">{draft.company}</span><Pill tone={draft.kind === "reply" ? "hold" : "accent"}>{draft.kind === "reply" ? "Reply, needs you" : "First email"}</Pill></div>
      {draft.summary && <p className="mb-1.5 text-[12.5px] text-muted">{draft.summary}</p>}
      <input aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} className="w-full rounded-t-[7px] border border-line-strong bg-paper px-2.5 py-1.5 text-[13px] font-medium focus:outline-none" />
      <textarea aria-label="Email body" value={body} onChange={(e) => setBody(e.target.value)} rows={9} className="block w-full resize-y rounded-b-[7px] border border-t-0 border-line-strong bg-surface px-2.5 py-2 text-[13.5px] leading-relaxed focus:outline-none" />
      <div className="mt-2 flex items-center gap-2">
        <Button variant="primary" disabled={busy} onClick={async () => {
          setBusy(true); setErr(null);
          try { await post(`/api/drafts/${draft.id}/approve`, { subject, body, tags: [], note: "" }); await onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); }
        }}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}{edited ? "Send edited version" : "Send"}</Button>
        {err && <span role="alert" className="text-[12.5px] text-stop">{err}</span>}
      </div>
    </div>
  );
}

function Conversation({ t }: { t: LiveSnapshot["threads"][number] }) {
  const tone = stateTone(t.state);
  return (
    <details open className="border-t border-line px-4 py-3">
      <summary className="flex cursor-pointer items-center gap-2 text-[13px]"><span className="font-semibold">{t.company}</span><span className="truncate text-muted">{t.person}</span><span className="ml-auto"><Pill tone={tone.tone}>{tone.label}</Pill></span></summary>
      <ol className="mt-2 flex flex-col gap-2">
        {t.messages.map((m) => (
          <li key={m.id} className={clsx("max-w-[92%] rounded-[9px] px-3 py-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap", m.direction === "inbound" ? "self-start bg-mark-soft" : "self-end bg-accent-soft")}>
            <span className="mb-0.5 block text-[11.5px] font-medium text-muted">{m.direction === "inbound" ? "Prospect" : "Us"}</span>{m.body}
          </li>
        ))}
      </ol>
    </details>
  );
}

function Scroll({ children }: { children: React.ReactNode }) { return <div className="max-h-[440px] overflow-y-auto">{children}</div>; }
function None({ children }: { children: React.ReactNode }) { return <p className="border-t border-line px-4 py-6 text-center text-[13px] text-muted">{children}</p>; }
function Clock({ at, tz }: { at: string; tz: string }) {
  return <time dateTime={at} suppressHydrationWarning className="tabular ml-auto shrink-0 text-[12px] text-faint">{new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(at))}</time>;
}
function when(iso: string, tz: string) {
  const s = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));
  return `${s}${tz === "Asia/Kolkata" ? " IST" : ""}`;
}
