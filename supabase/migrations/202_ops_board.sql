-- THE OPS BOARD, phase 1 (Jon, 2026-12-10). The ownership matrix of recurring ops duties, and one run per duty per
-- due day, ticked in Lighthouse (who and when) with its reminder and escalation stamps. Written only with the service
-- key (lib/ops-board.ts); the matrix is edited by Jon and admins on /ops-board. 201 = mail_routed (PR 222).
create table if not exists public.ops_duties (
  id            uuid primary key default gen_random_uuid(),
  task          text not null,
  cadence       text not null default 'daily' check (cadence in ('daily', 'weekly', 'as_needed')),
  weekday       int check (weekday between 0 and 6),          -- weekly: 0 = Sunday … 6 = Saturday
  due_time      time,                                          -- Eastern
  owner_email   text,
  owner_name    text,
  backup_email  text,
  backup_name   text,
  tool          text,
  done_when     text,
  notes         text,
  active        boolean not null default true,
  sort          double precision not null default 0,
  created_by    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create table if not exists public.ops_duty_runs (
  id                    uuid primary key default gen_random_uuid(),
  duty_id               uuid not null references public.ops_duties(id) on delete cascade,
  day                   date not null,
  due_at                timestamptz,
  done_at               timestamptz,
  done_by               text,
  note                  text,
  prewarned_at          timestamptz,
  reminded_at           timestamptz,
  escalated_backup_at   timestamptz,
  escalated_channel_at  timestamptz,
  created_at            timestamptz not null default now(),
  unique (duty_id, day)
);
create index if not exists ops_duty_runs_day on public.ops_duty_runs (day);
alter table public.ops_duties enable row level security;
alter table public.ops_duty_runs enable row level security;
revoke all on public.ops_duties from anon, authenticated;
revoke all on public.ops_duty_runs from anon, authenticated;
