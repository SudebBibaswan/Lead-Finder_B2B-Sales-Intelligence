/** Reads a contact list exported from anywhere. Pure, so it runs in the browser for the preview and on the server for the import. */
import { validZone } from "./hours";

export type CsvContact = { row: number; company: string | null; domain: string; email: string | null; first_name: string | null; last_name: string | null; position: string | null; timezone: string | null };
export type CsvResult = { contacts: CsvContact[]; problems: { row: number; text: string }[]; columns: string[]; total: number };
export const CSV_MAX_ROWS = 500;

/** Quoted fields, doubled quotes, line breaks inside quotes; comma, semicolon or tab. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const head = src.slice(0, src.search(/\r|\n|$/));
  const sep = [",", ";", "\t"].map((c) => [c, head.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (ch === sep) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && src[i + 1] === "\n") i++; row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some(Boolean));
}

const ALIASES: Record<string, string[]> = {
  company: ["company", "company name", "organization", "organisation", "account", "account name", "employer"],
  domain: ["domain", "website", "company domain", "company website", "url", "web", "site", "company url"],
  email: ["email", "email address", "e-mail", "work email", "business email", "contact email"],
  first_name: ["first name", "first", "firstname", "given name"],
  last_name: ["last name", "last", "lastname", "surname", "family name"],
  name: ["name", "full name", "contact", "contact name", "person"],
  position: ["title", "job title", "position", "role", "designation"],
  timezone: ["timezone", "time zone", "tz"],
};
/** A personal address says nothing about the company. */
const FREE = new Set(["gmail.com", "googlemail.com", "yahoo.com", "yahoo.in", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "zoho.com", "rediffmail.com"]);
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i;

function toDomain(v: string | undefined): string | null {
  if (!v) return null;
  try {
    const h = new URL(v.includes("://") ? v : `https://${v}`).hostname.toLowerCase().replace(/^www\./, "");
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) ? h : null;
  } catch { return null; }
}

export function readContacts(text: string): CsvResult {
  const rows = parseCsv(text);
  const problems: CsvResult["problems"] = [];
  if (!rows.length) return { contacts: [], problems: [{ row: 0, text: "The file is empty" }], columns: [], total: 0 };
  const norm = (h: string) => h.toLowerCase().replace(/[_\s]+/g, " ").trim();
  const at: Record<string, number> = {};
  rows[0].forEach((h, i) => { for (const [k, names] of Object.entries(ALIASES)) if (at[k] == null && names.includes(norm(h))) at[k] = i; });
  if (at.email == null && at.domain == null) return { contacts: [], problems: [{ row: 1, text: "The first row needs column names, with at least “email” or “domain”" }], columns: [], total: rows.length - 1 };
  const contacts: CsvContact[] = [];
  const seen = new Set<string>();
  const body = rows.slice(1);
  body.slice(0, CSV_MAX_ROWS).forEach((r, i) => {
    const row = i + 2, get = (k: string) => (at[k] == null ? undefined : r[at[k]]?.trim() || undefined);
    const email = get("email")?.replace(/^mailto:/i, "").toLowerCase() || null;
    if (email && !EMAIL.test(email)) { problems.push({ row, text: `“${email.slice(0, 60)}” isn't an email address` }); return; }
    const host = email?.split("@")[1] || null;
    const domain = toDomain(get("domain")) || (host && !FREE.has(host) ? host : null);
    if (!domain) { problems.push({ row, text: "No company website, and the email address doesn't show one" }); return; }
    const key = email || domain;
    if (seen.has(key)) { problems.push({ row, text: `${key} is in the file twice` }); return; }
    seen.add(key);
    const [first, ...rest] = (get("name") || "").split(/\s+/);
    const cut = (v: string | null | undefined) => v?.slice(0, 120) || null;
    contacts.push({ row, company: cut(get("company")), domain, email, first_name: cut(get("first_name") || first), last_name: cut(get("last_name") || (get("first_name") ? null : rest.join(" "))), position: cut(get("position")), timezone: validZone(get("timezone")) });
  });
  if (body.length > CSV_MAX_ROWS) problems.push({ row: CSV_MAX_ROWS + 2, text: `Only the first ${CSV_MAX_ROWS} rows are imported at a time` });
  return { contacts, problems, columns: Object.keys(at), total: body.length };
}
