import { handler } from "@/lib/api";
import { syncCalBookings } from "@/lib/agent/bookings";
export const maxDuration = 60;
export const POST = handler(async () => syncCalBookings());
