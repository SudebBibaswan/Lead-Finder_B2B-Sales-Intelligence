import "server-only";
import { db } from "../db";
import { logged, httpError, withRetry, PermanentError } from "../log";

type Ctx = { companyId?: string | null; threadId?: string | null };

/** Reading the inbox is opt-in (GOOGLE_READ_REPLIES=true). Without it the app can only send and use the calendar. */
export function readRepliesEnabled() {
  return process.env.GOOGLE_READ_REPLIES === "true";
}
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  ...(process.env.GOOGLE_READ_REPLIES === "true" ? ["https://www.googleapis.com/auth/gmail.readonly"] : []),
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.freebusy",
];

export function appUrl() {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  return (process.env.APP_URL || (vercel ? `https://${vercel}` : "http://localhost:3000")).replace(/\/$/, "");
}

export function googleAuthUrl(state: string) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || "",
    redirect_uri: `${appUrl()}/api/google/callback`,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

type Tokens = { access_token: string; refresh_token?: string; expires_at: number; email?: string; expired?: boolean };

export async function exchangeCode(code: string) {
  const res = await fetch("https://oauth2.googleapis.com/token", { signal: AbortSignal.timeout(45_000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      redirect_uri: `${appUrl()}/api/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  const t = await res.text();
  if (!res.ok) throw new Error(`Google token exchange failed: ${t.slice(0, 200)}`);
  const j = JSON.parse(t);
  const tokens: Tokens = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
  const prof = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { signal: AbortSignal.timeout(45_000), headers: { Authorization: `Bearer ${tokens.access_token}` } });
  if (prof.ok) tokens.email = (await prof.json()).email;
  const prev = await loadTokens();
  if (!tokens.refresh_token && prev?.refresh_token) tokens.refresh_token = prev.refresh_token;
  await db().from("integrations").upsert({ provider: "google", data: tokens, updated_at: new Date().toISOString() });
  return tokens;
}

async function loadTokens(): Promise<Tokens | null> {
  const { data } = await db().from("integrations").select("data").eq("provider", "google").maybeSingle();
  return (data?.data as Tokens) || null;
}

export async function googleStatus(): Promise<{ connected: boolean; email?: string; expired?: boolean }> {
  const t = await loadTokens();
  return { connected: !!t?.refresh_token && !t?.expired, email: t?.email, expired: !!t?.expired };
}

export async function disconnectGoogle() {
  await db().from("integrations").delete().eq("provider", "google");
}

async function accessToken(): Promise<string> {
  const t = await loadTokens();
  if (!t?.refresh_token) throw new PermanentError("Google is not connected. Connect it in Settings.");
  if (t.access_token && t.expires_at > Date.now()) return t.access_token;
  const res = await fetch("https://oauth2.googleapis.com/token", { signal: AbortSignal.timeout(45_000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      refresh_token: t.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const txt = await res.text();
  if (!res.ok) {
    if (/invalid_grant/.test(txt)) {
      await db().from("integrations").upsert({ provider: "google", data: { ...t, expired: true }, updated_at: new Date().toISOString() });
      throw new PermanentError("Google access expired (Testing apps expire every 7 days). Open Settings and click Connect Google.");
    }
    throw httpError("Google token refresh", res.status, txt);
  }
  const j = JSON.parse(txt);
  const next = { ...t, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
  await db().from("integrations").upsert({ provider: "google", data: next, updated_at: new Date().toISOString() });
  return next.access_token;
}

async function g<T>(method: string, url: string, body?: unknown): Promise<T> {
  const token = await accessToken();
  const res = await fetch(url, { signal: AbortSignal.timeout(45_000),
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  if (!res.ok) throw httpError("Google", res.status, t);
  return (t ? JSON.parse(t) : {}) as T;
}

// ---------------- Gmail ----------------

function b64url(s: string) {
  return Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function encodeHeader(s: string) {
  return /[^\x20-\x7E]/.test(s) ? `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=` : s;
}

export async function gmailSend(
  m: { to: string; subject: string; body: string; fromName?: string; threadId?: string | null; inReplyTo?: string | null },
  ctx?: Ctx,
): Promise<{ id: string; threadId: string }> {
  const st = await googleStatus();
  const from = m.fromName && st.email ? `${encodeHeader(m.fromName)} <${st.email}>` : st.email || "";
  const headers = [
    `From: ${from}`,
    `To: ${m.to}`,
    `Subject: ${encodeHeader(m.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
  ];
  if (m.inReplyTo) headers.push(`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`);
  const raw = b64url(`${headers.join("\r\n")}\r\n\r\n${m.body}`);
  return withRetry((attempt) =>
    logged("gmail.send", { to: m.to, subject: m.subject }, () =>
      g<{ id: string; threadId: string }>("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        raw,
        ...(m.threadId ? { threadId: m.threadId } : {}),
      }), ctx, () => 1, attempt),
  );
}

export type GmailMsg = { id: string; from: string; messageIdHeader: string | null; date: number; text: string };

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };

function partText(p: Part): string {
  if (p.mimeType === "text/plain" && p.body?.data) return Buffer.from(p.body.data, "base64").toString("utf8");
  for (const c of p.parts || []) {
    const t = partText(c);
    if (t) return t;
  }
  if (p.mimeType === "text/html" && p.body?.data) return Buffer.from(p.body.data, "base64").toString("utf8").replace(/<[^>]+>/g, " ");
  return "";
}

/** Strip quoted history so the agent only reads the new reply. */
export function stripQuoted(t: string) {
  const lines = t.replace(/\r?\n(On [^\n]{5,200})\r?\n([^\n]{0,120}wrote:)/g, "\n$1 $2").split(/\r?\n/);
  const out: string[] = [];
  for (const l of lines) {
    if (/^On .+wrote:$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()) || /^From: /.test(l)) break;
    if (l.startsWith(">")) continue;
    out.push(l);
  }
  return out.join("\n").trim();
}

export async function gmailThread(threadId: string, ctx?: Ctx): Promise<GmailMsg[]> {
  const t = await logged("gmail.read_thread", { threadId }, () =>
    g<{ messages: (Part & { id: string; internalDate: string; payload: Part })[] }>(
      "GET", `https://gmail.googleapis.com/gmail/v1/users/me/threads/${threadId}?format=full`), ctx);
  return (t.messages || []).map((m) => {
    const h = m.payload.headers || [];
    const get = (n: string) => h.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value || null;
    return {
      id: m.id,
      from: get("From") || "",
      messageIdHeader: get("Message-ID") || get("Message-Id"),
      date: Number(m.internalDate),
      text: stripQuoted(partText(m.payload)),
    };
  });
}

type RawMessage = { id: string; threadId: string; internalDate: string; payload: Part };

/** Ids of recent messages from one sender (spam included). Not logged: the Live page calls it every few seconds. */
export async function gmailListFrom(from: string): Promise<{ id: string; threadId: string }[]> {
  const q = encodeURIComponent(`from:${from} newer_than:1d`);
  const r = await g<{ messages?: { id: string; threadId: string }[] }>(
    "GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&includeSpamTrash=true&maxResults=50`);
  return r.messages || [];
}

export async function gmailMessage(id: string): Promise<GmailMsg & { threadId: string; subject: string }> {
  const m = await g<RawMessage>("GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`);
  const h = m.payload.headers || [];
  const get = (n: string) => h.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value || null;
  return {
    id: m.id, threadId: m.threadId, from: get("From") || "", subject: get("Subject") || "",
    messageIdHeader: get("Message-ID"), date: Number(m.internalDate), text: stripQuoted(partText(m.payload)),
  };
}

// ---------------- Calendar ----------------

export async function freeBusy(timeMin: string, timeMax: string, timeZone: string, ctx?: Ctx): Promise<{ start: string; end: string }[]> {
  const out = await logged("calendar.freebusy", { timeMin, timeMax }, () =>
    g<{ calendars: { primary: { busy: { start: string; end: string }[] } } }>(
      "POST", "https://www.googleapis.com/calendar/v3/freeBusy",
      { timeMin, timeMax, timeZone, items: [{ id: "primary" }] }), ctx);
  return out.calendars?.primary?.busy || [];
}

export async function createEvent(
  e: { summary: string; description: string; start: string; end: string; attendees: string[]; timeZone: string },
  ctx?: Ctx,
): Promise<{ id: string; htmlLink: string; hangoutLink?: string }> {
  return logged("calendar.create_event", { summary: e.summary, start: e.start }, () =>
    g<{ id: string; htmlLink: string; hangoutLink?: string }>(
      "POST",
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all&conferenceDataVersion=1",
      {
        summary: e.summary,
        description: e.description,
        start: { dateTime: e.start, timeZone: e.timeZone },
        end: { dateTime: e.end, timeZone: e.timeZone },
        attendees: e.attendees.map((email) => ({ email })),
        conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } },
      }), ctx);
}
