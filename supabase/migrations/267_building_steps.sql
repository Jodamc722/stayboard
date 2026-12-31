-- ONBOARDING STEPS PER BUILDING (Jon, 2026-12-31: "if we add a new unit, it should know what type of licensing, what we need to
-- email them, what kind of insurance is required, the COIs … create a step-by-step process for onboarding of new units at that
-- property"). The steps are the building's own rules (266) in order; this adds what each step needs, how to reach the building,
-- and which home a license or insurance certificate is for. Adds only: nothing that exists changes. Safe to run twice.
alter table public.building_rules add column if not exists send_to text;     -- who it goes to, by role ("the management office"), never an address
alter table public.building_rules add column if not exists attach text;      -- papers to send, separated by ;
alter table public.building_rules add column if not exists lead_days integer check (lead_days is null or lead_days between 0 and 365); -- days before the live date

-- One row per building: its city (city rules are building_rules rows under "<City> (city)" or "<Name> County (county)"), and who we email there.
create table if not exists public.building_profiles (
  building      text primary key,
  city          text,
  own_licenses  boolean not null default false,  -- its own license rules already cover the city's, so the city's are not added
  email_to      text,
  email_cc      text,
  greeting      text,
  subject       text,                            -- {home} is filled in
  updated_by    text,
  updated_at    timestamptz not null default now()
);
alter table public.building_profiles enable row level security;
revoke all on public.building_profiles from anon, authenticated;

-- An insurance certificate or a license can be for one home ("Gale 2008"); empty = the whole building.
alter table public.building_licenses add column if not exists home text;

-- The step a to-do came from: '<home on the record>:<rule id>'. Once per home.
alter table public.owner_todos add column if not exists building_step text;
create unique index if not exists owner_todos_building_step_uniq on public.owner_todos (oo_code, building_step) where deleted_at is null and building_step is not null;
notify pgrst, 'reload schema';
