import "server-only";
import { db } from "../db";
import { googleStatus, gmailThread, readRepliesEnabled } from "../integrations/google";
import { runReplyAgent } from "./graph";
import { updateCrm } from "./tools";
import type { AgentState } from "../types";

async function historyText(threadId: string) {
  const { data } = await db().from("messages").select("direction, body, created_at").eq("thread_id", threadId).order("created_at");
  return (data || []).map((m) => `[${m.direction === "outbound" ? "US" : "PROSPECT"}] ${m.body.slice(0, 1200)}`).join("\n\n");
}

/** Store an inbound reply and run the agent on it. */
export async function processInbound(threadId: string, a: { body: string; from: string; gmailId?: string | null; rfcId?: string | null }) {
  const { data: thread } = await db().from("threads").select("*").eq("id", threadId).single();
  if (!thread) throw new Error("thread not found");
  const history = await historyText(threadId);
  const { data: msg, error } = await db().from("messages").insert({
    thread_id: threadId, direction: "inbound", from_email: a.from, body: a.body || "(empty)",
    gmail_message_id: a.gmailId || null, rfc_message_id: a.rfcId || null,
  }).select().single();
  if (error) {
    if (/duplicate/i.test(error.message)) return null;
    throw new Error(error.message);
  }
  await db().from("companies").update({ status: "replied" }).eq("id", thread.company_id).in("status", ["sent", "replied"]);

  // You took this conversation over: keep the message, flag it, and leave the agent out of it.
  if ((thread.state as AgentState)?.taken_over) {
    await db().from("messages").update({ processed: true }).eq("id", msg.id);
    await db().from("threads").update({ last_message_at: new Date().toISOString(), needs_attention: true }).eq("id", threadId);
    return { outcome: "human", trace: ["You are handling this conversation; the agent did not act"], state: thread.state as AgentState };
  }

  const result = await runReplyAgent({
    threadId, companyId: thread.company_id, messageId: msg.id, inbound: a.body, history, agent: thread.state as AgentState,
  });

  // Log the classification to the CRM once per reply (update_crm)
  let agent = result.agent;
  if (result.outcome !== "closed" && result.classification) {
    const crm = await updateCrm({ companyId: thread.company_id, note: `Reply classified as ${result.classification.intent}. ${result.classification.summary}` });
    agent = { ...agent, crm_logged: crm === "ok" };
  }

  await db().from("messages").update({ processed: true }).eq("id", msg.id);
  await db().from("threads").update({
    state: agent,
    last_message_at: new Date().toISOString(),
    needs_attention: result.outcome === "escalated" || result.outcome === "draft_confirm" || result.outcome === "draft_propose",
  }).eq("id", threadId);
  await db().from("tool_calls").insert({
    thread_id: threadId, company_id: thread.company_id, tool: "agent.run", status: "ok",
    input: { inbound: a.body.slice(0, 500) }, output: { outcome: result.outcome, trace: result.trace, state: agent },
  });
  return { outcome: result.outcome, trace: result.trace, state: agent };
}

/** Poll Gmail for new replies on every live thread. */
export async function pollReplies() {
  if (!readRepliesEnabled()) throw new Error("Reading replies is off, so the app never opens your inbox. Use \"Test the agent with a pretend reply\" on a conversation, or set GOOGLE_READ_REPLIES=true and reconnect Google.");
  const st = await googleStatus();
  if (!st.connected) throw new Error("Google is not connected.");
  const me = (st.email || "").toLowerCase();
  const { data: threads } = await db().from("threads").select("id, gmail_thread_id").not("gmail_thread_id", "is", null);
  let newMessages = 0;
  const outcomes: string[] = [];
  for (const t of threads || []) {
    try {
      const msgs = await gmailThread(t.gmail_thread_id!, { threadId: t.id });
      const { data: known } = await db().from("messages").select("gmail_message_id").eq("thread_id", t.id);
      const seen = new Set((known || []).map((k) => k.gmail_message_id));
      for (const m of msgs) {
        if (seen.has(m.id)) continue;
        if (m.from.toLowerCase().includes(me)) {
          // our own outbound copy; record so we skip it next time
          await db().from("messages").upsert({ thread_id: t.id, direction: "outbound", from_email: me, body: m.text || "(sent)", gmail_message_id: m.id, rfc_message_id: m.messageIdHeader, processed: true }, { onConflict: "gmail_message_id" });
          continue;
        }
        const r = await processInbound(t.id, { body: m.text, from: m.from, gmailId: m.id, rfcId: m.messageIdHeader });
        if (r) { newMessages++; outcomes.push(r.outcome); }
      }
    } catch (e) {
      console.error("poll thread failed", t.id, e);
    }
  }
  return { newMessages, outcomes };
}
