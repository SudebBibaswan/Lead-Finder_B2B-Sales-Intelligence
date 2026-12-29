export type Fact<T = string | boolean | number | null> = {
  value: T;
  quote?: string | null;
  url?: string | null;
};

export type JobRole = { title: string; url: string; location: string | null; posted: string | null };
export type Hiring = { board: string; boardUrl: string; open: number; roles: JobRole[]; checkedAt: string };

export type Evidence = {
  funding?: { stage: string | null; amount: string | null; date: string | null; quote?: string | null; url?: string | null };
  already_certified?: Fact<boolean | null> & { certs?: string[] };
  is_b2b_saas?: Fact<boolean | null> & { buyer?: string | null };
  stage_signal?: Fact<string | null>;
  headcount?: Fact<number | null>;
  segment?: string | null;
  /** Where the company is based, used for sending in their office hours. */
  hq?: { value: string | null; timezone?: string | null; quote?: string | null; url?: string | null };
  /** Open security and compliance roles on the company's own job board. */
  hiring?: Hiring | null;
  hiringCheckedAt?: string;
  product_summary?: string | null;
  hooks?: { fact: string; quote?: string | null; url?: string | null }[];
  flags?: string[];
  tries?: Record<string, number>;
};

export type SignalScore = { key: string; label: string; points: number; max: number; reason: string; quote?: string | null; url?: string | null };

export type AgentState = {
  reply_status: "no_reply" | "interested" | "not_interested" | "proposed_time" | "question" | "out_of_office" | "unsubscribe" | "ambiguous" | "other";
  calendar_checked: boolean;
  times_proposed: string[];
  rejected_times: string[];
  reply_round: number;
  meeting_status: "unscheduled" | "pending_confirmation" | "confirmed";
  crm_logged: boolean;
  escalated: boolean;
  escalation_reason: string | null;
  taken_over?: boolean;
};

export const STATUS_LABEL: Record<string, string> = {
  discovered: "Queued",
  researching: "Researching",
  scored: "Qualified",
  finding_contact: "Finding contact",
  contact_found: "Contact found",
  drafting: "Drafting",
  in_review: "Needs review",
  approved: "Approved",
  sent: "Sent",
  replied: "Replied",
  meeting: "Meeting booked",
  flagged: "Flagged",
  dropped: "Dropped",
  blocked: "Blocked",
  needs_triage: "Needs triage",
  rejected: "Rejected",
  closed: "Closed",
  failed: "Failed",
};

export const KIND_LABEL: Record<string, string> = { outreach: "First email", follow_up: "Follow-up", reply: "Agent reply" };
export const DRAFT_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: "Needs review", tone: "hold" }, approved: { label: "Waiting to send", tone: "accent" }, sending: { label: "Sending", tone: "accent" }, sent: { label: "Sent", tone: "go" },
  rejected: { label: "Rejected", tone: "stop" }, failed: { label: "Check Sent folder", tone: "stop" }, superseded: { label: "Not needed", tone: "plain" },
};
