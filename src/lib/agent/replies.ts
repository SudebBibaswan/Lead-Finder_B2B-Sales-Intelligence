import "server-only";
import { db } from "../db";
import { gmailListFrom, gmailMessage, googleStatus, gmailThread, readRepliesEnabled } from "../integrations/google";
import { runReplyAgent } from "./graph";
import { updateCrm } from "./tools";
import { autoSendReply } from "../pipeline/review";
import { demoOn, getSettings } from "../settings";
import type { AgentState } from "../types";

/** Everything said before the reply being handled. */
async function historyText(threadId: string, exceptId: string) {
  const { data } = await db().from("messages").select("direction, body, created_at").eq("thread_id", threadId).neq("id", exceptId).order("created_at");
  return (data || []).map((m) => `[${m.direction === "outbound" ? "US" : "PROSPECT"}] ${m.body.slice(0, 1200)}`).join("\n\n");
}

/** Outcomes the agent may send by itself in demo mode. Everything else waits for a person. */
const AUTO_SEND = new Set(["draft_confirm", "draft_propose", "draft_link", "draft_answer", "closed_ack"]);
const MAX_AUTO_REPLIES = 8;
const MAX_TRIES = 3;

/** Store an inbound reply and run the agent on it. */
export async function processInbound(threadId: string, a: { body: string; from: string; gmailId?: string | null; rfcId?: string | null; at?: number | null }) {
  const { data: thread } = await db().from("threads").select("company_id").eq("id", threadId).single();
  if (!thread) throw new Error("thread not found");
  const { data: msg, error } = await db().from("messages").insert({
    thread_id: threadId, direction: "inbound", from_email: a.from, body: a.body || "(empty)",
    gmail_message_id: a.gmailId || null, rfc_message_id: a.rfcId || null,
    ...(a.at ? { created_at: new Date(a.at).toISOString() } : {}),
  }).select().single();
  if (error) {
    if (/duplicate/i.test(error.message)) return null;
    throw new Error(error.message);
  }
  await db().from("companies").update({ status: "replied" }).eq("id", thread.company_id).in("status", ["sent", "replied"]);
  return handleMessage(msg.id);
}

/** Runs the agent once on a stored reply. The claim makes overlapping checks safe. */
async function handleMessage(messageId: string) {
  const { data: claimed } = await db().from("messages").update({ processed: true }).eq("id", messageId).eq("processed", false).select("*");
  const msg = claimed?.[0];
  if (!msg) return null;
  const threadId = msg.thread_id as string;
  const { data: thread } = await db().from("threads").select("*").eq("id", threadId).single();
  if (!thread) return null;
  const now = () => new Date().toISOString();

  // You took this conversation over: keep the message, flag it, and leave the agent out of it.
  if ((thread.state as AgentState)?.taken_over) {
    await db().from("threads").update({ last_message_at: now(), needs_attention: true }).eq("id", threadId);
    return { outcome: "human", trace: ["You are handling this conversation; the agent did not act"], state: thread.state as AgentState };
  }

  let result: Awaited<ReturnType<typeof runReplyAgent>>;
  try {
    const history = await historyText(threadId, messageId);
    result = await runReplyAgent({ threadId, companyId: thread.company_id, messageId, inbound: msg.body, history, agent: thread.state as AgentState });
  } catch (e) {
    // Nothing has been sent yet: try again on the next check, then hand it to a person.
    await db().from("tool_calls").insert({ thread_id: threadId, company_id: thread.company_id, tool: "agent.run", status: "error", input: { messageId }, error: String((e as Error)?.message || e).slice(0, 300) });
    const { count } = await db().from("tool_calls").select("id", { count: "exact", head: true }).eq("thread_id", threadId).eq("tool", "agent.run").eq("status", "error").contains("input", { messageId });
    if ((count || 0) < MAX_TRIES) await db().from("messages").update({ processed: false }).eq("id", messageId);
    else await db().from("threads").update({ needs_attention: true, state: { ...(thread.state as AgentState), escalated: true, escalation_reason: "The agent could not read this reply" } }).eq("id", threadId);
    throw e;
  }

  const trace = [...result.trace];
  let outcome = result.outcome;
  await db().from("threads").update({
    state: result.agent, last_message_at: now(),
    needs_attention: ["escalated", "held", "draft_confirm", "draft_propose", "draft_answer", "draft_link"].includes(outcome),
  }).eq("id", threadId);

  // Demo mode: send the safe outcomes without a click, up to a cap per conversation.
  const s = await getSettings();
  if (demoOn(s) && result.draftId && AUTO_SEND.has(outcome)) {
    const { count } = await db().from("drafts").select("id", { count: "exact", head: true }).eq("thread_id", threadId).eq("status", "sent").eq("kind", "reply");
    if ((count || 0) >= MAX_AUTO_REPLIES) {
      trace.push(`stayed silent → ${MAX_AUTO_REPLIES} automatic replies already sent, handed to you`);
      outcome = "held";
    } else {
      try {
        const r = await autoSendReply(result.draftId);
        if (r.ok) trace.push(outcome === "draft_confirm" ? "book_meeting → invite sent, then the confirmation email" : "send_email → sent");
      } catch (e) {
        const why = String((e as Error)?.message || e).slice(0, 200);
        trace.push(`not sent → ${why}`);
        outcome = "escalated";
        const { data: t } = await db().from("threads").select("state").eq("id", threadId).single();
        await db().from("threads").update({ needs_attention: true, state: { ...(t?.state as AgentState), escalated: true, escalation_reason: why } }).eq("id", threadId);
      }
    }
  }

  // Shown on the Live page as soon as the reply is out; the CRM note follows.
  const { data: fresh } = await db().from("threads").select("state").eq("id", threadId).single();
  let agent = (fresh?.state || result.agent) as AgentState;
  await db().from("tool_calls").insert({
    thread_id: threadId, company_id: thread.company_id, tool: "agent.run", status: "ok",
    input: { messageId, inbound: msg.body.slice(0, 500) }, output: { outcome, trace, state: agent },
  });
  if (result.classification) {
    const crm = await updateCrm({ companyId: thread.company_id, note: `Reply classified as ${result.classification.intent}. ${result.classification.summary}` });
    if (outcome !== "draft_confirm") {
      agent = { ...agent, crm_logged: crm === "ok" };
      await db().from("threads").update({ state: agent }).eq("id", threadId);
    }
  }
  return { outcome, trace, state: agent };
}

const clean = (x: string) => x.replace(/^(?:\s*(?:re|fwd?)\s*:)+/i, "").trim().toLowerCase();
/** Emails from the demo inbox that belong to no conversation, remembered so they aren't fetched on every check. */
const unmatched = new Set<string>();

/**
 * Demo mode: look for new emails from the demo inbox and answer them. Called every few seconds by the Live page.
 * Only emails from that one address are opened.
 */
export async function syncDemoReplies() {
  const s = await getSettings();
  if (!demoOn(s)) return { on: false, newMessages: 0, errors: [] as string[] };
  if (!readRepliesEnabled()) throw new Error("Reading replies is off. Set GOOGLE_READ_REPLIES=true, redeploy, and connect Google again.");
  if (!(await googleStatus()).connected) throw new Error("Google is not connected. Connect it in Settings.");
  const listed = await gmailListFrom(s.demoInbox.trim());
  const ids = listed.map((m) => m.id);
  const { data: known } = ids.length ? await db().from("messages").select("gmail_message_id").in("gmail_message_id", ids) : { data: [] };
  const seen = new Set((known || []).map((k) => k.gmail_message_id));
  const fresh = await Promise.all(listed.filter((m) => !seen.has(m.id) && !unmatched.has(m.id)).slice(0, 15).map((m) => gmailMessage(m.id)));
  const { data: threads } = await db().from("threads").select("id, gmail_thread_id, subject, created_at, companies(name)").not("gmail_thread_id", "is", null).order("created_at", { ascending: false }).limit(60);
  const byThread = new Map<string, typeof fresh>();
  for (const m of fresh.sort((a, b) => a.date - b.date)) {
    if (!m.from.toLowerCase().includes(s.demoInbox.trim().toLowerCase())) { unmatched.add(m.id); continue; }
    const list = (threads || []).filter((t) => Date.parse(t.created_at) <= m.date + 60_000);
    const name = (t: (typeof list)[number]) => ((t.companies as unknown as { name?: string } | null)?.name || "").toLowerCase();
    const text = `${m.subject}\n${m.text}`.toLowerCase();
    const named = list.filter((t) => name(t) && text.includes(name(t)));
    const t = list.find((x) => x.gmail_thread_id === m.threadId)
      || list.find((x) => x.subject && clean(x.subject) === clean(m.subject))
      || (named.length === 1 ? named[0] : undefined);
    if (!t) { unmatched.add(m.id); continue; }
    byThread.set(t.id, [...(byThread.get(t.id) || []), m]);
  }
  let newMessages = 0;
  const errors: string[] = [];
  // Conversations run side by side; messages inside one run in order.
  await Promise.all(Array.from(byThread.entries()).map(async ([threadId, list]) => {
    for (const m of list) {
      try {
        if (await processInbound(threadId, { body: m.text, from: m.from, gmailId: m.id, rfcId: m.messageIdHeader, at: m.date })) newMessages++;
      } catch (e) { errors.push(String((e as Error)?.message || e).slice(0, 200)); }
    }
  }));
  // Replies whose first attempt failed
  const { data: again } = await db().from("messages").select("id").eq("direction", "inbound").eq("processed", false).lt("created_at", new Date(Date.now() - 15_000).toISOString()).order("created_at").limit(3);
  for (const m of again || []) {
    try { if (await handleMessage(m.id)) newMessages++; } catch (e) { errors.push(String((e as Error)?.message || e).slice(0, 200)); }
  }
  return { on: true, newMessages, errors, unmatched: unmatched.size };
}

/** Poll Gmail for new replies on every live thread. */
export async function pollReplies() {
  if (demoOn(await getSettings())) return syncDemoReplies();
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
        const r = await processInbound(t.id, { body: m.text, from: m.from, gmailId: m.id, rfcId: m.messageIdHeader, at: m.date });
        if (r) { newMessages++; outcomes.push(r.outcome); }
      }
    } catch (e) {
      console.error("poll thread failed", t.id, e);
    }
  }
  return { newMessages, outcomes };
}
