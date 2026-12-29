import { handler } from "@/lib/api";
import { setPause } from "@/lib/state";
/** Stops every email at once. Always allowed, from any page and any copy of the app. */
export const POST = handler(async () => setPause(true, "You paused it"));
