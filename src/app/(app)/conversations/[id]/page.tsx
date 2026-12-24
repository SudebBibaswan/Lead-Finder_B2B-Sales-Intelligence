import { notFound } from "next/navigation";
import { format } from "date-fns";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { Breadcrumb, LinkButton, Notice, PageHeader, Panel, Pill, TextLink, cx, stateTone } from "@/components/ui";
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
    ["Reply", state.reply_status.replace(/_/g, " "), state.reply_status !== "no_reply"],
    ["Calendar checked", state.calendar_checked ? "yes" : "no", state.calendar_checked],
    ["Times offered", state.times_proposed.length ? state.times_proposed.map((x) => fmtSlot(x, s.timezone)).join("; ") : "none", state.times_proposed.length > 0],
    ["Round", `${state.reply_round} of ${s.maxReplyRounds}`, state.reply_round > 0],
    ["Meeting", state.meeting_status.replace(/_/g, " "), state.meeting_status !== "unscheduled"],
    ["CRM logged", state.crm_logged ? "yes" : "no", state.crm_logged],
  ];

  const person = [ct?.first_name, ct?.last_name].filter(Boolean).join(" ");

  return (
    <>
      <Breadcrumb href="/conversations" parent="Conversations" here={co.name} />
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{co.name} <Pill tone={st.tone}>{st.label}</Pill></span>}
        sub={<>{[person, ct?.position, ct?.email].filter(Boolean).join(" · ")} <TextLink href={`/companies/${co.id}`}>Company profile</TextLink></>}
        actions={<>
          {state.taken_over
            ? <ActionButton url={`/api/threads/${id}/control`} body={{ action: "hand_back" }} variant="secondary" done="The agent is handling this again">Hand back to agent</ActionButton>
            : <ActionButton url={`/api/threads/${id}/control`} body={{ action: "take_over" }} variant="secondary" done="You're handling this conversation" confirm="Take over this conversation? The agent stops drafting replies here until you hand it back.">Take over</ActionButton>}
          {pending?.length ? <LinkButton href={`/review?draft=${pending[0].id}`} primary>Review the agent&apos;s reply</LinkButton> : null}
        </>}
      />

      {state.escalated && (
        <Notice tone={state.taken_over ? "hold" : "stop"}>
          {state.taken_over ? "You're handling this conversation. New replies are saved here, but the agent won't draft anything until you hand it back." : <>The agent stopped here: {state.escalation_reason}. Reply from your own inbox, or hand it back to the agent.</>}
        </Notice>
      )}
      {meeting?.[0] && <Notice tone="go">Meeting booked for {fmtSlot(meeting[0].start_at, s.timezone)}.</Notice>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Panel title={t.subject || "Messages"}>
            <ol className="flex flex-col gap-4 border-t border-line bg-paper px-4 py-5 md:px-5">
              {(msgs || []).map((m) => {
                const theirs = m.direction === "inbound";
                return (
                  <li key={m.id} className={cx("w-fit max-w-[92%] md:max-w-[82%]", theirs ? "self-start" : "self-end")}>
                    <div className="mb-1 flex gap-3 px-1 text-[13px] text-muted">
                      <span className="font-medium text-ink">{theirs ? person || m.from_email || "Prospect" : "You"}</span>
                      <time dateTime={m.created_at}>{format(new Date(m.created_at), "d MMM, HH:mm")}</time>
                    </div>
                    <div className={cx("letter rounded-[12px] border px-4 py-3 !text-[15.5px] whitespace-pre-wrap [overflow-wrap:anywhere]", theirs ? "border-mark-line bg-mark-soft" : "border-line bg-surface")}>{m.body}</div>
                    {m.classification && (
                      <p className="mt-1.5 px-1 text-[13px] text-muted">Agent read this as <b className="font-medium text-ink">{m.classification.intent?.replace(/_/g, " ")}</b>. {m.classification.summary}{m.classification.risk ? <span className="text-stop"> Risk: {String(m.classification.risk).replace(/_/g, " ")}.</span> : null}</p>
                    )}
                  </li>
                );
              })}
            </ol>
          </Panel>
          <Simulate threadId={id} />
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="Where it stands">
            <dl>
              {fields.map(([k, v, filled]) => (
                <div key={k} className="flex justify-between gap-6 border-t border-line px-4 py-2.5 md:px-5">
                  <dt className="shrink-0 text-muted">{k}</dt>
                  <dd className={cx("text-right", filled ? "font-medium" : "text-muted")}>{v[0]?.toUpperCase() + v.slice(1)}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          <Panel title="What the agent did">
            {runs?.length ? runs.map((r, i) => (
              <div key={i} className="border-t border-line px-4 py-3 md:px-5">
                <div className="mb-1 text-[13px] text-muted">{format(new Date(r.created_at), "d MMM, HH:mm")}</div>
                <ol className="list-decimal pl-5 marker:text-faint">
                  {((r.output as { trace?: string[] })?.trace || []).map((x, j) => <li key={j} className="py-0.5 [overflow-wrap:anywhere]">{x}</li>)}
                </ol>
              </div>
            )) : <p className="px-4 pb-4 text-muted md:px-5">Nothing yet. Its steps appear here after the first reply.</p>}
          </Panel>
        </div>
      </div>
    </>
  );
}
