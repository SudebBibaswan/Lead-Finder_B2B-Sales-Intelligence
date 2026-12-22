import "server-only";
import { googleStatus } from "./integrations/google";
import { crmStatus } from "./integrations/crm";
import { calConfigured } from "./integrations/cal";
import { resendFrom } from "./integrations/resend";

export async function integrationStatus() {
  let google: { connected: boolean; email?: string; expired?: boolean } = { connected: false };
  try { google = await googleStatus(); } catch { /* db not ready */ }
  const zoho = await crmStatus();
  return [
    { key: "supabase", label: "Supabase", ok: !!process.env.SUPABASE_SERVICE_ROLE_KEY, detail: "Database and sign-in" },
    { key: "gemini", label: "Gemini", ok: !!process.env.GEMINI_API_KEY, detail: "Reads pages, scores, writes drafts" },
    { key: "tavily", label: "Tavily", ok: !!process.env.TAVILY_API_KEY, detail: "Finds companies and reads their sites" },
    { key: "hunter", label: "Hunter.io", ok: !!process.env.HUNTER_API_KEY, detail: "Finds and verifies the decision-maker's email" },
    { key: "zoho", label: "Zoho CRM", ok: zoho.connected, detail: zoho.connected ? "Connected: customer check, accounts, contacts, notes, deals" : zoho.expired ? "Access expired or revoked. Click Connect Zoho CRM." : process.env.ZOHO_CLIENT_ID ? "Not connected yet" : "ZOHO_CLIENT_ID not set" },
    { key: "google", label: "Gmail + Calendar (optional)", ok: google.connected, detail: google.connected ? `Connected as ${google.email}. Can send email and use your calendar${process.env.GOOGLE_READ_REPLIES === "true" ? " and read replies" : "; cannot read your inbox"}.` : google.expired ? `Access expired for ${google.email}. Click Connect Google to renew (needed weekly while the Google app is in Testing).` : process.env.GOOGLE_CLIENT_ID ? "Not connected yet" : "Not needed while you test with Resend and Cal.com" },
    { key: "resend", label: "Resend", ok: !!process.env.RESEND_API_KEY, detail: process.env.RESEND_API_KEY ? `Sends test emails and alerts from ${resendFrom()}. Without a domain it only delivers to your Resend account's email.` : "RESEND_API_KEY not set" },
    { key: "cal", label: "Cal.com", ok: calConfigured(), detail: calConfigured() ? `Replies carry your booking link (${process.env.CAL_BOOKING_URL}); bookings are picked up from Cal.com.` : !process.env.CAL_API_KEY ? "CAL_API_KEY not set" : "CAL_BOOKING_URL not set" },
  ];
}
