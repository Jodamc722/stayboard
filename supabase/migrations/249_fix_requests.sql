-- 249_fix_requests.sql — THE FIX BUTTON (Jon, 2026-12-19: "an agent that will go in and fix it, or you
-- can say fix and then prompt what you want to fix … built into Lighthouse").
--
-- fix_requests   one row per "this number is wrong" report: the page, what was tapped, what the person
--                typed, the agent's finding, and the fixes it proposed. Nothing in a proposal changes
--                live data until an admin approves it on /fixes; each applied data fix keeps the values
--                it replaced so it can be undone.
-- fix_read_sql   the agent's one window into the database: a single SELECT, run inside a STABLE function
--                (Postgres refuses any write from one) and called over GET (PostgREST runs it in a
--                READ ONLY transaction). Service role only. Safe to run twice.

create table if not exists public.fix_requests (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  reporter      text,
  page_path     text,
  page_label    text,
  picked        jsonb,
  apis          jsonb not null default '[]'::jsonb,
  message       text not null,
  thread        jsonb not null default '[]'::jsonb,
  status        text not null default 'investigating'
                check (status in ('investigating', 'answered', 'needs_approval', 'building', 'fixed', 'not_wrong', 'failed', 'closed')),
  finding       jsonb,
  proposals     jsonb not null default '[]'::jsonb,
  run_meta      jsonb,
  error         text
);
create index if not exists fix_requests_created_idx on public.fix_requests (created_at desc);
create index if not exists fix_requests_status_idx on public.fix_requests (status);
alter table public.fix_requests enable row level security;
revoke all on public.fix_requests from anon, authenticated;

create or replace function public.fix_read_sql(q text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '8s'
as $$
declare
  body text := btrim(coalesce(q, ''));
  r jsonb;
begin
  body := regexp_replace(body, ';\s*$', '');
  if body !~* '^(select|with)\s' then
    raise exception 'Only one SELECT (or WITH … SELECT) is allowed.';
  end if;
  if position(';' in body) > 0 then
    raise exception 'One statement only.';
  end if;
  if body ~* '\m(insert|update|delete|merge|alter|drop|create|grant|revoke|truncate|copy|call|execute|lock|vacuum|analyze|refresh|listen|notify|pg_sleep|dblink|lo_import|lo_export|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|set_config)\M' then
    raise exception 'That statement is not allowed here: reads only.';
  end if;
  if body ~* '\m(auth|vault|storage|net|supabase_functions|extensions|cron|pgsodium|graphql|realtime)\s*\.' then
    raise exception 'That schema is off limits.';
  end if;
  if body ~* '\m(app_settings|api_keys|api_key_log)\M' then
    raise exception 'That table is off limits to the fix agent (it holds secrets).';
  end if;
  execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) s limit 200) t', body) into r;
  return r;
end;
$$;

revoke all on function public.fix_read_sql(text) from public, anon, authenticated;
grant execute on function public.fix_read_sql(text) to service_role;
