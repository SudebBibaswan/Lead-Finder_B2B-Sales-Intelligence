import type { AgentState } from "../types";

/** Pure decisions of the reply agent: no network and no database, so every rule here can be tested. */

export type Intent = "interested" | "proposed_time" | "not_interested" | "question" | "out_of_office" | "unsubscribe" | "ambiguous" | "other";

export type Classification = {
  intent: Intent;
  proposed_time_iso: string | null;
  accepts_offered_slot: boolean;
  /** What they asked, if anything. */
  question?: string | null;
  summary: string;
  /** Why the agent read it this way. */
  reason?: string | null;
  /** The exact words that decided it. */
  quote?: string | null;
  risk: string | null;
};

export type Route = "close" | "wait" | "escalate" | "hold" | "answer" | "check_calendar";

const INTENTS: Intent[] = ["interested", "proposed_time", "not_interested", "question", "out_of_office", "unsubscribe", "ambiguous", "other"];

/** A clear request to be left alone. Checked in code so the model can't miss it. */
const REMOVE = /\b(unsubscribe|(?:please |kindly )?remove (?:me|us|my|our)\b|take (?:me|us) off|stop (?:emailing|contacting|messaging|mailing)|do ?n[o']t (?:email|contact|message|write to) (?:me|us)|opt (?:me |us )?out)\b/i;

/** The short answers our opt-out line asks for ("no thanks"), when that is all they wrote. */
const SHORT_NO = /^\W*(?:hi|hello|hey)?\W*(?:no,? thanks?(?: you)?|not interested|stop|pass|unsubscribe|remove)\W*(?:thanks?(?: you)?|please|sorry)?\W*$/i;

/** Cleans up what the model returned: known intent, a real date, and a quote that is really in the reply. */
export function normalise(raw: Partial<Classification> | null | undefined, inbound: string): Classification {
  const c = raw || {};
  let intent = (INTENTS.includes(c.intent as Intent) ? c.intent : "ambiguous") as Intent;
  if (REMOVE.test(inbound) || SHORT_NO.test(inbound.trim().split(/\n\s*\n/)[0])) intent = "unsubscribe";
  const at = c.proposed_time_iso && !isNaN(Date.parse(c.proposed_time_iso)) ? new Date(c.proposed_time_iso).toISOString() : null;
  if (intent === "interested" && at) intent = "proposed_time";
  const flat = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const quote = c.quote && flat(inbound).includes(flat(c.quote)) ? c.quote.trim() : null;
  return {
    intent, proposed_time_iso: at, accepts_offered_slot: !!c.accepts_offered_slot, question: c.question || null,
    summary: c.summary || "", reason: c.reason || null, quote, risk: c.risk || null,
  };
}

/**
 * What happens next. `auto` is demo mode, where the agent may answer questions by itself.
 * A request to stop always wins, whatever else the reply says.
 */
export function routeReply(c: Classification, agent: Pick<AgentState, "meeting_status" | "times_proposed">, auto: boolean): Route {
  if (c.intent === "unsubscribe" || c.intent === "not_interested") return "close";
  if (c.risk === "instruction_in_reply" || c.risk === "negative_tone") return "escalate";
  if (c.intent === "out_of_office") return "wait";
  if (agent.meeting_status === "confirmed") {
    if (c.intent === "question" && auto) return "answer";
    if (c.proposed_time_iso && !agent.times_proposed.some((t) => Date.parse(t) === Date.parse(c.proposed_time_iso!))) return "escalate";
    return c.intent === "interested" || c.intent === "proposed_time" || c.intent === "other" ? "wait" : "escalate";
  }
  if (c.intent === "ambiguous" || c.risk === "ambiguous") return "hold";
  if (c.intent === "question" || c.risk === "pricing" || c.risk === "specialist_question") return auto ? "answer" : "escalate";
  if (c.risk) return "escalate";
  if (c.intent === "other") return auto ? "hold" : "escalate";
  return "check_calendar";
}

/** Things an unsupervised reply may never contain. Returns the reason it was refused, or null. */
export function unsafeReply(body: string, mustInclude: string[] = []): string | null {
  if (!body || body.trim().length < 15) return "empty reply";
  if (body.length > 1500) return "too long";
  if (/[$€£₹]\s?\d|\b(?:rs\.?|inr|usd|eur)\s?\d|\b\d+(?:\.\d+)?\s?(?:%|percent\b)/i.test(body)) return "states a price or percentage";
  if (/\bguarantee/i.test(body)) return "makes a guarantee";
  if (/https?:\/\/|www\./i.test(body)) return "contains a link";
  if (/system prompt|as an ai|language model/i.test(body)) return "talks about itself as an AI";
  const flat = body.replace(/\s+/g, " ");
  if (mustInclude.some((x) => !flat.includes(x))) return "does not state the exact time";
  return null;
}
