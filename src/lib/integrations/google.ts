import "server-only";
import { db } from "../db";
import { logged, httpError, PermanentError, TransientError } from "../log";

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
    prompt: "select_account consent",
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
  const list = await rows();
  const email = tokens.email?.toLowerCase();
  // The first mailbox keeps the plain "google" row; each further address gets its own.
  const same = list.find((r) => email && r.data.email?.toLowerCase() === email);
  const provider = same?.provider || (!list.some((r) => r.provider === PRIMARY) ? PRIMARY : email ? `${PRIMARY}:${email}` : PRIMARY);
  const prev = list.find((r) => r.provider === provider)?.data;
  if (!tokens.refresh_token && prev?.refresh_token) tokens.refresh_token = prev.refresh_token;
  await db().from("integrations").upsert({ provider, data: tokens, updated_at: new Date().toISOString() });
  return tokens;
}

const PRIMARY = "google";
type Row = { provider: string; data: Tokens };

/** Every connected Gmail account, the first one you connected leading. */
async function rows(): Promise<Row[]> {
  const { data, error } = await db().from("integrations").select("provider,data").like("provider", `${PRIMARY}%`);
  if (error) throw new Error(error.message);
  return ((data || []) as Row[]).filter((r) => r.data).sort((a, b) => a.provider.length - b.provider.length || a.provider.localeCompare(b.provider));
}
const works = (r: Row) => !!r.data.refresh_token && !r.data.expired;

export type Mailbox = { email: string; connected: boolean; expired: boolean; primary: boolean };
export async function mailboxes(): Promise<Mailbox[]> {
  return (await rows()).map((r, i) => ({ email: r.data.email || "", connected: works(r), expired: !!r.data.expired, primary: i === 0 }));
}

/** The account for one mailbox. With no address: the first one that works. A named mailbox never falls back to another. */
async function account(mailbox?: string | null): Promise<Row | null> {
  const list = await rows();
  if (mailbox) return list.find((r) => r.data.email?.toLowerCase() === mailbox.toLowerCase()) || null;
  return list.find(works) || list[0] || null;
}

export async function googleStatus(mailbox?: string | null): Promise<{ connected: boolean; email?: string; expired?: boolean }> {
  const r = await account(mailbox);
  return { connected: !!r && works(r), email: r?.data.email, expired: !!r?.data.expired };
}

export async function disconnectGoogle(email?: string | null) {
  const list = await rows();
  for (const r of email ? list.filter((x) => x.data.email?.toLowerCase() === email.toLowerCase()) : list) {
    await db().from("integrations").delete().eq("provider", r.provider);
  }
}

async function accessToken(mailbox?: string | null): Promise<string> {
  const r = await account(mailbox);
  const t = r?.data;
  if (!r || !t?.refresh_token) throw new PermanentError(mailbox ? `${mailbox} is not connected. Connect it in Settings.` : "Google is not connected. Connect it in Settings.");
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
      await db().from("integrations").upsert({ provider: r.provider, data: { ...t, expired: true }, updated_at: new Date().toISOString() });
      throw new PermanentError(`Google access expired for ${t.email || "your mailbox"} (Testing apps expire every 7 days). Open Settings and connect it again.`);
    }
    throw httpError("Google token refresh", res.status, txt);
  }
  const j = JSON.parse(txt);
  const next = { ...t, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
  await db().from("integrations").upsert({ provider: r.provider, data: next, updated_at: new Date().toISOString() });
  return next.access_token;
}

async function g<T>(method: string, url: string, body?: unknown, mailbox?: string | null): Promise<T> {
  const token = await accessToken(mailbox);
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

/** The email may or may not have gone out (timeout, dropped connection, server error). It must never be sent again by itself. */
export class UnsureSentError extends Error {}

export async function gmailSend(
  m: { to: string; subject: string; body: string; fromName?: string; threadId?: string | null; inReplyTo?: string | null; mailbox?: string | null },
  ctx?: Ctx,
): Promise<{ id: string; threadId: string }> {
  const st = await googleStatus(m.mailbox);
  const from = m.fromName && st.email ? `${encodeHeader(m.fromName)} <${st.email}>` : st.email || "";
  const headers = [
    `From: ${oneLine(from)}`,
    `To: ${oneLine(m.to)}`,
    `Subject: ${encodeHeader(oneLine(m.subject))}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
  ];
  if (m.inReplyTo) headers.push(`In-Reply-To: ${oneLine(m.inReplyTo)}`, `References: ${oneLine(m.inReplyTo)}`);
  const raw = b64url(`${headers.join("\r\n")}\r\n\r\n${m.body}`);
  await accessToken(m.mailbox); // sign-in problems surface here, before anything could have been sent
  for (let attempt = 1; ; attempt++) {
    try {
      return await logged("gmail.send", { to: m.to, subject: m.subject, mailbox: st.email }, () =>
        g<{ id: string; threadId: string }>("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
          raw,
          ...(m.threadId ? { threadId: m.threadId } : {}),
        }, m.mailbox), ctx, () => 1, attempt);
    } catch (e) {
      if (e instanceof PermanentError) throw e; // Gmail refused it, so it was not sent
      // Only "too many requests" is certain not to have sent. Anything else could have, so it isn't repeated.
      if (e instanceof TransientError && /^Google 429/.test(e.message)) {
        if (attempt < 3) { await new Promise((r) => setTimeout(r, 1000 * attempt)); continue; }
        throw new PermanentError(e.message);
      }
      throw new UnsureSentError(`Gmail didn't confirm the send: ${String((e as Error)?.message || e).slice(0, 160)}`);
    }
  }
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

export type GmailMsg = { id: string; from: string; messageIdHeader: string | null; date: number; text: string; failedTo?: string | null; raw?: string };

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

/** Every text part, including the delivery report inside a bounce. */
function allText(p: Part): string {
  const own = p.body?.data && /^(text|message)\//.test(p.mimeType || "") ? Buffer.from(p.body.data, "base64").toString("utf8") : "";
  return [own, ...(p.parts || []).map(allText)].filter(Boolean).join("\n");
}

export async function gmailThread(threadId: string, ctx?: Ctx, mailbox?: string | null): Promise<GmailMsg[]> {
  const t = await logged("gmail.read_thread", { threadId }, () =>
    g<{ messages: (Part & { id: string; internalDate: string; payload: Part })[] }>(
      "GET", `https://gmail.googleapis.com/gmail/v1/users/me/threads/${threadId}?format=full`, undefined, mailbox), ctx);
  return (t.messages || []).map((m) => {
    const h = m.payload.headers || [];
    const get = (n: string) => h.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value || null;
    return {
      id: m.id,
      from: get("From") || "",
      messageIdHeader: get("Message-ID") || get("Message-Id"),
      date: Number(m.internalDate),
      text: stripQuoted(partText(m.payload)),
      failedTo: get("X-Failed-Recipients"),
      raw: allText(m.payload).slice(0, 20_000),
    };
  });
}

type RawMessage = { id: string; threadId: string; internalDate: string; payload: Part };

/** Ids of recent messages from one sender (spam included). Not logged: the Live page calls it every few seconds. */
export async function gmailListFrom(from: string, days = 1, mailbox?: string | null): Promise<{ id: string; threadId: string }[]> {
  const q = encodeURIComponent(`from:${from} newer_than:${days}d`);
  const r = await g<{ messages?: { id: string; threadId: string }[] }>(
    "GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&includeSpamTrash=true&maxResults=50`, undefined, mailbox);
  return r.messages || [];
}

export async function gmailMessage(id: string, mailbox?: string | null): Promise<GmailMsg & { threadId: string; subject: string }> {
  const m = await g<RawMessage>("GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`, undefined, mailbox);
  const h = m.payload.headers || [];
  const get = (n: string) => h.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value || null;
  return {
    id: m.id, threadId: m.threadId, from: get("From") || "", subject: get("Subject") || "",
    messageIdHeader: get("Message-ID"), date: Number(m.internalDate), text: stripQuoted(partText(m.payload)),
    failedTo: get("X-Failed-Recipients"), raw: allText(m.payload).slice(0, 20_000),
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
