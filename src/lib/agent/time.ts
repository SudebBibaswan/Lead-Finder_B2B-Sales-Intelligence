/** Small timezone helpers (no extra dependency). */

function offsetMinutes(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUTC = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return (asUTC - date.getTime()) / 60000;
}

/** Local wall-clock time in tz → UTC Date. */
export function zoned(y: number, m: number, d: number, h: number, min: number, tz: string) {
  const guess = new Date(Date.UTC(y, m - 1, d, h, min));
  const off = offsetMinutes(guess, tz);
  return new Date(guess.getTime() - off * 60000);
}

export function localParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short" }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return { y: Number(get("year")), m: Number(get("month")), d: Number(get("day")), h: Number(get("hour")), weekday: get("weekday") };
}

export function fmtSlot(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short",
  }).format(new Date(iso));
}

/** Candidate start times over the next `days` business days, inside working hours. */
export function candidateSlots(tz: string, startHour: number, endHour: number, minutes: number, days = 7): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  const now = new Date();
  for (let i = 1; out.length < days * 8 && i <= days + 4; i++) {
    const day = new Date(now.getTime() + i * 86400_000);
    const p = localParts(day, tz);
    if (p.weekday === "Sat" || p.weekday === "Sun") continue;
    for (let h = startHour; h + minutes / 60 <= endHour; h++) {
      const s = zoned(p.y, p.m, p.d, h, 0, tz);
      out.push({ start: s.toISOString(), end: new Date(s.getTime() + minutes * 60000).toISOString() });
    }
  }
  return out;
}

export function overlaps(a: { start: string; end: string }, b: { start: string; end: string }) {
  return Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);
}
