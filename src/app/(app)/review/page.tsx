import { calConfigured } from "@/lib/integrations/cal";
import { db } from "@/lib/db";
import { checkRules, getSettings, sendMode } from "@/lib/settings";
import { plannedTime } from "@/lib/pipeline/outbox";
import { PageHeader } from "@/components/ui";
import { Waiting } from "./waiting";
import { ReviewQueue, type ReviewItem } from "./queue";

export const metadata = { title: "Review" };

export default async function Review({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const { draft } = await searchParams;
  const s = await getSettings();
  const { data } = await db()
    .from("drafts")
    .select("id,kind,subject,body,final_subject,final_body,pending_action,corrections_used,prompt_meta,created_at,thread_id, companies(id,name,domain,funding_stage,segment,score,signals,evidence), contacts(first_name,last_name,email,position,ladder_rung,timezone)")
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  const threadIds = (data || []).filter((d) => d.thread_id).map((d) => d.thread_id as string);
  const { data: msgs } = threadIds.length
    ? await db().from("messages").select("thread_id,direction,body,created_at").in("thread_id", threadIds).order("created_at")
    : { data: [] as { thread_id: string; direction: string; body: string; created_at: string }[] };

  const mode = sendMode(s);
  /** Said in both clocks, because it goes out in theirs and you read it in yours. */
  const goesOut = (d: { kind: string; contacts: unknown; companies: unknown }) => {
    const soon = new Date(Date.now() + s.undoSeconds * 1000);
    const p = plannedTime(s, d.kind, mode, soon, d.contacts as Record<string, unknown> | null, (d.companies || {}) as Record<string, unknown>);
    if (p.at.getTime() - soon.getTime() < 60_000) return null;
    const at = (tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(p.at);
    return `${at(s.timezone)} your time${p.known ? ` (${at(p.tz)} theirs)` : ""}`;
  };
  const items: ReviewItem[] = (data || []).map((d) => ({
    ...(d as unknown as ReviewItem),
    goesOut: goesOut(d),
    messages: (msgs || []).filter((m) => m.thread_id === d.thread_id),
  }));

  // Say on the page exactly where an approved email goes.
  const goesTo = mode === "demo" ? s.demoInbox : mode === "test" ? s.testInbox || "your test inbox (not set yet)" : null;
  return (
    <>
      <PageHeader
        title="Review"
        sub={<>Every decision here teaches the next similar draft.{calConfigured() ? ` Your ${s.meetingMinutes}-minute booking link is added when an email is sent.` : ""}</>}
      />
      <Waiting />
      <ReviewQueue items={items} timezone={s.timezone} goesTo={goesTo} start={draft} rules={checkRules(s)} optOut={s.optOutLine} />
    </>
  );
}
