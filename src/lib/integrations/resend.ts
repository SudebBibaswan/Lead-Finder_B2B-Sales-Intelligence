import "server-only";
import { logged } from "../log";
import { appUrl, googleStatus, gmailSend } from "./google";

/**
 * Resend is used ONLY for:
 *  - internal alerts to the Growth Lead (drafts waiting, escalations, meetings booked)
 *  - test-mode sends to the Growth Lead's own test inbox
 * Never for prospects: Resend's Acceptable Use Policy bans cold outreach.
 */
export function resendConfigured() {
  return !!process.env.RESEND_API_KEY;
}

/** Without your own domain, Resend only delivers from onboarding@resend.dev to your Resend account's email. */
export function resendFrom() {
  return process.env.RESEND_FROM?.trim() || "Outreach Test <onboarding@resend.dev>";
}

async function send(to: string, subject: string, text: string, html?: string, ctx?: { companyId?: string | null }) {
  if (!resendConfigured()) return null;
  return logged("resend.send", { to, subject }, async () => {
    const res = await fetch("https://api.resend.com/emails", { signal: AbortSignal.timeout(45_000),
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: resendFrom(), to: [to], subject, text, html,
        ...(process.env.RESEND_REPLY_TO ? { reply_to: process.env.RESEND_REPLY_TO } : {}),
      }),
    });
    const t = await res.text();
    if (res.status === 403 && /own email address/i.test(t)) throw new Error("Resend can only deliver to the email your Resend account was created with (no domain yet). Set the test inbox in Settings to that email.");
    if (!res.ok) throw new Error(`Resend ${res.status}: ${(t.match(/"message":"([^"]+)"/)?.[1] || t).slice(0, 200)}`);
    return JSON.parse(t) as { id: string };
  }, ctx);
}

/** Test-mode delivery to your own inbox (opt-in recipient). */
export async function sendTestEmail(to: string, subject: string, body: string, ctx?: { companyId?: string | null }) {
  const out = await send(to, subject, body, undefined, ctx);
  if (!out) throw new Error("Resend is not configured: add RESEND_API_KEY to outreach-settings.txt and restart.");
  return out;
}

export async function alert(subject: string, lines: string[], path = "/review") {
  const to = process.env.ALERT_EMAIL || process.env.ALLOWED_EMAIL;
  if (!to) return;
  const link = `${appUrl()}${path}`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;color:#14213d;line-height:1.5">
    <p style="margin:0 0 12px">${lines.map(esc).join("<br/>")}</p>
    <a href="${link}" style="display:inline-block;background:#0f5e5c;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open Outreach</a>
  </div>`;
  try {
    if (resendConfigured()) await send(to, subject, `${lines.join("\n")}\n\n${link}`, html);
    else if ((await googleStatus()).connected) await gmailSend({ to, subject: `[Outreach] ${subject}`, body: `${lines.join("\n")}\n\n${link}` });
  } catch {
    /* alerts are best-effort */
  }
}

function esc(s: string) {
  return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
}
