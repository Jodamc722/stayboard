-- ONBOARDING TO-DOS (Jon, 2026-12-16): a note can start as rough words or a dictation that AI rewrites into a clean note.
-- The clean note is the body; the person's own words are kept beside it in `raw`, so nothing they said is lost.
alter table public.owner_notes add column if not exists raw text check (raw is null or length(raw) <= 20000);
notify pgrst, 'reload schema';
