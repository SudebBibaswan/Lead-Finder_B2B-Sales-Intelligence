import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { ChevronRight } from "lucide-react";
import { db } from "@/lib/db";
import { funnel, disagreement, costs, activity } from "@/lib/metrics";
import { weekly } from "@/lib/series";
import { ActivityChart } from "./activity-chart";
import { integrationStatus } from "@/lib/health";
import { PageHeader, Panel, Pill, StatusPill, TextLink, Empty, Notice, stateTone } from "@/components/ui";
import { RunControls } from "@/components/client";
import { KIND_LABEL, type AgentState } from "@/lib/types";

type Person = { first_name: string | null; last_name: string | null; position: string | null } | null;
const nameOf = (p: Person) => [p?.first_name, p?.last_name].filter(Boolean).join(" ");

function Task({ href, title, detail, badge }: { href: string; title: string; detail: string; badge: React.ReactNode }) {
  return (
    <li className="border-t border-line">
      <Link href={href} className="group flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-paper md:px-5">
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-ink">{title}</span>
          <span className="line-clamp-1 text-[13px] text-muted">{detail}</span>
        </span>
        {badge}
        <ChevronRight className="size-4 shrink-0 text-faint transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />
      </Link>
    </li>
  );
}

function Group({ label, n, href, children }: { label: string; n: number; href: string; children: React.ReactNode }) {
  if (!n) return null;
  return (
    <section>
      <div className="flex items-baseline gap-2 border-t border-line bg-paper px-4 py-2 text-[13px] md:px-5">
        <h3 className="font-medium text-ink">{label}</h3>
        <span className="tabular text-muted">{n}</span>
        {n > 4 && <span className="ml-auto"><TextLink href={href}>See all {n}</TextLink></span>}
      </div>
      <ul className="[&>li:first-child]:border-0">{children}</ul>
    </section>
  );
}

export default async function Overview() {
  const [f, d, c, health, { data: needs, count: decide }, { data: runs }, { count: queued }, { data: pending }, { data: attention }, days] = await Promise.all([
    funnel(),
    disagreement(),
    costs(7),
    integrationStatus(),
    db().from("companies").select("id,name,domain,status,status_reason,updated_at", { count: "exact" }).in("status", ["flagged", "needs_triage", "failed", "blocked"]).order("updated_at", { ascending: false }).limit(4),
    db().from("runs").select("*").order("started_at", { ascending: false }).limit(4),
    db().from("companies").select("id", { count: "exact", head: true }).in("status", ["discovered", "scored", "contact_found"]),
    db().from("drafts").select("id,kind,subject,thread_id,created_at, companies(name,score), contacts(first_name,last_name,position)").eq("status", "pending").order("created_at", { ascending: true }),
    db().from("threads").select("id,subject,state,last_message_at, companies(name), contacts(first_name,last_name,position)").eq("needs_attention", true).order("last_message_at", { ascending: false }),
    activity(84),
  ]);
  // Cost per run: everything spent from a run's start until the next run started (research happens after discovery).
  const oldest = runs?.length ? runs[runs.length - 1].started_at : new Date().toISOString();
  const { data: spend } = await db().from("tool_calls").select("tool, cost_units, created_at").gte("created_at", oldest);
  const runCost = (i: number) => {
    const start = Date.parse(runs![i].started_at);
    const end = i > 0 ? Date.parse(runs![i - 1].started_at) : Infinity;
    const rows = (spend || []).filter((r) => { const t = Date.parse(r.created_at); return t >= start && t < end; });
    const sum = (p: string) => rows.filter((r) => r.tool.startsWith(p)).reduce((a, r) => a + Number(r.cost_units || 0), 0);
    return { tavily: sum("tavily."), hunter: rows.filter((r) => r.tool.startsWith("hunter.")).length, gemini: sum("gemini.") };
  };
  // A thread whose reply is already drafted is one job, not two: it counts as a draft to approve.
  const drafts = [...(pending || [])].sort((a, b) => Number(b.kind === "reply") - Number(a.kind === "reply"));
  const drafted = new Set(drafts.map((x) => x.thread_id).filter(Boolean));
  const waiting = (attention || []).filter((t) => !drafted.has(t.id));
  const total = waiting.length + drafts.length + (decide || 0);
  // Google is optional, so it only matters here once it has been connected and lapsed.
  const missing = health.filter((h) => !h.ok && (h.key !== "google" || h.detail.startsWith("Access expired")));
  const stages = [
    { label: "Found", n: f.total, href: "/companies" },
    { label: "Qualified", n: f.qualified, href: "/companies?view=qualified" },
    { label: "Drafted", n: f.drafted, href: "/review" },
    { label: "Sent", n: f.sent, href: "/companies?view=sent" },
    { label: "Replied", n: f.replied, href: "/conversations" },
    { label: "Meetings", n: f.meetings, href: "/conversations?view=meetings" },
  ];
  const most = Math.max(1, ...stages.map((s) => s.n));

  return (
    <>
      <PageHeader
        title={total ? `${total} thing${total === 1 ? "" : "s"} need${total === 1 ? "s" : ""} you` : "You're all caught up"}
        sub={total ? "Replies first, because someone is waiting. Nothing goes out without your approval." : "The agent has nothing for you to decide. Find new companies to keep the pipeline moving."}
        actions={<RunControls queued={queued || 0} />}
      />

      {missing.length > 0 && (
        <Notice tone="hold">
          {missing.length} connection{missing.length > 1 ? "s" : ""} not connected: {missing.map((m) => m.label).join(", ")}.{" "}
          <Link href="/setup" className="font-medium underline underline-offset-2">Open the setup checklist</Link>
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Panel title="Your queue" className="self-start">
          {total ? (
            <>
              <Group label="Replies" n={waiting.length} href="/conversations?view=attention">
                {waiting.slice(0, 4).map((t) => {
                  const st = stateTone(t.state as AgentState);
                  const p = t.contacts as unknown as Person;
                  return <Task key={t.id} href={`/conversations/${t.id}`} title={(t.companies as unknown as { name: string } | null)?.name || "Unknown company"} detail={[nameOf(p), t.subject].filter(Boolean).join(" · ")} badge={<Pill tone={st.tone}>{st.label}</Pill>} />;
                })}
              </Group>
              <Group label="Drafts to approve" n={drafts.length} href="/review">
                {drafts.slice(0, 4).map((x) => {
                  const co = x.companies as unknown as { name: string; score: number | null } | null;
                  const p = x.contacts as unknown as Person;
                  return <Task key={x.id} href={`/review?draft=${x.id}`} title={co?.name || "Unknown company"} detail={[nameOf(p), p?.position, x.subject].filter(Boolean).join(" · ")} badge={x.kind !== "outreach" ? <Pill tone="accent">{KIND_LABEL[x.kind]}</Pill> : co?.score != null ? <span className="tabular text-[13px] text-muted">Score <b className="font-semibold text-ink">{co.score}</b></span> : null} />;
                })}
              </Group>
              <Group label="Companies to decide on" n={decide || 0} href="/companies?view=attention">
                {(needs || []).map((n) => <Task key={n.id} href={`/companies/${n.id}`} title={n.name} detail={n.status_reason || n.domain || ""} badge={<StatusPill status={n.status} />} />)}
              </Group>
            </>
          ) : (
            <Empty title="Nothing waiting">Replies, drafts to approve and companies the agent isn&apos;t sure about show up here.</Empty>
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-5">
        <Panel title="Pipeline" aside={<span className="text-muted">% kept from the stage before</span>}>
          <ol className="px-2 pb-3 md:px-3">
            {stages.map((s, i) => {
              const conv = i > 0 && stages[i - 1].n > 0 ? Math.round((s.n / stages[i - 1].n) * 100) : null;
              return (
                <li key={s.label}>
                  <Link href={s.href} className="grid min-h-11 grid-cols-[76px_minmax(0,1fr)_40px_44px] items-center gap-3 rounded-[8px] px-2 transition-colors duration-150 hover:bg-paper">
                    <span className="text-[14px] text-muted">{s.label}</span>
                    <span className="h-5" aria-hidden><span className="block h-full min-w-[2px] rounded-r-[4px] bg-accent" style={{ width: `${(s.n / most) * 100}%` }} /></span>
                    <span className="tabular text-right text-[17px] font-semibold">{s.n}</span>
                    <span className="tabular text-right text-[13px] text-muted">{conv != null ? `${conv}%` : ""}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </Panel>
        <Panel title="How much you change the drafts" aside={<TextLink href="/learning">Details</TextLink>}>
          <div className="px-4 pb-4 md:px-5">
            {d.n >= d.minN && d.overall != null ? (
              <>
                <p className="flex items-baseline gap-2">
                  <span className={`text-[28px] leading-none font-semibold ${d.overall > d.alertAt ? "text-stop" : "text-ink"}`}>{d.overall}</span>
                  <span className="text-muted">out of 100, lower is better</span>
                </p>
                <p className="mt-2 text-muted">{d.editRate}% of drafts edited and {d.rejectRate}% rejected, across {d.n} reviews.</p>
              </>
            ) : (
              <p className="text-muted">Shows after {d.minN} reviewed drafts ({d.n} so far). Your edits are what the agent learns from.</p>
            )}
          </div>
        </Panel>
        <Panel title="Usage, last 7 days">
          <dl className="grid grid-cols-3 gap-3 px-4 md:px-5">
            {[["Tavily credits", c.tavilyCredits.toLocaleString("en")], ["Hunter calls", c.hunterRequests.toLocaleString("en")], ["Gemini tokens", c.geminiTokens.toLocaleString("en", { notation: "compact" })]].map(([k, v]) => (
              <div key={k} className="flex flex-col-reverse justify-end">
                <dt className="text-[13px] text-muted">{k}</dt>
                <dd className="text-[20px] leading-7 font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="px-4 pt-2 pb-4 text-[13px] text-muted md:px-5">About ${c.geminiUsdEstimate} on Gemini. {c.errors} of {c.calls} calls failed.</p>
        </Panel>
        </div>
      </div>

      <ActivityChart days={days.slice(-30)} weeks={weekly(days)} />

      <Panel title="Recent runs" className="mt-5">
        {runs?.length ? (
          <ul>
            {runs.map((r, i) => {
              const cost = runCost(i);
              return (
                <li key={r.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-t border-line px-4 py-3 md:px-5">
                  <span className="w-24 font-medium">{r.kind === "cron" ? "Daily run" : r.kind === "background" ? "Background" : "Manual run"}</span>
                  <span className="w-32 text-[13px] text-muted">{formatDistanceToNow(new Date(r.started_at), { addSuffix: true })}</span>
                  <span className={`min-w-[220px] flex-1 text-[13px] [overflow-wrap:anywhere] ${r.status === "failed" ? "text-stop" : "text-ink-2"}`}>
                    {r.status === "failed" ? `Failed: ${r.error}` : r.stats?.added != null ? `${r.stats.added} added from ${r.stats.results} articles` : r.status}
                  </span>
                  <span className="tabular text-[13px] text-muted" title="Spent from this run until the next one started">
                    {cost.tavily} Tavily, {cost.hunter} Hunter, {Math.round(cost.gemini / 1000)}k tokens
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty title="No runs yet">Press Find new companies to search recent funding news.</Empty>
        )}
      </Panel>
    </>
  );
}
