import "server-only";
import { db } from "./db";
import { DEFAULT_SETTINGS, getSettings, liveLocked } from "./settings";
import { googleStatus, readRepliesEnabled } from "./integrations/google";
import { crmStatus } from "./integrations/crm";
import { calConfigured } from "./integrations/cal";
import { backgroundStatus } from "./worker";

export type Step = { key: string; title: string; why: string; done: boolean; how: string; href?: string; action?: string; optional?: boolean };
export type Stage = { title: string; steps: Step[] };

const FILE = "Paste the key into outreach-settings.txt after its = sign, then start the app again.";

/** Every step is read from the real state of the app, so nothing here is ticked by hand. */
export async function setupStages(): Promise<Stage[]> {
  const s = await getSettings();
  const [google, crm, bg, table, tested, approved, failing] = await Promise.all([
    googleStatus().catch(() => ({ connected: false, expired: false })), crmStatus().catch(() => ({ connected: false })), backgroundStatus().catch(() => ({ alive: false })),
    db().from("app_state").select("key").limit(1),
    db().from("sends").select("id", { count: "exact", head: true }).eq("test_mode", true),
    db().from("drafts").select("id", { count: "exact", head: true }).not("reviewed_at", "is", null),
    db().from("tool_calls").select("tool,status").or("tool.like.tavily.%,tool.like.gemini.%,tool.like.hunter.%").order("created_at", { ascending: false }).limit(200),
  ]);
  /** The last call to a service, so a key that stopped working doesn't stay ticked. */
  const ok = (env: string, prefix: string) => !!process.env[env] && (failing.data || []).find((r) => r.tool.startsWith(prefix))?.status !== "error";
  const how = (env: string, prefix: string) => (!process.env[env] || ok(env, prefix) ? FILE : "The last call failed. Check the key in outreach-settings.txt, or your credits with them.");
  const live = !liveLocked() && !s.testMode;
  return [
    { title: "1. Find and research companies", steps: [
      { key: "db", title: "Database up to date", why: "Keeps companies, drafts and conversations.", done: !table.error, how: "Run supabase/migrations/0002_sending_safety.sql in the Supabase SQL editor." },
      { key: "gemini", title: "Gemini", why: "Reads pages, scores companies and writes drafts.", done: ok("GEMINI_API_KEY", "gemini."), how: how("GEMINI_API_KEY", "gemini.") },
      { key: "tavily", title: "Tavily", why: "Finds funding news and reads company sites.", done: ok("TAVILY_API_KEY", "tavily."), how: how("TAVILY_API_KEY", "tavily.") },
      { key: "hunter", title: "Hunter.io", why: "Finds and checks the decision-maker's address.", done: ok("HUNTER_API_KEY", "hunter."), how: how("HUNTER_API_KEY", "hunter.") },
      { key: "bg", title: "Background work running", why: "Sends what you approved, checks replies, works through the queue.", done: bg.alive, how: "Starts with the app on your computer. Keep the app open.", href: "/settings#background", action: "See jobs" },
    ] },
    { title: "2. Try it on yourself", steps: [
      { key: "inbox", title: "Test inbox", why: "While testing, every email comes here.", done: !!s.testInbox, how: "Add your own address.", href: "/settings#sending", action: "Open Settings" },
      { key: "sender", title: "Your name and signature", why: "The default says “Growth Lead”, which reads like a template.", done: s.senderName !== DEFAULT_SETTINGS.senderName && s.signature !== DEFAULT_SETTINGS.signature, how: "Write them as you sign emails.", href: "/settings#sending", action: "Open Settings" },
      { key: "review", title: "Review a first draft", why: "Your edits are what the drafts learn from.", done: !!approved.count, how: "Approve, edit or reject one.", href: "/review", action: "Open Review" },
      { key: "test", title: "Send yourself a test email", why: "Shows exactly what a prospect would get.", done: !!tested.count, how: "Approve a draft while test mode is on.", href: "/review", action: "Open Review" },
    ] },
    { title: "3. Before real prospects", steps: [
      { key: "google", title: "Gmail connected", why: "Real emails go out from your own mailbox.", done: google.connected, how: process.env.GOOGLE_CLIENT_ID ? (google.expired ? "Access ran out. Connect it again." : "Connect it in Settings.") : "Create a Google client (README, step 2) and add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to outreach-settings.txt.", href: "/settings#connections", action: "Open Settings" },
      { key: "read", title: "Reply reading on", why: "Without it the app can't see replies, opt-outs or bounces, so it refuses to send to real people.", done: readRepliesEnabled() && google.connected, how: "Set GOOGLE_READ_REPLIES=true in outreach-settings.txt, start the app again, then connect Google again." },
      { key: "zoho", title: "Zoho CRM", why: "Stops emails to customers and open deals.", done: crm.connected, how: "Connect it in Settings.", href: "/settings#connections", action: "Open Settings", optional: true },
      { key: "cal", title: "Cal.com", why: "Prospects can pick a time themselves.", done: calConfigured(), how: "Add CAL_API_KEY and CAL_BOOKING_URL to outreach-settings.txt.", optional: true },
      { key: "live", title: "Live sending switched on", why: "The last step, once a few tests look right.", done: live, how: "Set LIVE_SENDING_ENABLED=true in outreach-settings.txt, start the app again, then turn test mode off in Settings.", href: "/settings#sending", action: "Open Settings" },
    ] },
  ];
}
