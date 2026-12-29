import { notFound } from "next/navigation";
import { format } from "date-fns";
import { Check } from "lucide-react";
import { db } from "@/lib/db";
import { Breadcrumb, Empty, LinkButton, PageHeader, Panel, Pill, Quote, ScoreBar, SignalList, SourceLink, StatusPill, cx, fit } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { AddContact } from "./add-contact";
import { FIELD_LABEL } from "@/lib/pipeline/facts";
import { DRAFT_STATUS, KIND_LABEL, type Evidence, type SignalScore } from "@/lib/types";

const LADDER = ["", "Security or compliance lead", "IT or infrastructure head", "CTO or VP Engineering", "Founder or CEO"];

function Answer({ label, fact, render }: { label: string; fact?: { value: unknown; quote?: string | null; url?: string | null } | null; render?: (v: unknown) => string }) {
  const known = fact && fact.value !== null && fact.value !== undefined;
  return (
    <div className="grid gap-x-4 gap-y-0.5 border-t border-line px-4 py-3.5 md:grid-cols-[150px_minmax(0,1fr)] md:px-5">
      <dt className="text-[14px] text-muted">{label}</dt>
      <dd>
        {known ? <div className="font-medium">{render ? render(fact!.value) : String(fact!.value)}</div> : <div className="text-muted">Not found on the pages read</div>}
        {known && <div className="mt-1"><Quote text={fact!.quote} url={fact!.url} /></div>}
      </dd>
    </div>
  );
}

/** How far this company got, read from what exists rather than from the status name. */
function Journey({ steps }: { steps: { label: string; done: boolean }[] }) {
  const last = steps.map((s) => s.done).lastIndexOf(true);
  return (
    <ol className="relative flex overflow-x-auto px-4 py-4 md:px-5" aria-label="Progress" tabIndex={0}>
      {steps.map((s, i) => (
        <li key={s.label} aria-current={i === last ? "step" : undefined} className="flex min-w-[84px] flex-1 flex-col gap-2">
          <span className="flex items-center">
            <span className={cx("grid size-6 shrink-0 place-items-center rounded-full border-2", i <= last ? "border-accent bg-accent text-on-accent" : "border-line-strong bg-surface")}>{i <= last && <Check className="size-3.5" strokeWidth={3} aria-hidden />}</span>
            {i < steps.length - 1 && <span className={cx("h-0.5 flex-1", i < last ? "bg-accent" : "bg-line-strong")} aria-hidden />}
          </span>
          <span className={cx("text-[13px]", i <= last ? "font-medium text-ink" : "text-muted")}>{s.label}<span className="sr-only">{i <= last ? ", done" : ", not yet"}</span></span>
        </li>
      ))}
    </ol>
  );
}

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { data: c } = await db().from("companies").select("*").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ data: contacts }, { data: drafts }, { data: calls }, { data: threads }, { data: history }] = await Promise.all([
    db().from("contacts").select("*").eq("company_id", id).order("created_at", { ascending: false }),
    db().from("drafts").select("id,kind,subject,status,disagreement,created_at").eq("company_id", id).order("created_at", { ascending: false }),
    db().from("tool_calls").select("tool,status,error,created_at,duration_ms").eq("company_id", id).order("created_at", { ascending: false }).limit(40),
    db().from("threads").select("id,state").eq("company_id", id).limit(1),
    db().from("findings").select("id,field,value,quote,url,is_current,first_seen_at,last_seen_at").eq("company_id", id).order("first_seen_at", { ascending: false }).limit(200),
  ]);
  const ev = (c.evidence || {}) as Evidence;
  const signals = (c.signals || []) as SignalScore[];
  const contact = contacts?.find((x) => x.is_primary) || contacts?.[0];
  const canRelease = ["flagged", "blocked", "needs_triage"].includes(c.status);
  const state = threads?.[0]?.state as { reply_status?: string; meeting_status?: string } | undefined;
  const steps = [
    { label: "Found", done: true },
    { label: "Researched", done: c.score != null || !!(c.pages_fetched || []).length },
    { label: "Contact", done: !!contact },
    { label: "Draft", done: !!drafts?.length },
    { label: "Sent", done: !!threads?.length || ["sent", "replied", "meeting"].includes(c.status) },
    { label: "Reply", done: ["replied", "meeting"].includes(c.status) || (!!state?.reply_status && state.reply_status !== "no_reply") },
    { label: "Meeting", done: c.status === "meeting" || state?.meeting_status === "confirmed" },
  ];
  const best = [...signals].filter((s) => s.points > 0).sort((a, b) => b.points / b.max - a.points / a.max).slice(0, 2);
  const gap = [...signals].sort((a, b) => a.points / a.max - b.points / b.max)[0];

  return (
    <>
      <Breadcrumb href="/companies" parent="Companies" here={c.name} />
      <PageHeader
        title={c.name}
        sub={<>{c.domain && <SourceLink url={`https://${c.domain}`} className="!text-[14px]" />}{ev.product_summary && <span className="block">{ev.product_summary}</span>}</>}
        actions={<>
          {!["dropped", "sent", "replied", "meeting"].includes(c.status) && <ActionButton url={`/api/companies/${id}`} body={{ action: "drop" }} variant="ghost" done={`${c.name} dropped`} confirm={`Drop ${c.name}? The agent won't contact them.`}>Drop</ActionButton>}
          <ActionButton url={`/api/companies/${id}`} body={{ action: "rescore" }} variant="secondary" done="Back in the queue for research" confirm="Research and score this company again? This uses Tavily and Gemini credits.">Research again</ActionButton>
          {threads?.[0] && <LinkButton href={`/conversations/${threads[0].id}`}>Open conversation</LinkButton>}
          {canRelease && <ActionButton url={`/api/companies/${id}`} body={{ action: "release" }} variant="primary" done={`${c.name} moves on to the next step`} confirm="Continue this company to contact discovery and drafting?">Continue anyway</ActionButton>}
          {c.status === "failed" && <ActionButton url={`/api/companies/${id}`} body={{ action: "retry" }} variant="primary" done="Back in the queue">Retry</ActionButton>}
          {c.status === "in_review" && <LinkButton href="/review" primary>Review draft</LinkButton>}
        </>}
      />

      <Panel className="mb-5">
        <div className="grid gap-x-8 gap-y-4 px-4 pt-5 pb-4 md:grid-cols-[auto_minmax(0,1fr)] md:px-5">
          <div>
            {c.score != null ? (
              <>
                <p className="flex items-baseline gap-2"><span className="text-[40px] leading-none font-semibold tracking-[-0.02em]">{c.score}</span><span className="text-muted">of 100</span><Pill tone={fit(c.score, c.tier).tone} className="self-center">{fit(c.score, c.tier).label}</Pill></p>
                <div className="mt-3"><ScoreBar bare signals={signals} score={c.score} tier={c.tier} /></div>
              </>
            ) : <p className="text-[18px] font-medium">Not scored yet</p>}
          </div>
          <div className="min-w-0">
            <StatusPill status={c.status} />
            {c.status_reason && <p className="mt-1.5 max-w-[68ch] text-ink-2">{c.status_reason}</p>}
            {best.length > 0 && <p className="mt-1.5 max-w-[68ch] text-muted"><b className="font-medium text-ink">For:</b> {best.map((b) => b.reason).join(" ")}</p>}
            {gap && gap.points < gap.max / 2 && <p className="mt-1 max-w-[68ch] text-muted"><b className="font-medium text-ink">Against:</b> {gap.reason}</p>}
            {ev.flags?.length ? <div className="mt-2.5 flex flex-wrap gap-2">{ev.flags.map((x) => <span key={x} className="rounded-[6px] bg-hold-soft px-2 py-1 text-[13px] text-hold">{x}</span>)}</div> : null}
          </div>
        </div>
        <div className="border-t border-line"><Journey steps={steps} /></div>
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="ICP score breakdown">
            {signals.length ? <div className="border-t border-line"><SignalList signals={signals} score={c.score} flags={ev.flags} /></div> : <Empty title="Not scored yet">The agent scores a company after reading its site.</Empty>}
          </Panel>

          <Panel title="What the agent checked" aside={<span className="text-muted">{(c.pages_fetched || []).length} pages read, updated {format(new Date(c.updated_at), "d MMM")}</span>}>
            <dl>
              <Answer label="Funding" fact={ev.funding ? { value: [ev.funding.stage, ev.funding.amount, ev.funding.date].filter(Boolean).join(", ") || null, quote: ev.funding.quote, url: ev.funding.url } : null} />
              <Answer label="Already certified?" fact={ev.already_certified} render={(v) => (v ? `Yes: ${(ev.already_certified?.certs || []).join(", ")}` : "No certification named on the pages read")} />
              <Answer label="B2B SaaS?" fact={ev.is_b2b_saas} render={(v) => (v ? `Yes${ev.is_b2b_saas?.buyer ? `, sells to ${ev.is_b2b_saas.buyer}` : ""}` : "No")} />
              <Answer label="Stage signal" fact={ev.stage_signal} />
              <Answer label="Headcount" fact={ev.headcount} />
              <Answer label="Based in" fact={ev.hq} />
            </dl>
          </Panel>

          <Panel title="Security hiring" aside={ev.hiring ? <SourceLink url={ev.hiring.boardUrl}>{ev.hiring.open} open roles on {ev.hiring.board[0].toUpperCase() + ev.hiring.board.slice(1)}</SourceLink> : undefined}>
            {ev.hiring?.roles.length ? (
              <ul>{ev.hiring.roles.map((r) => (
                <li key={r.url} className="border-t border-line px-4 py-3 md:px-5"><SourceLink url={r.url} className="!text-[14px] font-medium">{r.title}</SourceLink><span className="block text-[13px] text-muted">{[r.location, r.posted && `posted ${format(new Date(r.posted), "d MMM yyyy")}`].filter(Boolean).join(", ")}</span></li>
              ))}</ul>
            ) : <p className="px-4 pb-4 text-muted md:px-5">{ev.hiring ? "No security or compliance roles open right now." : ev.hiringCheckedAt ? "No job board found on Greenhouse, Lever, Ashby or Workable." : "Not checked yet."}{ev.hiringCheckedAt || ev.hiring ? ` Checked ${format(new Date(ev.hiring?.checkedAt || ev.hiringCheckedAt!), "d MMM")}.` : ""}</p>}
          </Panel>

          {ev.hooks?.length ? (
            <Panel title="Possible openers">
              <ul>
                {ev.hooks.map((h, i) => (
                  <li key={i} className="border-t border-line px-4 py-3.5 md:px-5">
                    <div className="font-medium">{h.fact}</div>
                    <div className="mt-1"><Quote text={h.quote} url={h.url} /></div>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          <Panel title="History of findings">
            {history?.length ? (
              <ol className="max-h-[420px] overflow-y-auto" tabIndex={0} aria-label="History of findings">
                {history.map((h) => (
                  <li key={h.id} className="grid gap-x-4 gap-y-0.5 border-t border-line px-4 py-3 md:grid-cols-[92px_minmax(0,1fr)] md:px-5">
                    <time dateTime={h.first_seen_at} className="tabular text-[13px] text-muted md:pt-0.5">{format(new Date(h.first_seen_at), "d MMM yyyy")}</time>
                    <div className="min-w-0">
                      <span className="text-muted">{FIELD_LABEL[h.field] || h.field}:</span> <span className={cx("[overflow-wrap:anywhere]", h.is_current ? "font-medium" : "text-muted line-through")}>{h.value}</span>
                      <span className="block text-[13px] text-muted">{h.is_current ? `Last confirmed ${format(new Date(h.last_seen_at), "d MMM yyyy")}` : `No longer true, last seen ${format(new Date(h.last_seen_at), "d MMM yyyy")}`}{h.url && <> <SourceLink url={h.url} /></>}</span>
                    </div>
                  </li>
                ))}
              </ol>
            ) : <Empty title="Nothing recorded yet">Each fact is saved with the date it was found, and kept when it changes.</Empty>}
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="Decision-maker">
            {contact ? (
              <div className="px-4 pb-4 md:px-5">
                <div className="text-[16px] font-medium">{[contact.first_name, contact.last_name].filter(Boolean).join(" ") || contact.email}</div>
                <div className="text-muted">{contact.position}</div>
                <div className="mt-2 [overflow-wrap:anywhere]">{contact.email}</div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <Pill tone={contact.verification === "valid" ? "go" : "hold"}>{contact.verification === "valid" ? "Email verified" : contact.verification === "manual" ? "Added by you" : contact.verification === "imported" ? "From your CSV" : `Email ${(contact.verification || "not checked").replace("_", " ")}`}</Pill>
                  {contact.hunter_confidence != null && <Pill>{contact.hunter_confidence}% confidence</Pill>}
                </div>
                {contact.ladder_rung ? <p className="mt-2.5 text-[13px] text-muted">Choice {contact.ladder_rung} of 4: {LADDER[contact.ladder_rung]}</p> : null}
                {(contact.source_urls || []).length > 0 && (
                  <p className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-muted">Public sources: {(contact.source_urls as string[]).map((u) => <SourceLink key={u} url={u} />)}</p>
                )}
              </div>
            ) : <Empty title="No contact yet">The agent looks for one after a company qualifies.</Empty>}
            {!["sent", "replied", "meeting", "closed"].includes(c.status) && <AddContact companyId={id} hasContact={!!contact} />}
          </Panel>

          <Panel title="Emails">
            {drafts?.length ? <ul>{drafts.map((d) => (
              <li key={d.id} className="flex items-center gap-3 border-t border-line px-4 py-3 md:px-5">
                <span className="min-w-0 flex-1"><span className="line-clamp-2">{d.subject}</span><span className="text-[13px] text-muted">{KIND_LABEL[d.kind] || d.kind}, {format(new Date(d.created_at), "d MMM")}{d.disagreement != null ? `, ${Math.round(d.disagreement)}% changed` : ""}</span></span>
                <Pill tone={DRAFT_STATUS[d.status]?.tone}>{DRAFT_STATUS[d.status]?.label || d.status}</Pill>
              </li>
            ))}</ul> : <Empty title="No emails yet" />}
          </Panel>

          <Panel>
            <details>
              <summary className="px-4 py-4 text-[15px] font-semibold md:px-5">Pages read ({(c.pages_fetched || []).length})</summary>
              <ul className="px-4 pb-4 md:px-5">
                {(c.pages_fetched || []).map((u: string) => <li key={u} className="py-1"><SourceLink url={u} /></li>)}
                {!(c.pages_fetched || []).length && <li className="text-muted">None yet</li>}
              </ul>
            </details>
            <details className="border-t border-line">
              <summary className="px-4 py-4 text-[15px] font-semibold md:px-5">Activity log ({(calls || []).length}{calls?.some((t) => t.status === "error") ? ", with errors" : ""})</summary>
              <ul className="max-h-[320px] overflow-y-auto pb-2 text-[13px]" tabIndex={0} aria-label="Activity log">
                {(calls || []).map((t, i) => (
                  <li key={i} className="flex gap-3 px-4 py-1.5 md:px-5">
                    <span className="tabular shrink-0 text-muted">{format(new Date(t.created_at), "d MMM HH:mm")}</span>
                    <span className={cx("min-w-0 [overflow-wrap:anywhere]", t.status === "error" && "text-stop")}>{t.tool}{t.error ? `: ${t.error}` : ""}</span>
                  </li>
                ))}
                {!calls?.length && <li className="px-4 py-2 text-muted md:px-5">No calls yet</li>}
              </ul>
            </details>
          </Panel>
        </div>
      </div>
    </>
  );
}
