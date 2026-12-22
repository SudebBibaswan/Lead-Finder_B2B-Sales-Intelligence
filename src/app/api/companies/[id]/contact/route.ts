import { handler } from "@/lib/api";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { hardRules } from "@/lib/pipeline/contact";

/** Add a decision-maker by hand (e.g. when Hunter found nobody on the ladder). Hard rules still apply. */
export const POST = handler(async (req, ctx) => {
  const { id } = await ctx.params;
  const b = (await req.json()) as { first_name?: string; last_name?: string; email?: string; position?: string; rung?: number };
  const email = String(b.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address");
  if (!b.position?.trim()) throw new Error("Enter the person's title");
  const { data: c } = await db().from("companies").select("id, domain").eq("id", id).single();
  if (!c) throw new Error("Company not found");
  const s = await getSettings();

  await db().from("contacts").update({ is_primary: false }).eq("company_id", id);
  await db().from("contacts").insert({
    company_id: id, first_name: b.first_name?.trim() || null, last_name: b.last_name?.trim() || null, email,
    position: b.position.trim(), ladder_rung: b.rung && b.rung >= 1 && b.rung <= 4 ? b.rung : null,
    verification: "manual", source_urls: [], is_primary: true,
  });
  const block = await hardRules(c.domain, email, s, id);
  await db().from("companies").update(
    block
      ? { status: "blocked", status_reason: block, locked_until: null, attempts: 0 }
      : { status: "contact_found", status_reason: "Contact added by you", locked_until: null, attempts: 0 },
  ).eq("id", id);
  return { ok: true, blocked: block };
});
