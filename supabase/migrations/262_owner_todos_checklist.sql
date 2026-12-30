-- THE LAUNCH CHECKLIST ON THE ONBOARDING TO-DOS (Bernadette via Jon, 2026-12-30: "Guest portal sent / Automations / Check-in
-- instruction / Parking / Trash / Building House rules / Listed to OTA"). Seven fixed items per owner in onboarding, kept as
-- owner_todos rows that carry the item's key. One row per owner and item: a row someone deleted is not made again.
alter table public.owner_todos add column if not exists checklist_key text
  check (checklist_key is null or checklist_key in ('guest_portal','automations','checkin','parking','trash','house_rules','ota'));
-- A person who ticks or unticks a row has the last word: the Guesty check never changes its status again.
alter table public.owner_todos add column if not exists status_by_hand boolean not null default false;
create unique index if not exists owner_todos_checklist_uniq on public.owner_todos (oo_code, checklist_key);
notify pgrst, 'reload schema';
