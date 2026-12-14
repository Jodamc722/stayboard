-- AGENT TRAINING IN LIGHTHOUSE (Jon 2026-12-14: the trainer "should take over the way that we do that completely
-- ... I'd rather it live in lighthouse"). Six tables (plus a history table) Tess (the trainer agent) fills through the agent-ops op
-- 'training_sync' (service role); Lighthouse reads them on /learning > Agents behind the learning gate.
-- No client policies: RLS on with none, so only the service role reads or writes. No deletes from the op.
create table if not exists public.agent_playbooks (
  agent text primary key, name text not null, job text not null default '', thread_id text, body_md text not null default '',
  updated_at timestamptz not null default now(), updated_by text
);
create table if not exists public.agent_test_results (
  id bigserial primary key, week date not null, agent text not null, q_no int not null, question text not null,
  grade text not null check (grade in ('pass', 'partial', 'miss')), note text not null default '', graded_at timestamptz not null default now(),
  unique (week, agent, q_no)
);
create table if not exists public.agent_misses (
  key text primary key, agent text not null, at date not null, what text not null, instead text not null default '',
  source text not null default 'test' check (source in ('test', 'jon', 'peer', 'self')), resolved_at date, updated_at timestamptz not null default now()
);
create table if not exists public.agent_rules (
  key text primary key, at date not null, rule text not null, test_no int, source_text text not null default '', active boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists public.trainer_log (
  day date primary key, line text not null, numbers jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now()
);
create table if not exists public.trainer_reports (
  week date primary key, summary text not null, body_md text not null default '', updated_at timestamptz not null default now()
);
-- The old playbook or rule, copied before training_sync replaces it (Vic 2026-12-14), so a change can be undone.
create table if not exists public.agent_training_history (
  id bigserial primary key, tbl text not null check (tbl in ('agent_playbooks', 'agent_rules')), key text not null,
  prev jsonb not null, changed_at timestamptz not null default now(), changed_by text
);
create index if not exists agent_training_history_key on public.agent_training_history (tbl, key, changed_at desc);
create index if not exists agent_test_results_agent_week on public.agent_test_results (agent, week desc);
create index if not exists agent_misses_agent_at on public.agent_misses (agent, at desc);
alter table public.agent_playbooks enable row level security;
alter table public.agent_test_results enable row level security;
alter table public.agent_misses enable row level security;
alter table public.agent_rules enable row level security;
alter table public.trainer_log enable row level security;
alter table public.trainer_reports enable row level security;
alter table public.agent_training_history enable row level security;

alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing', 'guesty_listing_update', 'guesty_listing_photos_reorder', 'training_sync'));
