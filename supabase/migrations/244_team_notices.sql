-- TEAM NOTICES (Jon, 2026-12-17: "a notifications hub where we can push notifications so for example, if we need to
-- retrain on walk-ins, I can push to everybody and it'll send them an email and let them know in their notifications.
-- They need to complete the training.")
--   team_notices         one notice: title + message (English, Spanish optional), lessons that must be done, due date,
--                        who it went to (roles / markets / everyone), who sent it.
--   team_notice_people   one row per person it went to: when it was emailed (or why not) and when they read it.
-- Lessons linked to a notice are re-opened on training_assignments (reason 'notice'); "done" is read from there.
-- Internal only: server-only tables, RLS on, no policies, nothing for anon/authenticated. Safe to run twice.

create table if not exists public.team_notices (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(trim(title)) between 1 and 160),
  body        text not null default '' check (length(body) <= 4000),
  title_es    text check (title_es is null or length(title_es) <= 160),
  body_es     text check (body_es is null or length(body_es) <= 4000),
  item_ids    text[] not null default '{}',
  due_on      date,
  audience    jsonb not null default '{}'::jsonb,
  people      int not null default 0,
  emailed     int not null default 0,
  created_by  text,
  created_at  timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists team_notices_created_idx on public.team_notices (created_at desc);

create table if not exists public.team_notice_people (
  notice_id   uuid not null references public.team_notices(id) on delete cascade,
  person_key  text not null,
  emailed_at  timestamptz,
  email_error text,
  read_at     timestamptz,
  primary key (notice_id, person_key)
);
create index if not exists team_notice_people_person_idx on public.team_notice_people (person_key);

alter table public.team_notices enable row level security;
alter table public.team_notice_people enable row level security;
revoke all on public.team_notices from anon, authenticated;
revoke all on public.team_notice_people from anon, authenticated;
notify pgrst, 'reload schema';
