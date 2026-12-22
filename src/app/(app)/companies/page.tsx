import Link from "next/link";
import { db } from "@/lib/db";
import { PageHeader, Panel, StatusPill, ScoreBar, Empty, cx } from "@/components/ui";
import { AddDomains } from "./add-domains";
import type { SignalScore } from "@/lib/types";

const VIEWS: Record<string, { label: string; statuses: string[] | null }> = {
  all: { label: "All", statuses: null },
  qualified: { label: "Qualified", statuses: ["scored", "finding_contact", "contact_found", "drafting", "in_review"] },
  attention: { label: "Needs a decision", statuses: ["flagged", "needs_triage", "blocked", "failed"] },
  sent: { label: "Contacted", statuses: ["sent", "replied", "meeting", "closed"] },
  dropped: { label: "Dropped", statuses: ["dropped", "rejected"] },
  queued: { label: "Queued", statuses: ["discovered", "researching"] },
};

export default async function Companies({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view = "all" } = await searchParams;
  const v = VIEWS[view] || VIEWS.all;
  let q = db().from("companies").select("id,name,domain,funding_stage,funding_amount,segment,status,status_reason,score,signals,updated_at, contacts(first_name,last_name,position)").order("updated_at", { ascending: false }).limit(300);
  if (v.statuses) q = q.in("status", v.statuses);
  const { data } = await q;

  return (
    <>
      <PageHeader title="Companies" sub={`Every company the agent has looked at, with the reason behind each decision.${data?.length ? ` ${data.length} shown.` : ""}`} actions={<AddDomains />} />
      <nav aria-label="Filter companies" className="mb-4 inline-flex flex-wrap gap-0.5 rounded-[9px] bg-sunken p-0.5">
        {Object.entries(VIEWS).map(([k, x]) => (
          <Link
            key={k}
            href={`/companies?view=${k}`}
            aria-current={k === view ? "page" : undefined}
            className={cx("rounded-[7px] px-3 py-1 text-[13px] transition-colors duration-100", k === view ? "bg-surface font-medium text-ink shadow-[var(--shadow-card)]" : "text-muted hover:text-ink")}
          >
            {x.label}
          </Link>
        ))}
      </nav>
      <Panel>
        {data?.length ? (
          <div className="max-h-[calc(100vh-220px)] overflow-auto">
            <table className="w-full min-w-[760px] text-[13px]">
              <thead>
                <tr className="border-b border-line">
                  <th className="th px-4 py-2.5">Company</th>
                  <th className="th px-4 py-2.5">Stage</th>
                  <th className="th px-4 py-2.5">ICP score</th>
                  <th className="th px-4 py-2.5">Contact</th>
                  <th className="th px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.map((c) => {
                  const ct = (c.contacts as { first_name: string | null; last_name: string | null; position: string | null }[] | null)?.[0];
                  return (
                    <tr key={c.id} className="group border-b border-line last:border-0 hover:bg-paper/70">
                      <td className="px-4 py-2.5">
                        <Link href={`/companies/${c.id}`} className="font-medium text-ink underline-offset-2 group-hover:underline">{c.name}</Link>
                        <div className="text-[12px] text-faint">{c.domain}{c.segment ? <span className="text-faint/80"> — {c.segment}</span> : null}</div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-muted">{c.funding_stage || "—"}{c.funding_amount ? <div className="max-w-[110px] truncate text-[12px] text-faint" title={c.funding_amount}>{c.funding_amount}</div> : null}</td>
                      <td className="px-4 py-2.5"><ScoreBar compact signals={(c.signals || []) as SignalScore[]} score={c.score} /></td>
                      <td className="px-4 py-2.5">{ct ? <>{[ct.first_name, ct.last_name].filter(Boolean).join(" ")}<div className="text-[12px] text-faint">{ct.position}</div></> : <span className="text-faint">—</span>}</td>
                      <td className="w-[220px] max-w-[220px] px-4 py-2.5">
                        <StatusPill status={c.status} />
                        {c.status_reason && <div className="mt-0.5 truncate text-[12px] text-muted" title={c.status_reason}>{c.status_reason}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={view === "all" ? "No companies yet" : `Nothing in ${v.label.toLowerCase()}`}>
            {view === "all" ? "Go to Overview and press Find new companies, or add domains you already have." : null}
          </Empty>
        )}
      </Panel>
    </>
  );
}
