-- GM DESK (Jon, 2026-12-23: "my unified interface for interacting with all of my agents for delegating, approving,
-- responding, managing and automating"; 21:20Z "add this as an additional tab in the GM dashboard").
--
-- One table of items (an email, a Slack post, a text, a bill, a listing change or a task) and one of versions, so any
-- change can be undone. JON ONLY: both tables have RLS on and no policies, and anon/authenticated have no grants, so
-- only the server (service role) reads them, and the server checks the owner's login on the page and every route.
-- No full email bodies or attachments are stored: a summary, a next step, a plan and a masked draft.
create table if not exists public.gm_desk_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'email' check (kind in ('email','slack','text','bill','listing','task')),
  source_key text not null unique,
  bucket text not null default 'look_into' check (bucket in ('needs_you','look_into','waiting','close','notification','noise')),
  title text not null,
  sender text not null default '',
  what text not null default '',
  todo text not null default '',
  plan text not null default '',
  draft jsonb,
  contacts text[] not null default '{}',
  owner text,
  due date,
  amount numeric(12,2),
  reason text not null default '',            -- Jon's optional reason for a No
  status text not null default 'open' check (status in ('open','ready','snoozed','given','done','no','failed')),
  private boolean not null default false,
  audit jsonb,
  receipt jsonb not null default '[]'::jsonb,
  link text,
  last_msg_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists gm_desk_items_open on public.gm_desk_items (bucket, status, last_msg_at desc);

create table if not exists public.gm_desk_versions (
  id bigserial primary key,
  item_id uuid not null references public.gm_desk_items(id) on delete cascade,
  at timestamptz not null default now(),
  by text not null,
  changes jsonb not null,
  undone_at timestamptz,
  undone_by text
);
create index if not exists gm_desk_versions_item on public.gm_desk_versions (item_id, id desc);

alter table public.gm_desk_items enable row level security;
alter table public.gm_desk_versions enable row level security;
revoke all on public.gm_desk_items from anon, authenticated;
revoke all on public.gm_desk_versions from anon, authenticated;
revoke all on sequence public.gm_desk_versions_id_seq from anon, authenticated;

comment on table public.gm_desk_items is 'GM desk (Jon only). Server reads with the service role after the owner check. No full email bodies.';

notify pgrst, 'reload schema';
