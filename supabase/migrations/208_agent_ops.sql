-- AGENT OPS QUEUE (Jon 2026-12-11: "Stop making me do stuff"). Jon-approved one-off actions that must run with the
-- server's own credentials (Guesty, Cloudbeds, Google read grant, storage), without anyone pressing a button.
-- Rows are inserted with the service role only (Eve's database writes). /api/cron/agent-ops runs each row once:
--   · dry rows always run and change nothing;
--   · live rows run only when approved_by is a superadmin and approval_ref is the cmsg_ id of the yes (else 'blocked');
--   · one attempt per row. An unknown outcome is recorded as 'unknown' and never retried.
-- Browsers never read or write this table.
create table if not exists public.agent_ops (
  id            bigserial primary key,
  op            text not null check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join')),
  args          jsonb not null default '{}'::jsonb,
  dry           boolean not null default true,
  requested_by  text not null,
  approved_by   text,
  approval_ref  text,
  status        text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'unknown', 'refused', 'blocked')),
  result        jsonb,
  created_at    timestamptz not null default now(),
  ran_at        timestamptz
);
create index if not exists agent_ops_queued on public.agent_ops (id) where status = 'queued';
alter table public.agent_ops enable row level security;
revoke all on public.agent_ops from anon, authenticated;
