-- THE CHIEF OF STAFF EMAIL LOG (lib/cos-mail, Jon 2026-12-10). One row per email that reached
-- eve@stay-hospitality.com (an alias into jon@), whether it was routed to an agent's desk lane, passed to the
-- onboarding intake, or left alone (and why). The id is the Gmail message id, so an email is never routed twice.
-- Written only with the service key. Rows older than 180 days are deleted at the start of each pass.
-- 198 = cs_reviews (PR 195), 199 = review_drafts, 200 = learning_events.
create table if not exists public.mail_routed (
  id       text primary key,
  at       timestamptz not null default now(),
  sender   text,
  subject  text,
  lane     text,
  task_id  uuid references public.agent_desk_tasks(id) on delete set null,
  outcome  text
);
create index if not exists mail_routed_at on public.mail_routed (at);
alter table public.mail_routed enable row level security;
revoke all on public.mail_routed from anon, authenticated;
comment on table public.mail_routed is 'Chief of Staff email routing log (lib/cos-mail). Kept 180 days.';
