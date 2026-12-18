-- BUILDING LICENSES, THE LICENSES PAGE (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in
-- Lighthouse that's easily accessible."). After the DBPR review found most multi-family licenses expired, /licenses lists
-- every license with its status, units, inspection, violations, what is due next, documents and who is responsible.
-- ADDITIVE ONLY: new nullable columns (or columns with a default) on building_licenses (migration 203), and one partial
-- unique index so the seed file (scripts/seed/2026-12-16-dbpr-licenses.sql) can upsert by license number.
-- 242 = owner_notes_raw (main); 241 is taken twice by open PRs #401 and #407.
alter table public.building_licenses
  add column if not exists address              text,          -- the address on the license (DBPR's, not Guesty's)
  add column if not exists market               text,          -- Miami / Broward / North; blank = from the building (lib/segments)
  add column if not exists licensed_units       text,          -- the unit list on the license, e.g. '1,2,3,4,5,6,8,9' (optional)
  add column if not exists count_by             text not null default 'building',  -- which Guesty listings this license covers:
                                                                 --   building = active listings of the building
                                                                 --   address  = those whose address contains scope_address
                                                                 --   guesty_number = active listings showing this license number in Guesty
  add column if not exists scope_address        text,          -- e.g. '3204' for one of Pelican's two buildings
  add column if not exists last_inspection_type text,          -- routine / complaint / opening / follow-up
  add column if not exists open_violations      text,          -- what DBPR cited and is still open
  add column if not exists correction_due       date,          -- the correction deadline on the report
  add column if not exists followup_inspection_on date,        -- the follow-up inspection, on or after
  add column if not exists balcony_cert_due     date,          -- the balcony re-certification (every 3 years, 3+ stories)
  add column if not exists license_doc_url      text,          -- the license certificate (https link)
  add column if not exists inspection_report_url text,         -- the newest inspection report (https link)
  add column if not exists dbpr_url             text,          -- the license's own page on myfloridalicense.com, once found
  add column if not exists responsible_name     text,          -- who owns the renewal
  add column if not exists responsible_email    text,
  add column if not exists status_as_of         date,          -- the date of the newest document the status comes from
  add column if not exists status_source        text,          -- e.g. 'from documents, not verified on DBPR'
  add column if not exists verified_on          date,          -- the day someone checked it on DBPR
  add column if not exists force_unverified     boolean not null default false,  -- show Unverified whatever the dates say
  add column if not exists reminders_on         boolean not null default true,   -- renewal reminders for this row (seeded rows: off)
  add column if not exists nagged_at            timestamptz;   -- the last weekly "still expired" reminder

do $$ begin
  alter table public.building_licenses add constraint building_licenses_count_by check (count_by in ('building', 'address', 'guesty_number'));
exception when duplicate_object then null; end $$;

-- One active row per license number (the seed upserts on it). Only Eden's row exists today, so this cannot collide.
create unique index if not exists building_licenses_number_active
  on public.building_licenses (upper(license_number)) where active and license_number is not null;
