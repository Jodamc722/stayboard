-- BUILDING LICENSES (Jon via Properties, 2026-12-10: save license info per building). One row per license a
-- building holds (state lodging license, city BTR, county tax registration …). Shown on the Property FAQ for
-- that building; a renewal reminder lands on the agent desk (Properties lane) 60 days before expiry
-- (remind_days). Service key only, like the rest of the FAQ (migration 192). 202 = ops_board (PR 226).
create table if not exists public.building_licenses (
  id                 uuid primary key default gen_random_uuid(),
  building           text not null,            -- guesty_listings.building / property_faq.building
  license_type       text not null,            -- e.g. 'Motel', 'Vacation rental - dwelling', 'BTR'
  issuer             text,                     -- e.g. 'FL DBPR Hotels & Restaurants'
  license_number     text,
  licensee           text,
  units_covered      int,
  issued_on          date,
  expires_on         date,
  last_inspection_on date,
  last_inspection_result text,
  source_link        text,
  notes              text,
  remind_days        int not null default 60,
  reminded_at        timestamptz,              -- when the renewal reminder went to the desk (once per expiry)
  reminded_for       date,                     -- the expires_on that reminder was for
  active             boolean not null default true,
  updated_by         text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists building_licenses_building on public.building_licenses (building);
alter table public.building_licenses enable row level security;
revoke all on public.building_licenses from anon, authenticated;
