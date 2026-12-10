-- REVIEW REPLY DRAFTS, FOR REAL THIS TIME, PLUS AUTO-POST (Jon via Hospitality, 2026-12-10).
--
-- 179_review_drafts.sql was never applied in production, so lib/review-autodraft has stopped on
-- "relation does not exist" since 2026-11-18 and no review has been drafted on arrival. This creates the
-- table if it is missing (same shape as 179) and adds what auto-posting needs:
--   source         'auto' = drafted on arrival; 'autopost' = posted on its own by lib/review-autopost
--   posted_at      when auto-post sent it
--   held_reason    why auto-post left it for Jon (failed a check, 2 stars or below, Guesty refused)
--   held_noted_at  when Jon was told in Slack (once per draft)
-- 198 is cs_reviews (PR 195).
create table if not exists public.review_drafts (
  review_id  text primary key,
  draft      text not null,
  source     text not null default 'auto',
  created_at timestamptz not null default now()
);
alter table public.review_drafts add column if not exists posted_at timestamptz;
alter table public.review_drafts add column if not exists held_reason text;
alter table public.review_drafts add column if not exists held_noted_at timestamptz;
create index if not exists review_drafts_autopost_idx on public.review_drafts (source, posted_at);
alter table public.review_drafts enable row level security;
revoke all on public.review_drafts from anon, authenticated;
