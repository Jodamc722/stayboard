-- AGENT WORK LOG (Jon 2026-12-14: "agent performance tracker... point scale for the work they are doing and completing...
-- Think Scoreboard and work tracker"; v2: "track all work completed"). One row per finished item an agent logged in
-- /mnt/project-files/learning/work-log/<date>/<agent>.md, loaded by the agent-ops op training_sync (service role).
-- key = a hash of agent|at|what|link, so re-syncing the same file changes nothing. Points are set by the server from
-- the kind (lib/agent-ops-rules.ts WORK_POINTS); a line with no allowed link earns 0. The 30-a-week cap per kind is
-- applied when the board is drawn, not stored. RLS on with no policies: only the service role reads or writes.
create table if not exists public.agent_work_log (
  key text primary key,
  agent text not null,
  kind text not null,
  what text not null,
  link text,
  at date not null,
  points int not null default 0,
  source text not null default 'work-log',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agent_work_log_at on public.agent_work_log (at desc);
create index if not exists agent_work_log_agent_at on public.agent_work_log (agent, at desc);
alter table public.agent_work_log enable row level security;
revoke all on public.agent_work_log from anon, authenticated;
