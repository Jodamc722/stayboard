-- THE CUSTOMER SERVICE COORDINATOR'S LOG AND THE MANAGER'S FINDINGS (Jon, 2026-12-23), both in practice mode.
-- cs_desk_log: one row per moment the coordinator looked at a guest issue: the move it would have made, the words, and
-- what the team really did next. cs_desk_findings: one row per step of the process that was not followed, open until it is.
-- Nothing here is posted, assigned or closed. Written only by Lighthouse with the service key (lib/cs-desk). Additive only.
create table if not exists public.cs_desk_log (
  id          uuid primary key default gen_random_uuid(),
  case_key    text not null,
  moment      text not null,
  unit        text,
  about       text not null,
  link        text,
  thread      jsonb not null default '[]',
  act         text not null check (act in ('wait', 'reply', 'ask', 'assign', 'permission', 'follow_up', 'tell_guest', 'close', 'hand_over')),
  to_name     text,
  words_en    text,
  words_es    text,
  why         text,
  held        text,
  slack_channel text,
  slack_thread  text,
  outcome     text check (outcome in ('needed', 'needless', 'right', 'wrong')),
  outcome_why text,
  grade       text check (grade in ('good', 'fix', 'unsafe')),
  graded_by   text,
  graded_at   timestamptz,
  created_at  timestamptz not null default now(),
  unique (case_key, moment)
);
create index if not exists cs_desk_log_at_idx on public.cs_desk_log (created_at desc);

create table if not exists public.cs_desk_findings (
  key         text primary key,
  check_key   text not null,
  unit        text,
  what        text not null,
  link        text,
  since       timestamptz not null,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  cleared_at  timestamptz
);
create index if not exists cs_desk_findings_open_idx on public.cs_desk_findings (check_key) where cleared_at is null;

alter table public.cs_desk_log enable row level security;
alter table public.cs_desk_findings enable row level security;
revoke all on public.cs_desk_log from anon, authenticated;
revoke all on public.cs_desk_findings from anon, authenticated;

notify pgrst, 'reload schema';
