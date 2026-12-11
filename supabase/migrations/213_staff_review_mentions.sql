-- GUEST REVIEWS THAT NAME A TEAM MEMBER (Jon 12-11 via Reviews: "track this data and account for the team member. We will
-- figure out how to score this and incentivise"). One row per review per person named. Written by the review sync
-- (lib/staff-mentions-data) with the service role; leaders read it through Lighthouse API routes only. Nothing is scored
-- yet. Negative and mixed rows are never shown to the team or posted. SCHEMA ONLY: no names or ids here (public repo).
create table if not exists public.staff_review_mentions (
  id               bigserial primary key,
  review_id        text not null,
  source           text not null default 'guesty' check (source in ('guesty', 'cloudbeds', 'google', 'manual')),
  staff_name       text not null,         -- the person's full name when one person matches, else the first name as written
  staff_table      text,                  -- 'staff' | 'garden_staff' | 'guest_msgs' | 'ambiguous'
  candidates       text[] not null default '{}',  -- every roster name that shares the first name (when more than one)
  slack_user_id    text,
  name_as_written  text,
  in_private       boolean not null default false, -- the name was in the guest's private note, not the public review
  unit             text,
  building         text,
  channel          text,
  stars            numeric,
  sentiment        text check (sentiment in ('positive', 'negative', 'mixed')),
  quote            text,                  -- the sentence about the person, trimmed; never the guest's name
  review_date      date,
  received_at      timestamptz,
  status           text not null default 'new' check (status in ('new', 'verified', 'rejected')),
  verified_by      text,
  verified_at      timestamptz,
  celebrated_at    timestamptz,
  slack_ts         text,
  created_at       timestamptz not null default now(),
  unique (review_id, staff_name)
);
create index if not exists staff_review_mentions_person on public.staff_review_mentions (staff_name, review_date desc);
create index if not exists staff_review_mentions_new on public.staff_review_mentions (created_at desc) where status = 'new';
alter table public.staff_review_mentions enable row level security;
revoke all on public.staff_review_mentions from anon, authenticated;
revoke all on sequence public.staff_review_mentions_id_seq from anon, authenticated;
