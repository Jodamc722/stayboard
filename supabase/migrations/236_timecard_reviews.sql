-- DAILY TIME CARD REVIEW (Jon 2026-12-14): one row per person per day, read from Homebase (the clock and payroll record)
-- and the per-cleaner KPI engine, reviewed in Lighthouse (/timecards). Written only by the server (service role): the
-- snapshot fills the facts; a review sets status/reviewed_by/reviewed_at/note. A later snapshot refreshes the facts
-- (a card fixed in Homebase shows the fix) and never touches the review columns. RLS on, no policies.
create table if not exists public.timecard_reviews (
  day date not null,
  person_key text not null,
  name text not null,
  place text not null check (place in ('Broward', 'Miami', 'Unplaced')),
  first_in timestamptz,
  last_out timestamptz,
  open_card boolean not null default false,
  cards int not null default 0,
  hours numeric(6,2) not null default 0,
  scheduled_h numeric(6,2) not null default 0,
  kpi_h numeric(6,2),
  cleans int not null default 0,
  tasks int not null default 0,
  outside_bz boolean not null default false,
  flags jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open', 'approved')),
  reviewed_by text,
  reviewed_at timestamptz,
  note text check (note is null or length(note) <= 500),
  snapshot_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (day, person_key)
);
create index if not exists timecard_reviews_open on public.timecard_reviews (place, day) where status = 'open';
alter table public.timecard_reviews enable row level security;
revoke all on public.timecard_reviews from anon, authenticated;
