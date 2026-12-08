-- 187: the team scorecard history (Jon, 2026-12-08: "a robust scorecard and history for each team member.
-- This needs to sync with their stats, be correct and ensure we are on top of this").
--
--   team_scorecards        one row per person per month: their numbers for that month (lib/team-scorecard),
--                          recomputed every night for the last three months, kept as history after that
--   team_scorecard_months  one row per month: the data check (cleans found vs credited, every name that
--                          could not be matched to a person, which sources answered) and when it was computed
create table if not exists team_scorecards (
  month text not null,
  person_key text not null,
  name text not null,
  score numeric,
  data jsonb not null,
  computed_at timestamptz not null default now(),
  primary key (month, person_key)
);
create index if not exists team_scorecards_person on team_scorecards (person_key, month);
create table if not exists team_scorecard_months (
  month text primary key,
  check_data jsonb not null,
  people int not null default 0,
  computed_at timestamptz not null default now()
);
alter table team_scorecards enable row level security;
alter table team_scorecard_months enable row level security;
