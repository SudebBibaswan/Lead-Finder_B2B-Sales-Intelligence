/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reset, store } from "./fake-db";

vi.mock("@/lib/db", async () => ({ db: (await import("./fake-db")).db }));

/** Every outside service, answered here. Nothing leaves the machine. */
const net = { sent: [] as { to: string; raw: string; auth: string }[], test: [] as any[], alerts: [] as string[], threads: {} as Record<string, any[]>, inbox: [] as any[], gmail: "ok", body: "" };
vi.stubGlobal("fetch", async (url: string, init: any = {}) => {
  const u = String(url), j = (o: any, status = 200) => new Response(JSON.stringify(o), { status });
  if (u.includes("/messages/send")) {
    if (net.gmail === "refused") return j({ error: "bad address" }, 400);
    if (net.gmail === "cut off") throw new TypeError("fetch failed");
    const raw = Buffer.from(JSON.parse(init.body).raw, "base64url").toString();
    net.sent.push({ to: raw.match(/^To: (.*)$/m)![1].trim(), raw, auth: init.headers.Authorization });
    return j({ id: `out-${net.sent.length}`, threadId: `g${net.sent.length}` });
  }
  if (u.includes("/messages?q=")) return net.gmail === "unreadable" ? j({ error: "no" }, 403) : j({ messages: net.inbox.map((m) => ({ id: m.id, threadId: m.threadId })) });
  const msg = u.match(/\/messages\/([^?]+)\?format=full/);
  if (msg) return j(net.inbox.find((m) => m.id === msg[1]));
  const th = u.match(/\/threads\/([^?]+)/);
  if (th) return net.gmail === "unreadable" ? j({ error: "no" }, 403) : j({ messages: net.threads[th[1]] || [] });
  if (/embed/i.test(u)) return j({ embedding: { values: Array(768).fill(0.1) } });
  if (u.includes("generativelanguage")) return j({ candidates: [{ content: { parts: [{ text: JSON.stringify({ body: net.body, intent: "question", summary: "asks" }) }] } }] });
  if (u.includes("api.resend.com")) { const b = JSON.parse(init.body); (b.html ? net.alerts : net.test).push(b.html ? b.subject : b); return j({ id: "r1" }); }
  throw new Error(`unexpected call: ${u}`);
});

const SIG = "—\nSam\nSprinto";
const BODY = `Hi Asha, Acme just opened its first enterprise plan, and those buyers usually ask for a SOC 2 report before they sign. Sprinto gets SaaS teams ready for the audit in weeks. Is that on your list?\n\n${SIG}`;
const no = { reply_status: "no_reply", calendar_checked: false, times_proposed: [], rejected_times: [], reply_round: 0, meeting_status: "unscheduled", crm_logged: false, escalated: false, escalation_reason: null };
const google = (email: string, provider = "google", token = email) => ({ provider, data: { access_token: token, refresh_token: "r", expires_at: Date.now() + 9e8, email } });
const mail = (id: string, from: string, text: string, threadId = "g1", extra: any[] = []) => ({ id, threadId, internalDate: String(Date.now()), payload: { mimeType: "text/plain", body: { data: Buffer.from(text).toString("base64") }, headers: [{ name: "From", value: from }, { name: "Subject", value: "Re" }, { name: "Message-ID", value: `<${id}>` }, ...extra] } });

const review = () => import("@/lib/pipeline/review");
const outbox = () => import("@/lib/pipeline/outbox");
const approve = async (o: any = {}) => (await review()).approveDraft(o.id || "d1", { subject: "SOC 2 at Acme", body: BODY, tags: [], ...o });
const send = async () => (await outbox()).sendDue();
const draft = (id = "d1") => store.drafts.find((d) => d.id === id)!;
const settings = (o: any) => { store.settings = [{ id: 1, data: { testMode: false, signature: SIG, officeHoursOnly: false, undoSeconds: 0, crmCheck: false, ...o } }]; };
const pause = (paused: boolean) => { store.app_state = store.app_state.filter((x) => x.key !== "pause").concat({ key: "pause", value: { paused } }); };

beforeEach(async () => {
  reset();
  Object.assign(net, { sent: [], test: [], alerts: [], threads: {}, inbox: [], gmail: "ok", body: "" });
  for (const k of ["CAL_API_KEY", "CAL_BOOKING_URL", "ZOHO_CLIENT_ID"]) delete process.env[k];
  Object.assign(process.env, { GEMINI_API_KEY: "k", RESEND_API_KEY: "k", ALLOWED_EMAIL: "me@me.test", LIVE_SENDING_ENABLED: "true", GOOGLE_READ_REPLIES: "true" });
  settings({});
  store.app_state = [{ key: "pause", value: { paused: false } }];
  store.integrations = [google("me@me.test")];
  store.companies = [{ id: "c1", name: "Acme", domain: "acme.test", status: "in_review", evidence: {} }];
  store.contacts = [{ id: "p1", company_id: "c1", first_name: "Asha", email: "asha@acme.test", is_primary: true }];
  store.drafts = [{ id: "d1", company_id: "c1", contact_id: "p1", kind: "outreach", subject: "SOC 2 at Acme", body: BODY, status: "pending", prompt_meta: {}, created_at: new Date(Date.now() - 1000).toISOString() }];
  for (const t of ["sends", "threads", "messages", "suppression_list", "corrections", "tool_calls"]) store[t] = [];
});

describe("approve, wait, undo, send", () => {
  it("sends once, with the opt-out line, and records it", async () => {
    await approve();
    expect(net.sent).toHaveLength(0);
    expect((await send()).sent).toBe(1);
    expect(net.sent[0].to).toBe("asha@acme.test");
    expect(store.messages[0].body).toContain("no thanks");
    expect(draft().status).toBe("sent");
    expect(store.sends[0]).toMatchObject({ draft_id: "d1", mailbox: "me@me.test", test_mode: false });
    expect(store.companies[0].status).toBe("sent");
  });
  it("holds the email for the undo time, and undo brings it back with your edits", async () => {
    settings({ undoSeconds: 30 });
    await approve({ subject: "My subject" });
    await send();
    expect(net.sent).toHaveLength(0);
    await (await review()).undoApproval("d1");
    draft().send_at = new Date(0).toISOString();
    await send();
    expect(net.sent).toHaveLength(0);
    expect(draft()).toMatchObject({ status: "pending", final_subject: "My subject" });
    expect(store.companies[0].status).toBe("in_review");
  });
  it("refuses an undo after it went out", async () => {
    await approve(); await send();
    await expect((await review()).undoApproval("d1")).rejects.toThrow(/Too late/);
  });
  it("sends once when several senders run together", async () => {
    await approve();
    await Promise.all([send(), send(), send()]);
    expect(net.sent).toHaveLength(1);
  });
  it("the record in the database stops a second send even if the status is wrong", async () => {
    store.sends = [{ id: "s0", draft_id: "d1", provider_message_id: "x", created_at: new Date().toISOString() }];
    await approve(); await send();
    expect(net.sent).toHaveLength(0);
    expect(draft().status).toBe("failed");
  });
  it("can't be approved twice", async () => {
    const r = await Promise.allSettled([approve(), approve()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
  it("refuses to approve a placeholder", async () => {
    await expect(approve({ body: `Hi [Name], ${BODY}` })).rejects.toThrow(/placeholder/i);
    expect(draft().status).toBe("pending");
  });
  it("checks again at send time, in case the rules changed", async () => {
    await approve();
    settings({ bannedPhrases: ["enterprise plan"] });
    await send();
    expect(net.sent).toHaveLength(0);
    expect(draft().prompt_meta.send_error).toMatch(/Banned phrase/);
  });
});

describe("when Gmail misbehaves", () => {
  it("a refusal goes back to Review with the reason", async () => {
    net.gmail = "refused"; await approve(); await send();
    expect(draft().status).toBe("pending");
    expect(store.sends).toHaveLength(0);
    expect(store.threads).toHaveLength(0);
  });
  it("a cut-off send is never repeated by itself, and waits for you to say what happened", async () => {
    net.gmail = "cut off"; await approve(); await send();
    expect(draft().status).toBe("failed");
    net.gmail = "ok"; await send();
    expect(net.sent).toHaveLength(0);
    await (await review()).settleUnsure("d1", false);
    expect(draft().status).toBe("pending");
    await approve(); await send();
    expect(net.sent).toHaveLength(1);
  });
  it("an app closed mid-send does not send twice", async () => {
    Object.assign(draft(), { status: "sending", sending_at: new Date(Date.now() - 10 * 60_000).toISOString(), final_subject: "x", final_body: BODY });
    store.sends = [{ id: "s0", draft_id: "d1", provider_message_id: null, created_at: new Date().toISOString() }];
    await send();
    expect(net.sent).toHaveLength(0);
    expect(draft().status).toBe("failed");
  });
});

describe("pause", () => {
  it("holds approved emails, and lets them go after resuming", async () => {
    await approve(); pause(true);
    expect((await send()).paused).toBe(true);
    expect(net.sent).toHaveLength(0);
    pause(false); await send();
    expect(net.sent).toHaveLength(1);
  });
  it("saving settings can't switch sending back on", async () => {
    pause(true);
    await (await import("@/lib/settings")).saveSettings({ dailySendCap: 5 });
    expect((await (await import("@/lib/state")).getPause()).paused).toBe(true);
  });
});

describe("who gets the email", () => {
  it("test mode sends to your inbox only", async () => {
    settings({ testMode: true, testInbox: "me@me.test" }); store.integrations = [];
    await approve(); await send();
    expect(net.test[0].to).toEqual(["me@me.test"]);
    expect(net.sent).toHaveLength(0);
  });
  it("switching to live after approving asks you again", async () => {
    settings({ testMode: true, testInbox: "me@me.test" }); await approve();
    settings({}); await send();
    expect(net.sent).toHaveLength(0);
    expect(draft().status).toBe("pending");
  });
  it("refuses real sending when replies can't be read", async () => {
    process.env.GOOGLE_READ_REPLIES = "false";
    await expect(approve()).rejects.toThrow(/reply reading/);
  });
  it("never writes to someone on the never-contact list, even if added after approval", async () => {
    await approve();
    store.suppression_list = [{ email_or_domain: "acme.test", reason: "asked" }];
    await send();
    expect(net.sent).toHaveLength(0);
  });
  it("waits for office hours where they are", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-29T10:00:00Z"), toFake: ["Date"] });
    try {
      settings({ officeHoursOnly: true }); store.contacts[0].timezone = "America/New_York";
      expect((await approve()).sendAt).toBe("2026-12-29T14:00:00.000Z");
      await send();
      expect(net.sent).toHaveLength(0);
      vi.setSystemTime(new Date("2026-12-29T14:00:01Z"));
      await send();
      expect(net.sent).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
});

describe("several mailboxes", () => {
  it("uses the one with the most room, and stops at each one's limit", async () => {
    settings({ dailySendCap: 1 });
    store.integrations = [google("me@me.test"), google("two@me.test", "google:two@me.test")];
    store.sends = [{ id: "s0", draft_id: "x", mailbox: "me@me.test", created_at: new Date().toISOString() }];
    await approve(); await send();
    expect(net.sent[0].auth).toContain("two@me.test");
    store.drafts.push({ ...draft(), id: "d2", status: "pending", thread_id: null });
    store.companies[0].status = "in_review";
    await approve({ id: "d2" }); await send();
    expect(net.sent).toHaveLength(1);
    expect(draft("d2")).toMatchObject({ status: "approved" });
    expect(draft("d2").prompt_meta.waiting).toMatch(/limit/);
  });
});

/** A conversation that already had its first email, with a follow-up approved. */
async function quietThread() {
  store.companies[0].status = "sent";
  store.threads = [{ id: "t1", company_id: "c1", contact_id: "p1", gmail_thread_id: "g1", mailbox: "me@me.test", subject: "SOC 2 at Acme", last_message_at: new Date(Date.now() - 20 * 86400_000).toISOString(), created_at: new Date(Date.now() - 20 * 86400_000).toISOString(), state: structuredClone(no) }];
  store.sends = [{ id: "s1", draft_id: "d0", thread_id: "t1", company_id: "c1", contact_id: "p1", to_email: "asha@acme.test", intended_email: "asha@acme.test", mailbox: "me@me.test", test_mode: false, created_at: new Date(Date.now() - 20 * 86400_000).toISOString() }];
  store.messages = [{ id: "m0", thread_id: "t1", direction: "outbound", body: BODY, created_at: new Date(Date.now() - 20 * 86400_000).toISOString() }];
  store.drafts = [{ id: "d0", company_id: "c1", contact_id: "p1", thread_id: "t1", kind: "outreach", status: "sent", subject: "x", body: BODY, prompt_meta: {} }];
  net.body = BODY;
}

describe("follow-ups and replies", () => {
  it("drafts a follow-up for approval, and sends it in the same conversation", async () => {
    await quietThread();
    const { draftDueFollowUps } = await import("@/lib/pipeline/followups");
    expect((await draftDueFollowUps()).drafted).toBe(1);
    expect((await draftDueFollowUps()).drafted).toBe(0);
    const d = store.drafts.find((x) => x.kind === "follow_up")!;
    expect(d.status).toBe("pending");
    expect(net.sent).toHaveLength(0);
    await approve({ id: d.id, subject: d.subject }); await send();
    expect(net.sent).toHaveLength(1);
    expect(net.sent[0].raw).toContain("Subject: Re:");
    expect(store.messages.at(-1)!.body).toContain("no thanks");
  });
  it("a reply that arrives before sending cancels the follow-up", async () => {
    await quietThread();
    await (await import("@/lib/pipeline/followups")).draftDueFollowUps();
    const d = store.drafts.find((x) => x.kind === "follow_up")!;
    await approve({ id: d.id, subject: d.subject });
    net.threads.g1 = [mail("in1", "Asha <asha@acme.test>", "How long does it take?")];
    await send();
    expect(net.sent).toHaveLength(0);
    expect(draft(d.id).status).toBe("superseded");
  });
  it("sends nothing when the inbox can't be read", async () => {
    await quietThread();
    await (await import("@/lib/pipeline/followups")).draftDueFollowUps();
    const d = store.drafts.find((x) => x.kind === "follow_up")!;
    await approve({ id: d.id, subject: d.subject });
    net.gmail = "unreadable";
    await send();
    expect(net.sent).toHaveLength(0);
    expect(draft(d.id).status).toBe("approved");
  });
});

describe("bounces", () => {
  const bounce = { from: "mailer-daemon@googlemail.com", text: "Address not found. 550 5.1.1", failedTo: "asha@acme.test", date: Date.now() };
  it("marks the send, stops writing to the address, and pauses everything past the limit", async () => {
    await quietThread();
    const { recordBounce } = await import("@/lib/agent/bounces");
    const { getPause } = await import("@/lib/state");
    expect(await recordBounce({ ...bounce, id: "b1" }, "t1")).toBe("bounced");
    expect(store.suppression_list[0].email_or_domain).toBe("asha@acme.test");
    expect((await getPause()).paused).toBe(false); // one is not a pattern
    store.sends.push({ id: "s2", draft_id: "d9", to_email: "bo@beta.test", intended_email: "bo@beta.test", company_id: "c9", bounced_at: null, test_mode: false, created_at: new Date().toISOString() });
    await recordBounce({ ...bounce, failedTo: "bo@beta.test", id: "b2" });
    expect(await getPause()).toMatchObject({ paused: true, reason: expect.stringContaining("bounced") });
    expect(net.alerts).toContainEqual(expect.stringContaining("too many bounces"));
  });
});

describe("importing contacts", () => {
  it("adds new ones, skips people who said no, and emails nobody", async () => {
    store.suppression_list = [{ email_or_domain: "no@gamma.test", reason: "asked" }];
    const { importContacts } = await import("@/lib/pipeline/import");
    const r = await importContacts("company,email,title\nBeta,bo@beta.test,CTO\nGamma,no@gamma.test,CEO\nAcme,asha@acme.test,CTO\nVanta,x@vanta.com,CTO");
    expect(r).toMatchObject({ companies: 1, people: 1 });
    expect(r.skipped).toHaveLength(3);
    expect(store.companies.find((c) => c.domain === "beta.test")).toMatchObject({ status: "discovered", source: "csv" });
    expect(net.sent).toHaveLength(0);
  });
});

describe("the daily run on the deployed copy", () => {
  it("still sends what you approved when the company search fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("@/lib/pipeline/discover", () => ({ discover: async () => { throw new Error("Tavily 401"); } }));
    store.runs = [];
    await approve();
    const { dailyRun } = await import("@/lib/pipeline/runner");
    const r = await dailyRun();
    expect(r.errors[0]).toBe("search: Tavily 401");
    expect(store.runs[0].status).toBe("failed");
    expect(net.sent).toHaveLength(1);
  });
});
