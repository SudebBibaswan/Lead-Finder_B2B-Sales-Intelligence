import { handler } from "@/lib/api";
import { rejectDraft } from "@/lib/pipeline/review";
export const maxDuration = 60;
export const POST = handler(async (req, ctx) => {
  const { id } = await ctx.params;
  const b = (await req.json()) as { tags?: string[]; note?: string; redraft?: boolean };
  return rejectDraft(id, { tags: b.tags || [], note: b.note, redraft: !!b.redraft });
});
