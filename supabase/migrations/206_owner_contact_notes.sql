-- OWNER CONTACTS: the team's note on a Guesty owner (Jon, 2026-12-11). One row per owner, Lighthouse only.
-- Written by /api/owners/contacts/note through the service role; no one reads it from the browser.
create table if not exists public.owner_contact_notes (
  owner_id   text primary key,
  note       text not null default '',
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.owner_contact_notes enable row level security;
revoke all on public.owner_contact_notes from anon, authenticated;
