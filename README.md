# Outreach Agent for Sprinto

Finds Series A–C B2B SaaS companies from funding news, qualifies them against the three Sprinto rubrics, finds the decision-maker, drafts a personalised first email, and handles the replies up to a booked meeting. **Nothing is sent without your approval.**

Built for the Masters' Union AIAS Sprinto case (Sessions 1–4).

| Session idea | Where it lives |
|---|---|
| Rubric 1 (qualify), Rubric 2 (6 signals, 100 pts), Rubric 3 (ladder) | `lib/pipeline/discover.ts`, `research.ts`, `contact.ts` · editable in Settings |
| Evidence Map: named fields checked in code, fetch limits, short-circuits | `lib/pipeline/research.ts` |
| Cleaning before the model; cost dials | Tavily Extract + `dedupeLines`, per-run cap, usage panel |
| Human gate: approve / edit / reject | `/review` |
| Feedback loop: act → signal → capture → store → retrieve → apply | `lib/pipeline/learning.ts`, `match_corrections()` SQL (pgvector + full-text, score floor, recency) |
| Disagreement score per kind of case per week | `/learning`, `lib/metrics.ts` |
| Fixed rules that never come from learning | `hardRules()`: suppression list, Zoho CRM customer / open deal / recent contact |
| Checks before sending: placeholders, banned phrases, links, length | `lib/pipeline/checks.ts` |
| Undo, one send per draft, pause, office hours, several mailboxes | `lib/pipeline/outbox.ts`, `lib/state.ts`, `lib/pipeline/hours.ts` |
| Bounces, and the automatic stop | `lib/agent/bounces.ts` |
| Follow-ups | `lib/pipeline/followups.ts` |
| Job boards, dated findings, CSV import | `lib/integrations/jobboards.ts`, `lib/pipeline/findings.ts`, `import.ts` |
| Background work | `lib/worker.ts`, started by `instrumentation.ts` |
| Reply agent: tools with 4-part descriptions, state object, retry table, caps | `lib/agent/graph.ts` (LangGraph), `tools.ts` |

## Stack

Next.js 15 on Vercel · Supabase (Postgres, pgvector) · Gemini · Tavily · Hunter.io · Zoho CRM · Gmail + Google Calendar · Resend (alerts only).

> **Why Gmail and not Resend for prospects:** Resend's Acceptable Use Policy prohibits cold outreach. Resend only sends alerts to you and test-mode copies to your own inbox.

## Setup (about 30 minutes)

### 1. Supabase
1. Create a project at supabase.com.
2. SQL Editor → run each file in `supabase/migrations/` in order, starting with `0001_init.sql`. They are safe to run again.
3. Project Settings → API: copy the URL, `anon` key and `service_role` key.

### 2. Google (Gmail + Calendar)
1. console.cloud.google.com → new project.
2. APIs & Services → Library → enable **Gmail API** and **Google Calendar API**.
3. OAuth consent screen → External → add your Gmail as a **test user**. Add the scopes `gmail.send`, `gmail.readonly`, `calendar.events`, `calendar.freebusy`.
4. Credentials → Create OAuth client ID → **Web application** → Authorized redirect URI: `https://YOUR-APP.vercel.app/api/google/callback`.
5. Copy the client ID and secret.

### 3. Zoho CRM
1. Sign up at zoho.com/crm (the free edition is enough for testing).
2. Go to api-console.zoho.in → Add Client → **Server-based Applications**. Homepage URL `http://localhost:3000`, redirect URI `http://localhost:3000/api/zoho/callback`.
3. Put the Client ID and Secret in `ZOHO_CLIENT_ID` / `ZOHO_CLIENT_SECRET`, restart, then Settings → **Connect Zoho CRM**.
Standard fields only: nothing to set up inside Zoho.

### 4. Resend
Verify a domain, create an API key, and set `RESEND_FROM` to an address on that domain.

### 5. Gemini, Tavily, Hunter
Create API keys at aistudio.google.com, tavily.com and hunter.io.

### 6. Deploy on Vercel
1. Push this repo to GitHub → vercel.com → Add New Project → import it.
2. Add every variable from `.env.example` under Environment Variables.
3. Deploy. Then set `APP_URL` to the final URL and redeploy.
4. The cron in `vercel.json` runs weekdays at 09:00 IST (03:30 UTC). Vercel sends `CRON_SECRET` automatically.

## First run (in test mode)
1. Open the app at `http://localhost:3000`. There is no sign-in, so anyone with the link to a deployed copy can use it. Settings and connected accounts can only be changed on localhost.
2. Settings → set your **test inbox** → **Connect Google**.
3. Overview → **Find new companies**. The queue works through research, scoring, contacts and drafting.
4. Review → edit or approve a draft. It goes to your test inbox, with the real address in the subject.
5. Reply to that email from your test inbox, then Conversations → **Check for replies**. Or use **Test the agent with a pretend reply** on any conversation.
6. Approve the agent's reply in Review → Agent replies. A confirmation also books the calendar invite.

Turn test mode off only after several sends look right. **Setup** in the menu shows which steps are left.

## How an email leaves the app
1. You approve it in Review. Code checks it for unfinished placeholders, banned phrases, links to other sites and length. A problem has to be fixed first.
2. It waits for the undo time (30 seconds by default). A real first email or follow-up also waits for office hours where the company is.
3. Right before sending, the app reads the inbox. If the person replied, a waiting follow-up is cancelled. If the inbox can't be read, nothing goes out.
4. The send is written to the database first, and the database allows one per draft. If Gmail doesn't confirm it, the app asks you to look in your Sent folder and never repeats it by itself.
5. The opt-out line is added to every first email and follow-up.

**Pause all sending** is on every page. The app also pauses itself when too many emails bounce. Real sending needs Gmail with reply reading on, because otherwise replies, opt-outs and bounces would be missed.

## Background work
While the app is open on your computer it checks replies every 10 minutes, works through the queue, drafts follow-ups, looks at job boards, and searches for new companies once each weekday. Settings → Background work shows each job and lets you turn them off. `OUTREACH_WORKER=off` turns the whole worker off, including the background sender; approved emails then go out while a page is open. A copy on Vercel has no worker: there the daily cron and an open page do the sending.

## Local development
```bash
cp .env.example .env.local   # fill in values; APP_URL=http://localhost:3000
npm install
npm run dev
```
Add `http://localhost:3000/api/google/callback` to the Google OAuth client.

```bash
npm test             # the tests answer every outside service themselves, so nothing is sent and no keys are needed
npx tsc --noEmit
npm run lint
```
GitHub runs these and a production build on every pull request (`.github/workflows/test.yml`).
