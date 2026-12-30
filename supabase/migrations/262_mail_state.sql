-- SHARED INBOX: what Lighthouse adds to an email thread (GM desk spec gm-desk/inbox/spec.md, "Shared inbox", and the
-- "inbox like Spark" section, Jon 2026-12-30). Gmail stays the source of truth: no email body is stored here. A row
-- holds only what an assistant wrote ABOUT the thread for its mailbox owner:
--   summary, summary_for_message_id   the 1 to 2 line summary, and the newest message it was written for;
--   draft, draft_for_message_id        the finished reply (to, cc, subject, body) and the message it answers;
--   draft_source                       'model' (written here), 'desk' (taken from Jon's GM desk row), 'jon' (his edit);
--   snooze_until, assignee, job_agent, task_id   kept for the later steps (snooze, handoff, to-do link); unused now.
-- A newer message in the thread makes the summary and draft stale: the server redraws them when the email is opened.
-- Purged when the mailbox is disconnected.
-- OWNER ONLY: RLS on, no policies, no grants to anon or authenticated. Only the server (service role) reads it, after
-- /api/mail checks that the signed-in person IS the mailbox.
create table if not exists public.mail_state (
  mailbox text not null check (mailbox ~ '^[^@\s]+@[^@\s]+$'),
  thread_id text not null check (thread_id ~ '^[A-Za-z0-9_-]{6,128}$'),
  summary text,
  summary_for_message_id text,
  draft jsonb,
  draft_for_message_id text,
  draft_source text check (draft_source in ('model','desk','jon')),
  snooze_until timestamptz,
  assignee text,
  job_agent text,
  task_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (mailbox, thread_id)
);
create index if not exists mail_state_updated on public.mail_state (mailbox, updated_at desc);

alter table public.mail_state enable row level security;
revoke all on public.mail_state from anon, authenticated;

comment on table public.mail_state is 'Shared inbox: summaries and drafts per Gmail thread, no bodies (owner of the mailbox only). Server reads with the service role after the mailbox check.';

notify pgrst, 'reload schema';
