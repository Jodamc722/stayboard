-- STAFF QUESTIONS ON TASKS (Jon via the Customer Service Manager, 2026-12-09: "staff can ask questions inside
-- their tasks and have Customer Service guide them"). The crew asks in the Breezeway task's own comments with an
-- "@Stay Help" mention; a cron copies each such comment here. Customer Service drafts an answer, and a person
-- approves it before it is posted back to the same Breezeway task (nothing completes automatically, Jon).
create table if not exists public.task_questions (
  id            bigserial primary key,
  task_id       text not null,
  comment_id    text not null unique,
  task_name     text,
  unit          text,
  listing_id    text,
  asked_by      text,
  question      text not null,
  asked_at      timestamptz,
  status        text not null default 'open' check (status in ('open', 'drafted', 'answered', 'dismissed')),
  draft_answer  text,
  drafted_by    text,
  drafted_at    timestamptz,
  approved_by   text,
  approved_at   timestamptz,
  posted_at     timestamptz,
  post_error    text,
  created_at    timestamptz not null default now()
);
create index if not exists task_questions_status_idx on public.task_questions (status, asked_at desc);
create index if not exists task_questions_task_idx on public.task_questions (task_id);

-- DRAFT COMPLETIONS: Customer Service may prepare a task's completion; a person confirms it, and only then is
-- the task completed in Breezeway.
create table if not exists public.task_completion_drafts (
  id           bigserial primary key,
  task_id      text not null,
  task_name    text,
  unit         text,
  note         text,
  prepared_by  text not null default 'service',
  prepared_at  timestamptz not null default now(),
  state        text not null default 'pending' check (state in ('pending', 'confirmed', 'rejected')),
  decided_by   text,
  decided_at   timestamptz,
  result       text
);
create unique index if not exists task_completion_drafts_one_pending on public.task_completion_drafts (task_id) where state = 'pending';

-- service key only (Lighthouse API routes); nothing for the public roles
alter table public.task_questions enable row level security;
alter table public.task_completion_drafts enable row level security;
revoke all on public.task_questions from anon, authenticated;
revoke all on public.task_completion_drafts from anon, authenticated;
revoke all on sequence public.task_questions_id_seq from anon, authenticated;
revoke all on sequence public.task_completion_drafts_id_seq from anon, authenticated;
