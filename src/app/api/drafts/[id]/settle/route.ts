import { handler } from "@/lib/api";
import { settleUnsure } from "@/lib/pipeline/review";
export const POST = handler(async (req, ctx) => {
  const { sent } = (await req.json()) as { sent: boolean };
  return settleUnsure((await ctx.params).id, sent === true);
});
