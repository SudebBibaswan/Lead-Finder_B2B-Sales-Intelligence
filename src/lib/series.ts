/** Counts per day in your timezone, with the empty days kept. Pure, so it can be tested. */
export type DayCount = { day: string; sent: number; replies: number };

export function dailySeries(rows: { at: string; kind: "sent" | "reply" }[], days: number, tz: string, now = new Date()): DayCount[] {
  const key = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const today = Date.parse(`${key(now)}T12:00:00Z`);
  const out = new Map<string, DayCount>();
  for (let i = days - 1; i >= 0; i--) { const day = new Date(today - i * 86400_000).toISOString().slice(0, 10); out.set(day, { day, sent: 0, replies: 0 }); }
  for (const r of rows) { const d = out.get(key(new Date(r.at))); if (d) d[r.kind === "sent" ? "sent" : "replies"]++; }
  return Array.from(out.values());
}

export function weekly(list: DayCount[]): DayCount[] {
  const out: DayCount[] = [];
  for (let end = list.length; end > 0; end -= 7) {
    const part = list.slice(Math.max(0, end - 7), end);
    out.unshift({ day: part[0].day, sent: part.reduce((a, x) => a + x.sent, 0), replies: part.reduce((a, x) => a + x.replies, 0) });
  }
  return out;
}
