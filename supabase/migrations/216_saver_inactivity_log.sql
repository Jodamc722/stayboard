-- Board inactivity flags (screensaver v2 PR B2): one row per flag episode that was sent, so each person gets at most
-- one DM per episode (lib/saver-inactivity.ts). Service role only: RLS on, no policies.
create table if not exists public.saver_inactivity_log (
  id bigserial primary key,
  day date not null,
  flag_key text not null,
  kind text not null check (kind in ('idle', 'long')),
  market text,
  recipients int not null default 0,
  line text,
  sent_at timestamptz not null default now(),
  unique (day, flag_key)
);
alter table public.saver_inactivity_log enable row level security;
create index if not exists saver_inactivity_log_day on public.saver_inactivity_log (day);
