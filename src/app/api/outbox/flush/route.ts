import { handler } from "@/lib/api";
import { sendDue } from "@/lib/pipeline/outbox";
export const maxDuration = 120;
/** Sends approved emails whose undo time is over. The open page calls it, so sending also works where nothing runs in the background. */
export const POST = handler(async () => sendDue());
