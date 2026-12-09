-- API KEY REQUEST LOG (Jon via Security, 2026-12-09: "log what's happening and what he's pulling" for Eric's app key).
-- One row per keyed request, refusals included: which key (never the key itself), when, what it asked for, how it was
-- answered and how many rows went out. Written by Lighthouse API routes with the service key; read only by Jon at
-- /api-keys. Kept one year (daily cron). Additive only.
-- (Numbered 197 like PR 195's cs_reviews: whichever merges second is renamed 198 before it is applied.)
create table if not exists public.api_key_requests (
  id          bigserial primary key,
  key_id      uuid references public.api_keys(id) on delete set null,
  at          timestamptz not null default now(),
  method      text,
  path        text,
  query       text,
  status      int,
  rows        int,
  feature     text,
  ip          text,
  user_agent  text,
  ms          int
);
create index if not exists api_key_requests_key_at_idx on public.api_key_requests (key_id, at desc);
create index if not exists api_key_requests_at_idx on public.api_key_requests (at);

alter table public.api_key_requests enable row level security;
revoke all on public.api_key_requests from anon, authenticated;
revoke all on sequence public.api_key_requests_id_seq from anon, authenticated;
