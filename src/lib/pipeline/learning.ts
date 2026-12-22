import "server-only";
import { diffWords } from "diff";
import { db } from "../db";
import { embed } from "../integrations/gemini";
import { getSettings } from "../settings";
import type { Evidence, SignalScore } from "../types";

export type Retrieved = { id: string; action: string; produced: string; sent: string | null; why: string | null; situation: string; score: number };

type CompanyLike = { name: string; funding_stage?: string | null; segment?: string | null; evidence?: Evidence; signals?: SignalScore[]; headcount_estimate?: number | null };
type ContactLike = { position?: string | null; ladder_rung?: number | null };

/** The text that describes WHEN a correction applies (embedded, Session 3: "embed the situation"). */
export function situationText(c: CompanyLike, contact: ContactLike | null, kind = "outreach") {
  const ev = c.evidence || {};
  const topSignals = (c.signals || []).filter((s) => s.points > 0).sort((a, b) => b.points / b.max - a.points / a.max).slice(0, 3).map((s) => s.label);
  return [
    `Kind: ${kind}`,
    `Stage: ${c.funding_stage || ev.funding?.stage || "unknown"}`,
    `Segment: ${c.segment || ev.segment || "unknown"}`,
    `Headcount: ${c.headcount_estimate ?? "unknown"}`,
    `Recipient: ${contact?.position || "unknown"} (ladder rung ${contact?.ladder_rung ?? "?"})`,
    `Strongest signals: ${topSignals.join(", ") || "none"}`,
    `Hooks: ${(ev.hooks || []).map((h) => h.fact).slice(0, 3).join("; ") || "none"}`,
    `Product: ${ev.product_summary || ""}`,
  ].join("\n");
}

export async function retrieveCorrections(situation: string, stage: string | null, companyId: string): Promise<Retrieved[]> {
  const s = await getSettings();
  const { count } = await db().from("corrections").select("id", { count: "exact", head: true });
  if (!count) return [];
  try {
    const emb = await embed(situation, { companyId });
    const { data, error } = await db().rpc("match_corrections", {
      query_embedding: emb as unknown as string,
      query_text: situation.slice(0, 500),
      stage_filter: stage,
      match_count: s.correctionsK,
      score_floor: s.correctionsFloor,
    });
    if (error) throw error;
    return (data || []) as Retrieved[];
  } catch (e) {
    console.error("retrieval failed", e);
    return [];
  }
}

/** Share of text changed, 0..1 (word-level). */
export function editRatio(before: string, after: string) {
  if (before.trim() === after.trim()) return 0;
  const parts = diffWords(before, after);
  let changed = 0, total = 0;
  for (const p of parts) {
    const n = p.value.split(/\s+/).filter(Boolean).length;
    if (p.added || p.removed) changed += n;
    if (!p.added) total += n;
  }
  return Math.min(1, changed / Math.max(1, total + parts.filter((p) => p.added).reduce((a, p) => a + p.value.split(/\s+/).filter(Boolean).length, 0)));
}

/** Capture + Store: one correction = produced + sent + context, in one row. */
export async function captureCorrection(a: {
  draftId: string; companyId: string; action: "approved" | "edited" | "rejected";
  produced: string; sent: string | null; why: string | null; situation: string;
  segment: string | null; stage: string | null; rung: number | null;
}) {
  let embedding: number[] | null = null;
  try { embedding = await embed(`${a.situation}\nWhy: ${a.why || ""}`, { companyId: a.companyId }); } catch { /* store without embedding */ }
  await db().from("corrections").insert({
    draft_id: a.draftId, company_id: a.companyId, action: a.action, produced: a.produced, sent: a.sent, why: a.why,
    segment: a.segment, funding_stage: a.stage, ladder_rung: a.rung, situation: a.situation,
    embedding: embedding as unknown as string,
  });
}
