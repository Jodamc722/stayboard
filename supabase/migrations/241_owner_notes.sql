-- OWNER NOTES AND TO-DOS (Jon, 2026-12-16: "offload conversations that I had … with particular owners and then you can
-- add notes to lighthouse … in an organized way for internal notes and things that we need to do and then you can add
-- to do list based on that"). Its own list, separate from the onboarding timeline. Claude writes here from Claude Duet
-- when Jon recaps an owner call, mail or meeting; the team reads and edits it on /owner-notes.
--   owner_notes  — one entry per conversation or internal note: who, what kind, when it happened, the recap.
--   owner_todos  — what has to be done, per owner, optionally from a note: who is on it, by when, open or done.
-- An owner is named (owner_name) and, when they have an onboarding link, tied to it by its code (oo_code).
-- Internal only: server-only tables, RLS on, no policies, nothing for anon/authenticated.

create table if not exists public.owner_notes (
  id           uuid primary key default gen_random_uuid(),
  owner_name   text not null check (length(trim(owner_name)) between 1 and 160),
  oo_code      text check (oo_code is null or oo_code ~ '^[0-9a-f]{10,32}$'),
  property     text,
  kind         text not null default 'note' check (kind in ('call','meeting','email','text','note')),
  title        text,
  body         text not null check (length(body) between 1 and 20000),
  happened_on  date,
  author       text,
  source       text not null default 'lighthouse' check (source in ('claude','lighthouse')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);
create index if not exists owner_notes_owner_idx on public.owner_notes (lower(owner_name), created_at desc) where deleted_at is null;
create index if not exists owner_notes_code_idx on public.owner_notes (oo_code) where deleted_at is null;

create table if not exists public.owner_todos (
  id           uuid primary key default gen_random_uuid(),
  owner_name   text not null check (length(trim(owner_name)) between 1 and 160),
  oo_code      text check (oo_code is null or oo_code ~ '^[0-9a-f]{10,32}$'),
  property     text,
  note_id      uuid references public.owner_notes(id) on delete set null,
  title        text not null check (length(trim(title)) between 1 and 300),
  detail       text,
  status       text not null default 'open' check (status in ('open','done')),
  priority     text not null default 'normal' check (priority in ('high','normal')),
  due_date     date,
  assignee     text,
  source       text not null default 'lighthouse' check (source in ('claude','lighthouse')),
  created_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  done_at      timestamptz,
  done_by      text,
  deleted_at   timestamptz
);
create index if not exists owner_todos_open_idx on public.owner_todos (status, due_date) where deleted_at is null;
create index if not exists owner_todos_owner_idx on public.owner_todos (lower(owner_name)) where deleted_at is null;
create index if not exists owner_todos_note_idx on public.owner_todos (note_id);

alter table public.owner_notes enable row level security;
alter table public.owner_todos enable row level security;
notify pgrst, 'reload schema';
