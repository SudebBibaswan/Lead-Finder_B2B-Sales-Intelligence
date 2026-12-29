import { handler } from "@/lib/api";
import { disconnectGoogle } from "@/lib/integrations/google";
export const POST = handler(async (req) => {
  const { email } = (await req.json().catch(() => ({}))) as { email?: string };
  await disconnectGoogle(email);
  return { ok: true };
});
