/** Which job boards to look at, and which roles count. Pure, so it can be tested. */
import type { JobRole } from "../types";

export type Posting = { title: string; url: string; location: string | null; posted: string | null; text: string };
export type Board = { kind: "greenhouse" | "lever" | "ashby" | "workable"; slug: string; linked: boolean };

const LINKS: [Board["kind"], RegExp][] = [
  ["greenhouse", /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=)?([a-z0-9_-]+)/gi],
  ["lever", /jobs(?:\.eu)?\.lever\.co\/([a-z0-9_.-]+)/gi],
  ["ashby", /jobs\.ashbyhq\.com\/([a-z0-9_.%-]+)/gi],
  ["workable", /apply\.workable\.com\/(?!api\/)([a-z0-9_-]+)/gi],
];

/** Boards linked from the company's own pages first, then the likely names on each board. */
export function pickBoards(a: { name: string; domain: string; links: string[] }): Board[] {
  const out: Board[] = [];
  const add = (b: Board) => { if (!out.some((x) => x.kind === b.kind && x.slug === b.slug)) out.push(b); };
  const text = a.links.join("\n");
  for (const [kind, re] of LINKS) for (const m of text.matchAll(re)) if (m[1].toLowerCase() !== "embed") add({ kind, slug: m[1].toLowerCase(), linked: true });
  if (out.length) return out.slice(0, 4);
  const label = a.domain.split(".")[0].toLowerCase().replace(/[^a-z0-9-]/g, "");
  const name = a.name.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const slug of new Set([label, name])) if (slug.length >= 2) for (const [kind] of LINKS) add({ kind, slug, linked: false });
  return out.slice(0, 8);
}

const ROLE = /\b(security|infosec|cyber ?security|compliance|grc|ciso|privacy|data protection|trust (?:and|&) safety|risk (?:and|&) compliance|iso ?27001|soc ?2)\b/i;
const NOT_ROLE = /\b(security guard|security officer \(physical|physical security|social security|trust (?:and|&) safety|sales compliance|tax compliance|trade compliance|clinical|food safety|environmental)\b/i;

/** Security, compliance and privacy roles, newest first. */
export function securityRoles(list: Posting[]): JobRole[] {
  return list.filter((p) => p.title && ROLE.test(p.title) && !NOT_ROLE.test(p.title) && /^https?:\/\//.test(p.url || ""))
    .sort((a, b) => Date.parse(b.posted || "0") - Date.parse(a.posted || "0") || 0)
    .slice(0, 8)
    .map(({ title, url, location, posted }) => ({ title: title.trim().slice(0, 140), url, location, posted }));
}
