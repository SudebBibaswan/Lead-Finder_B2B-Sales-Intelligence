import { calConfigured } from "@/lib/integrations/cal";
import { db } from "@/lib/db";
import { demoOn, getSettings, liveLocked } from "@/lib/settings";
import { PageHeader } from "@/components/ui";
import { ReviewQueue, type ReviewItem } from "./queue";

export const metadata = { title: "Review" };

export default async function Review({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const { draft } = await searchParams;
  const s = await getSettings();
  const { data } = await db()
    .from("drafts")
    .select("id,kind,subject,body,pending_action,corrections_used,prompt_meta,created_at,thread_id, companies(id,name,domain,funding_stage,segment,score,signals,evidence), contacts(first_name,last_name,email,position,ladder_rung)")
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  const threadIds = (data || []).filter((d) => d.thread_id).map((d) => d.thread_id as string);
  const { data: msgs } = threadIds.length
    ? await db().from("messages").select("thread_id,direction,body,created_at").in("thread_id", threadIds).order("created_at")
    : { data: [] as { thread_id: string; direction: string; body: string; created_at: string }[] };

  const items: ReviewItem[] = (data || []).map((d) => ({
    ...(d as unknown as ReviewItem),
    messages: (msgs || []).filter((m) => m.thread_id === d.thread_id),
  }));

  // Say on the page exactly where an approved email goes.
  const goesTo = demoOn(s) ? s.demoInbox : s.testMode || liveLocked() ? s.testInbox || "your test inbox (not set yet)" : null;
  return (
    <>
      <PageHeader
        title="Review"
        sub={<>Every decision here teaches the next similar draft.{calConfigured() ? ` Your ${s.meetingMinutes}-minute booking link is added when an email is sent.` : ""}</>}
      />
      <ReviewQueue items={items} timezone={s.timezone} goesTo={goesTo} start={draft} />
    </>
  );
}
