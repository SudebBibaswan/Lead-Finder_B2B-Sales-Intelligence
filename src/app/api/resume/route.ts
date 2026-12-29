import { handler } from "@/lib/api";
import { setPause } from "@/lib/state";
/** Switches sending back on. Only on your own computer (see lib/access.ts). */
export const POST = handler(async () => setPause(false));
