-- GARDEN NAME ALIASES (Hazel 2026-12-11, via Adam): Cloudbeds spells some housekeepers differently from Homebase.
-- One row per Cloudbeds spelling, keyed on the person's Homebase employee id. Minutes per room matches by these,
-- never by spelling guesses. Service role only (read by the MPOR loader and the Homebase sync).
create table if not exists public.garden_name_aliases (
  id uuid primary key default gen_random_uuid(),
  homebase_id text not null,
  alias text not null,
  note text,
  created_at timestamptz not null default now(),
  unique (alias)
);
alter table public.garden_name_aliases enable row level security;
revoke all on public.garden_name_aliases from anon, authenticated;

-- Rows are added at apply time with service-role SQL (never committed: the repo is public; Vic 12-11).
