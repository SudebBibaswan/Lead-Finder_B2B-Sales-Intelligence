import "server-only";
import { db } from "./db";
import { addNote, createDeal, crmConfigured, logEmail, upsertCompany, upsertContact } from "./integrations/crm";

/** Makes sure the company and its primary contact exist in Zoho CRM; returns their Zoho CRM ids. */
async function ensureInCrm(companyId: string, contactId?: string | null) {
  const { data: c } = await db().from("companies").select("*").eq("id", companyId).single();
  if (!c) throw new Error("Company no longer exists");
  const q = db().from("contacts").select("*").eq("company_id", companyId);
  const { data: ct } = contactId ? await q.eq("id", contactId).maybeSingle() : await q.eq("is_primary", true).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const crmAccount = await upsertCompany(c.domain, {
    name: c.name, icp_score: c.score ?? undefined, icp_tier: c.tier ?? undefined, outreach_status: c.status,
    evidence_summary: (c.signals || []).map((x: { label: string; points: number; reason: string }) => `${x.label}: ${x.points} — ${x.reason}`).join("\n"),
  }, c.crm_account_id, { companyId });
  if (crmAccount !== c.crm_account_id) await db().from("companies").update({ crm_account_id: crmAccount }).eq("id", companyId);
  let crmContact: string | null = ct?.crm_contact_id || null;
  if (ct?.email) {
    crmContact = await upsertContact({ email: ct.email, firstname: ct.first_name, lastname: ct.last_name, jobtitle: ct.position }, crmAccount, { companyId });
    if (crmContact !== ct.crm_contact_id) await db().from("contacts").update({ crm_contact_id: crmContact }).eq("id", ct.id);
  }
  return { crmAccount, crmContact, companyName: c.name as string };
}

export async function retryCrm(id: string) {
  if (!(await crmConfigured())) throw new Error("Zoho CRM isn't connected. Connect it in Settings.");
  const { data: row } = await db().from("crm_pending").select("*").eq("id", id).single();
  if (!row) throw new Error("Already handled");
  const p = (row.payload || {}) as Record<string, string>;
  try {
    const ids = await ensureInCrm(row.company_id, row.action === "upsert_company_contact" ? p.contactId : null);
    if (row.action === "log_email") {
      const { data: send } = await db().from("sends").select("subject, draft_id").eq("company_id", row.company_id).order("created_at", { ascending: false }).limit(1).maybeSingle();
      const { data: d } = send?.draft_id ? await db().from("drafts").select("final_body, body").eq("id", send.draft_id).maybeSingle() : { data: null };
      if (!ids.crmContact) throw new Error("No contact to log the email against");
      await logEmail({ contactId: ids.crmContact, companyId: ids.crmAccount, subject: p.subject || send?.subject || "Outreach email", body: d?.final_body || d?.body || "" }, { companyId: row.company_id });
    } else if (row.action === "note" || row.action === "note+deal") {
      if (p.note) await addNote({ companyId: ids.crmAccount, contactId: ids.crmContact, body: p.note }, { companyId: row.company_id });
      if (p.deal) await createDeal({ name: p.deal, companyId: ids.crmAccount, contactId: ids.crmContact }, { companyId: row.company_id });
    }
    await db().from("crm_pending").delete().eq("id", id);
    return { ok: true };
  } catch (e) {
    await db().from("crm_pending").update({ attempts: (row.attempts || 0) + 1, last_error: String((e as Error).message || e).slice(0, 300) }).eq("id", id);
    throw e;
  }
}

export async function dismissCrm(id: string) {
  await db().from("crm_pending").delete().eq("id", id);
  return { ok: true };
}
