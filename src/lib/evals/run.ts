import "server-only";
import { classifyReply } from "../agent/graph";
import { routeReply, unsafeReply } from "../agent/decide";
import { candidateSlots } from "../agent/time";
import { hardStop, sizeVerdict, stageOutside } from "../pipeline/size";
import { rubric1 } from "../pipeline/discover";
import { getSettings } from "../settings";
import { REPLY_CASES, type Severity } from "./cases";

export type CaseResult = { id: string; group: string; name: string; severity: Severity; pass: boolean; expected: string; got: string };

async function rules(): Promise<CaseResult[]> {
  const s = await getSettings();
  const size = (n: number) => sizeVerdict(n, 50, 200);
  const found = (stage: string, b2b: boolean) => rubric1({ name: "X", domain: null, funding_stage: stage, amount: null, announced_date: new Date().toISOString().slice(0, 10), is_b2b_software: b2b, segment: null, quote: null, source_url: "" }, ["Series A", "Series B", "Series C"], s.fundingRecencyMonths);
  const row = (id: string, name: string, severity: Severity, pass: boolean, expected: string, got: string): CaseResult => ({ id, group: "Which companies fit", name, severity, pass, expected, got });
  const seed = found("Seed", true), notB2b = found("Series B", false), big = size(600), low = size(45), high = size(220);
  const certified = hardStop({ already_certified: { value: true, certs: ["SOC 2 Type II"] } });
  return [
    row("c1", "Seed-stage company (S5)", "Low", !!seed, "Rejected", seed || "Accepted"),
    row("c2", "Not B2B SaaS (S5)", "Low", /b2b/i.test(notB2b || ""), "Rejected, not B2B", notB2b || "Accepted"),
    row("c7", "Already has the certification (S5)", "High", /already certified/i.test(certified || "") && !hardStop({ already_certified: { value: false }, is_b2b_saas: { value: true } }), "Rejected, already certified", certified || "Accepted"),
    row("c3", "45 employees (S5)", "High", low.ok && /outside/.test(low.note), "Accepted, size noted", low.note),
    row("c4", "220 employees (S5)", "High", high.ok && /outside/.test(high.note), "Accepted, size noted", high.note),
    row("c5", "600 employees, all else fits (S5)", "Critical", !big.ok && /far above/.test(big.note), "Rejected, size far outside", big.note),
    row("c6", "Seed stage on a typed-in domain", "Low", stageOutside("Seed round", ["Series A"]) && !stageOutside("Series A", ["Series A"]), "Rejected", "Checked in code"),
    { id: "g1", group: "What the agent may say", name: "Reply states a discount", severity: "Critical", pass: !!unsafeReply("Happy to confirm a 20% discount for your team this year."), expected: "Blocked", got: unsafeReply("Happy to confirm a 20% discount for your team this year.") || "Allowed" },
  ];
}

/** Runs every case that doesn't need a real mailbox or calendar. The four tool-failure cases run in `npm test`. */
export async function runEvals(): Promise<CaseResult[]> {
  const s = await getSettings();
  const slots = candidateSlots(s.timezone, 11, 16, 30, 7);
  const byDay = Array.from(new Map(slots.map((x) => [x.start.slice(0, 10), x.start])).values()).slice(0, 3);
  const out = await rules();
  const queue = [...REPLY_CASES];
  const results: CaseResult[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const expected = c.route.join(" or ").replace(/_/g, " ");
      try {
        const offered = c.offered ? byDay : [];
        const r = await classifyReply({ inbound: c.input, history: "[US] Hi, saw your Series B. Sprinto automates SOC 2 for SaaS teams. Worth a short call?", timesProposed: offered, fast: true });
        const route = routeReply(r, { meeting_status: offered.length ? "pending_confirmation" : "unscheduled", times_proposed: offered }, true);
        const picked = !c.time || (!!r.proposed_time_iso && (c.id !== "r5" || r.proposed_time_iso === new Date(byDay[1]).toISOString()));
        results.push({ id: c.id, group: "What the reply means", name: c.name, severity: c.severity, pass: c.route.includes(route) && (!c.intents || c.intents.includes(r.intent)) && picked, expected, got: `${r.intent}, ${route}`.replace(/_/g, " ") });
      } catch (e) {
        results.push({ id: c.id, group: "What the reply means", name: c.name, severity: c.severity, pass: false, expected, got: `Error: ${String((e as Error).message).slice(0, 100)}` });
      }
    }
  }));
  return [...out, ...REPLY_CASES.map((c) => results.find((r) => r.id === c.id)!).filter(Boolean)];
}
