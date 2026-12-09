-- JON'S AGENT DESK (Jon, 2026-12-09: "a page where I can manage all my tasks in Lighthouse, this is
-- for me, gives me access to all agents, and allows you to populate what's needed, what's been
-- completed and what's to come"). One row per task across Jon and his Claude agent team (Eve, Ada,
-- Otto, Grace, Lena, Remy, Sage, Paige, Theo). Read and written only through /api/agent-desk with the
-- service key (owner only); the agents add and move rows through the same table.
create table if not exists public.agent_desk_tasks (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  detail     text,
  agent      text not null default 'eve',
  state      text not null default 'needs' check (state in ('needs', 'doing', 'next', 'done')),
  -- A super to-do list (Jon, 2026-12-09: "keep tabs on owner statements, billables, emails, slack,
  -- onboarding"): every task has an area and a priority, and can be sent to another agent for review.
  area       text not null default 'other',
  priority   text not null default 'week' check (priority in ('now', 'week', 'later')),
  reviewer   text,
  review_state text check (review_state in ('pending', 'approved', 'changes')),
  review_note text,
  due        date,
  link       text,
  source     text not null default 'jon',
  sort       int  not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists agent_desk_tasks_state_idx on public.agent_desk_tasks (state, sort, created_at);
alter table public.agent_desk_tasks enable row level security;
