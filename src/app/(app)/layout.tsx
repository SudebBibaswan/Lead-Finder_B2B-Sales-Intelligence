import { db } from "@/lib/db";
import { demoOn, getSettings, liveLocked } from "@/lib/settings";
import { Shell } from "@/components/shell";
import { Toaster } from "@/components/client";
import { authClient } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [{ count: review }, { count: attention }, settings, auth] = await Promise.all([
    db().from("drafts").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db().from("threads").select("id", { count: "exact", head: true }).eq("needs_attention", true),
    getSettings(),
    authClient().then((s) => s.auth.getUser()),
  ]);
  return (
    <>
      <Shell counts={{ review: review || 0, attention: attention || 0 }} testMode={settings.testMode || liveLocked()} demoInbox={demoOn(settings) ? settings.demoInbox : null} who={auth.data.user?.email || "Local workspace"}>
        {children}
      </Shell>
      <Toaster />
    </>
  );
}
