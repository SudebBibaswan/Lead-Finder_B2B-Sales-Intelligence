import { getSettings, liveLocked } from "@/lib/settings";
import { mailboxes } from "@/lib/integrations/google";
import { sentToday } from "@/lib/pipeline/outbox";
import { backgroundStatus } from "@/lib/worker";
import { db } from "@/lib/db";
import { integrationStatus } from "@/lib/health";
import { LinkButton, Notice, PageHeader, Panel, Pill } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { SettingsForm } from "./form";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ google?: string; zoho?: string }> }) {
  const { google, zoho } = await searchParams;
  const s = await getSettings();
  const [boxes, used, bg, health, { data: pending }] = await Promise.all([
    mailboxes(),
    sentToday(s).catch(() => ({}) as Record<string, number>),
    backgroundStatus(),
    integrationStatus(),
    db().from("crm_pending").select("id, action, last_error, attempts, created_at, companies(name)").order("created_at", { ascending: false }).limit(50),
  ]);
  const at = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "not yet");
  const ACTION: Record<string, string> = { upsert_company_contact: "Add company and contact", log_email: "Log sent email", note: "Add note", "note+deal": "Add note and create deal" };
  const g = health.find((h) => h.key === "google")!;
  return (
    <>
      <PageHeader title="Settings" sub="Connections, sending rules, and the three rubrics the agent follows." />
      {google && (
        <Notice tone={google === "connected" ? "go" : "stop"}>
          {google === "connected" ? "Google connected. Gmail sending, reply reading and Calendar are ready." : `Google didn't connect: ${google}`}
        </Notice>
      )}
      {zoho && (
        <Notice tone={zoho === "connected" ? "go" : "stop"}>
          {zoho === "connected" ? "Zoho CRM connected. The customer check and CRM logging are on." : `Zoho CRM didn't connect: ${zoho}`}
        </Notice>
      )}
      <Panel title="Connections" id="connections" className="mb-5">
        <ul>
          {health.map((h) => (
            <li key={h.key} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line px-4 py-3 md:px-5">
              <span className="w-32"><Pill tone={h.ok ? "go" : "hold"}>{h.ok ? "Connected" : "Not connected"}</Pill></span>
              <span className="min-w-0 flex-[1_1_260px]"><span className="font-medium">{h.label}</span><span className="block text-[13px] text-muted [overflow-wrap:anywhere]">{h.detail}</span></span>
              {h.key === "google" && (g.ok || process.env.GOOGLE_CLIENT_ID) && (g.ok
                ? <LinkButton external href="/api/google/connect">Add another mailbox</LinkButton>
                : <LinkButton external primary href="/api/google/connect">Connect Google</LinkButton>)}
              {h.key === "zoho" && (h.ok
                ? <ActionButton url="/api/zoho/disconnect" variant="ghost" confirm="Disconnect Zoho CRM? The customer check and CRM logging will stop.">Disconnect</ActionButton>
                : <LinkButton external primary href="/api/zoho/connect">Connect Zoho CRM</LinkButton>)}
              {!h.ok && h.key !== "google" && h.key !== "zoho" && <span className="text-[13px] text-muted">Add the key in your settings file</span>}
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-3 text-[13px] text-muted md:px-5">
          API keys live in outreach-settings.txt on your Mac (Vercel environment variables once deployed), never in this app. While testing, every email goes through Resend to your test inbox; meetings are booked on your Cal.com link.
        </p>
      </Panel>
      {boxes.length > 0 && (
        <Panel title="Sending mailboxes" id="mailboxes" className="mb-5" aside={<span className="text-muted">Each has its own daily limit of {s.dailySendCap}. New conversations go to the one with the most room.</span>}>
          <ul>
            {boxes.map((b) => (
              <li key={b.email} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line px-4 py-3 md:px-5">
                <span className="w-32"><Pill tone={b.connected ? "go" : "hold"}>{b.connected ? "Connected" : "Expired"}</Pill></span>
                <span className="min-w-0 flex-[1_1_260px]"><span className="font-medium [overflow-wrap:anywhere]">{b.email}</span><span className="block text-[13px] text-muted">{used[b.email] || 0} sent today{b.primary ? ". Its calendar is used for meetings." : ""}</span></span>
                {!b.connected && <LinkButton external primary href="/api/google/connect">Connect again</LinkButton>}
                <ActionButton url="/api/google/disconnect" body={{ email: b.email }} variant="ghost" confirm={`Disconnect ${b.email}? Its conversations can't continue until you connect it again.`}>Disconnect</ActionButton>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel title="Background work" id="background" className="mb-5" aside={<Pill tone={!s.backgroundEnabled ? "plain" : bg.alive ? "go" : "hold"}>{!s.backgroundEnabled ? "Turned off" : bg.alive ? "Running" : "Not running"}</Pill>}>
        <ul>
          {bg.jobs.map((j) => (
            <li key={j.name} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-t border-line px-4 py-3 md:px-5">
              <span className="min-w-0 flex-[1_1_260px]"><span className="font-medium">{j.label}</span><span className={`block text-[13px] [overflow-wrap:anywhere] ${j.ok === false ? "text-stop" : "text-muted"}`}>{j.ok === false ? `Failed: ${j.detail}` : j.detail || "Hasn't run yet"}</span></span>
              <span className="tabular text-[13px] text-muted">Last: {at(j.finishedAt)}</span>
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-3 text-[13px] text-muted md:px-5">This runs while the app is open on your computer and the computer is awake. It never approves an email.</p>
      </Panel>
      {pending && pending.length > 0 && (
        <Panel title={`Zoho CRM updates waiting (${pending.length})`} className="mb-5" aside={<span className="text-muted">These didn&apos;t reach Zoho CRM. Retry, or dismiss if you logged them by hand.</span>}>
          <ul>
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 md:px-5">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{(r.companies as unknown as { name: string } | null)?.name || "Unknown company"} <span className="font-normal text-muted">{ACTION[r.action] || r.action}</span></div>
                  <div className="truncate text-[13px] text-muted" title={r.last_error || ""}>{r.attempts ? `${r.attempts} retries · ` : ""}{r.last_error}</div>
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
