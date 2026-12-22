import { handler } from "@/lib/api";
import { disconnectGoogle } from "@/lib/integrations/google";
export const POST = handler(async () => { await disconnectGoogle(); return { ok: true }; });
