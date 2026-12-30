-- Housekeeping time alerts (lib/hk-time-alerts.ts): one row per alert sent AND per alert held, with the reason and the
-- inputs (clock-in, last activity, clean, minutes), so Hazel can audit. A send claims (day, key) before it is queued, so
-- a repeated cron run can't send twice. Names live in `key` and `inputs` only; no task text, pay or phone numbers.
-- Service role only: RLS on, no policies, no grants. 30 days kept (the pass deletes older rows).
create table if not exists public.hk_time_alerts_log (
  id bigserial primary key,
  day date not null,
  key text not null,
  rule text not null check (rule in ('not_started', 'hours')),
  manager text check (manager in ('miami', 'broward')),
  mode text not null,
  sent boolean not null default false,
  reason text,
  inputs jsonb,
  created_at timestamptz not null default now(),
  unique (day, key)
);
alter table public.hk_time_alerts_log enable row level security;
revoke all on public.hk_time_alerts_log from anon, authenticated;
create index if not exists hk_time_alerts_log_day on public.hk_time_alerts_log (day);
