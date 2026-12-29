import { db } from "@/lib/db";
import { demoOn, getSettings, liveLocked } from "@/lib/settings";
import { Shell } from "@/components/shell";
import { OutboxProvider } from "@/components/outbox";
import { outbox } from "@/lib/pipeline/outbox";
import { getPause } from "@/lib/state";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [{ count: review }, { count: attention }, settings, pause, waiting] = await Promise.all([
    db().from("drafts").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db().from("threads").select("id", { count: "exact", head: true }).eq("needs_attention", true),
    getSettings(),
    getPause(),
    outbox(),
  ]);
  return (
    <OutboxProvider initial={waiting} initialPause={pause} timezone={settings.timezone}>
      <Shell counts={{ review: review || 0, attention: attention || 0 }} testMode={settings.testMode || liveLocked()} demoInbox={demoOn(settings) ? settings.demoInbox : null} who="Local workspace">
        {children}
      </Shell>
    </OutboxProvider>
  );
}
