import Link from "next/link";
import { notFound } from "next/navigation";
import { format } from "date-fns";
import { db } from "@/lib/db";
import { PageHeader, Panel, StatusPill, ScoreBar, Quote, Pill, hostPath, Empty } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { AddContact } from "./add-contact";
import type { Evidence, SignalScore } from "@/lib/types";

const LADDER = ["", "Security / Compliance lead", "IT / Infrastructure head", "CTO / VP Engineering", "Founder / CEO"];

function Answer({ label, fact, render }: { label: string; fact?: { value: unknown; quote?: string | null; url?: string | null } | null; render?: (v: unknown) => string }) {
  const known = fact && fact.value !== null && fact.value !== undefined;
  return (
    <div className="grid grid-cols-[160px_1fr] gap-4 border-t border-line px-4 py-3">
      <div className="pt-px text-[12.5px] text-faint">{label}</div>
      <div>
        {known ? <div className="font-medium">{render ? render(fact!.value) : String(fact!.value)}</div> : <div className="text-faint">Not found on the pages read</div>}
        {known && <div className="mt-1"><Quote text={fact!.quote} url={fact!.url} /></div>}
      </div>
    </div>
  );
}

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { data: c } = await db().from("companies").select("*").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ data: contacts }, { data: drafts }, { data: calls }, { data: threads }] = await Promise.all([
    db().from("contacts").select("*").eq("company_id", id).order("created_at", { ascending: false }),
    db().from("drafts").select("id,kind,subject,status,disagreement,created_at").eq("company_id", id).order("created_at", { ascending: false }),
    db().from("tool_calls").select("tool,status,error,created_at,duration_ms").eq("company_id", id).order("created_at", { ascending: false }).limit(40),
    db().from("threads").select("id").eq("company_id", id).limit(1),
  ]);
  const ev = (c.evidence || {}) as Evidence;
  const signals = (c.signals || []) as SignalScore[];
  const contact = contacts?.[0];
  const canRelease = ["flagged", "blocked", "needs_triage"].includes(c.status);

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-[12.5px] text-faint"><Link href="/companies" className="hover:text-ink">Companies</Link> <span aria-hidden>/</span> <span className="text-muted">{c.name}</span></nav>
      <PageHeader
        title={c.name}
        sub={<>
          <a href={`https://${c.domain}`} target="_blank" rel="noreferrer" className="text-accent hover:underline">{c.domain}</a>
          {ev.product_summary ? ` — ${ev.product_summary}` : ""}
        </>}
        actions={<>
          {canRelease && <ActionButton url={`/api/companies/${id}`} body={{ action: "release" }} variant="primary" confirm="Continue this company to contact discovery and drafting?">Continue anyway</ActionButton>}
          {c.status === "failed" && <ActionButton url={`/api/companies/${id}`} body={{ action: "retry" }} variant="primary">Retry</ActionButton>}
          {c.status === "in_review" && <Link href="/review" className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-[13px] font-medium text-white">Review draft</Link>}
          {threads?.[0] && <Link href={`/conversations/${threads[0].id}`} className="inline-flex h-8 items-center rounded-[10px] border border-line-strong bg-surface px-3 text-[13px] font-medium">Conversation</Link>}
          {!["dropped", "sent", "replied", "meeting"].includes(c.status) && <ActionButton url={`/api/companies/${id}`} body={{ action: "drop" }} variant="ghost" confirm="Drop this company?">Drop</ActionButton>}
          <ActionButton url={`/api/companies/${id}`} body={{ action: "rescore" }} variant="ghost" confirm="Research and score this company again? This uses Tavily and Gemini credits.">Research again</ActionButton>
        </>}
      />

      <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[10px] border border-line bg-surface px-4 py-3">
        <StatusPill status={c.status} />
        {c.status_reason && <span className="text-[13px] text-muted">{c.status_reason}</span>}
        <span className="ml-auto"><ScoreBar signals={signals} score={c.score} /></span>
      </div>

      {ev.flags?.length ? (
        <div className="mb-5 flex flex-wrap gap-2">{ev.flags.map((f) => <Pill key={f} tone="hold">{f}</Pill>)}</div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <div className="flex flex-col gap-5">
          <Panel title="Evidence map" aside={<span className="text-[12px] text-faint">{(c.pages_fetched || []).length} pages read</span>}>
            <Answer label="Funding" fact={ev.funding ? { value: [ev.funding.stage, ev.funding.amount, ev.funding.date].filter(Boolean).join(" · ") || null, quote: ev.funding.quote, url: ev.funding.url } : null} />
            <Answer label="Already certified?" fact={ev.already_certified} render={(v) => (v ? `Yes — ${(ev.already_certified?.certs || []).join(", ")}` : "No certification named")} />
            <Answer label="B2B SaaS?" fact={ev.is_b2b_saas} render={(v) => (v ? `Yes${ev.is_b2b_saas?.buyer ? ` — sells to ${ev.is_b2b_saas.buyer}` : ""}` : "No")} />
            <Answer label="Stage signal" fact={ev.stage_signal} />
            <Answer label="Headcount" fact={ev.headcount} />
          </Panel>

          <Panel title="Score breakdown">
            {signals.length ? signals.map((s) => (
              <div key={s.key} className="border-t border-line px-4 py-3">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="font-medium">{s.label}</span>
                  <span className="tabular text-muted"><span className="font-semibold text-ink">{s.points}</span> / {s.max}</span>
                </div>
                <p className="mt-0.5 text-[13px] text-muted">{s.reason}</p>
                {s.points > 0 && <div className="mt-1"><Quote text={s.quote} url={s.url} /></div>}
              </div>
            )) : <Empty title="Not scored yet" />}
          </Panel>

          {ev.hooks?.length ? (
            <Panel title="Possible openers">
              {ev.hooks.map((h, i) => (
                <div key={i} className="border-t border-line px-4 py-3">
                  <div className="text-[13px] font-medium">{h.fact}</div>
                  <div className="mt-1"><Quote text={h.quote} url={h.url} /></div>
                </div>
              ))}
            </Panel>
          ) : null}
        </div>

        <div className="flex flex-col gap-5">
          <Panel title="Decision-maker">
            {contact ? (
              <div className="px-4 py-3">
                <div className="font-medium">{[contact.first_name, contact.last_name].filter(Boolean).join(" ") || contact.email}</div>
                <div className="text-[13px] text-muted">{contact.position}</div>
                <div className="mt-2 text-[13px]">{contact.email}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Pill tone="accent">Rung {contact.ladder_rung}: {LADDER[contact.ladder_rung || 0]}</Pill>
                  <Pill tone={contact.verification === "valid" ? "go" : "hold"}>Email {contact.verification}</Pill>
                  <Pill>{contact.hunter_confidence}% confidence</Pill>
                </div>
                {(contact.source_urls || []).length > 0 && (
                  <div className="mt-2 text-[12px] text-faint">Public sources: {(contact.source_urls as string[]).map((u) => <a key={u} href={u} target="_blank" rel="noreferrer" className="mr-2 text-accent hover:underline">{hostPath(u)}</a>)}</div>
                )}
              </div>
            ) : <Empty title="No contact yet">Contacts are found after the company qualifies.</Empty>}
            {!["sent", "replied", "meeting", "closed"].includes(c.status) && <AddContact companyId={id} hasContact={!!contact} />}
          </Panel>

          <Panel title="Drafts">
            {drafts?.length ? drafts.map((d) => (
              <div key={d.id} className="flex items-center gap-3 border-t border-line px-4 py-2.5 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{d.kind === "reply" ? "Reply: " : ""}{d.subject}</span>
                {d.disagreement != null && <span className="tabular text-faint">{Math.round(d.disagreement)}</span>}
                <Pill tone={d.status === "sent" ? "go" : d.status === "rejected" || d.status === "failed" ? "stop" : d.status === "pending" ? "hold" : "plain"}>{d.status}</Pill>
              </div>
            )) : <Empty title="No drafts yet" />}
          </Panel>

          <Panel title="Pages read">
            <ul className="px-4 py-2 text-[13px]">
              {(c.pages_fetched || []).map((u: string) => <li key={u} className="py-0.5"><a href={u} target="_blank" rel="noreferrer" className="text-accent hover:underline">{hostPath(u)}</a></li>)}
              {!(c.pages_fetched || []).length && <li className="text-faint">None yet</li>}
            </ul>
          </Panel>

          <Panel title="Activity log">
            <ul className="max-h-[320px] overflow-y-auto text-[12px]">
              {(calls || []).map((t, i) => (
                <li key={i} className="flex gap-3 border-t border-line px-4 py-1.5">
                  <span className="tabular text-faint">{format(new Date(t.created_at), "d MMM HH:mm")}</span>
                  <span className={t.status === "error" ? "text-stop" : ""}>{t.tool}</span>
                  {t.error && <span className="truncate text-stop" title={t.error}>{t.error}</span>}
                </li>
              ))}
              {!calls?.length && <li className="px-4 py-2 text-faint">No calls yet</li>}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
