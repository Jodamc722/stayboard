-- MORNING GAME PLAN INPUTS (Jon, 2026-12-10: replace the Field Run body with the Game Plan; Team Briefs agent "works
-- with other agents"). The agents' own sections for each market's morning email: Team Briefs (Bree) writes them about
-- 6:15 AM ET with the service key, from Guests, Customer Service, Properties and Onboarding. lib/briefs/field-run.ts
-- reads the rows for (market, today). Optional: with no rows the Game Plan is built from Breezeway and Guesty alone.
-- section: decide (before the 8:00 huddle), run (a note on one person's run), guests (in house with a problem),
-- week (this week). items = [{ text, unit?, person?, label?, when? }]. 204 = field_run_recaps (PR 238).
create table if not exists public.field_run_inputs (
  market      text not null check (market in ('Miami', 'Broward')),
  day         date not null,
  section     text not null check (section in ('decide', 'run', 'guests', 'week')),
  agent       text not null,
  items       jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  unique (market, day, section, agent)
);
alter table public.field_run_inputs enable row level security;
-- no policies: only the service role reads or writes it
revoke all on public.field_run_inputs from anon, authenticated;
