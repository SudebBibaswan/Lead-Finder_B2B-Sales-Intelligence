-- Sending safety, follow-ups, findings history and background work.
-- Only adds columns, tables and indexes, so an older copy of the app keeps working on the same database.
-- Safe to run more than once.

-- ---------- drafts: undo window and send lock ----------
-- status gains: approved + send_at (waiting to go out), sending (claimed by one sender). kind gains: follow_up.
alter table drafts add column if not exists send_at timestamptz;
alter table drafts add column if not exists sending_at timestamptz;
create index if not exists drafts_send_at_idx on drafts(send_at) where status = 'approved';

-- ---------- sends: one row per draft, ever. This is the lock that stops a second send. ----------
alter table sends add column if not exists kind text not null default 'outreach';
alter table sends add column if not exists mailbox text;
alter table sends add column if not exists bounced_at timestamptz;
alter table sends add column if not exists bounce_reason text;
create unique index if not exists sends_one_per_draft on sends(draft_id);
create index if not exists sends_created_idx on sends(created_at desc);

-- ---------- which mailbox a conversation belongs to, and the recipient's timezone ----------
alter table threads add column if not exists mailbox text;
alter table contacts add column if not exists timezone text;

-- ---------- dated history of every finding ----------
create table if not exists findings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  field text not null,                   -- funding | certification | b2b_saas | stage | headcount | hiring | opener | score
  value text not null,
  quote text,
  url text,
  is_current boolean not null default true,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists findings_company_idx on findings(company_id, first_seen_at desc);
alter table findings enable row level security;

-- ---------- pause switch and background jobs ----------
create table if not exists app_state (
  key text primary key,                  -- 'pause' | 'job:<name>'
  value jsonb not null default '{}'::jsonb,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table app_state enable row level security;
insert into app_state (key, value) values ('pause', '{"paused": false}') on conflict do nothing;

-- ---------- start the history from what is already known ----------
insert into findings (company_id, field, value, quote, url, first_seen_at, last_seen_at)
select c.id, f.field, f.value, f.quote, f.url, c.updated_at, c.updated_at
from companies c
cross join lateral (values
  ('funding', nullif(concat_ws(', ', c.evidence->'funding'->>'stage', c.evidence->'funding'->>'amount', c.evidence->'funding'->>'date'), ''), c.evidence->'funding'->>'quote', c.evidence->'funding'->>'url'),
  ('headcount', c.evidence->'headcount'->>'value', c.evidence->'headcount'->>'quote', c.evidence->'headcount'->>'url'),
  ('stage', c.evidence->'stage_signal'->>'value', c.evidence->'stage_signal'->>'quote', c.evidence->'stage_signal'->>'url'),
  ('score', c.score::text, null, null)
) as f(field, value, quote, url)
where f.value is not null and not exists (select 1 from findings x where x.company_id = c.id);
