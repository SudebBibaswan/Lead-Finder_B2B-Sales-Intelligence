import "server-only";
import { logged } from "../log";

/**
 * Cal.com: the agent sends the prospect your booking link instead of offering times,
 * then checks Cal.com for new bookings (polling, so it works on localhost with no webhook).
 * Env: CAL_API_KEY (Settings → Developer → API Keys), CAL_BOOKING_URL (e.g. https://cal.com/you/30min).
 */
const API = "https://api.cal.com/v2";

export function calConfigured() {
  return !!process.env.CAL_API_KEY && !!process.env.CAL_BOOKING_URL;
}

/** Booking link with the prospect prefilled and the thread id stored on the booking (metadata). */
export function bookingLink(a: { threadId: string; email?: string | null; name?: string | null }) {
  const base = process.env.CAL_BOOKING_URL!.trim();
  const u = new URL(base.startsWith("http") ? base : `https://${base}`);
  if (a.email) u.searchParams.set("email", a.email);
  if (a.name) u.searchParams.set("name", a.name);
  u.searchParams.set("metadata[threadId]", a.threadId);
  return u.toString();
}

export type CalBooking = {
  uid: string;
  title: string;
  start: string;
  end: string;
  status: string;
  attendees: { name?: string; email: string }[];
  metadata?: Record<string, string> | null;
  meetingUrl?: string | null;
  location?: string | null;
};

/** Upcoming (accepted) bookings on your Cal.com account. */
export async function upcomingBookings(): Promise<CalBooking[]> {
  return logged("cal.list_bookings", { status: "upcoming" }, async () => {
    const res = await fetch(`${API}/bookings?status=upcoming&take=100`, {
      signal: AbortSignal.timeout(45_000),
      headers: { Authorization: `Bearer ${process.env.CAL_API_KEY}`, "cal-api-version": "2024-08-13" },
      cache: "no-store",
    });
    const t = await res.text();
    if (!res.ok) throw new Error(`Cal.com ${res.status}: ${t.slice(0, 200)}`);
    const j = JSON.parse(t) as { data?: CalBooking[] | { bookings?: CalBooking[] } };
    const list = Array.isArray(j.data) ? j.data : j.data?.bookings || [];
    return list.filter((b) => !b.status || b.status.toLowerCase() === "accepted");
  });
}

/** Adds the booking link to an email once: before the signature if it is found, otherwise at the end. */
export function withBookingLink(body: string, link: string, signature?: string | null, minutes = 30) {
  if (body.includes(link) || /cal\.com\//.test(body)) return body;
  const line = `If it's easier, pick a ${minutes}-minute slot that suits you here: ${link}`;
  const sig = signature?.trim();
  if (sig && body.includes(sig)) return body.replace(sig, `${line}\n\n${sig}`);
  return `${body.trimEnd()}\n\n${line}`;
}
