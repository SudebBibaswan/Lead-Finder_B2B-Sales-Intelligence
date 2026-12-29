import "server-only";
import { db } from "./db";
import { DEFAULT_OPT_OUT, type CheckRules } from "./pipeline/checks";

export type Signal = { key: string; label: string; max: number; guide: string };

export type Settings = {
  testMode: boolean;
  dailySendCap: number;
  testInbox: string;
  /** Demo mode: every email goes to demoInbox, and the agent answers replies from it without approval. */
  demoMode: boolean;
  demoInbox: string;
  demoStartedAt: string | null;
  demoSendCap: number;
  /** The only facts the agent may state when it answers a question by itself. */
  replyFacts: string;
  sizeMin: number;
  sizeMax: number;
  senderName: string;
  senderTitle: string;
  signature: string;
  productPitch: string;
  discoveryQueries: string[];
  discoveryDays: number;
  rssEnabled: boolean;
  blockedCompanies: string[];
  dailyCompanyCap: number;
  maxExtraFetches: number;
  qualifyThreshold: number;
  reviewThreshold: number;
  allowedStages: string[];
  fundingRecencyMonths: number;
  earlyStageHeadcount: number;
  signals: Signal[];
  ladder: { rung: number; label: string; patterns: string[] }[];
  verifyEmails: boolean;
  crmCheck: boolean;
  recontactDays: number;
  timezone: string;
  workdayStart: number;
  workdayEnd: number;
  meetingMinutes: number;
  maxReplyRounds: number;
  disagreementMinN: number;
  disagreementAlert: number;
  correctionsK: number;
  correctionsFloor: number;
  /** Seconds between approving an email and sending it, when it can still be undone. */
  undoSeconds: number;
  optOutLine: string;
  bannedPhrases: string[];
  allowedLinkHosts: string[];
  emailMaxWords: number;
  /** Sending stops by itself at this share of bounces, once there are at least bounceMinCount. */
  bounceStopPercent: number;
  bounceMinCount: number;
  followUpsEnabled: boolean;
  /** Working days to wait before each follow-up. The number of entries is the number of follow-ups. */
  followUpDays: number[];
  officeHoursOnly: boolean;
  sendHourStart: number;
  sendHourEnd: number;
  jobBoardsEnabled: boolean;
  backgroundEnabled: boolean;
  /** Search funding news once a day on weekdays while the app is open. Uses Tavily, Gemini and Hunter credits. */
  backgroundDiscovery: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  testMode: true,
  dailySendCap: 10,
  testInbox: process.env.TEST_INBOX || "",
  demoMode: false,
  demoInbox: "",
  demoStartedAt: null,
  demoSendCap: 40,
  replyFacts: [
    "Sprinto automates security compliance for SaaS companies: SOC 2, ISO 27001, GDPR and HIPAA.",
    "It connects to the company's cloud stack, maps existing controls to the framework and collects evidence continuously.",
    "Teams get audit-ready in weeks instead of months. Exact timing depends on their current setup.",
    "An independent auditor does the audit itself; Sprinto prepares the company for it.",
    "Pricing depends on company size and frameworks, so it is covered on the call. Never state a price or a discount.",
    "The call is 30 minutes on Google Meet with the Growth Lead.",
  ].join("\n"),
  sizeMin: 50,
  sizeMax: 200,
  senderName: "Growth Lead",
  senderTitle: "Growth, Sprinto",
  signature: "—\nGrowth Lead\nSprinto · sprinto.com",
  productPitch:
    "Sprinto automates security compliance (SOC 2, ISO 27001, GDPR, HIPAA) for SaaS companies: it connects to the cloud stack, auto-maps existing controls to the framework, collects evidence continuously and gets teams audit-ready in weeks instead of months.",
  discoveryQueries: [
    "B2B SaaS startup raises Series A funding",
    "SaaS company raises Series B round enterprise customers",
    "Series C funding B2B software company",
    "startup raises funding SOC 2 compliance enterprise",
    "India SaaS startup raises Series A",
  ],
  discoveryDays: 60,
  rssEnabled: true,
  blockedCompanies: ["sprinto.com", "vanta.com", "drata.com", "secureframe.com", "trycomp.ai", "scrut.io", "thoropass.com", "hyperproof.io", "tugboatlogic.com", "complyjet.com", "sprinto", "vanta", "drata", "secureframe", "comp ai", "scrut", "thoropass", "hyperproof"],
  dailyCompanyCap: 15,
  maxExtraFetches: 4,
  qualifyThreshold: 70,
  reviewThreshold: 40,
  allowedStages: ["Series A", "Series B", "Series C"],
  fundingRecencyMonths: 18,
  earlyStageHeadcount: 50,
  signals: [
    { key: "enterprise_pressure", label: "Enterprise buyer pressure", max: 25, guide: "Sells to enterprises / mid-market; enterprise tier, named large customers, security questionnaires, 'enterprise-ready' messaging." },
    { key: "compliance_intent", label: "Active compliance intent", max: 25, guide: "Hiring for security/compliance/GRC roles, 'SOC 2 in progress', trust page under construction, audit mentions." },
    { key: "growth_momentum", label: "Growth momentum", max: 15, guide: "Recent funding, many open roles, expansion, new offices/markets." },
    { key: "certification_gap", label: "Certification gap", max: 15, guide: "No SOC 2 / ISO 27001 named anywhere on site or trust page. Full points when clearly absent." },
    { key: "security_sensitive_buyers", label: "Security-sensitive buyers", max: 10, guide: "Customers in fintech, healthcare, HR, legal, govt or handling PII/financial data." },
    { key: "cloud_native", label: "Cloud-native stack", max: 10, guide: "Runs on AWS/GCP/Azure, modern SaaS stack (integrations Sprinto can connect to)." },
  ],
  ladder: [
    { rung: 1, label: "Head of Security / CISO / Compliance", patterns: ["ciso", "chief information security", "head of security", "security", "compliance", "grc", "risk", "trust"] },
    { rung: 2, label: "Head of IT / Infrastructure", patterns: ["head of it", "it director", "director of it", "infrastructure", "devops", "platform", "sre"] },
    { rung: 3, label: "CTO / VP Engineering", patterns: ["cto", "chief technology", "vp engineering", "vp of engineering", "head of engineering", "engineering director"] },
    { rung: 4, label: "Founder / CEO", patterns: ["founder", "ceo", "chief executive", "co-founder", "cofounder"] },
  ],
  verifyEmails: true,
  crmCheck: true,
  recontactDays: 90,
  timezone: "Asia/Kolkata",
  workdayStart: 10,
  workdayEnd: 18,
  meetingMinutes: 30,
  maxReplyRounds: 3,
  disagreementMinN: 10,
  disagreementAlert: 40,
  correctionsK: 5,
  correctionsFloor: 0.55,
  undoSeconds: 30,
  optOutLine: DEFAULT_OPT_OUT,
  bannedPhrases: [
    "I hope this finds you well", "hope this email finds you", "I hope you're well", "just checking in", "just following up", "circle back", "touch base", "bumping this",
    "quick question", "game-changer", "game changer", "revolutionary", "cutting-edge", "synergy", "guaranteed", "we guarantee", "100% compliant", "risk-free", "act now", "limited time", "as an AI",
  ],
  allowedLinkHosts: ["sprinto.com"],
  emailMaxWords: 160,
  bounceStopPercent: 5,
  bounceMinCount: 2,
  followUpsEnabled: true,
  followUpDays: [3, 5],
  officeHoursOnly: true,
  sendHourStart: 9,
  sendHourEnd: 17,
  jobBoardsEnabled: true,
  backgroundEnabled: true,
  backgroundDiscovery: true,
};

export async function getSettings(): Promise<Settings> {
  const { data } = await db().from("settings").select("data").eq("id", 1).maybeSingle();
  return { ...DEFAULT_SETTINGS, ...((data?.data as Partial<Settings>) || {}) };
}

export async function saveSettings(patch: Partial<Settings>) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  const { error } = await db().from("settings").upsert({ id: 1, data: next, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return next;
}

/** The rules for checkEmail. Your own booking page always counts as an allowed link. */
export function checkRules(s: Settings): CheckRules {
  const booking = process.env.CAL_BOOKING_URL?.trim().replace(/^https?:\/\//, "").split("/")[0];
  return { bannedPhrases: s.bannedPhrases, allowedLinkHosts: [...s.allowedLinkHosts, ...(booking ? [booking] : [])], emailMaxWords: s.emailMaxWords, signature: s.signature };
}

/** Which kind of address emails go to right now. */
export function sendMode(s: Settings): "demo" | "test" | "live" {
  return demoOn(s) ? "demo" : s.testMode || liveLocked() ? "test" : "live";
}

/** Hard rule: competitors (by domain or name) are never researched or contacted. Returns the matched entry. */
export function blockedMatch(s: Settings, name: string | null | undefined, domain: string | null | undefined): string | null {
  const n = (name || "").toLowerCase().trim();
  const d = (domain || "").toLowerCase().replace(/^www\./, "");
  for (const raw of s.blockedCompanies || []) {
    const b = raw.toLowerCase().trim();
    if (!b) continue;
    if (b.includes(".")) { if (d === b || d.endsWith(`.${b}`)) return raw; }
    else if (n === b || n.replace(/[^a-z0-9]/g, "") === b.replace(/[^a-z0-9]/g, "")) return raw;
  }
  return null;
}

/** Demo mode is only active with a demo inbox set; otherwise the normal test-mode rules apply. */
export function demoOn(s: Settings) {
  return !!s.demoMode && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.demoInbox || "");
}

/** Live sending stays off unless LIVE_SENDING_ENABLED=true is set in the settings file — protects a personal inbox. */
export function liveLocked() {
  return process.env.LIVE_SENDING_ENABLED !== "true";
}
