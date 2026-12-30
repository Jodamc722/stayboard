-- GM DESK TO-DO (spec gm-desk/inbox/spec.md step 5, and "Eve runs the to-do list", 2026-12-30).
--
-- The To-do tab lists one row per thing over three sources that already exist (the email desk, Jon's board cards and
-- the agents' asks; lib/gm-board-rules.ts). What the To-do adds to a row lives here, keyed by the row's board key
-- ('desk:<uuid>', 'card:<uuid>' or 'task:<uuid>'), so the same fields work whatever the source:
--   section, area, repeat, subtasks, comments   set by Jon in the task panel;
--   rank, rank_reason, ranked_at                 written later by Eve's guarded op (step B), never by the page;
--   set_by_jon                                   the fields Jon set himself. Eve never changes a field listed here.
-- Every change writes a version with Undo (gm_todo_versions), like gm_desk_versions.
-- JON ONLY: RLS on, no policies, no grants to anon or authenticated. Only the server (service role) reads these,
-- after the owner check on the page and on every route. agent_desk_* tables are readable more widely, so nothing
-- from here is copied there.
create table if not exists public.gm_todo_meta (
  key text primary key check (key ~ '^(desk|card|task):[0-9a-f-]{36}$'),
  section text check (section in ('urgent','today','week','later','waiting')),
  area text,
  repeat text check (repeat in ('daily','weekdays','weekly','monthly')),
  subtasks jsonb not null default '[]'::jsonb,
  comments jsonb not null default '[]'::jsonb,
  rank integer,
  rank_reason text,
  ranked_at timestamptz,
  set_by_jon text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gm_todo_versions (
  id bigserial primary key,
  key text not null,
  at timestamptz not null default now(),
  by text not null,
  changes jsonb not null,
  undone_at timestamptz,
  undone_by text
);
create index if not exists gm_todo_versions_key on public.gm_todo_versions (key, id desc);

alter table public.gm_todo_meta enable row level security;
alter table public.gm_todo_versions enable row level security;
revoke all on public.gm_todo_meta from anon, authenticated;
revoke all on public.gm_todo_versions from anon, authenticated;
revoke all on sequence public.gm_todo_versions_id_seq from anon, authenticated;

comment on table public.gm_todo_meta is 'GM desk To-do fields per board row (Jon only). Server reads with the service role after the owner check.';

notify pgrst, 'reload schema';
