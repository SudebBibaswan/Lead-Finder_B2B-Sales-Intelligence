import { handler } from "@/lib/api";
import { db } from "@/lib/db";

/** Take a thread away from the agent, or hand it back. */
export const POST = handler(async (req, ctx) => {
  const { id } = await ctx.params;
  const { action } = (await req.json()) as { action: "take_over" | "hand_back" };
  const { data: t } = await db().from("threads").select("state").eq("id", id).single();
  if (!t) throw new Error("Conversation not found");
  const state = t.state || {};
  if (action === "take_over") {
    await db().from("drafts").update({ status: "superseded" }).eq("thread_id", id).eq("status", "pending");
    await db().from("threads").update({ state: { ...state, taken_over: true, escalated: true, escalation_reason: "You took over this conversation" }, needs_attention: false }).eq("id", id);
  } else if (action === "hand_back") {
    await db().from("threads").update({ state: { ...state, taken_over: false, escalated: false, escalation_reason: null }, needs_attention: false }).eq("id", id);
  } else throw new Error("Unknown action");
  return { ok: true };
});
