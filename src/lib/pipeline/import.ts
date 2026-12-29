import "server-only";
import { db } from "../db";
import { blockedMatch, getSettings } from "../settings";
import { readContacts } from "./csv";

/** Adds the contacts in a CSV. New companies go through the same research and rules as any other; nobody is emailed by importing. */
export async function importContacts(text: string) {
  const { contacts, problems } = readContacts(text);
  const s = await getSettings();
  const skipped = [...problems];
  let companies = 0, people = 0;
  const domains = Array.from(new Set(contacts.map((c) => c.domain))), emails = contacts.map((c) => c.email).filter((x): x is string => !!x);
  const never = new Set<string>(), known = new Map<string, { id: string; status: string }>(), have = new Set<string>(), hasPrimary = new Set<string>();
  for (let i = 0; i < Math.max(domains.length, emails.length); i += 100) {
    const d = domains.slice(i, i + 100), e = emails.slice(i, i + 100);
    const { data: sup, error } = await db().from("suppression_list").select("email_or_domain").in("email_or_domain", [...d, ...e]);
    if (error) throw new Error("Could not check the never-contact list, so nothing was imported.");
    for (const x of sup || []) never.add(x.email_or_domain);
    if (d.length) for (const x of (await db().from("companies").select("id,domain,status").in("domain", d)).data || []) known.set(x.domain, x);
    if (e.length) for (const x of (await db().from("contacts").select("email").in("email", e)).data || []) have.add(x.email);
  }
  const ids = Array.from(known.values()).map((x) => x.id);
  for (let i = 0; i < ids.length; i += 100) for (const x of (await db().from("contacts").select("company_id").in("company_id", ids.slice(i, i + 100))).data || []) hasPrimary.add(x.company_id);

  for (const c of contacts) {
    const blocked = blockedMatch(s, c.company, c.domain);
    if (blocked) { skipped.push({ row: c.row, text: `${c.domain} is on your “never contact” setting` }); continue; }
    if (never.has(c.domain) || (c.email && never.has(c.email))) { skipped.push({ row: c.row, text: `${c.email || c.domain} asked not to be contacted, or bounced` }); continue; }
    if (c.email && have.has(c.email)) { skipped.push({ row: c.row, text: `${c.email} is already a contact` }); continue; }
    let co = known.get(c.domain);
    if (!co) {
      const name = c.company || c.domain.split(".")[0].replace(/^\w/, (x) => x.toUpperCase());
      const { data, error } = await db().from("companies").insert({ name, domain: c.domain, source: "csv", evidence: {}, status: "discovered" }).select("id,status").single();
      if (error || !data) { skipped.push({ row: c.row, text: `${c.domain} could not be saved` }); continue; }
      co = data; known.set(c.domain, co); companies++;
    } else if (!c.email) { skipped.push({ row: c.row, text: `${c.domain} is already in your companies` }); continue; }
    if (!c.email) continue;
    const { error } = await db().from("contacts").insert({
      company_id: co.id, first_name: c.first_name, last_name: c.last_name, email: c.email, position: c.position, timezone: c.timezone,
      verification: "imported", source_urls: [], is_primary: !hasPrimary.has(co.id),
    });
    if (error) { skipped.push({ row: c.row, text: `${c.email} could not be saved` }); continue; }
    hasPrimary.add(co.id); have.add(c.email); people++;
    // It was only stuck because nobody was found to write to.
    if (co.status === "needs_triage") await db().from("companies").update({ status: "scored", status_reason: null, attempts: 0, locked_until: null }).eq("id", co.id).eq("status", "needs_triage").not("score", "is", null);
  }
  return { companies, people, skipped: skipped.sort((a, b) => a.row - b.row) };
}
