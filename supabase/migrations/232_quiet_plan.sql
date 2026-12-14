-- JON'S QUIET PLAN (Jon 2026-12-14, noise audit: "Approve all 6 changes"). Rules: lib/jon-digest-rules.ts.
-- jon_dm_digest: KPI and inactivity lines held for Jon's 1 PM and 5 PM Slack digest (one row per line; sent_at set
--   when the digest goes). Units, triggers and first names only, as the old DMs carried; no codes, no money.
-- jon_mail_bundle: emails held for Jon's one morning and one evening email (the built html of each part; sent_at set
--   when the bundle goes). Kept 14 days.
-- agent_ops 'slack_post': an agent's channel post or thread reply, sent from the Eve bot instead of Jon's account.
-- RLS on with no policies: only the service role reads or writes.
create table if not exists public.jon_dm_digest (
  id bigserial primary key,
  day date not null,
  slot int not null,
  source text not null,
  key text not null,
  rank int not null default 5,
  line text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists jon_dm_digest_open on public.jon_dm_digest (day, slot) where sent_at is null;
alter table public.jon_dm_digest enable row level security;
revoke all on public.jon_dm_digest from anon, authenticated;

create table if not exists public.jon_mail_bundle (
  id bigserial primary key,
  day date not null,
  slot text not null check (slot in ('morning', 'evening')),
  source text not null,
  subject text not null,
  html text not null,
  sig text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists jon_mail_bundle_open on public.jon_mail_bundle (day, slot) where sent_at is null;
create index if not exists jon_mail_bundle_src on public.jon_mail_bundle (source, day desc);
alter table public.jon_mail_bundle enable row level security;
revoke all on public.jon_mail_bundle from anon, authenticated;

alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing', 'guesty_listing_update', 'guesty_listing_photos_reorder', 'training_sync', 'guesty_block_nights', 'bz_task_close', 'onboard_record_create', 'slack_post'));
