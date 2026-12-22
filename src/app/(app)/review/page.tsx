import { calConfigured } from "@/lib/integrations/cal";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { PageHeader } from "@/components/ui";
import { ReviewQueue, type ReviewItem } from "./queue";

export default async function Review() {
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

  return (
    <>
      <PageHeader
        title="Review"
        sub={<>Approve, edit or reject each draft. Every decision is saved as a correction and used on the next similar draft. {s.testMode ? <b className="font-medium text-hold">Test mode is on: approved emails go to {s.testInbox || "your test inbox (not set)"}.</b> : null}{calConfigured() ? <> Your {s.meetingMinutes}-minute booking link is added to each email when it&apos;s sent.</> : null}</>}
      />
      <ReviewQueue items={items} timezone={s.timezone} />
    </>
  );
}
