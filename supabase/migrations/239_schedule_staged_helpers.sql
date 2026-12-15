-- Scheduler: more than one person on a clean (Jon 2026-12-15: "we need to be able to assign more than one person in
-- scheduler from lighthouse"). A staged pick keeps its main cleaner in cleaner_id/cleaner_name; the helpers ride here,
-- up to two (Breezeway takes 3 assignees from us). Empty arrays = one person, as before.
alter table public.schedule_staged add column if not exists helper_ids bigint[] not null default '{}';
alter table public.schedule_staged add column if not exists helper_names text[] not null default '{}';
