import { handler } from "@/lib/api";
import { approveDraft } from "@/lib/pipeline/review";
export const maxDuration = 60;
export const POST = handler(async (req, ctx) => {
  const { id } = await ctx.params;
  const b = (await req.json()) as { subject: string; body: string; tags?: string[]; note?: string };
  if (!b.subject?.trim() || !b.body?.trim()) throw new Error("Subject and body are required");
  return approveDraft(id, { subject: b.subject.trim(), body: b.body.trim(), tags: b.tags || [], note: b.note });
});
