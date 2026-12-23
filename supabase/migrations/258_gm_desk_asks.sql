-- GM DESK step 2 (Jon, 2026-12-23 22:46Z): "a chat where I can just add ... remind me this or need to follow up on this",
-- "every completed task needs to have a log somewhere", and "track building access ... a list of questions ... until
-- they're answered, you need to keep following up on it".
--
-- 1. Two new kinds of desk item: 'reminder' (comes back on its date) and 'tracker' (a list of questions, each with who
--    owes the answer, when they were last asked, and the answer; it stays open until every one is answered).
-- 2. gm_desk_log: one line per finished item (Done, Dropped, Approved, every question answered), written by the server
--    at the moment the status changes. Undo or Bring back marks the line undone and keeps it.
-- Same access as 257: RLS on, no policies, no grants to anon or authenticated. Only the server reads it, after the
-- owner check. Nothing here sends anything. (255 and 256 belong to a PR that is on hold.)
alter table public.gm_desk_items drop constraint if exists gm_desk_items_kind_check;
alter table public.gm_desk_items add constraint gm_desk_items_kind_check
  check (kind in ('email','slack','text','bill','listing','task','reminder','tracker'));

alter table public.gm_desk_items add column if not exists questions jsonb not null default '[]'::jsonb;
alter table public.gm_desk_items add column if not exists follow_every smallint not null default 2;
alter table public.gm_desk_items add column if not exists workdays boolean not null default false;
alter table public.gm_desk_items drop constraint if exists gm_desk_items_follow_every_check;
alter table public.gm_desk_items add constraint gm_desk_items_follow_every_check check (follow_every between 1 and 30);
alter table public.gm_desk_items drop constraint if exists gm_desk_items_questions_check;
alter table public.gm_desk_items add constraint gm_desk_items_questions_check check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 30);

create table if not exists public.gm_desk_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  item_id uuid references public.gm_desk_items(id) on delete set null,
  kind text not null default 'email',
  title text not null,
  outcome text not null,                    -- "Closed, nothing sent", "Approved, not sent", "Every question answered"
  by text not null,
  receipt jsonb not null default '[]'::jsonb,
  undone_at timestamptz
);
create index if not exists gm_desk_log_at on public.gm_desk_log (at desc) where undone_at is null;
create index if not exists gm_desk_log_item on public.gm_desk_log (item_id) where undone_at is null;

alter table public.gm_desk_log enable row level security;
revoke all on public.gm_desk_log from anon, authenticated;
revoke all on sequence public.gm_desk_log_id_seq from anon, authenticated;
comment on table public.gm_desk_log is 'GM desk Completed log (Jon only). Written by the server when an item finishes.';

notify pgrst, 'reload schema';
