-- Outreach Agent: initial schema
-- Run in Supabase SQL editor (or `supabase db push`).
-- All tables are accessed server-side with the service role key; RLS is on with no
-- policies so the anon key can read nothing.

create extension if not exists vector;
create extension if not exists pg_trgm;

-- ---------- settings (single row) ----------
create table if not exists settings (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into settings (id) values (1) on conflict do nothing;

-- ---------- integrations (OAuth tokens etc.) ----------
create table if not exists integrations (
  provider text primary key,            -- 'google'
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------- runs ----------
create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                    -- discover | manual
  status text not null default 'running',-- running | done | failed
  stats jsonb not null default '{}'::jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

-- ---------- companies ----------
create table if not exists companies (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references runs(id) on delete set null,
  name text not null,
  domain text unique,
  source text,                           -- tavily_news | csv | manual
  source_url text,
  funding_stage text,                    -- Seed | Series A | ...
  funding_amount text,
  funding_date date,
  segment text,                          -- e.g. fintech, healthtech
  headcount_estimate int,
  -- pipeline
  status text not null default 'discovered',
  -- discovered | researching | scored | finding_contact | drafting | in_review
  -- | approved | sent | replied | meeting | flagged | dropped | blocked | needs_triage | failed
  status_reason text,
  score int,
  tier text,                             -- qualify | review | drop
  evidence jsonb not null default '{}'::jsonb,   -- evidence map fields
  signals jsonb not null default '[]'::jsonb,    -- scoring breakdown
  pages_fetched jsonb not null default '[]'::jsonb,
  crm_account_id text,
  attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists companies_status_idx on companies(status);

-- ---------- contacts ----------
create table if not exists contacts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  first_name text,
  last_name text,
  email text,
  position text,
  ladder_rung int,                       -- 1..4
  hunter_confidence int,
  verification text,                     -- valid | accept_all | unknown | invalid
  source_urls jsonb not null default '[]'::jsonb,
  crm_contact_id text,
  is_primary boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists contacts_company_idx on contacts(company_id);

-- ---------- drafts (outreach + agent replies) ----------
create table if not exists drafts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  contact_id uuid references contacts(id) on delete set null,
  thread_id uuid,                        -- set for agent replies
  kind text not null default 'outreach', -- outreach | reply
  subject text not null,
  body text not null,
  final_subject text,
  final_body text,
  status text not null default 'pending',-- pending | approved | rejected | sent | failed | superseded
  reject_reason text,
  reason_tags text[] not null default '{}',
  edit_ratio numeric,                    -- 0..1
  disagreement numeric,                  -- 0..100
  corrections_used uuid[] not null default '{}',
  pending_action jsonb,                  -- e.g. {type:'book_meeting', start:'...'}
  model text,
  prompt_meta jsonb not null default '{}'::jsonb,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists drafts_status_idx on drafts(status, kind);

-- ---------- corrections (feedback loop memory) ----------
create table if not exists corrections (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid references drafts(id) on delete set null,
  company_id uuid references companies(id) on delete set null,
  action text not null,                  -- approved | edited | rejected
  produced text not null,                -- what the system wrote
  sent text,                             -- what the human sent instead (null if rejected)
  why text,                              -- reason tags + note
  segment text,
  funding_stage text,
  ladder_rung int,
  situation text not null,               -- text that was embedded
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('english', coalesce(situation,'') || ' ' || coalesce(why,''))) stored,
  created_at timestamptz not null default now()
);
create index if not exists corrections_fts_idx on corrections using gin(fts);
create index if not exists corrections_emb_idx on corrections using hnsw (embedding vector_cosine_ops);

-- Hybrid retrieval: meaning (cosine) + words (ts_rank), filtered by stage, recency-weighted.
create or replace function match_corrections(
  query_embedding vector(768),
  query_text text,
  stage_filter text default null,
  match_count int default 5,
  score_floor float default 0.55
) returns table (
  id uuid, action text, produced text, sent text, why text, segment text,
  funding_stage text, situation text, score float
) language sql stable set search_path = public, extensions as $$
  with scored as (
    select c.*,
      (1 - (c.embedding <=> query_embedding)) as sem,
      ts_rank(c.fts, plainto_tsquery('english', query_text)) as kw,
      exp(-extract(epoch from (now() - c.created_at)) / (86400.0 * 60)) as recency
    from corrections c
    where c.embedding is not null
      and c.action <> 'approved'
      and (stage_filter is null or c.funding_stage is null or c.funding_stage = stage_filter)
  )
  select id, action, produced, sent, why, segment, funding_stage, situation,
    (0.7 * sem + 0.2 * least(kw * 5, 1) + 0.1 * recency) as score
  from scored
  where (0.7 * sem + 0.2 * least(kw * 5, 1) + 0.1 * recency) >= score_floor
  order by score desc
  limit match_count;
$$;

-- ---------- sends ----------
create table if not exists sends (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid references drafts(id) on delete set null,
  company_id uuid references companies(id) on delete cascade,
  contact_id uuid references contacts(id) on delete set null,
  thread_id uuid,
  provider text not null,                -- gmail | resend_test
  to_email text not null,
  intended_email text,                   -- real prospect address (test mode)
  subject text,
  provider_message_id text,
  gmail_thread_id text,
  test_mode boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- conversation threads + agent state ----------
create table if not exists threads (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  contact_id uuid references contacts(id) on delete set null,
  gmail_thread_id text,
  subject text,
  state jsonb not null default '{
    "reply_status":"no_reply","calendar_checked":false,"times_proposed":[],
    "rejected_times":[],"reply_round":0,"meeting_status":"unscheduled",
    "crm_logged":false,"escalated":false,"escalation_reason":null}'::jsonb,
  last_message_at timestamptz,
  needs_attention boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references threads(id) on delete cascade,
  direction text not null,               -- outbound | inbound
  from_email text,
  body text not null,
  gmail_message_id text unique,
  rfc_message_id text,
  classification jsonb,
  processed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists meetings (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid references threads(id) on delete set null,
  company_id uuid references companies(id) on delete cascade,
  start_at timestamptz not null,
  end_at timestamptz not null,
  calendar_event_id text,
  status text not null default 'confirmed',
  created_at timestamptz not null default now()
);

-- ---------- audit log of every tool / API call ----------
create table if not exists tool_calls (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  thread_id uuid references threads(id) on delete cascade,
  tool text not null,                    -- tavily.search | gemini.generate | hunter.domain_search ...
  status text not null,                  -- ok | error | skipped
  attempt int not null default 1,
  input jsonb,
  output jsonb,
  error text,
  cost_units numeric not null default 0, -- credits / tokens
  duration_ms int,
  created_at timestamptz not null default now()
);
create index if not exists tool_calls_created_idx on tool_calls(created_at desc);

create table if not exists suppression_list (
  email_or_domain text primary key,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists crm_pending (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  action text not null,
  payload jsonb not null,
  last_error text,
  attempts int not null default 0,
  created_at timestamptz not null default now()
);

-- RLS on, no policies: only the service role can touch data.
alter table settings enable row level security;
alter table integrations enable row level security;
alter table runs enable row level security;
alter table companies enable row level security;
alter table contacts enable row level security;
alter table drafts enable row level security;
alter table corrections enable row level security;
alter table sends enable row level security;
alter table threads enable row level security;
alter table messages enable row level security;
alter table meetings enable row level security;
alter table tool_calls enable row level security;
alter table suppression_list enable row level security;
alter table crm_pending enable row level security;

-- ---------- 7-day research cache ----------
create table if not exists page_cache (
  url text primary key,
  text text not null,
  fetched_at timestamptz not null default now()
);
alter table page_cache enable row level security;
