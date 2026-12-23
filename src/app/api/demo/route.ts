import { handler } from "@/lib/api";
import { demoOn, getSettings, saveSettings } from "@/lib/settings";
import { googleStatus, readRepliesEnabled } from "@/lib/integrations/google";

/** Switch demo mode on or off. Switching on restarts the counters on the Live page. */
export const POST = handler(async (req) => {
  const { on, inbox } = (await req.json()) as { on: boolean; inbox?: string };
  if (!on) { await saveSettings({ demoMode: false }); return { on: false }; }
  const s = await getSettings();
  const demoInbox = (inbox ?? s.demoInbox).trim();
  if (!demoOn({ ...s, demoMode: true, demoInbox })) throw new Error("Enter the demo inbox address first.");
  if (!(await googleStatus()).connected) throw new Error("Connect Google in Settings first. Demo mode sends and reads through Gmail.");
  if (!readRepliesEnabled()) throw new Error("Reading replies is off. Set GOOGLE_READ_REPLIES=true and redeploy.");
  await saveSettings({ demoMode: true, demoInbox, demoStartedAt: new Date().toISOString() });
  return { on: true };
});
