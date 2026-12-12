-- MY BOARD ↔ THE AGENT DESK, BOTH WAYS (Jon, 2026-12-12: "give a card to an agent, see what they are doing on the card,
-- answer them from the card"). lib/boards-agents.ts.
--
-- A card Jon hands to an agent makes an agent_desk_tasks row (state 'doing', source 'board'). The card is linked to that
-- task here, whatever the card is: a plain card also gets thread_id 'agent:<task id>', but a card from email or Slack
-- keeps its own thread_id (the hourly run reads the mailbox through it), so the link lives in its own column.
--   agent_task     the desk task this card follows (null: none, or the card's thread_id 'agent:<id>' says it)
--   agent_seen_at  the newest desk event (kind update / result) already written onto the card as a dated line, so
--                  each status line lands once
-- A task deleted on the desk unlinks the card (on delete set null); the card itself stays.
-- Browsers never read or write this table (lib/boards checks who may see a board on every call).
-- Safe to run twice.

alter table public.board_cards add column if not exists agent_task uuid references public.agent_desk_tasks(id) on delete set null;
alter table public.board_cards add column if not exists agent_seen_at timestamptz;
create index if not exists board_cards_agent_task_idx on public.board_cards (board_id, agent_task) where agent_task is not null;
