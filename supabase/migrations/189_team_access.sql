-- UNIT + BUILDING ACCESS PER TEAM MEMBER (Jon, 2026-12-09: "a place to track their access to units").
--
-- One row per thing handed to a person: a key, a fob, a garage remote, a building app login, a lockbox, a
-- Breezeway/smart-lock user. What they HAVE, never the secret itself: no door codes, no passwords live here.
-- returned_on closes the row (offboarding, lost and replaced); the row is kept so the history stays.
create table if not exists team_access (
  id uuid primary key default gen_random_uuid(),
  person_key text not null,
  kind text not null,            -- key | fob | garage | lockbox | app | smartlock | other
  place text not null,           -- the building or unit it opens
  label text,                    -- "Key #14", "Fob 2231", "ButterflyMX login"
  given_on date not null default current_date,
  given_by text,
  returned_on date,
  returned_by text,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists idx_team_access_person on team_access(person_key);
create index if not exists idx_team_access_open on team_access(place) where returned_on is null;
alter table team_access disable row level security;
