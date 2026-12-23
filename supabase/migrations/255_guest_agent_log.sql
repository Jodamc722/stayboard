-- THE GUEST MESSAGE AGENT'S LOG (Jon, 2026-12-23: "build a customer service agent that responds to messages and start
-- piloting it in strict parameters"). One row per guest ask the agent read: whether it would answer or pass it to a
-- person and why, the reply it wrote, the reply the team really sent, how the two compare, and a person's grade.
-- Nothing in this table is ever sent. Written only by Lighthouse with the service key (lib/guest-agent). Additive only.
create table if not exists public.guest_agent_log (
  id              uuid primary key default gen_random_uuid(),
  guest_msg_id    text not null unique,
  conversation_id text not null,
  reservation_id  text,
  listing_id      text,
  unit            text,
  building        text,
  channel         text,
  guest_at        timestamptz not null,
  asked           text not null,
  topics          text[] not null default '{}',
  status          text not null check (status in ('ready', 'person', 'no_reply')),
  reason          text,
  draft           text,
  facts           text,
  check_why       text,
  team_reply      text,
  team_reply_by   text,
  team_reply_at   timestamptz,
  team_outcome    text check (team_outcome in ('match', 'close', 'different', 'grounded', 'skip', 'none')),
  team_why        text,
  grade           text check (grade in ('good', 'fix', 'unsafe')),
  grade_note      text,
  graded_by       text,
  graded_at       timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists guest_agent_log_at_idx on public.guest_agent_log (guest_at desc);
create index if not exists guest_agent_log_open_idx on public.guest_agent_log (guest_at) where draft is not null and team_outcome is null;

alter table public.guest_agent_log enable row level security;
revoke all on public.guest_agent_log from anon, authenticated;

notify pgrst, 'reload schema';
