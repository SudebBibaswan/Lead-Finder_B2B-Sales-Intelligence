import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { db } from "@/lib/db";
import { readRepliesEnabled } from "@/lib/integrations/google";
import { calConfigured } from "@/lib/integrations/cal";
import { syncCalBookings } from "@/lib/agent/bookings";
import { Empty, LinkButton, PageHeader, Panel, Pill, cx, stateTone } from "@/components/ui";
import { ActionButton } from "@/components/client";
import type { AgentState } from "@/lib/types";

export const metadata = { title: "Conversations" };

const VIEWS: Record<string, { label: string; has: (t: { needs_attention: boolean }, s: AgentState) => boolean }> = {
  all: { label: "All", has: () => true },
  attention: { label: "Needs you", has: (t) => t.needs_attention },
  waiting: { label: "Waiting for reply", has: (_, s) => s.reply_status === "no_reply" && s.meeting_status !== "confirmed" },
  meetings: { label: "Meeting booked", has: (_, s) => s.meeting_status === "confirmed" },
};

export default async function Conversations({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view: asked = "all" } = await searchParams;
  const view = VIEWS[asked] ? asked : "all";
  // Pick up any Cal.com bookings each time this page opens.
  if (calConfigured()) { try { await syncCalBookings(); } catch { /* shown in Settings health instead */ } }
  const { data } = await db()
    .from("threads")
    .select("id,subject,state,needs_attention,last_message_at, companies(name,domain), contacts(first_name,last_name,position)")
    .order("needs_attention", { ascending: false })
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(200);
  const shown = (data || []).filter((t) => VIEWS[view].has(t, t.state as AgentState));
  return (
    <>
      <PageHeader
        title="Conversations"
        sub={<>The agent drafts each answer and you approve it in Review.{!readRepliesEnabled() && " It can't read your inbox, so when a reply arrives, open the conversation and paste it in."}</>}
        actions={<>
          {calConfigured() && <ActionButton url="/api/meetings/sync" done="Cal.com bookings checked">Check Cal.com bookings</ActionButton>}
          {readRepliesEnabled() && <ActionButton url="/api/replies/poll" variant="primary" done="Inbox checked">Check for replies</ActionButton>}
        </>}
      />
      <nav aria-label="Conversation views" className="-mx-4 mb-4 overflow-x-auto border-b border-line px-4 md:mx-0 md:px-0">
        <ul className="flex gap-5">
          {Object.entries(VIEWS).map(([k, v]) => (
            <li key={k}>
              <Link href={k === "all" ? "/conversations" : `/conversations?view=${k}`} aria-current={k === view ? "page" : undefined} className={cx("flex h-11 items-center gap-1.5 border-b-2 whitespace-nowrap transition-colors duration-150", k === view ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-ink")}>
                {v.label}<span className="tabular text-[13px] font-normal">{(data || []).filter((t) => v.has(t, t.state as AgentState)).length}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <Panel>
        {shown.length ? (
          <ul>
            {shown.map((t) => {
              const st = stateTone(t.state as AgentState);
              const co = t.companies as unknown as { name: string; domain: string } | null;
              const ct = t.contacts as unknown as { first_name: string | null; last_name: string | null; position: string | null } | null;
              return (
                <li key={t.id} className="border-t border-line first:border-0">
                  <Link href={`/conversations/${t.id}`} className={cx("flex items-start gap-3 px-4 py-3.5 transition-colors duration-150 md:items-center md:gap-4 md:px-5", t.needs_attention ? "bg-mark-soft hover:bg-hold-soft" : "hover:bg-paper")}>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{co?.name || "Unknown company"}</div>
                      <div className="text-[13px] text-muted">{[[ct?.first_name, ct?.last_name].filter(Boolean).join(" "), ct?.position].filter(Boolean).join(", ")}</div>
                      <div className="line-clamp-1 text-[13px] text-muted md:hidden">{t.subject}</div>
                    </div>
                    <div className="hidden min-w-0 flex-[1.3] truncate text-muted md:block">{t.subject}</div>
                    <div className="flex shrink-0 flex-col items-end gap-1 md:w-[270px] md:flex-row md:items-center md:justify-between">
                      <Pill tone={st.tone}>{st.label}</Pill>
                      <span className="text-right text-[13px] text-muted">{t.last_message_at ? formatDistanceToNow(new Date(t.last_message_at), { addSuffix: true }) : ""}</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : data?.length ? (
          <Empty title={`Nothing under “${VIEWS[view].label}”`} action={<LinkButton href="/conversations">Show all conversations</LinkButton>} />
        ) : (
          <Empty title="No conversations yet" action={<LinkButton href="/review" primary>Open Review</LinkButton>}>A conversation starts when you approve a first email.</Empty>
        )}
      </Panel>
    </>
  );
}
