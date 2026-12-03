-- 184 — EVE'S PRACTICE LEDGER.
--
-- Jon, 2026-12-03: "We need Eve and agents to self learn through observations and training."
--
-- One row per real case she answered privately and then compared with what the team did
-- (lib/eve/practice.ts). Nobody is shown her attempt; the row is how the score per specialist is
-- kept and how a difference becomes a lesson. `ref` is the case's own id (conversation + the guest
-- message), so the same case is never practised twice.
create table if not exists eve_practice (
  id               uuid primary key default gen_random_uuid(),
  at               timestamptz not null default now(),
  specialist       text not null,
  kind             text not null default 'guest_reply',
  ref              text not null,
  unit             text,
  building         text,
  channel          text,
  topic            text,
  question         text,
  answer           text,
  expected         text,
  expected_by      text,
  expected_at      timestamptz,
  outcome          text not null,          -- match | close | different | skip
  why              text,
  missing          text,                   -- rule | fact | moment | none
  lesson_memory_id uuid,
  rules_used       integer not null default 0,
  unique (kind, ref)
);
create index if not exists eve_practice_specialist_at_idx on eve_practice (specialist, at desc);
create index if not exists eve_practice_at_idx on eve_practice (at desc);
alter table eve_practice enable row level security;

notify pgrst, 'reload schema';
