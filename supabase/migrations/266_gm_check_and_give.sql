-- GM DESK WORK BOARD (Jon 2026-12-31: "an Asana type board ... I should be able to delegate and see all of the different
-- things that we're doing ... scan at least every hour during the workday to close things out").
--
-- Three columns on the To-do side table (migration 261) and one more kind of row key:
--   given       who Jon gave the row to (a teammate), what they were told, and what they answered on their own page;
--   looks_done  the hourly check found something that says it may be finished but is not sure: the proof line, for Jon's tap;
--   kept        proofs Jon answered with "Not done" or Undo. The same proof never closes or asks about the row again;
--   key 'loop:<uuid>'  an open Slack issue (eve_slack_items), shown on the board as work the team has.
-- JON ONLY, like the rest of the table: RLS on, no policies, no grants to anon or authenticated (261). A teammate reads
-- and answers only their own row, through the server, after sign-in (app/given/[token]).
alter table public.gm_todo_meta add column if not exists given jsonb;
alter table public.gm_todo_meta add column if not exists looks_done jsonb;
alter table public.gm_todo_meta add column if not exists kept jsonb not null default '[]'::jsonb;
alter table public.gm_todo_meta drop constraint if exists gm_todo_meta_key_check;
alter table public.gm_todo_meta add constraint gm_todo_meta_key_check check (key ~ '^(desk|card|task|loop):[0-9a-f-]{36}$');
create unique index if not exists gm_todo_meta_given_token on public.gm_todo_meta ((given->>'token')) where given is not null;

revoke all on public.gm_todo_meta from anon, authenticated;

notify pgrst, 'reload schema';
