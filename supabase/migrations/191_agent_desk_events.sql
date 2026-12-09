-- AGENT DESK ACTIVITY FEED (Jon, 2026-12-09: "create a feed in the agent portal / my to do list, gives me a
-- full break down and different view of what's going on"). One row per thing that happened across Jon's
-- agent team: an update, a result, a PR, an email drafted, a decision, a review, an alert. The Chief of
-- Staff writes the rows from every agent's reports (the agents themselves are SELECT-only); Lighthouse
-- reads them at /agents → Feed through /api/agent-desk?view=feed with the service key (owner only).
create table if not exists public.agent_desk_events (
  id       uuid primary key default gen_random_uuid(),
  at       timestamptz not null default now(),
  agent    text,
  kind     text not null default 'update' check (kind in ('update', 'result', 'pr', 'email', 'decision', 'review', 'alert')),
  area     text,
  title    text not null,
  detail   text,
  link     text check (link is null or link ~ '^https://'),
  task_id  uuid references public.agent_desk_tasks(id) on delete set null
);
create index if not exists agent_desk_events_at_idx on public.agent_desk_events (at desc);
create index if not exists agent_desk_events_task_idx on public.agent_desk_events (task_id) where task_id is not null;

-- Links are https only, on both desk tables (Security review of PR 171): a javascript: or data: link
-- written by mistake can never become a clickable button. The live table's non-https links were cleaned first.
alter table public.agent_desk_tasks drop constraint if exists agent_desk_tasks_link_https;
alter table public.agent_desk_tasks add constraint agent_desk_tasks_link_https check (link is null or link ~ '^https://');

-- Service key only, like agent_desk_tasks: RLS on with no policy, and the public roles get nothing.
alter table public.agent_desk_events enable row level security;
revoke all on public.agent_desk_events from anon, authenticated;
