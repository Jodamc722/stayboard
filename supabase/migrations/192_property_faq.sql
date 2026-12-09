-- PROPERTY FAQ (Jon, 2026-12-09: "FAQ should have wifi, past 5 door codes, programing codes if applicable.
-- Property details, address, parking details, any quirks about the property like turn this for hot water.
-- Should have last inspection date, and if anything is missing it should create an inspection with those
-- questions for team to answer … and when they do you pull it into faq … should live in Lighthouse in FAQ,
-- also should be accessible to all agents." · "Door codes can be seen by agents but are only permitted to be
-- shared with particular users only"). Spec: Paige (Properties agent), 2026-12-09.
--
-- EVERY TABLE HERE IS SERVICE-KEY ONLY: RLS on with no policy and nothing granted to anon/authenticated.
-- Lighthouse reads them through /api/faq/facts (signed in, by feature level); the agent team reads them
-- through the Supabase connector. Codes and Wi-Fi passwords sit in unit_secrets and unit_code_history,
-- apart from the plain facts, so a person in Lighthouse only ever sees one through the vault PIN, and an
-- agent may hand one to a person only if that person is on code_share_allowlist (logged in code_share_log).

-- 1. One row per building: what is true of the whole building.
create table if not exists public.property_faq (
  building      text primary key,                -- guesty_listings.building
  address       text,
  market        text,
  cleaner       text,                            -- in house / vendor / mixed
  parking       text,
  access_type   text,                            -- smart lock / Salto / lockbox / front desk / mixed
  quirks        text,                            -- people write these; the builder never overwrites them
  contacts      text,
  owners        text,
  units         int,
  sources       jsonb not null default '{}',
  updated_at    timestamptz not null default now(),
  updated_by    text
);

-- 2. One row per listing: the plain facts, no secrets.
create table if not exists public.unit_faq (
  listing_id         text primary key,
  building           text,
  unit               text,
  nickname           text,
  bedrooms           numeric,
  bathrooms          numeric,
  max_guests         int,
  address            text,
  parking            text,
  check_in_steps     text,                       -- codes stripped
  house_manual       text,                       -- codes stripped
  quirks             jsonb not null default '[]',-- [{ text, source, at }]
  wifi_name          text,
  has_wifi_password  boolean not null default false,
  has_door_code      boolean not null default false,
  has_program_code   boolean not null default false,
  last_inspection_at date,
  last_inspection_source text,
  last_ac_filter_at  date,
  open_questions     jsonb not null default '[]',-- [{ key, question }]
  sources            jsonb not null default '{}',-- field → 'guesty' | 'guesty:custom' | 'breezeway:<task>' | 'person:<email>'
  updated_at         timestamptz not null default now()
);
create index if not exists unit_faq_building_idx on public.unit_faq (building);

-- 3. The secrets, readable by the agent team (Jon, 2026-12-09) and by nobody in Lighthouse without the vault PIN.
create table if not exists public.unit_secrets (
  listing_id    text not null,
  kind          text not null check (kind in ('wifi_password', 'door_code', 'program_code', 'building_code', 'backup_code')),
  value         text not null,
  source        text,
  first_seen_at timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (listing_id, kind)
);

-- 4. Door and program codes as they change, so the page can show the last five. Starts recording now:
--    nothing before this table existed can be recovered (Guesty keeps only the current value, plus "Old code").
create table if not exists public.unit_code_history (
  id            uuid primary key default gen_random_uuid(),
  listing_id    text not null,
  kind          text not null check (kind in ('door_code', 'program_code', 'building_code', 'backup_code')),
  value         text not null,
  source        text,
  first_seen_at timestamptz not null default now(),
  replaced_at   timestamptz
);
create index if not exists unit_code_history_idx on public.unit_code_history (listing_id, kind, first_seen_at desc);

-- 5. Who an agent (Eve included) may give a code to. Jon manages it on /faq → Code sharing.
create table if not exists public.code_share_allowlist (
  id          uuid primary key default gen_random_uuid(),
  name        text,
  email       text,
  phone       text,
  slack_id    text,
  access_role text,                       -- a whole Lighthouse role (app_users.access_role), e.g. 'cs'
  scope       text not null default 'all' check (scope in ('all', 'building')),
  building    text,
  note        text,
  granted_by  text,
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  revoked_by  text
);
create index if not exists code_share_allowlist_email_idx on public.code_share_allowlist (lower(email)) where revoked_at is null;

-- 6. Every time an agent gave a code, or refused to.
create table if not exists public.code_share_log (
  id          uuid primary key default gen_random_uuid(),
  at          timestamptz not null default now(),
  agent       text not null,             -- eve | builder | guests | … | lighthouse
  asker       text,                      -- email, phone or Slack id
  asker_name  text,
  listing_id  text,
  unit        text,
  kind        text,
  channel     text,                      -- slack:<channel> | dm | lighthouse | phone | …
  allowed     boolean not null,
  reason      text
);
create index if not exists code_share_log_at_idx on public.code_share_log (at desc);

-- 7. "Unit facts check" inspections: what was asked, and whether the answers came back.
create table if not exists public.unit_facts_checks (
  id          uuid primary key default gen_random_uuid(),
  listing_id  text not null,
  task_id     text,
  questions   jsonb not null default '[]',
  status      text not null default 'open' check (status in ('open', 'answered', 'cancelled')),
  created_by  text,
  created_at  timestamptz not null default now(),
  synced_at   timestamptz,
  answers     jsonb                       -- plain answers only; secrets go to unit_secrets
);
create index if not exists unit_facts_checks_open_idx on public.unit_facts_checks (status, created_at);

do $$
declare t text;
begin
  foreach t in array array['property_faq', 'unit_faq', 'unit_secrets', 'unit_code_history', 'code_share_allowlist', 'code_share_log', 'unit_facts_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Seed (Jon, 2026-12-09: "Me, CCS, Karla, Bernadette, Eric, Ryan"). CCS is a role, so it follows people
-- as they join or leave Customer Service. Ryan Cassidy is not a Lighthouse user: matched by email and Slack id.
insert into public.code_share_allowlist (name, email, scope, granted_by, note)
select v.name, v.email, 'all', 'jon@stay-hospitality.com', 'Jon, 2026-12-09'
from (values ('Jon', 'jon@stay-hospitality.com'), ('Karla', 'karla@stay-hospitality.com'),
             ('Bernadette', 'bernadette@stay-hospitality.com'), ('Eric', 'eric@stay-hospitality.com')) as v(name, email)
where not exists (select 1 from public.code_share_allowlist a where lower(a.email) = v.email and a.revoked_at is null);
insert into public.code_share_allowlist (name, access_role, scope, granted_by, note)
select 'Customer Service (CCS)', 'cs', 'all', 'jon@stay-hospitality.com', 'Jon, 2026-12-09: the whole CCS role'
where not exists (select 1 from public.code_share_allowlist a where a.access_role = 'cs' and a.revoked_at is null);
insert into public.code_share_allowlist (name, email, slack_id, scope, granted_by, note)
select 'Ryan Cassidy', 'ryan@stay-hospitality.com', 'U0A1VPVFJ23', 'all', 'jon@stay-hospitality.com', 'Jon, 2026-12-09'
where not exists (select 1 from public.code_share_allowlist a where lower(a.email) = 'ryan@stay-hospitality.com' and a.revoked_at is null);

notify pgrst, 'reload schema';
