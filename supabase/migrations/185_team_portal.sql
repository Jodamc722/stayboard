-- TEAM PORTAL (Jon, 2026-12-07): "a robust system / portal. We can upload their documents, see their
-- training, see all their cleans completed, the inspections completed post their clean, all their
-- tasks and KPIs, their schedule, hours worked based on Homebase."
--
-- 1. More about each person on training_people (who they are at work; nothing here is pay).
-- 2. team_documents: files kept on a person. Private bucket `team-docs`; a row is only ever shown to
--    the person themselves when `shared` is true or they uploaded it.
alter table training_people
  add column if not exists title text,
  add column if not exists agency text,
  add column if not exists employment_type text,
  add column if not exists hired_on date,
  add column if not exists birthday text,
  add column if not exists slack_id text,
  add column if not exists homebase_id text,
  add column if not exists notes text,
  add column if not exists details_at timestamptz;

create table if not exists team_documents (
  id uuid primary key default gen_random_uuid(),
  person_key text not null,
  kind text not null default 'other',
  title text not null,
  path text not null,
  mime text,
  size_bytes bigint,
  shared boolean not null default false,
  expires_on date,
  uploaded_by text,
  by_self boolean not null default false,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by text
);
create index if not exists team_documents_person_idx on team_documents (person_key, created_at desc);
alter table team_documents enable row level security;
