-- 253_screen_text_es.sql: TYPED TEXT IN SPANISH (Jon, 2026-12-23). What lib/typed-spanish.ts already translated, so a note
-- is paid for once however many people read it. `id` is a fingerprint of the English; the English itself is not kept here.
-- Server only: row security is on with no policy. Safe to run twice.
create table if not exists public.screen_text_es (
  id         text primary key,
  es         text not null,
  created_at timestamptz not null default now()
);
alter table public.screen_text_es enable row level security;
notify pgrst, 'reload schema';
