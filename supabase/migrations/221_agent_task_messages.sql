-- ASK OR DELEGATE FROM ANY CARD (Jon, 2026-12-12: "I should be able to assign, delegate… connect to the agent
-- automatically based on the type of work"). lib/board-prompt.ts.
--
-- One row per line in a card's chat: Jon's question or instruction, Eve's in-app answer. Agent updates are not copied
-- here; the chat reads them from agent_desk_events by task.
--   author     'jon', 'eve' or an agent key
--   kind       question | instruction | answer | update
--   agent      who it is for (the routed agent; 'eve' for questions)
--   reason     why that agent ("parking question", "your pick")
--   routed_at  null = not yet sent to the agent's own thread. Eve's 15-minute pickup reads agent_task_unrouted, sends
--              each line to the agent's thread and stamps it. In-app answers are born routed.
-- Service role only: the browser goes through /api/boards/cards, which checks the desk owner on every call.
-- Safe to run twice.

create table if not exists public.agent_task_messages (
  id         uuid primary key default gen_random_uuid(),
  board_id   uuid not null references public.boards(id) on delete cascade,
  card_id    uuid not null references public.board_cards(id) on delete cascade,
  task_id    uuid references public.agent_desk_tasks(id) on delete set null,
  agent      text check (agent is null or agent ~ '^[a-z]{2,20}$'),
  author     text not null check (author ~ '^[a-z]{2,20}$'),
  kind       text not null check (kind in ('question', 'instruction', 'answer', 'update')),
  body       text not null check (char_length(body) between 1 and 4000),
  reason     text check (reason is null or char_length(reason) <= 300),
  routed_at  timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists agent_task_messages_card_idx on public.agent_task_messages (card_id, created_at);
create index if not exists agent_task_messages_board_idx on public.agent_task_messages (board_id, author, created_at);
create index if not exists agent_task_messages_unrouted_idx on public.agent_task_messages (created_at) where routed_at is null;
alter table public.agent_task_messages enable row level security;
revoke all on public.agent_task_messages from anon, authenticated;

-- What Eve's pickup sends: Jon's lines not yet in the agent's thread, oldest first.
create or replace view public.agent_task_unrouted with (security_invoker = true) as
  select m.id, m.board_id, m.card_id, m.task_id, m.agent, m.kind, m.body, m.reason, m.created_at
  from public.agent_task_messages m
  where m.routed_at is null and m.author = 'jon' and m.kind in ('question', 'instruction')
  order by m.created_at;
revoke all on public.agent_task_unrouted from anon, authenticated;
