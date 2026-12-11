-- BOARDS: MY BOARD AND SHARED BOARDS (Jon, 2026-12-11: "take this and build into Lighthouse and allow users to set
-- up and use the board… everyone should have their own board, but we should have a shared one too that we can share
-- in a shared section… create and revamp the project board to this one").
--
-- The board comes from the chief-of-staff kit (gfitkids-ux/chief-of-staff-kit): lanes by priority (Unassigned, High,
-- Medium, Low, Up in the air, From Claude), areas a person names, subtasks, links, the email behind a card and a short
-- Claude line on where it stands. Unfinished cards roll to today.
--
-- Two tables, kept apart from board_items on purpose: Tasks & Projects (board_items) feeds the briefs, GM home, the
-- offline-listing sync and the morning reminders, and none of those may ever read a private card. Tasks & Projects
-- shows in the new board view as the first shared board, from its own table, unchanged.
--
--   boards       one row per board. kind 'personal' (one per person, private to its owner) or 'shared' (its owner and
--                the members named on it).
--   board_cards  one row per card. A card from email carries the Gmail thread id, unique per board, so the hourly run
--                never makes it twice.
--
-- Browsers never read or write these tables: the API (lib/boards) checks who may see a board on every call.
-- Safe to run twice.

create table if not exists public.boards (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null default 'personal' check (kind in ('personal', 'shared')),
  name         text not null default 'To Do',
  owner_email  text not null,
  members      text[] not null default '{}',             -- shared boards: Lighthouse emails besides the owner
  areas        jsonb not null default '[]'::jsonb,       -- [{ id, name, color }]
  settings     jsonb not null default '{}'::jsonb,       -- { setupDone, rollover, gmail, gmailStatus, lastSweepAt, ... }
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists boards_one_personal on public.boards (owner_email) where kind = 'personal';
create index if not exists boards_members_idx on public.boards using gin (members);

create table if not exists public.board_cards (
  id           uuid primary key default gen_random_uuid(),
  board_id     uuid not null references public.boards(id) on delete cascade,
  title        text not null,
  notes        text,                                     -- the person's own notes; the hourly run never writes here
  bucket       text not null default 'inbox' check (bucket in ('inbox', 'high', 'med', 'low', 'air', 'claude')),
  area         text,
  due_on       date,
  due0         date,                                     -- the first due date, before any roll-over
  done         boolean not null default false,
  done_at      timestamptz,
  done_by      text,
  assignees    text[] not null default '{}',             -- shared boards only
  links        jsonb not null default '[]'::jsonb,       -- [{ id, label, url }]
  subs         jsonb not null default '[]'::jsonb,       -- [{ id, title, done, due }]
  summary      text,                                     -- the Claude line: where it stands, whose move
  briefed_at   timestamptz,
  src          text,                                     -- who made it: a person, 'gmail', or an agent's name
  thread_id    text,                                     -- Gmail thread id when the card came from email
  sort         integer not null default 0,
  created_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists board_cards_board_idx on public.board_cards (board_id, done);
create unique index if not exists board_cards_thread_idx on public.board_cards (board_id, thread_id) where thread_id is not null;

alter table public.boards enable row level security;
alter table public.board_cards enable row level security;
revoke all on public.boards from anon, authenticated;
revoke all on public.board_cards from anon, authenticated;
