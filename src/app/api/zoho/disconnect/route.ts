import { handler } from "@/lib/api";
import { disconnectZoho } from "@/lib/integrations/crm";
export const POST = handler(async () => { await disconnectZoho(); return { ok: true }; });
