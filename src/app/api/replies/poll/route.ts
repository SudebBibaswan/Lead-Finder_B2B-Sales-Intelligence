import { handler } from "@/lib/api";
import { pollReplies } from "@/lib/agent/replies";
export const maxDuration = 60;
export const POST = handler(async () => pollReplies());
