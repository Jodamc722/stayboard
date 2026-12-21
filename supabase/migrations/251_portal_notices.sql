-- 251_portal_notices.sql — BUILDINGS THAT TAKE ARRIVALS ON THEIR OWN PORTAL (Jon, 2026-12-21, Icon Brickell Tower 3:
-- "add that to the Front Desk notices instead of a notice. It's something that they have to complete in the link").
--
-- The row, the desk and "done" (sent_at / sent_by) are the ones every notice already uses. Three things are new:
--   guest_names        every guest to register, one per line. Guesty only gives the lead guest.
--   portal_registered  what was typed into the portal and by whom, frozen when it was marked done.
--   portal_change      why a registered row is back on the list: dates changed, cancelled, moved away.
-- See lib/portal-rules.ts. Adds columns only; safe to run twice.

alter table public.reservation_notices add column if not exists guest_names       text;
alter table public.reservation_notices add column if not exists portal_registered jsonb;
alter table public.reservation_notices add column if not exists portal_change     jsonb;

comment on column public.reservation_notices.portal_registered is
  'What the building''s portal was told, frozen at mark-done. Compared with the booking to spot a change.';

notify pgrst, 'reload schema';
