import "server-only";
import { db } from "./db";
import { getSettings } from "./settings";
import { startOfWeek, format } from "date-fns";
import { dailySeries } from "./series";

export async function funnel() {
  const { data } = await db().from("companies").select("status");
  const count = (sts: string[]) => (data || []).filter((r) => sts.includes(r.status)).length;
  const total = data?.length || 0;
  return {
    total,
    researched: total - count(["discovered", "researching"]),
    qualified: count(["scored", "finding_contact", "contact_found", "drafting", "in_review", "approved", "sent", "replied", "meeting", "rejected", "closed", "blocked", "needs_triage"]),
    drafted: count(["in_review", "approved", "sent", "replied", "meeting", "rejected", "closed"]),
    sent: count(["sent", "replied", "meeting", "closed"]),
    replied: count(["replied", "meeting", "closed"]),
    meetings: count(["meeting"]),
    flagged: count(["flagged", "needs_triage", "failed"]),
    dropped: count(["dropped"]),
    blocked: count(["blocked"]),
  };
}

/** Disagreement score (Session 3): approved untouched = 0, edited = % changed, rejected = 100. */
export async function disagreement() {
  const s = await getSettings();
  const { data } = await db()
    .from("drafts")
    .select("disagreement, reviewed_at, kind, companies(segment, funding_stage), contacts(ladder_rung)")
    .not("disagreement", "is", null)
    .order("reviewed_at", { ascending: true });
  type Row = { disagreement: number; reviewed_at: string; kind: string; companies: { segment: string | null; funding_stage: string | null } | null; contacts: { ladder_rung: number | null } | null };
  const rows = (data || []) as unknown as Row[];
  const weeks = new Map<string, number[]>();
  const segs = new Map<string, number[]>();
  let edited = 0, rejected = 0;
  for (const r of rows) {
    const w = format(startOfWeek(new Date(r.reviewed_at), { weekStartsOn: 1 }), "d MMM");
    weeks.set(w, [...(weeks.get(w) || []), Number(r.disagreement)]);
    const seg = `${r.companies?.funding_stage || "Unknown stage"} · ${r.kind === "reply" ? "reply" : `rung ${r.contacts?.ladder_rung ?? "?"}`}`;
    segs.set(seg, [...(segs.get(seg) || []), Number(r.disagreement)]);
    if (Number(r.disagreement) === 100) rejected++;
    else if (Number(r.disagreement) > 0) edited++;
  }
  const avg = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length));
  return {
    n: rows.length,
    minN: s.disagreementMinN,
    alertAt: s.disagreementAlert,
    overall: rows.length ? avg(rows.map((r) => Number(r.disagreement))) : null,
    editRate: rows.length ? Math.round((edited / rows.length) * 100) : null,
    rejectRate: rows.length ? Math.round((rejected / rows.length) * 100) : null,
    weekly: Array.from(weeks.entries()).map(([week, v]) => ({ week, score: avg(v), n: v.length })),
    segments: Array.from(segs.entries()).map(([segment, v]) => ({ segment, score: avg(v), n: v.length })).sort((a, b) => b.n - a.n),
  };
}

export async function costs(days = 7) {
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const { data } = await db().from("tool_calls").select("tool, cost_units, status").gte("created_at", since);
  const by = (prefix: string) => (data || []).filter((r) => r.tool.startsWith(prefix));
  const sum = (rows: { cost_units: number }[]) => rows.reduce((a, r) => a + Number(r.cost_units || 0), 0);
  const geminiTokens = sum(by("gemini."));
  return {
    tavilyCredits: sum(by("tavily.")),
    hunterRequests: by("hunter.").length,
    geminiTokens,
    geminiUsdEstimate: Math.round(geminiTokens * 0.0000006 * 100) / 100,
    errors: (data || []).filter((r) => r.status === "error").length,
    calls: data?.length || 0,
  };
}

/** Emails sent and real replies per day. Pretend replies and bounces are left out. */
export async function activity(days = 30) {
  const s = await getSettings();
  const since = new Date(Date.now() - (days + 1) * 86400_000).toISOString();
  const { data } = await db().from("messages").select("direction,created_at,from_email,classification").gte("created_at", since).order("created_at", { ascending: false }).limit(5000);
  const rows = (data || []).filter((m) => m.from_email !== "simulated@prospect.test" && (m.classification as { intent?: string } | null)?.intent !== "bounce");
  return dailySeries(rows.map((m) => ({ at: m.created_at as string, kind: m.direction === "outbound" ? "sent" as const : "reply" as const })), days, s.timezone);
}
