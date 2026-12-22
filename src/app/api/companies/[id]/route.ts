import { handler } from "@/lib/api";
import { db } from "@/lib/db";
import { draftOutreach } from "@/lib/pipeline/draft";
export const maxDuration = 60;

/** Human overrides: release a flagged/blocked company, retry a failed one, drop, redraft. */
export const POST = handler(async (req, ctx) => {
  const { id } = await ctx.params;
  const { action, note } = (await req.json()) as { action: string; note?: string };
  const { data: c } = await db().from("companies").select("*").eq("id", id).single();
  if (!c) throw new Error("Company not found");
  const { count: contacts } = await db().from("contacts").select("id", { count: "exact", head: true }).eq("company_id", id);
  const set = (patch: Record<string, unknown>) => db().from("companies").update({ ...patch, locked_until: null, attempts: 0, updated_at: new Date().toISOString() }).eq("id", id);
  switch (action) {
    case "release":
      // flagged → continue to contact discovery; blocked/triage with a contact → draft
      await set({ status: contacts ? "contact_found" : "scored", status_reason: `Released by you${note ? `: ${note}` : ""}`, tier: c.tier === "drop" ? "review" : c.tier });
      break;
    case "retry":
      await set({ status: contacts ? "contact_found" : c.score != null ? "scored" : "discovered", status_reason: null });
      break;
    case "rescore":
      await set({ status: "discovered", status_reason: null });
      break;
    case "drop":
      await set({ status: "dropped", status_reason: note || "Dropped by you" });
      break;
    case "redraft":
      return { draft: await draftOutreach(id, { extraNote: note }) };
    default:
      throw new Error("Unknown action");
  }
  return { ok: true };
});
