import "server-only";
import { logged, httpError, withRetry } from "../log";

const BASE = "https://api.hunter.io/v2";
type Ctx = { companyId?: string | null };

function key() {
  const k = process.env.HUNTER_API_KEY;
  if (!k) throw new Error("HUNTER_API_KEY is not set.");
  return k;
}

export type HunterEmail = {
  value: string;
  type: string;
  confidence: number;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  seniority: string | null;
  department: string | null;
  sources?: { uri: string }[];
  verification?: { status: string | null };
};

export async function domainSearch(domain: string, ctx?: Ctx): Promise<{ emails: HunterEmail[]; organization?: string; headcount?: string }> {
  const url = `${BASE}/domain-search?domain=${encodeURIComponent(domain)}&type=personal&limit=10&api_key=${key()}`;
  return withRetry((attempt) =>
    logged(
      "hunter.domain_search",
      { domain },
      async () => {
        const res = await fetch(url, { signal: AbortSignal.timeout(45_000) });
        const t = await res.text();
        if (!res.ok) throw httpError("Hunter", res.status, t);
        const d = JSON.parse(t).data || {};
        return { emails: d.emails || [], organization: d.organization, headcount: d.headcount };
      },
      ctx,
      () => 1,
      attempt,
    ),
  );
}

export async function verifyEmail(email: string, ctx?: Ctx): Promise<{ status: string; score: number }> {
  const url = `${BASE}/email-verifier?email=${encodeURIComponent(email)}&api_key=${key()}`;
  return logged(
    "hunter.verify",
    { email },
    async () => {
      const res = await fetch(url, { signal: AbortSignal.timeout(45_000) });
      const t = await res.text();
      if (!res.ok) throw httpError("Hunter", res.status, t);
      const d = JSON.parse(t).data || {};
      return { status: d.status || "unknown", score: d.score || 0 };
    },
    ctx,
  );
}
