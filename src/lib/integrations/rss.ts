import "server-only";
import { logged } from "../log";
import type { TavilyResult } from "./tavily";

/** Free funding-news feeds used alongside Tavily. Results are shaped like Tavily results. */
const FEEDS = (queries: string[], days: number) => [
  ...queries.slice(0, 3).map((q) => `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:${Math.min(days, 30)}d`)}&hl=en-IN&gl=IN&ceid=IN:en`),
  "https://techcrunch.com/category/fundraising/feed/",
];

function decode(s: string) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tag(item: string, name: string) {
  const m = item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]) : "";
}

export async function rssFundingNews(queries: string[], days: number): Promise<TavilyResult[]> {
  const cutoff = Date.now() - days * 86400_000;
  const out: TavilyResult[] = [];
  for (const url of FEEDS(queries, days)) {
    try {
      const items = await logged("rss.fetch", { url }, async () => {
        const res = await fetch(url, { signal: AbortSignal.timeout(45_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; OutreachResearchBot/1.0)" } });
        if (!res.ok) throw new Error(`RSS ${res.status}`);
        const xml = await res.text();
        return (xml.match(/<item[\s\S]*?<\/item>/gi) || []).slice(0, 25);
      }, {}, () => 0);
      for (const it of items) {
        const title = tag(it, "title");
        const link = tag(it, "link");
        const pub = tag(it, "pubDate");
        const desc = tag(it, "description");
        if (!title || !link) continue;
        if (pub && Date.parse(pub) < cutoff) continue;
        if (!/rais|fund|series|round|invest/i.test(`${title} ${desc}`)) continue;
        out.push({ title, url: link, content: desc.slice(0, 600) || title, published_date: pub || undefined });
      }
    } catch {
      /* a feed being down never stops discovery */
    }
  }
  return out;
}
