import "server-only";
import { db } from "./db";
import { demoOn, getSettings } from "./settings";
import { googleStatus, readRepliesEnabled } from "./integrations/google";
import type { AgentState, Evidence, SignalScore } from "./types";
import type { Classification } from "./agent/decide";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const LOG_TOOLS = ["agent.run", "gmail.send", "calendar.freebusy", "calendar.create_event", "zoho.create_deal", "zoho.add_note", "resend.send"];

/** Everything the Live page shows, in one read. Counts start when demo mode was switched on. */
export async function liveSnapshot() {
  const s = await getSettings();
  const since = s.demoStartedAt || new Date(Date.now() - 86400_000).toISOString();
  const [google, companiesQ, draftsQ, threadsQ, meetingsQ, logQ, reviewedQ, queuedQ] = await Promise.all([
    googleStatus(),
    db().from("companies").select("id,name,domain,funding_stage,score,status,headcount_estimate,signals,evidence,source_url,updated_at,contacts(first_name,last_name,position,is_primary)")
      .in("status", ["in_review", "approved", "sent", "replied", "meeting", "closed"]).order("score", { ascending: false }).limit(40),
    db().from("drafts").select("id,kind,subject,body,status,company_id,thread_id,created_at,prompt_meta,companies(name)").eq("status", "pending").order("created_at", { ascending: true }).limit(20),
    db().from("threads").select("id,subject,state,needs_attention,created_at,last_message_at,company_id,companies(name),contacts(first_name,last_name,position),messages(id,direction,body,created_at,classification)")
      .gte("created_at", since).order("last_message_at", { ascending: false }).limit(20),
    db().from("meetings").select("id,start_at,end_at,calendar_event_id,created_at,thread_id,companies(name)").gte("created_at", since).order("created_at", { ascending: false }).limit(20),
    db().from("tool_calls").select("id,tool,status,output,error,created_at,duration_ms,company_id,thread_id,companies(name)").in("tool", LOG_TOOLS).gte("created_at", since).order("created_at", { ascending: false }).limit(40),
    db().from("drafts").select("disagreement,reviewed_at,companies(name)").eq("kind", "outreach").not("disagreement", "is", null).order("reviewed_at", { ascending: false }).limit(100),
    db().from("companies").select("id", { count: "exact", head: true }).in("status", ["discovered", "researching", "scored", "finding_contact", "contact_found", "drafting"]),
  ]);
  for (const q of [companiesQ, draftsQ, threadsQ, meetingsQ, logQ, reviewedQ]) if (q.error) throw new Error(q.error.message);

  const threads = ((threadsQ.data || []) as Any[]).map((t) => {
    const messages = (t.messages as Any[]).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      .map((m) => ({ id: m.id as string, direction: m.direction as string, body: m.body as string, at: m.created_at as string, classification: m.classification as Classification | null }));
    return {
      id: t.id as string, companyId: t.company_id as string, company: (t.companies?.name || "") as string, subject: (t.subject || "") as string,
      person: [t.contacts?.first_name, t.contacts?.last_name].filter(Boolean).join(" "), position: (t.contacts?.position || "") as string,
      state: t.state as AgentState, needsYou: !!t.needs_attention, messages,
    };
  });
  const inSession = new Set(threads.map((t) => t.companyId));

  const replyMs: number[] = [];
  let emails = 0, replies = 0;
  for (const t of threads) t.messages.forEach((m, i) => {
    if (m.direction === "outbound") { emails++; return; }
    replies++;
    const next = t.messages[i + 1];
    if (next?.direction === "outbound") replyMs.push(Date.parse(next.at) - Date.parse(m.at));
  });
  replyMs.sort((a, b) => a - b);

  const companies = ((companiesQ.data || []) as Any[])
    .filter((c) => c.status === "in_review" || inSession.has(c.id))
    .map((c) => {
      const signals = ((c.signals || []) as SignalScore[]).filter((x) => x.points > 0).sort((a, b) => b.points - a.points).slice(0, 2);
      const ev = (c.evidence || {}) as Evidence;
      const p = (c.contacts as Any[]).find((x) => x.is_primary) || c.contacts[0];
      return {
        id: c.id as string, name: c.name as string, domain: c.domain as string, stage: c.funding_stage as string | null, score: c.score as number | null, status: c.status as string,
        size: c.headcount_estimate as number | null,
        contact: p ? { name: [p.first_name, p.last_name].filter(Boolean).join(" "), position: (p.position || "") as string } : null,
        reasons: signals.map((x) => ({ label: x.label, reason: x.reason, quote: x.quote || null, url: x.url || null })),
        source: (ev.funding?.url || c.source_url || null) as string | null,
      };
    });

  const reviewed = ((reviewedQ.data || []) as Any[]).map((r) => ({ company: (r.companies?.name || "") as string, score: Number(r.disagreement), at: r.reviewed_at as string }));
  const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);

  const log = ((logQ.data || []) as Any[]).flatMap((r) => {
    const base = { at: r.created_at as string, company: (r.companies?.name || "") as string, ok: r.status === "ok" };
    if (r.tool === "agent.run") {
      const trace = (r.output?.trace || (r.error ? [`could not read the reply, will retry: ${r.error}`] : [])) as string[];
      return trace.map((text, i) => ({ ...base, id: `${r.id}:${i}`, text, silent: /^stayed silent/.test(text) })).reverse();
    }
    const label: Record<string, string> = {
      "gmail.send": "Email sent from Gmail", "calendar.freebusy": "Checked your calendar", "calendar.create_event": "Calendar invite sent",
      "zoho.create_deal": "Deal created in Zoho CRM", "zoho.add_note": "Note added in Zoho CRM", "resend.send": "Alert sent to you",
    };
    return [{ ...base, id: r.id as string, text: r.status === "ok" ? label[r.tool] : `${label[r.tool]}: failed. ${String(r.error || "").slice(0, 120)}`, silent: false }];
  });

  return {
    now: new Date().toISOString(),
    demo: { on: demoOn(s), wanted: s.demoMode, inbox: s.demoInbox, since, google: google.connected, reading: readRepliesEnabled() },
    timezone: s.timezone,
    companies,
    queued: queuedQ.count || 0,
    drafts: ((draftsQ.data || []) as Any[]).map((d) => ({
      id: d.id as string, kind: d.kind as "outreach" | "follow_up" | "reply", subject: d.subject as string, body: d.body as string, company: (d.companies?.name || "") as string,
      summary: (d.prompt_meta?.classification?.summary || null) as string | null,
    })),
    counters: { emails, replies, meetings: meetingsQ.data?.length || 0, replySeconds: replyMs.length ? Math.round(replyMs[Math.floor(replyMs.length / 2)] / 1000) : null },
    threads,
    log: log.slice(0, 60),
    meetings: ((meetingsQ.data || []) as Any[]).map((m) => {
      const t = threads.find((x) => x.id === m.thread_id);
      return { id: m.id as string, company: (m.companies?.name || "") as string, person: t?.person || "", start: m.start_at as string, via: String(m.calendar_event_id || "").startsWith("cal:") ? "Booked on Cal.com" : "Invite sent" };
    }),
    disagreement: {
      all: avg(reviewed.map((r) => r.score)), n: reviewed.length,
      session: avg(reviewed.filter((r) => r.at >= since).map((r) => r.score)), sessionN: reviewed.filter((r) => r.at >= since).length,
      recent: reviewed.slice(0, 5),
    },
  };
}
export type LiveSnapshot = Awaited<ReturnType<typeof liveSnapshot>>;
