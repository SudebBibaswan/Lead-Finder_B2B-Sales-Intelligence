import "server-only";
import { logged } from "../log";
import { pickBoards, securityRoles, type Board, type Posting } from "../pipeline/roles";
import type { Hiring } from "../types";

/**
 * Public job boards. No key and no cost. An open security or compliance role is the clearest sign a company is about to need Sprinto.
 * A board found by guessing the company's name only counts when the board itself names the company or its website.
 */
type Ctx = { companyId?: string | null };
type Found = { name: string | null; postings: Posting[]; boardUrl: string };

async function get(url: string): Promise<unknown | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { Accept: "application/json" }, cache: "no-store" });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res.json();
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const FETCH: Record<Board["kind"], (slug: string) => Promise<Found | null>> = {
  greenhouse: async (slug) => {
    const j = (await get(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`)) as any;
    if (!j?.jobs) return null;
    return { name: j.jobs[0]?.company_name || null, boardUrl: `https://boards.greenhouse.io/${slug}`, postings: j.jobs.map((x: any) => ({ title: x.title, url: x.absolute_url, location: x.location?.name || null, posted: x.first_published || x.updated_at || null, text: "" })) };
  },
  lever: async (slug) => {
    const j = (await get(`https://api.lever.co/v0/postings/${slug}?mode=json`)) as any;
    if (!Array.isArray(j)) return null;
    return { name: null, boardUrl: `https://jobs.lever.co/${slug}`, postings: j.map((x: any) => ({ title: x.text, url: x.hostedUrl, location: x.categories?.location || null, posted: x.createdAt ? new Date(x.createdAt).toISOString() : null, text: `${x.descriptionPlain || ""} ${x.additionalPlain || ""}` })) };
  },
  ashby: async (slug) => {
    const j = (await get(`https://api.ashbyhq.com/posting-api/job-board/${slug}`)) as any;
    if (!j?.jobs) return null;
    return { name: null, boardUrl: `https://jobs.ashbyhq.com/${slug}`, postings: j.jobs.filter((x: any) => x.isListed !== false).map((x: any) => ({ title: x.title, url: x.jobUrl, location: x.location || null, posted: x.publishedAt || null, text: x.descriptionPlain || "" })) };
  },
  workable: async (slug) => {
    const j = (await get(`https://apply.workable.com/api/v1/widget/accounts/${slug}`)) as any;
    if (!j?.jobs) return null;
    return { name: j.name || null, boardUrl: `https://apply.workable.com/${slug}`, postings: j.jobs.map((x: any) => ({ title: x.title, url: x.url || x.shortlink, location: [x.city, x.country].filter(Boolean).join(", ") || null, posted: x.published_on || x.created_at || null, text: "" })) };
  },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Is this really their board? A link from their own site proves it; a guessed name needs the board to say so. */
export function boardMatches(b: Board, f: { name: string | null; postings: Posting[] }, company: string, domain: string) {
  if (b.linked) return true;
  if (f.name) { const n = plain(f.name), c = plain(company), d = plain(domain.split(".")[0]); return n === c || n === d; }
  return f.postings.some((p) => p.text.toLowerCase().includes(domain.toLowerCase()));
}

/** The company's open security and compliance roles, or null when no board of theirs was found. */
export async function findHiring(a: { name: string; domain: string; links: string[] }, ctx?: Ctx): Promise<Hiring | null> {
  const boards = pickBoards(a);
  if (!boards.length) return null;
  return logged("jobboards.search", { domain: a.domain, boards: boards.map((b) => `${b.kind}:${b.slug}`) }, async () => {
    const tried = await Promise.all(boards.map(async (b) => { try { return { b, f: await FETCH[b.kind](b.slug) }; } catch { return { b, f: null }; } }));
    const hit = tried.find(({ b, f }) => f && f.postings.length && boardMatches(b, f, a.name, a.domain));
    if (!hit?.f) return null;
    return { board: hit.b.kind, boardUrl: hit.f.boardUrl, open: hit.f.postings.length, roles: securityRoles(hit.f.postings), checkedAt: new Date().toISOString() };
  }, ctx, () => 0);
}
