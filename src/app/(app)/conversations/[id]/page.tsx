import Link from "next/link";
import { notFound } from "next/navigation";
import { format } from "date-fns";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { PageHeader, Panel, Pill, cx, stateTone } from "@/components/ui";
import { fmtSlot } from "@/lib/agent/time";
import { Simulate } from "./simulate";
import { ActionButton } from "@/components/client";
import type { AgentState } from "@/lib/types";

export default async function Thread({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSettings();
  const { data: t } = await db().from("threads").select("*, companies(id,name,domain), contacts(first_name,last_name,email,position)").eq("id", id).maybeSingle();
  if (!t) notFound();
  const [{ data: msgs }, { data: runs }, { data: pending }, { data: meeting }] = await Promise.all([
    db().from("messages").select("*").eq("thread_id", id).order("created_at"),
    db().from("tool_calls").select("output,created_at").eq("thread_id", id).eq("tool", "agent.run").order("created_at", { ascending: false }).limit(10),
    db().from("drafts").select("id").eq("thread_id", id).eq("status", "pending").limit(1),
    db().from("meetings").select("*").eq("thread_id", id).order("created_at", { ascending: false }).limit(1),
  ]);
  const state = t.state as AgentState;
  const co = t.companies as { id: string; name: string; domain: string };
  const ct = t.contacts as { first_name: string | null; last_name: string | null; email: string; position: string | null } | null;
  const st = stateTone(state);

  const fields: [string, string, boolean][] = [
    ["Reply", state.reply_status.replace("_", " "), state.reply_status !== "no_reply"],
    ["Calendar checked", state.calendar_checked ? "yes" : "no", state.calendar_checked],
    ["Times offered", state.times_proposed.length ? state.times_proposed.map((x) => fmtSlot(x, s.timezone)).join("; ") : "none", state.times_proposed.length > 0],
    ["Round", `${state.reply_round} of ${s.maxReplyRounds}`, state.reply_round > 0],
    ["Meeting", state.meeting_status.replace("_", " "), state.meeting_status !== "unscheduled"],
    ["CRM logged", state.crm_logged ? "yes" : "no", state.crm_logged],
  ];

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-[12.5px] text-faint"><Link href="/conversations" className="hover:text-ink">Conversations</Link> <span aria-hidden>/</span> <span className="text-muted">{co.name}</span></nav>
      <PageHeader
        title={co.name}
        sub={<>{[ct?.first_name, ct?.last_name].filter(Boolean).join(" ")}, {ct?.position} · {ct?.email} · <Link className="text-accent hover:underline" href={`/companies/${co.id}`}>Company dossier</Link></>}
        actions={<>
          <Pill tone={st.tone}>{st.label}</Pill>
          {state.taken_over
            ? <ActionButton url={`/api/threads/${id}/control`} body={{ action: "hand_back" }} variant="secondary">Hand back to agent</ActionButton>
            : <ActionButton url={`/api/threads/${id}/control`} body={{ action: "take_over" }} variant="ghost" confirm="Take over this conversation? The agent stops drafting replies here until you hand it back.">Take over</ActionButton>}
          {pending?.length ? <Link href="/review" className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-[13px] font-medium text-white">Review the agent&apos;s reply</Link> : null}
        </>}
      />

      {state.escalated && (
        <div className="mb-4 rounded-[10px] border border-stop/30 bg-stop-soft px-4 py-3 text-[13px] text-stop">
          {state.taken_over ? "You're handling this conversation. New replies are saved here, but the agent won't draft anything until you hand it back." : <>The agent stopped on this thread: {state.escalation_reason}. Reply to the prospect yourself from your inbox, or hand it back to the agent.</>}
        </div>
      )}
      {meeting?.[0] && (
        <div className="mb-4 rounded-[10px] border border-go/30 bg-go-soft px-4 py-3 text-[13px] text-go">
          Meeting booked for {fmtSlot(meeting[0].start_at, s.timezone)}. The invite was sent from your Google Calendar.
        </div>
      )}

      <Panel title="What the agent knows" className="mb-5">
        <dl className="grid grid-cols-2 gap-px border-t border-line bg-line md:grid-cols-6">
          {fields.map(([k, v, filled]) => (
            <div key={k} className="bg-surface px-3 py-2.5">
              <dt className="text-[12px] text-muted">{k}</dt>
              <dd className={cx("mt-0.5 text-[13px] font-medium", !filled && "text-faint")}>{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Thread">
          {(msgs || []).map((m) => (
            <div key={m.id} className={cx("border-t border-line px-5 py-4", m.direction === "inbound" && "bg-mark-soft")}>
              <div className="mb-1.5 flex items-center justify-between text-[12px] text-muted">
                <span className="font-medium">{m.direction === "inbound" ? m.from_email || "Prospect" : "You"}</span>
                <span>{format(new Date(m.created_at), "d MMM, HH:mm")}</span>
              </div>
              <div className="letter text-[15px] whitespace-pre-wrap">{m.body}</div>
              {m.classification && (
                <div className="mt-2 text-[12px] text-muted">Read as <b className="font-medium text-ink">{m.classification.intent?.replace("_", " ")}</b>{m.classification.risk ? <> · risk: <span className="text-stop">{m.classification.risk}</span></> : null} — {m.classification.summary}</div>
              )}
            </div>
          ))}
        </Panel>

        <div className="flex flex-col gap-5">
          <Simulate threadId={id} />
          <Panel title="Agent steps">
            {runs?.length ? runs.map((r, i) => (
              <div key={i} className="border-t border-line px-4 py-3">
                <div className="mb-1 text-[12px] text-faint">{format(new Date(r.created_at), "d MMM, HH:mm")}</div>
                <ol className="list-decimal pl-4 text-[13px]">
                  {((r.output as { trace?: string[] })?.trace || []).map((x, j) => <li key={j} className="py-0.5">{x}</li>)}
                </ol>
              </div>
            )) : <p className="px-4 py-3 text-[13px] text-muted">No replies processed yet.</p>}
          </Panel>
        </div>
      </div>
    </>
  );
}
