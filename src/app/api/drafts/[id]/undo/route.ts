import { handler } from "@/lib/api";
import { undoApproval } from "@/lib/pipeline/review";
export const POST = handler(async (_req, ctx) => undoApproval((await ctx.params).id));
