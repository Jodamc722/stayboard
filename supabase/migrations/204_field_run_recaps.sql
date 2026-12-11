-- YESTERDAY'S RECAP IN THE FIELD RUN (Jon, 2026-12-10: the supervisor recap "should be added to the brief email for the
-- market"). One row per market per recapped day, written nightly (about 9:30 PM ET) by the Supervisor Recap agent's
-- scheduled task with the service key; read by lib/briefs/field-run.ts when the 7 AM Field Run is built.
-- Each list is an array of { text, unit?, bw_task_id?, source? }. 203 = building_licenses (PR 231).
create table if not exists public.field_run_recaps (
  market      text not null check (market in ('Miami', 'Broward')),
  day         date not null,
  followups   jsonb not null default '[]'::jsonb,
  done        jsonb not null default '[]'::jsonb,
  coming      jsonb not null default '[]'::jsonb,
  note        text,
  created_at  timestamptz not null default now(),
  created_by  text,
  unique (market, day)
);
alter table public.field_run_recaps enable row level security;
-- no policies: only the service role reads or writes it
revoke all on public.field_run_recaps from anon, authenticated;
