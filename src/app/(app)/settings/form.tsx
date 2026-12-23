"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button, post } from "@/components/client";
import type { Settings } from "@/lib/settings";

const input = "w-full rounded-[7px] border border-line-strong bg-surface px-2.5 py-1.5 text-[13px] transition-colors focus:border-accent focus:outline-none";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 md:grid-cols-[220px_1fr] md:gap-4">
      <span className="pt-1.5 text-[13px] font-medium text-ink">{label}{hint && <span className="mt-0.5 block text-[12px] leading-snug font-normal text-faint">{hint}</span>}</span>
      <span>{children}</span>
    </label>
  );
}

function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="mb-5 overflow-hidden rounded-[10px] border border-line bg-surface shadow-[var(--shadow-card)]">
      <div className="border-b border-line px-5 py-3">
        <h2 className="text-[13px] font-semibold">{title}</h2>
        {sub && <p className="text-[12px] text-muted">{sub}</p>}
      </div>
      <div className="flex flex-col gap-4 px-5 py-5">{children}</div>
    </section>
  );
}

export function SettingsForm({ initial, liveLocked }: { initial: Settings; liveLocked: boolean }) {
  const [s, setS] = useState<Settings>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((x) => ({ ...x, [k]: v }));
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value) as never);
  const totalPoints = s.signals.reduce((a, b) => a + b.max, 0);

  async function save() {
    setBusy(true); setMsg(null);
    try {
      // Demo mode is switched on the Live page; don't overwrite it with this page's copy.
      await post("/api/settings", { ...s, demoMode: undefined, demoStartedAt: undefined, demoInbox: undefined });
      setMsg("Saved");
      router.refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Section title="Sending" sub="Keep test mode on until you've checked a few drafts end to end.">
        <Field label="Test mode" hint="Approved emails go to your test inbox, with the real address in the subject.">
          <span className="flex items-center gap-2 pt-1.5">
            <input type="checkbox" checked={liveLocked || s.testMode} disabled={liveLocked} onChange={(e) => set("testMode", e.target.checked)} className="size-4 accent-[#0f5e5c] disabled:opacity-60" />
            <span className="text-[13px]">{liveLocked ? "Locked on" : s.testMode ? "On" : "Off: emails go to real prospects"}</span>
          </span>
          {liveLocked && <span className="mt-1 block text-[12px] text-faint">Live sending is locked to protect your inbox. To unlock later, add LIVE_SENDING_ENABLED=true to outreach-settings.txt and restart.</span>}
        </Field>
        <Field label="Daily send limit" hint="All emails the app sends in a day, test or real. Keeps a personal Gmail account safe.">
          <input className={`${input} w-24`} type="number" min={1} value={s.dailySendCap} onChange={num("dailySendCap")} />
        </Field>
        <Field label="Test inbox"><input className={input} type="email" value={s.testInbox} onChange={(e) => set("testInbox", e.target.value)} placeholder="you+test@gmail.com" /></Field>
        <Field label="Sender name"><input className={input} value={s.senderName} onChange={(e) => set("senderName", e.target.value)} /></Field>
        <Field label="Signature"><textarea className={input} rows={3} value={s.signature} onChange={(e) => set("signature", e.target.value)} /></Field>
        <Field label="What Sprinto does" hint="The drafting model only states what is written here."><textarea className={input} rows={3} value={s.productPitch} onChange={(e) => set("productPitch", e.target.value)} /></Field>
      </Section>

      <Section title="Rubric 1: which companies to look at" sub="Applied to funding news before any research is spent.">
        <Field label="Funding stages" hint="Comma-separated"><input className={input} value={s.allowedStages.join(", ")} onChange={(e) => set("allowedStages", e.target.value.split(",").map((x) => x.trim()).filter(Boolean))} /></Field>
        <Field label="Funded within (months)"><input className={input} type="number" value={s.fundingRecencyMonths} onChange={num("fundingRecencyMonths")} /></Field>
        <Field label="News searches" hint="One per line. Run against the last N days of news."><textarea className={input} rows={5} value={s.discoveryQueries.join("\n")} onChange={(e) => set("discoveryQueries", e.target.value.split("\n").map((x) => x.trim()).filter(Boolean))} /></Field>
        <Field label="Also read free news feeds" hint="Google News and TechCrunch funding feeds, alongside Tavily. No credits used.">
          <input type="checkbox" checked={s.rssEnabled} onChange={(e) => set("rssEnabled", e.target.checked)} className="mt-2 size-4 accent-[#0f5e5c]" />
        </Field>
        <Field label="News from the last (days)"><input className={input} type="number" value={s.discoveryDays} onChange={num("discoveryDays")} /></Field>
        <Field label="New companies per run" hint="Caps Tavily, Gemini and Hunter spend."><input className={input} type="number" value={s.dailyCompanyCap} onChange={num("dailyCompanyCap")} /></Field>
        <Field label="Extra pages per company" hint="Research loop cap beyond the homepage."><input className={input} type="number" value={s.maxExtraFetches} onChange={num("maxExtraFetches")} /></Field>
      </Section>

      <Section title="Rubric 2: scoring" sub={`Six signals, ${totalPoints} points in total.`}>
        {s.signals.map((sig, i) => (
          <Field key={sig.key} label={sig.label} hint={sig.guide}>
            <input className={`${input} w-24`} type="number" value={sig.max} onChange={(e) => set("signals", s.signals.map((x, j) => (j === i ? { ...x, max: Number(e.target.value) } : x)))} />
          </Field>
        ))}
        <Field label="Qualify at or above"><input className={input} type="number" value={s.qualifyThreshold} onChange={num("qualifyThreshold")} /></Field>
        <Field label="Flag for review at or above" hint="Below this, the company is dropped before Hunter is called."><input className={input} type="number" value={s.reviewThreshold} onChange={num("reviewThreshold")} /></Field>
      </Section>

      <Section title="Rubric 3: who to contact" sub="Public sources only (Hunter.io). Never goes below the ladder.">
        {s.ladder.map((r, i) => (
          <Field key={r.rung} label={`Rung ${r.rung}: ${r.label}`} hint="Title keywords, comma-separated">
            <input className={input} value={r.patterns.join(", ")} onChange={(e) => set("ladder", s.ladder.map((x, j) => (j === i ? { ...x, patterns: e.target.value.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean) } : x)))} />
          </Field>
        ))}
        <Field label="Company size (people)" hint="Close misses are accepted. Far outside is dropped."><span className="flex items-center gap-2"><input className={`${input} w-20`} type="number" value={s.sizeMin} onChange={num("sizeMin")} /> to <input className={`${input} w-20`} type="number" value={s.sizeMax} onChange={num("sizeMax")} /></span></Field>
        <Field label="Early-stage headcount" hint="Below this, go to CTO or Founder first."><input className={input} type="number" value={s.earlyStageHeadcount} onChange={num("earlyStageHeadcount")} /></Field>
        <Field label="Never contact" hint="Competitors and excluded companies. One per line: a domain (vanta.com) or an exact company name.">
          <textarea className={input} rows={5} value={s.blockedCompanies.join("\n")} onChange={(e) => set("blockedCompanies", e.target.value.split("\n").map((x) => x.trim()).filter(Boolean))} />
        </Field>
        <Field label="Verify emails with Hunter"><input type="checkbox" checked={s.verifyEmails} onChange={(e) => set("verifyEmails", e.target.checked)} className="mt-2 size-4 accent-[#0f5e5c]" /></Field>
        <Field label="Check Zoho CRM before drafting" hint="Never email customers, open deals, or anyone contacted recently."><input type="checkbox" checked={s.crmCheck} onChange={(e) => set("crmCheck", e.target.checked)} className="mt-2 size-4 accent-[#0f5e5c]" /></Field>
        <Field label="Don't re-contact within (days)"><input className={input} type="number" value={s.recontactDays} onChange={num("recontactDays")} /></Field>
      </Section>

      <Section title="Reply agent and calendar">
        <Field label="Timezone" hint="IANA name, e.g. Asia/Kolkata"><input className={input} value={s.timezone} onChange={(e) => set("timezone", e.target.value)} /></Field>
        <Field label="Working hours"><span className="flex items-center gap-2"><input className={`${input} w-20`} type="number" value={s.workdayStart} onChange={num("workdayStart")} /> to <input className={`${input} w-20`} type="number" value={s.workdayEnd} onChange={num("workdayEnd")} /></span></Field>
        <Field label="Facts the agent may state" hint="Used when it answers a question by itself. One per line. It never states a price."><textarea className={input} rows={6} value={s.replyFacts} onChange={(e) => set("replyFacts", e.target.value)} /></Field>
        <Field label="Meeting length (minutes)"><input className={input} type="number" value={s.meetingMinutes} onChange={num("meetingMinutes")} /></Field>
        <Field label="Counter-proposal rounds" hint="After this many, the agent hands the thread to you."><input className={input} type="number" value={s.maxReplyRounds} onChange={num("maxReplyRounds")} /></Field>
      </Section>

      <Section title="Learning">
        <Field label="Past corrections per draft"><input className={input} type="number" value={s.correctionsK} onChange={num("correctionsK")} /></Field>
        <Field label="Similarity floor" hint="0–1. Below it, no correction is passed in."><input className={input} type="number" step="0.05" value={s.correctionsFloor} onChange={num("correctionsFloor")} /></Field>
        <Field label="Show score after (drafts)"><input className={input} type="number" value={s.disagreementMinN} onChange={num("disagreementMinN")} /></Field>
        <Field label="Alert above score"><input className={input} type="number" value={s.disagreementAlert} onChange={num("disagreementAlert")} /></Field>
      </Section>

      <div className="sticky bottom-0 -mx-1 flex items-center justify-end gap-3 border-t border-line bg-paper/95 px-1 py-3 backdrop-blur">
        {msg && <span className="text-[13px] text-muted">{msg}</span>}
        <Button variant="primary" disabled={busy} onClick={save}>{busy && <Loader2 className="size-3.5 animate-spin" />}Save settings</Button>
      </div>
    </div>
  );
}
