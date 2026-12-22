import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { db } from "@/lib/db";
import { funnel, disagreement, costs } from "@/lib/metrics";
import { integrationStatus } from "@/lib/health";
import { PageHeader, Panel, StatusPill, TextLink, Empty } from "@/components/ui";
import { RunControls } from "@/components/client";

export default async function Overview() {
  const [f, d, c, health, { data: needs }, { data: runs }, { count: queued }, { count: toReview }, { count: threadsWaiting }] = await Promise.all([
    funnel(),
    disagreement(),
    costs(7),
    integrationStatus(),
    db().from("companies").select("id,name,domain,status,status_reason,updated_at").in("status", ["flagged", "needs_triage", "failed", "blocked"]).order("updated_at", { ascending: false }).limit(6),
    db().from("runs").select("*").order("started_at", { ascending: false }).limit(4),
    db().from("companies").select("id", { count: "exact", head: true }).in("status", ["discovered", "scored", "contact_found"]),
    db().from("drafts").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db().from("threads").select("id", { count: "exact", head: true }).eq("needs_attention", true),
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
  const nextUp = [
    { n: toReview || 0, label: "drafts to review", hint: "Approve, edit or reject", href: "/review" },
    { n: threadsWaiting || 0, label: "replies need you", hint: "Agent stopped or drafted a reply", href: "/conversations" },
    { n: f.flagged, label: "companies to decide on", hint: "Flagged, triage or failed", href: "/companies?view=attention" },
  ];
  const missing = health.filter((h) => !h.ok);
  const stages = [
    { label: "Found", n: f.total, href: "/companies" },
    { label: "Qualified", n: f.qualified, href: "/companies?view=qualified" },
    { label: "Drafted", n: f.drafted, href: "/review" },
    { label: "Sent", n: f.sent, href: "/companies?view=sent" },
    { label: "Replied", n: f.replied, href: "/conversations" },
    { label: "Meetings", n: f.meetings, href: "/conversations" },
  ];

  return (
    <>
      <PageHeader
        title="Overview"
        sub="Finds Series A–C B2B SaaS companies, qualifies them against the Sprinto rubrics, finds the decision-maker and drafts the first email. Nothing goes out without your approval."
        actions={<RunControls queued={queued || 0} />}
      />

      {missing.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-x-2 rounded-[10px] border border-hold/25 bg-hold-soft px-4 py-2.5 text-[13px] text-hold">
          {missing.length} connection{missing.length > 1 ? "s" : ""} not set up: {missing.map((m) => m.label).join(", ")}.{" "}
          <Link href="/settings" className="font-medium underline underline-offset-2">Open Settings</Link>
        </div>
      )}

      <section aria-label="What needs you" className="mb-6 grid gap-3 md:grid-cols-3">
        {nextUp.map((x) => (
          <Link
            key={x.href}
            href={x.href}
            className={`group flex items-center gap-4 rounded-[10px] border px-4 py-3.5 transition-colors duration-100 ${x.n > 0 ? "border-mark bg-mark-soft hover:border-hold/40" : "border-line bg-surface hover:bg-sunken/60"}`}
          >
            <span className={`tabular text-[26px] leading-none font-semibold ${x.n > 0 ? "text-ink" : "text-faint"}`}>{x.n}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium text-ink">{x.label}</span>
              <span className="block truncate text-[12px] text-muted">{x.hint}</span>
            </span>
            <span className="text-faint transition-transform duration-100 group-hover:translate-x-0.5" aria-hidden>›</span>
          </Link>
        ))}
      </section>

      <Panel title="Pipeline" className="mb-6" aside={<span className="text-faint">Conversion from the previous stage</span>}>
        <ol className="grid grid-cols-3 gap-y-4 px-4 pt-1 pb-4 md:grid-cols-6">
          {stages.map((s, i) => {
            const conv = i > 0 && stages[i - 1].n > 0 ? Math.round((s.n / stages[i - 1].n) * 100) : null;
            return (
              <li key={s.label} className="relative">
                <Link href={s.href} className="block rounded-[8px] px-2 py-1.5 hover:bg-sunken">
                  <div className="tabular text-[24px] leading-tight font-semibold text-ink">{s.n}</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5 text-[12px] text-muted">
                    {s.label}
                    {conv != null && <span className="tabular text-faint">{conv}%</span>}
                  </div>
                </Link>
                {i < stages.length - 1 && <span className="absolute top-3 -right-1 hidden text-line-strong md:block" aria-hidden>›</span>}
              </li>
            );
          })}
        </ol>
        <div className="flex h-1 gap-px bg-sunken" aria-hidden>
          {stages.map((s) => (
            <div key={s.label} className="bg-accent/70" style={{ flexGrow: Math.max(0.0001, s.n), opacity: s.n ? 1 : 0 }} />
          ))}
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Companies waiting on a decision" aside={<TextLink href="/companies?view=attention">View all</TextLink>}>
          {needs?.length ? (
            <ul>
              {needs.map((n) => (
                <li key={n.id} className="border-t border-line">
                  <Link href={`/companies/${n.id}`} className="flex items-start gap-3 px-4 py-2.5 hover:bg-paper">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{n.name} <span className="font-normal text-faint">{n.domain}</span></div>
                      <div className="truncate text-[13px] text-muted">{n.status_reason}</div>
                    </div>
                    <StatusPill status={n.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="Nothing waiting on you">Flagged companies, people the ladder couldn&apos;t find, and CRM conflicts show up here.</Empty>
          )}
        </Panel>

        <div className="flex flex-col gap-5">
          <Panel title="How often you change the drafts" aside={<TextLink href="/learning">Details</TextLink>}>
            <div className="px-4 py-4">
              {d.n >= d.minN && d.overall != null ? (
                <>
                  <div className="flex items-baseline gap-2">
                    <span className={`tabular text-[26px] font-semibold ${d.overall > d.alertAt ? "text-stop" : "text-ink"}`}>{d.overall}</span>
                    <span className="text-muted">disagreement score, lower is better</span>
                  </div>
                  <p className="mt-1 text-[13px] text-muted">{d.editRate}% of drafts edited, {d.rejectRate}% rejected, across {d.n} reviews.</p>
                </>
              ) : (
                <p className="text-[13px] text-muted">Shows after {d.minN} reviewed drafts ({d.n} so far). Until then, review every draft: that&apos;s what the system learns from.</p>
              )}
            </div>
          </Panel>
          <Panel title="Usage, last 7 days">
            <dl className="grid grid-cols-3 gap-px border-t border-line bg-line text-[13px]">
              {[
                ["Tavily credits", c.tavilyCredits],
                ["Hunter calls", c.hunterRequests],
                ["Gemini tokens", c.geminiTokens.toLocaleString()],
              ].map(([k, v]) => (
                <div key={k as string} className="bg-surface px-4 py-3">
                  <dt className="text-muted">{k}</dt>
                  <dd className="tabular mt-0.5 font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="border-t border-line px-4 py-2 text-[12px] text-faint">About ${c.geminiUsdEstimate} on Gemini · {c.errors} failed calls of {c.calls}</p>
          </Panel>
        </div>
      </div>

      <Panel title="Recent runs" className="mt-5">
        {runs?.length ? (
          <table className="w-full text-[13px]">
            <tbody>
              {runs.map((r, i) => {
                const cost = runCost(i);
                return (
                <tr key={r.id} className="border-t border-line">
                  <td className="px-4 py-2.5 text-muted">{formatDistanceToNow(new Date(r.started_at), { addSuffix: true })}</td>
                  <td className="px-4 py-2.5">{r.kind === "cron" ? "Daily run" : "Manual run"}</td>
                  <td className="px-4 py-2.5 text-muted">
                    {r.status === "failed" ? <span className="line-clamp-1 text-stop" title={r.error || ""}>{r.error}</span> : r.stats?.added != null ? `${r.stats.added} added from ${r.stats.results} articles` : r.status}
                  </td>
                  <td className="tabular px-4 py-2.5 text-right text-[12px] whitespace-nowrap text-faint" title="Spent from this run until the next one started">
                    {cost.tavily} Tavily · {cost.hunter} Hunter · {Math.round(cost.gemini / 1000)}k Gemini tokens
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty title="No runs yet">Press Find new companies to search recent funding news.</Empty>
        )}
      </Panel>
    </>
  );
}
