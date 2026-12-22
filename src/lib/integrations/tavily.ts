import "server-only";
import { logged, httpError, withRetry } from "../log";

const BASE = "https://api.tavily.com";
type Ctx = { companyId?: string | null };

function key() {
  const k = process.env.TAVILY_API_KEY;
  if (!k) throw new Error("TAVILY_API_KEY is not set.");
  return k;
}

async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(45_000),
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key()}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw httpError("Tavily", res.status, text);
  return JSON.parse(text) as T;
}

export type TavilyResult = { title: string; url: string; content: string; published_date?: string; score?: number };

export async function tavilySearch(
  query: string,
  opts: { topic?: "general" | "news"; days?: number; maxResults?: number; includeDomains?: string[]; excludeDomains?: string[] } = {},
  ctx?: Ctx,
): Promise<TavilyResult[]> {
  const body: Record<string, unknown> = {
    query,
    topic: opts.topic || "general",
    max_results: opts.maxResults ?? 8,
    search_depth: "basic",
  };
  if (opts.days) body.days = opts.days;
  if (opts.includeDomains?.length) body.include_domains = opts.includeDomains;
  if (opts.excludeDomains?.length) body.exclude_domains = opts.excludeDomains;
  const out = await withRetry((attempt) =>
    logged("tavily.search", body, () => post<{ results: TavilyResult[] }>("/search", body), ctx, () => 1, attempt),
  );
  return out.results || [];
}

/** Clean page text for one or more URLs. */
export async function tavilyExtract(urls: string[], ctx?: Ctx): Promise<{ url: string; raw_content: string }[]> {
  const body = { urls, extract_depth: "basic", format: "markdown" };
  const out = await withRetry((attempt) =>
    logged(
      "tavily.extract",
      { urls },
      () => post<{ results: { url: string; raw_content: string }[]; failed_results?: unknown[] }>("/extract", body),
      ctx,
      () => Math.ceil(urls.length / 5),
      attempt,
    ),
  );
  return out.results || [];
}

/** List URLs on a site (no content). */
export async function tavilyMap(url: string, ctx?: Ctx): Promise<string[]> {
  const body = { url, max_depth: 1, limit: 60 };
  try {
    const out = await logged("tavily.map", body, () => post<{ results: string[] }>("/map", body), ctx, () => 1);
    return out.results || [];
  } catch {
    return [];
  }
}

/** Free fallback when Tavily extract fails: plain fetch + crude cleaning. */
export async function plainFetch(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(45_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; OutreachResearchBot/1.0)" }, redirect: "follow" });
  if (!res.ok) throw new Error(`fetch ${res.status}`);
  const html = await res.text();
  return cleanHtml(html);
}

export function cleanHtml(html: string): string {
  const text = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"');
  return dedupeLines(text);
}

/** Session 2 cleaning rules: drop short lines, drop duplicates, cap length. */
export function dedupeLines(text: string, capChars = 8000): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of text.split(/\n+/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (line.split(" ").length < 5) continue;
    if (/cookie|privacy policy|all rights reserved|subscribe to our newsletter/i.test(line)) continue;
    const k = line.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    kept.push(line);
  }
  return kept.join("\n").slice(0, capChars);
}
