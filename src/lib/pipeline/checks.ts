/**
 * Checks every email passes before it can go out. Plain code, no model: the same text always gives the same answer.
 * Shared by the Review page (live, while you type), the approve step and the sender.
 */

export type EmailKind = "outreach" | "follow_up" | "reply";
export type Problem = { code: "placeholder" | "phrase" | "link" | "length" | "subject"; text: string };
export type CheckRules = { bannedPhrases: string[]; allowedLinkHosts: string[]; emailMaxWords: number; signature?: string | null };

const PLACEHOLDERS: RegExp[] = [
  /\[\[[^\]]*\]\]/, // [[BOOKING_LINK]]
  /\{\{?[^{}\n]{1,60}\}?\}/, // {{first_name}} or {name}
  /\[(?:[a-z ]*\b(?:name|company|title|role|date|time|link|insert|your|sender|product|topic|city)\b[^\]\n]*)\]/i, // [Company], [insert hook]
  /<(?:first|last|full)?[ _-]?(?:name|company|title|role|link|date)>/i,
  /\b(?:TBD|TODO|XXX+|lorem ipsum)\b/,
  /\b(?:hi|hello|hey|dear)\s+(?:undefined|null|none|unknown|there there)\b/i,
  /\bundefined\b|\bNaN\b|\[object Object\]/,
];

const LINK = /\bhttps?:\/\/[^\s<>()"']+|\bwww\.[^\s<>()"']+|(?<![@\w.-])(?:[a-z0-9-]+\.)+(?:com|io|ai|co|net|org|dev|app|in|ly|me|link|to)\/[^\s<>()"']+/gi;

export function linksIn(text: string): string[] {
  return (text.match(LINK) || []).map((x) => x.replace(/[.,;:!?]+$/, ""));
}

function host(link: string) {
  try { return new URL(/^https?:/i.test(link) ? link : `https://${link}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return link.toLowerCase(); }
}

const flat = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");
const countWords = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** The message without the signature, which has its own links and doesn't count towards the length. */
export function withoutSignature(body: string, signature?: string | null) {
  const sig = signature?.trim();
  if (!sig) return body;
  const at = body.lastIndexOf(sig);
  return at < 0 ? body : body.slice(0, at) + body.slice(at + sig.length);
}

const LIMITS: Record<EmailKind, { min: number; extra: number }> = { outreach: { min: 25, extra: 0 }, follow_up: { min: 12, extra: 0 }, reply: { min: 3, extra: 100 } };

/** Every reason this email must not go out. Empty means it may. */
export function checkEmail(e: { subject: string; body: string; kind: EmailKind }, r: CheckRules): Problem[] {
  const out: Problem[] = [];
  const text = withoutSignature(e.body, r.signature);
  const all = `${e.subject}\n${e.body}`;

  for (const p of PLACEHOLDERS) {
    const m = all.match(p);
    if (m) { out.push({ code: "placeholder", text: `Unfinished placeholder: “${m[0].slice(0, 60)}”` }); break; }
  }

  const hay = flat(`${e.subject}\n${text}`);
  for (const raw of r.bannedPhrases || []) {
    const phrase = flat(raw).trim();
    if (!phrase) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");
    if (re.test(hay)) out.push({ code: "phrase", text: `Banned phrase: “${raw.trim()}”` });
  }

  const allowed = (r.allowedLinkHosts || []).map((h) => h.toLowerCase().trim().replace(/^www\./, "")).filter(Boolean);
  const links = Array.from(new Set(linksIn(`${e.subject}\n${text}`)));
  const strange = links.filter((l) => !allowed.some((h) => host(l) === h || host(l).endsWith(`.${h}`)));
  if (strange.length) out.push({ code: "link", text: `Link that isn't on your allowed list: ${strange[0].slice(0, 80)}` });
  else if (links.length > 1) out.push({ code: "link", text: `${links.length} links. Keep it to one.` });

  const n = countWords(text), lim = LIMITS[e.kind], max = r.emailMaxWords + lim.extra;
  if (n > max) out.push({ code: "length", text: `${n} words without the signature. The limit is ${max}.` });
  if (n < lim.min) out.push({ code: "length", text: `Only ${n} words without the signature. It needs at least ${lim.min}.` });

  const subject = e.subject.trim();
  if (!subject) out.push({ code: "subject", text: "The subject is empty" });
  else if (subject.length > 100 && e.kind === "outreach") out.push({ code: "subject", text: `The subject is ${subject.length} characters. Keep it under 100.` });
  else if (e.kind === "outreach" && /^(re|fwd?)\s*:/i.test(subject)) out.push({ code: "subject", text: "A first email can't pretend to be a reply (“Re:”)" });
  else if (e.kind === "outreach" && /[A-Z]{4}/.test(subject) && subject === subject.toUpperCase()) out.push({ code: "subject", text: "The subject is all capitals" });
  return out;
}

export const DEFAULT_OPT_OUT = "If this isn't relevant, reply \"no thanks\" and I won't email you again.";

/** The way out, added by code to every cold email so no draft can leave it off. */
export function withOptOut(body: string, line?: string | null) {
  const text = line?.trim() || DEFAULT_OPT_OUT;
  return body.includes(text) ? body : `${body.trimEnd()}\n\n${text}`;
}
