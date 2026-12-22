import { handler } from "@/lib/api";
import { retryCrm, dismissCrm } from "@/lib/crm-retry";
export const maxDuration = 60;
export const POST = handler(async (req, ctx) => {
  const { id } = await ctx.params;
  const { action } = (await req.json()) as { action: "retry" | "dismiss" };
  return action === "dismiss" ? dismissCrm(id) : retryCrm(id);
});
