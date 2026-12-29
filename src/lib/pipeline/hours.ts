/** When a cold email may go out: weekdays, inside office hours where the recipient is. Pure, so it can be tested. */
import { localParts, zoned } from "../agent/time";

export function validZone(tz: string | null | undefined): string | null {
  if (!tz?.trim()) return null;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz.trim() }); return tz.trim(); } catch { return null; }
}

/** Countries that sit in (or mostly in) one timezone, by web address ending. */
const BY_TLD: Record<string, string> = {
  in: "Asia/Kolkata", uk: "Europe/London", ie: "Europe/Dublin", de: "Europe/Berlin", fr: "Europe/Paris", nl: "Europe/Amsterdam", es: "Europe/Madrid", it: "Europe/Rome",
  se: "Europe/Stockholm", no: "Europe/Oslo", dk: "Europe/Copenhagen", fi: "Europe/Helsinki", ch: "Europe/Zurich", at: "Europe/Vienna", be: "Europe/Brussels", pl: "Europe/Warsaw", pt: "Europe/Lisbon",
  sg: "Asia/Singapore", jp: "Asia/Tokyo", ae: "Asia/Dubai", il: "Asia/Jerusalem", nz: "Pacific/Auckland", au: "Australia/Sydney", za: "Africa/Johannesburg",
};

/** The recipient's timezone: what was saved for them, then the company's location, then the web address, then yours. */
export function recipientZone(a: { contact?: string | null; company?: string | null; domain?: string | null; fallback: string }): { tz: string; known: boolean } {
  const saved = validZone(a.contact) || validZone(a.company);
  if (saved) return { tz: saved, known: true };
  const byDomain = BY_TLD[(a.domain || "").toLowerCase().split(".").pop() || ""];
  if (byDomain) return { tz: byDomain, known: true };
  return { tz: validZone(a.fallback) || "UTC", known: false };
}

/** `from` itself if it is inside the window, otherwise the next opening. */
export function nextSendTime(from: Date, tz: string, startHour: number, endHour: number): Date {
  const start = Math.max(0, Math.min(23, Math.floor(startHour))), end = Math.max(start + 1, Math.min(24, Math.floor(endHour)));
  const p = localParts(from, tz);
  const weekend = (d: string) => d === "Sat" || d === "Sun";
  if (!weekend(p.weekday) && p.h >= start && p.h < end) return from;
  for (let i = p.h < start ? 0 : 1; i <= 8; i++) {
    const noon = new Date(Date.UTC(p.y, p.m - 1, p.d + i, 12));
    const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(noon);
    if (weekend(day)) continue;
    return zoned(noon.getUTCFullYear(), noon.getUTCMonth() + 1, noon.getUTCDate(), start, 0, tz);
  }
  return from;
}

/** `days` working days after `from`, at the same time of day. */
export function addWorkingDays(from: Date, days: number, tz: string): Date {
  let at = from;
  for (let left = days; left > 0; ) {
    at = new Date(at.getTime() + 86400_000);
    const d = localParts(at, tz).weekday;
    if (d !== "Sat" && d !== "Sun") left--;
  }
  return at;
}
