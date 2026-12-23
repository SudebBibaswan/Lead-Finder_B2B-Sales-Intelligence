import { db } from "@/lib/db";
import { demoOn, getSettings, liveLocked } from "@/lib/settings";
import { Nav } from "@/components/client";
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
    <div className="min-h-screen md:grid md:grid-cols-[224px_1fr]">
      <aside className="flex flex-col border-b border-line bg-paper px-3 py-4 md:sticky md:top-0 md:h-screen md:border-r md:border-b-0">
        <div className="mb-6 flex items-center gap-2.5 px-2.5">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden><rect x="1" y="1" width="16" height="16" rx="3" fill="#172033" /><path d="M5 9.5l2.5 2.5L13 6.5" stroke="#ffe58a" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div className="leading-tight">
            <div className="text-[13px] font-semibold">Outreach</div>
            <div className="text-[11px] text-faint">for Sprinto</div>
          </div>
        </div>
        <Nav counts={{ review: review || 0, attention: attention || 0 }} testMode={settings.testMode || liveLocked()} demoInbox={demoOn(settings) ? settings.demoInbox : null} />
        <div className="mt-auto hidden truncate px-2.5 pt-6 text-[11.5px] text-faint md:block">{auth.data.user?.email || "Local workspace"}</div>
      </aside>
      <main className="min-w-0 bg-paper px-5 py-6 md:px-10 md:py-9">
        <div className="mx-auto max-w-[1180px]">{children}</div>
      </main>
    </div>
  );
}
