-- THE LEARNING LEDGER (Learning system PR 1, Jon approved 2026-12-10). One row each time a person approves,
-- edits, rejects or overrides what an agent proposed, or an outcome is known. Written by lib/learning/log.ts
-- (service role only). Rows older than 365 days are trimmed nightly (app/api/cron/eve-audit).
-- 198 = cs_reviews (PR 195), 199 = review_drafts (PR 201).
create table if not exists public.learning_events (
  id          uuid primary key default gen_random_uuid(),
  at          timestamptz not null default now(),
  agent       text not null,
  feature     text not null,
  ref         text,
  proposed    text,
  action      text not null check (action in ('approved','edited','rejected','overridden','outcome','error')),
  final       text,
  diff_ratio  numeric,
  score       numeric,
  outcome     text,
  outcome_at  timestamptz,
  by          text,
  scope       text,
  meta        jsonb
);
create index if not exists learning_events_agent_at on public.learning_events (agent, at desc);
create index if not exists learning_events_feature_at on public.learning_events (feature, at desc);
create index if not exists learning_events_ref on public.learning_events (ref);
create index if not exists learning_events_at on public.learning_events (at);
alter table public.learning_events enable row level security;
revoke all on public.learning_events from anon, authenticated;
