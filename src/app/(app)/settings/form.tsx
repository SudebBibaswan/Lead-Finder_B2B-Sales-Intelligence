"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button, post, toast } from "@/components/client";
import type { Settings } from "@/lib/settings";

const input = "field";
const SECTIONS = [["sending", "Sending"], ["find", "Which companies"], ["score", "Scoring"], ["contact", "Who to contact"], ["replies", "Replies and calendar"], ["learning", "Learning"]] as const;

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5 md:grid-cols-[240px_minmax(0,1fr)] md:gap-6">
      <span className="font-medium text-ink md:pt-1.5">{label}{hint && <span className="mt-0.5 block text-[13px] leading-snug font-normal text-muted">{hint}</span>}</span>
      <span className="min-w-0">{children}</span>
    </label>
  );
}

function Toggle({ checked, onChange, disabled, text }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; text?: string }) {
  return (
    <span className="inline-flex min-h-9 items-center gap-3">
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span aria-hidden className={`relative h-6 w-10 shrink-0 rounded-full transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${checked ? "bg-accent" : "bg-faint"} ${disabled ? "opacity-60" : ""}`}>
        <span className={`absolute top-1 left-1 size-4 rounded-full bg-surface transition-transform duration-150 ${checked ? "translate-x-4" : ""}`} />
      </span>
      <span>{text ?? (checked ? "On" : "Off")}</span>
    </span>
  );
}

function Section({ id, title, sub, children }: { id: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mb-5 scroll-mt-20 rounded-[12px] border border-line bg-surface shadow-[var(--shadow-card)] md:scroll-mt-6">
      <div className="border-b border-line px-4 py-4 md:px-5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {sub && <p className="mt-0.5 text-muted">{sub}</p>}
      </div>
      <div className="flex flex-col gap-5 px-4 py-5 md:px-5">{children}</div>
    </section>
  );
}

export function SettingsForm({ initial, liveLocked }: { initial: Settings; liveLocked: boolean }) {
  const [s, setS] = useState<Settings>(initial);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((x) => ({ ...x, [k]: v }));
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value) as never);
  const totalPoints = s.signals.reduce((a, b) => a + b.max, 0);

  const dirty = JSON.stringify(s) !== JSON.stringify(saved);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    setBusy(true); setErr(null);
    try {
      // Demo mode is switched on the Live page; don't overwrite it with this page's copy.
      await post("/api/settings", { ...s, demoMode: undefined, demoStartedAt: undefined, demoInbox: undefined });
      setSaved(s);
      toast("Settings saved");
      router.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gap-8 lg:grid lg:grid-cols-[180px_minmax(0,1fr)]">
      <nav aria-label="Settings sections" className="sticky top-14 z-10 -mx-4 mb-4 self-start overflow-x-auto bg-paper px-4 md:top-0 lg:top-6 lg:mx-0 lg:px-0">
        <ul className="flex gap-1 py-1.5 lg:flex-col lg:py-0">
          {SECTIONS.map(([id, label]) => <li key={id}><a href={`#${id}`} className="flex h-9 items-center rounded-[8px] px-3 whitespace-nowrap text-muted transition-colors duration-150 hover:bg-sunken hover:text-ink max-md:h-11">{label}</a></li>)}
        </ul>
      </nav>
      <div className="min-w-0">
      <Section id="sending" title="Sending" sub="Keep test mode on until you've checked a few drafts end to end.">
        <Field label="Test mode" hint="Approved emails go to your test inbox, with the real address in the subject.">
          <Toggle checked={liveLocked || s.testMode} disabled={liveLocked} onChange={(v) => set("testMode", v)} text={liveLocked ? "Locked on" : s.testMode ? "On" : "Off: emails go to real prospects"} />
          {liveLocked && <span className="mt-1 block text-[13px] text-muted">Live sending is locked to protect your inbox. To unlock later, add LIVE_SENDING_ENABLED=true to outreach-settings.txt and restart.</span>}
        </Field>
        <Field label="Daily send limit" hint="All emails the app sends in a day, test or real. Keeps a personal Gmail account safe.">
          <input className={`${input} !w-24`} type="number" min={1} value={s.dailySendCap} onChange={num("dailySendCap")} />
        </Field>
        <Field label="Test inbox"><input className={input} type="email" value={s.testInbox} onChange={(e) => set("testInbox", e.target.value)} placeholder="you+test@gmail.com" /></Field>
        <Field label="Sender name"><input className={input} value={s.senderName} onChange={(e) => set("senderName", e.target.value)} /></Field>
        <Field label="Signature"><textarea className={input} rows={3} value={s.signature} onChange={(e) => set("signature", e.target.value)} /></Field>
        <Field label="What Sprinto does" hint="The drafting model only states what is written here."><textarea className={input} rows={3} value={s.productPitch} onChange={(e) => set("productPitch", e.target.value)} /></Field>
      </Section>

      <Section id="find" title="Which companies to look at" sub="Rubric 1. Applied to funding news before any research is spent.">
        <Field label="Funding stages" hint="Comma-separated"><input className={input} value={s.allowedStages.join(", ")} onChange={(e) => set("allowedStages", e.target.value.split(",").map((x) => x.trim()).filter(Boolean))} /></Field>
        <Field label="Funded within (months)"><input className={`${input} !w-28`} type="number" value={s.fundingRecencyMonths} onChange={num("fundingRecencyMonths")} /></Field>
        <Field label="News searches" hint="One per line. Run against the last N days of news."><textarea className={input} rows={5} value={s.discoveryQueries.join("\n")} onChange={(e) => set("discoveryQueries", e.target.value.split("\n").map((x) => x.trim()).filter(Boolean))} /></Field>
        <Field label="Also read free news feeds" hint="Google News and TechCrunch funding feeds, alongside Tavily. No credits used.">
          <Toggle checked={s.rssEnabled} onChange={(v) => set("rssEnabled", v)} />
        </Field>
        <Field label="News from the last (days)"><input className={`${input} !w-28`} type="number" value={s.discoveryDays} onChange={num("discoveryDays")} /></Field>
        <Field label="New companies per run" hint="Caps Tavily, Gemini and Hunter spend."><input className={`${input} !w-28`} type="number" value={s.dailyCompanyCap} onChange={num("dailyCompanyCap")} /></Field>
        <Field label="Extra pages per company" hint="Research loop cap beyond the homepage."><input className={`${input} !w-28`} type="number" value={s.maxExtraFetches} onChange={num("maxExtraFetches")} /></Field>
      </Section>

      <Section id="score" title="Scoring" sub={`Rubric 2. Six signals, ${totalPoints} points in total.`}>
        {s.signals.map((sig, i) => (
          <Field key={sig.key} label={sig.label} hint={sig.guide}>
            <input className={`${input} !w-24`} type="number" value={sig.max} onChange={(e) => set("signals", s.signals.map((x, j) => (j === i ? { ...x, max: Number(e.target.value) } : x)))} />
          </Field>
        ))}
        <Field label="Qualify at or above"><input className={`${input} !w-28`} type="number" value={s.qualifyThreshold} onChange={num("qualifyThreshold")} /></Field>
        <Field label="Flag for review at or above" hint="Below this, the company is dropped before Hunter is called."><input className={`${input} !w-28`} type="number" value={s.reviewThreshold} onChange={num("reviewThreshold")} /></Field>
      </Section>

      <Section id="contact" title="Who to contact" sub="Rubric 3. Public sources only (Hunter.io). Never goes below the ladder.">
        {s.ladder.map((r, i) => (
          <Field key={r.rung} label={`Choice ${r.rung}: ${r.label}`} hint="Title keywords, comma-separated">
            <input className={input} value={r.patterns.join(", ")} onChange={(e) => set("ladder", s.ladder.map((x, j) => (j === i ? { ...x, patterns: e.target.value.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean) } : x)))} />
          </Field>
        ))}
        <Field label="Company size (people)" hint="Close misses are accepted. Far outside is dropped."><span className="flex items-center gap-2"><input className={`${input} !w-20`} type="number" value={s.sizeMin} onChange={num("sizeMin")} /> to <input className={`${input} !w-20`} type="number" value={s.sizeMax} onChange={num("sizeMax")} /></span></Field>
        <Field label="Early-stage headcount" hint="Below this, go to CTO or Founder first."><input className={`${input} !w-28`} type="number" value={s.earlyStageHeadcount} onChange={num("earlyStageHeadcount")} /></Field>
        <Field label="Never contact" hint="Competitors and excluded companies. One per line: a domain (vanta.com) or an exact company name.">
          <textarea className={input} rows={5} value={s.blockedCompanies.join("\n")} onChange={(e) => set("blockedCompanies", e.target.value.split("\n").map((x) => x.trim()).filter(Boolean))} />
        </Field>
        <Field label="Verify emails with Hunter"><Toggle checked={s.verifyEmails} onChange={(v) => set("verifyEmails", v)} /></Field>
        <Field label="Check Zoho CRM before drafting" hint="Never email customers, open deals, or anyone contacted recently."><Toggle checked={s.crmCheck} onChange={(v) => set("crmCheck", v)} /></Field>
        <Field label="Don't re-contact within (days)"><input className={`${input} !w-28`} type="number" value={s.recontactDays} onChange={num("recontactDays")} /></Field>
      </Section>

      <Section id="replies" title="Replies and calendar">
        <Field label="Timezone" hint="IANA name, e.g. Asia/Kolkata"><input className={input} value={s.timezone} onChange={(e) => set("timezone", e.target.value)} /></Field>
        <Field label="Working hours"><span className="flex items-center gap-2"><input className={`${input} !w-20`} type="number" value={s.workdayStart} onChange={num("workdayStart")} /> to <input className={`${input} !w-20`} type="number" value={s.workdayEnd} onChange={num("workdayEnd")} /></span></Field>
        <Field label="Facts the agent may state" hint="Used when it answers a question by itself. One per line. It never states a price."><textarea className={input} rows={6} value={s.replyFacts} onChange={(e) => set("replyFacts", e.target.value)} /></Field>
        <Field label="Meeting length (minutes)"><input className={`${input} !w-28`} type="number" value={s.meetingMinutes} onChange={num("meetingMinutes")} /></Field>
        <Field label="Counter-proposal rounds" hint="After this many, the agent hands the thread to you."><input className={`${input} !w-28`} type="number" value={s.maxReplyRounds} onChange={num("maxReplyRounds")} /></Field>
      </Section>

      <Section id="learning" title="Learning">
        <Field label="Past corrections per draft"><input className={`${input} !w-28`} type="number" value={s.correctionsK} onChange={num("correctionsK")} /></Field>
        <Field label="Similarity floor" hint="0–1. Below it, no correction is passed in."><input className={`${input} !w-28`} type="number" step="0.05" value={s.correctionsFloor} onChange={num("correctionsFloor")} /></Field>
        <Field label="Show score after (drafts)"><input className={`${input} !w-28`} type="number" value={s.disagreementMinN} onChange={num("disagreementMinN")} /></Field>
        <Field label="Alert above score"><input className={`${input} !w-28`} type="number" value={s.disagreementAlert} onChange={num("disagreementAlert")} /></Field>
      </Section>

      <div className="sticky bottom-[calc(60px+env(safe-area-inset-bottom))] z-10 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-paper px-4 py-3 md:bottom-0 md:mx-0 md:px-0">
        {err ? <span role="alert" className="mr-auto text-stop">{err}</span> : <span className="mr-auto text-muted" role="status">{dirty ? "You have unsaved changes" : "All changes saved"}</span>}
        {dirty && <Button variant="ghost" disabled={busy} onClick={() => { setS(saved); setErr(null); }}>Discard</Button>}
        <Button variant="primary" disabled={busy || !dirty} onClick={save}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Save settings</Button>
      </div>
      </div>
    </div>
  );
}
