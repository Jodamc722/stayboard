-- LIVE HOUSEKEEPING KPI: what was said, so nothing is said twice in a day unless it got worse (Jon, 2026-12-11).
-- Written by /api/cron/hk-kpi through the service role; no one reads it from the browser. Units, triggers and
-- numbers only, never a person's name. lib/hk-kpi trims rows older than 30 days on each run.
create table if not exists public.hk_kpi_alerts_log (
  id       bigserial primary key,
  day      date not null,
  market   text not null,
  task_id  text not null,          -- a Breezeway task id, or 'team:<slot>' / 'unassigned:<ids>'
  trigger  text not null,          -- long | turn | team | unassigned
  level    int  not null default 1,
  sent_at  timestamptz not null default now(),
  mode     text not null,          -- calibration | live
  payload  jsonb not null default '{}'::jsonb
);
create index if not exists hk_kpi_alerts_log_day_market on public.hk_kpi_alerts_log (day, market);
alter table public.hk_kpi_alerts_log enable row level security;
revoke all on public.hk_kpi_alerts_log from anon, authenticated;
