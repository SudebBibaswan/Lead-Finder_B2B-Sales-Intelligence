import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { db } from "@/lib/db";
import { readRepliesEnabled } from "@/lib/integrations/google";
import { calConfigured } from "@/lib/integrations/cal";
import { syncCalBookings } from "@/lib/agent/bookings";
import { PageHeader, Panel, Pill, Empty, stateTone } from "@/components/ui";
import { ActionButton } from "@/components/client";
import type { AgentState } from "@/lib/types";

export default async function Conversations() {
  // Pick up any Cal.com bookings each time this page opens.
  if (calConfigured()) { try { await syncCalBookings(); } catch { /* shown in Settings health instead */ } }
  const { data } = await db()
    .from("threads")
    .select("id,subject,state,needs_attention,last_message_at, companies(name,domain), contacts(first_name,last_name,position)")
    .order("needs_attention", { ascending: false })
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(200);
  return (
    <>
      <PageHeader
        title="Conversations"
        sub="Every email that went out, and what the agent did with each reply. It drafts the next message; you approve it in Review."
        actions={
          <div className="flex items-center gap-3">
            {readRepliesEnabled()
              ? <ActionButton url="/api/replies/poll" variant="primary" done="Checked">Check for replies</ActionButton>
              : <span className="max-w-[34ch] text-right text-[12px] text-faint">The app doesn&apos;t read your inbox. Open a conversation and paste the reply as a pretend reply.</span>}
            {calConfigured() && <ActionButton url="/api/meetings/sync" variant="ghost" done="Checked">Check Cal.com bookings</ActionButton>}
          </div>
        }
      />
      <Panel>
        {data?.length ? (
          <ul>
            {data.map((t) => {
              const s = t.state as AgentState;
              const st = stateTone(s);
              const co = t.companies as unknown as { name: string; domain: string } | null;
              const ct = t.contacts as unknown as { first_name: string | null; last_name: string | null; position: string | null } | null;
              return (
                <li key={t.id} className="border-t border-line">
                  <Link href={`/conversations/${t.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-paper">
                    {t.needs_attention ? <span className="size-2 shrink-0 rounded-full bg-mark ring-2 ring-hold/40" aria-label="Needs attention" /> : <span className="size-2 shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{co?.name} <span className="font-normal text-muted">· {[ct?.first_name, ct?.last_name].filter(Boolean).join(" ")}, {ct?.position}</span></div>
                      <div className="truncate text-[13px] text-muted">{t.subject}</div>
                    </div>
                    <Pill tone={st.tone}>{st.label}</Pill>
                    <span className="hidden w-28 text-right text-[12px] text-faint md:block">{t.last_message_at ? formatDistanceToNow(new Date(t.last_message_at), { addSuffix: true }) : ""}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty title="No conversations yet">A conversation starts when you approve a first email in Review.</Empty>
        )}
      </Panel>
    </>
  );
}
