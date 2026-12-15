-- TIME CARD REVIEW, ROUND 2 (Jon 2026-12-15): edit-from-page visibility, Homebase's own approved flag, schedule-from-punch,
-- and same-day alerts stamped on the person's row. Server only (service role); RLS on, no policies, as 236.
alter table public.timecard_reviews
  add column if not exists sched_from_punch boolean not null default false,  -- Homebase's "shift" is the punch itself
  add column if not exists hb_approved boolean not null default false,       -- every card that day approved in Homebase
  add column if not exists hb_user_id text,                                  -- Homebase employee id, for the per-person link
  add column if not exists was jsonb,                                        -- what the page first showed, once Homebase differs
  add column if not exists edited_at timestamptz;                            -- last time a re-read found a change

-- One row per person per day per kind (early clock-in, running long), written by the KPI check-in pass (lib/hk-kpi).
create table if not exists public.timecard_alerts (
  day date not null,
  person_key text not null,
  kind text not null check (kind in ('early_in', 'shift_long')),
  at timestamptz not null default now(),
  line text not null check (length(line) <= 300),
  primary key (day, person_key, kind)
);
alter table public.timecard_alerts enable row level security;
revoke all on public.timecard_alerts from anon, authenticated;
