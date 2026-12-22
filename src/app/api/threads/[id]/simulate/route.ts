import { handler } from "@/lib/api";
import { processInbound } from "@/lib/agent/replies";
export const maxDuration = 60;
/** Test the reply agent without a real email: paste what a prospect might say. */
export const POST = handler(async (req, ctx) => {
  const { id } = await ctx.params;
  const { body } = (await req.json()) as { body: string };
  if (!body?.trim()) throw new Error("Write a reply to simulate");
  return processInbound(id, { body: body.trim(), from: "simulated@prospect.test" });
});
