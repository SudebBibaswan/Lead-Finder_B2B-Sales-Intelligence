import { getSettings, liveLocked } from "@/lib/settings";
import { db } from "@/lib/db";
import { integrationStatus } from "@/lib/health";
import { PageHeader, Panel, Pill } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { SettingsForm } from "./form";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ google?: string; zoho?: string }> }) {
  const { google, zoho } = await searchParams;
  const [s, health, { data: pending }] = await Promise.all([
    getSettings(),
    integrationStatus(),
    db().from("crm_pending").select("id, action, last_error, attempts, created_at, companies(name)").order("created_at", { ascending: false }).limit(50),
  ]);
  const ACTION: Record<string, string> = { upsert_company_contact: "Add company and contact", log_email: "Log sent email", note: "Add note", "note+deal": "Add note and create deal" };
  const g = health.find((h) => h.key === "google")!;
  return (
    <>
      <PageHeader title="Settings" sub="Connections, sending rules, and the three rubrics the agent follows." />
      {google && (
        <div className={`mb-4 rounded-[10px] border px-4 py-3 text-[13px] ${google === "connected" ? "border-go/30 bg-go-soft text-go" : "border-stop/30 bg-stop-soft text-stop"}`}>
          {google === "connected" ? "Google connected. Gmail sending, reply reading and Calendar are ready." : `Google didn't connect: ${google}`}
        </div>
      )}
      {zoho && (
        <div className={`mb-4 rounded-[10px] border px-4 py-3 text-[13px] ${zoho === "connected" ? "border-go/30 bg-go-soft text-go" : "border-stop/30 bg-stop-soft text-stop"}`}>
          {zoho === "connected" ? "Zoho CRM connected. The customer check and CRM logging are on." : `Zoho CRM didn't connect: ${zoho}`}
        </div>
      )}
      <Panel title="Connections" className="mb-5">
        <ul>
          {health.map((h) => (
            <li key={h.key} className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
              <span className={`size-2 rounded-full ${h.ok ? "bg-go" : "bg-hold"}`} aria-hidden />
              <span className="w-36 font-medium">{h.label}</span>
              <span className="min-w-0 flex-1 text-[13px] text-muted">{h.detail}</span>
              {h.key === "google" && (g.ok || process.env.GOOGLE_CLIENT_ID) && (g.ok
                ? <ActionButton url="/api/google/disconnect" variant="ghost" confirm="Disconnect Google? Sending and reply reading will stop.">Disconnect</ActionButton>
                : <a href="/api/google/connect" className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-[13px] font-medium text-white">Connect Google</a>)}
              {h.key === "zoho" && (h.ok
                ? <ActionButton url="/api/zoho/disconnect" variant="ghost" confirm="Disconnect Zoho CRM? The customer check and CRM logging will stop.">Disconnect</ActionButton>
                : <a href="/api/zoho/connect" className="inline-flex h-8 items-center rounded-[7px] bg-accent px-3 text-[13px] font-medium text-white">Connect Zoho CRM</a>)}
              {!h.ok && h.key !== "google" && h.key !== "zoho" && <Pill tone="hold">Add key in settings file</Pill>}
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-2.5 text-[12px] text-faint">
          API keys live in outreach-settings.txt on your Mac (Vercel environment variables once deployed), never in this app. While testing, every email goes through Resend to your test inbox; meetings are booked on your Cal.com link.
        </p>
      </Panel>
      {pending && pending.length > 0 && (
        <Panel title={`Zoho CRM updates waiting (${pending.length})`} className="mb-5" aside={<span className="text-faint">These didn&apos;t reach Zoho CRM. Retry, or dismiss if you logged them by hand.</span>}>
          <ul>
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium">{(r.companies as unknown as { name: string } | null)?.name || "Unknown company"} <span className="font-normal text-muted">— {ACTION[r.action] || r.action}</span></div>
                  <div className="truncate text-[12px] text-faint" title={r.last_error || ""}>{r.attempts ? `${r.attempts} retries · ` : ""}{r.last_error}</div>
                </div>
                <ActionButton url={`/api/crm/${r.id}`} body={{ action: "retry" }}>Retry</ActionButton>
                <ActionButton url={`/api/crm/${r.id}`} body={{ action: "dismiss" }} variant="ghost" confirm="Dismiss this Zoho CRM update? It won't be retried.">Dismiss</ActionButton>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <SettingsForm initial={s} liveLocked={liveLocked()} />
    </>
  );
}
