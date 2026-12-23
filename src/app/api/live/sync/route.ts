import { handler } from "@/lib/api";
import { syncDemoReplies } from "@/lib/agent/replies";
import { syncCalBookings } from "@/lib/agent/bookings";
export const maxDuration = 120;
/** Checks the demo inbox and answers new replies. The Live page calls it while it is open. */
export const POST = handler(async (req) => {
  const { bookings } = (await req.json().catch(() => ({}))) as { bookings?: boolean };
  const r = await syncDemoReplies();
  if (bookings && r.on) { try { await syncCalBookings(); } catch { /* shown in the log */ } }
  return r;
});
