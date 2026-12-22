import "server-only";
import { db } from "../db";
import { logged, httpError, withRetry, PermanentError } from "../log";
import { appUrl } from "./google";

/**
 * Zoho CRM connector.
 * What the agent does with the CRM:
 *  1. Hard-rule check before drafting: existing customer / open deal / contacted recently → never email.
 *  2. On qualify: create or update the Account (ICP score + evidence in Description) and the Contact.
 *  3. On send: log the email as a Note on the Contact.
 *  4. On reply: add a Note with the agent's reading of the reply.
 *  5. On meeting booked: create a Deal.
 * Uses standard Zoho fields only, so no setup in Zoho is needed.
 */

type Ctx = { companyId?: string | null; threadId?: string | null };

const ACCOUNTS_URL = (process.env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.in").replace(/\/$/, "");
const API_VERSION = "v2.1";
export const ZOHO_SCOPES = [
  "ZohoCRM.modules.accounts.ALL",
  "ZohoCRM.modules.contacts.ALL",
  "ZohoCRM.modules.deals.ALL",
  "ZohoCRM.modules.notes.ALL",
];

type Tokens = { access_token: string; refresh_token?: string; expires_at: number; api_domain: string; expired?: boolean };

export function zohoAuthUrl(state: string) {
  const p = new URLSearchParams({
    scope: ZOHO_SCOPES.join(","),
    client_id: process.env.ZOHO_CLIENT_ID || "",
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    redirect_uri: `${appUrl()}/api/zoho/callback`,
    state,
  });
  return `${ACCOUNTS_URL}/oauth/v2/auth?${p}`;
}

export async function exchangeZohoCode(code: string, accountsServer?: string | null) {
  const server = (accountsServer || ACCOUNTS_URL).replace(/\/$/, "");
  const res = await fetch(`${server}/oauth/v2/token`, {
    signal: AbortSignal.timeout(45_000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: process.env.ZOHO_CLIENT_ID || "",
      client_secret: process.env.ZOHO_CLIENT_SECRET || "",
      redirect_uri: `${appUrl()}/api/zoho/callback`,
      code,
    }),
  });
  const t = await res.text();
  const j = JSON.parse(t || "{}");
  if (!res.ok || j.error) throw new Error(`Zoho token exchange failed: ${j.error || t.slice(0, 160)}`);
  const tokens: Tokens & { accounts_server: string } = {
    access_token: j.access_token, refresh_token: j.refresh_token,
    expires_at: Date.now() + ((j.expires_in || 3600) - 60) * 1000,
    api_domain: j.api_domain || "https://www.zohoapis.in", accounts_server: server,
  };
  await db().from("integrations").upsert({ provider: "zoho", data: tokens, updated_at: new Date().toISOString() });
}

async function load(): Promise<(Tokens & { accounts_server?: string }) | null> {
  const { data } = await db().from("integrations").select("data").eq("provider", "zoho").maybeSingle();
  return (data?.data as Tokens & { accounts_server?: string }) || null;
}

export async function crmStatus(): Promise<{ connected: boolean; expired?: boolean }> {
  try {
    const t = await load();
    return { connected: !!t?.refresh_token && !t.expired, expired: !!t?.expired };
  } catch {
    return { connected: false };
  }
}

export async function crmConfigured() {
  return (await crmStatus()).connected;
}

export async function disconnectZoho() {
  await db().from("integrations").delete().eq("provider", "zoho");
}

async function token(): Promise<{ token: string; api: string }> {
  const t = await load();
  if (!t?.refresh_token) throw new PermanentError("Zoho CRM is not connected. Connect it in Settings.");
  if (t.access_token && t.expires_at > Date.now()) return { token: t.access_token, api: t.api_domain };
  const res = await fetch(`${(t.accounts_server || ACCOUNTS_URL).replace(/\/$/, "")}/oauth/v2/token`, {
    signal: AbortSignal.timeout(45_000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: process.env.ZOHO_CLIENT_ID || "",
      client_secret: process.env.ZOHO_CLIENT_SECRET || "",
      refresh_token: t.refresh_token,
    }),
  });
  const txt = await res.text();
  const j = JSON.parse(txt || "{}");
  if (!res.ok || j.error) {
    if (/invalid|revoked/i.test(j.error || txt)) {
      await db().from("integrations").upsert({ provider: "zoho", data: { ...t, expired: true }, updated_at: new Date().toISOString() });
      throw new PermanentError("Zoho CRM access was revoked or expired. Open Settings and click Connect Zoho CRM.");
    }
    throw httpError("Zoho token refresh", res.status, txt);
  }
  const next = { ...t, access_token: j.access_token, expires_at: Date.now() + ((j.expires_in || 3600) - 60) * 1000, api_domain: j.api_domain || t.api_domain };
  await db().from("integrations").upsert({ provider: "zoho", data: next, updated_at: new Date().toISOString() });
  return { token: next.access_token, api: next.api_domain };
}

async function z<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { token: tk, api } = await token();
  const res = await fetch(`${api}/crm/${API_VERSION}${path}`, {
    signal: AbortSignal.timeout(45_000),
    method,
    headers: { Authorization: `Zoho-oauthtoken ${tk}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return {} as T; // no search results
  const t = await res.text();
  if (!res.ok) throw httpError("Zoho CRM", res.status, t);
  const j = t ? JSON.parse(t) : {};
  const row = Array.isArray(j?.data) ? j.data[0] : null;
  if (row && row.status === "error") throw new PermanentError(`Zoho CRM: ${row.code} ${row.message} ${JSON.stringify(row.details || {}).slice(0, 160)}`);
  return j as T;
}

const call = <T>(tool: string, input: unknown, fn: () => Promise<T>, ctx?: Ctx) =>
  withRetry((attempt) => logged(`zoho.${tool}`, input, fn, ctx, () => 1, attempt));

type Rec = { id: string; [k: string]: unknown };


function sameDomain(website: unknown, domain: string) {
  const w = String(website || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  return w === domain || w.endsWith(`.${domain}`);
}

/** Website values vary (https://, www.), so search by word and match the domain exactly in code. */
export async function findAccountByDomain(domain: string, ctx?: Ctx): Promise<Rec | null> {
  const out = await call("search_accounts", { domain }, () => z<{ data?: Rec[] }>("GET", `/Accounts/search?word=${encodeURIComponent(domain)}`), ctx).catch(() => ({ data: [] as Rec[] }));
  return (out.data || []).find((r) => sameDomain(r.Website, domain)) || null;
}

export async function findContactByEmail(email: string, ctx?: Ctx): Promise<Rec | null> {
  const out = await call("search_contacts", { email }, () => z<{ data?: Rec[] }>("GET", `/Contacts/search?email=${encodeURIComponent(email)}`), ctx);
  return out.data?.[0] || null;
}

/** Hard rule. Returns a reason if we must NOT email this company/person. */
export async function crmBlockReason(domain: string, email: string | null, recontactDays: number, ctx?: Ctx): Promise<string | null> {
  const cutoff = Date.now() - recontactDays * 86400_000;
  const acc = await findAccountByDomain(domain, ctx);
  if (acc) {
    if (String(acc.Account_Type || "").toLowerCase() === "customer") return "Already a customer in Zoho CRM";
    const rel = await call("account_deals", { id: acc.id }, () => z<{ data?: Rec[] }>("GET", `/Accounts/${acc.id}/Deals?fields=Deal_Name,Stage`), ctx).catch(() => ({ data: [] as Rec[] }));
    const deals = rel.data || [];
    const open = deals.find((d) => !/closed/i.test(String(d.Stage || "")));
    if (open) return `Has an open deal in Zoho CRM (${String(open.Deal_Name || "")})`;
    const last = acc.Last_Activity_Time ? Date.parse(String(acc.Last_Activity_Time)) : 0;
    if (last > cutoff) return `Account active in Zoho CRM in the last ${recontactDays} days`;
  }
  if (email) {
    const c = await findContactByEmail(email, ctx);
    if (c) {
      const last = c.Last_Activity_Time ? Date.parse(String(c.Last_Activity_Time)) : 0;
      if (last > cutoff) return `Contact active in Zoho CRM in the last ${recontactDays} days`;
    }
  }
  return null;
}

/** Account = the company. ICP data goes in the standard Description field. */
export async function upsertCompany(
  domain: string,
  props: { name: string; icp_score?: number; icp_tier?: string; outreach_status?: string; evidence_summary?: string },
  existingId?: string | null,
  ctx?: Ctx,
): Promise<string> {
  const description = [
    props.icp_score != null ? `ICP score: ${props.icp_score}/100${props.icp_tier ? ` (${props.icp_tier})` : ""}` : null,
    props.outreach_status ? `Outreach status: ${props.outreach_status}` : null,
    props.evidence_summary ? `\nEvidence:\n${props.evidence_summary}` : null,
    "\n— Added by the Sprinto outreach agent",
  ].filter(Boolean).join("\n").slice(0, 32000);
  const record = { Account_Name: props.name, Website: `https://${domain}`, Description: description };
  const id = existingId || (await findAccountByDomain(domain, ctx))?.id || null;
  if (id) {
    await call("update_account", { id }, () => z("PUT", `/Accounts/${id}`, { data: [record] }), ctx);
    return id;
  }
  const out = await call("create_account", { name: props.name }, () => z<{ data: { details: { id: string } }[] }>("POST", "/Accounts", { data: [record] }), ctx);
  return out.data[0].details.id;
}

export async function upsertContact(
  c: { email: string; firstname?: string | null; lastname?: string | null; jobtitle?: string | null },
  accountId: string,
  ctx?: Ctx,
): Promise<string> {
  const record: Record<string, unknown> = {
    Email: c.email,
    First_Name: c.firstname || undefined,
    Last_Name: c.lastname || c.email.split("@")[0], // Last_Name is mandatory in Zoho
    Title: c.jobtitle || undefined,
    Account_Name: { id: accountId },
    Lead_Source: "Outreach agent",
  };
  const existing = await findContactByEmail(c.email, ctx);
  if (existing) {
    await call("update_contact", { id: existing.id }, () => z("PUT", `/Contacts/${existing.id}`, { data: [record] }), ctx);
    return existing.id;
  }
  try {
    const out = await call("create_contact", { email: c.email }, () => z<{ data: { details: { id: string } }[] }>("POST", "/Contacts", { data: [record] }), ctx);
    return out.data[0].details.id;
  } catch (e) {
    // Lead_Source picklist may not include our value; retry without it
    if (!/Lead_Source|INVALID_DATA/i.test(String(e))) throw e;
    delete record.Lead_Source;
    const out = await call("create_contact", { email: c.email }, () => z<{ data: { details: { id: string } }[] }>("POST", "/Contacts", { data: [record] }), ctx);
    return out.data[0].details.id;
  }
}

async function note(module: "Accounts" | "Contacts", parentId: string, title: string, content: string, ctx?: Ctx) {
  return call("add_note", { module, title }, () =>
    z("POST", "/Notes", { data: [{ Note_Title: title.slice(0, 120), Note_Content: content.slice(0, 30000), Parent_Id: parentId, se_module: module }] }), ctx);
}

/** Zoho has no simple "log email" API for outside mail, so the sent email is kept as a Note on the Contact. */
export async function logEmail(a: { contactId: string; companyId: string; subject: string; body: string }, ctx?: Ctx) {
  return note("Contacts", a.contactId, `Email sent: ${a.subject}`, a.body, ctx);
}

export async function addNote(a: { companyId: string; contactId?: string | null; body: string }, ctx?: Ctx) {
  await note("Accounts", a.companyId, "Outreach agent update", a.body, ctx);
  if (a.contactId) await note("Contacts", a.contactId, "Outreach agent update", a.body, ctx);
}

export async function createDeal(a: { name: string; companyId: string; contactId?: string | null }, ctx?: Ctx) {
  const closing = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const record: Record<string, unknown> = { Deal_Name: a.name, Stage: "Qualification", Closing_Date: closing, Account_Name: { id: a.companyId }, Description: "Intro meeting booked by the outreach agent." };
  if (a.contactId) record.Contact_Name = { id: a.contactId };
  return call("create_deal", { name: a.name }, () => z("POST", "/Deals", { data: [record] }), ctx);
}
