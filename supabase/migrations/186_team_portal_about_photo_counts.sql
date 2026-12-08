-- 186: the portal's "about me", a photo, lifetime counts, and faster reads.
--
--   training_people.photo_path / about / about_at   the person's photo (private bucket team-docs) and their
--                                                    answers to the short questionnaire (favorite snack, …)
--   team_person_counts(year)                         per name: departure cleans and tasks, this year and all time
--   app_cache                                        a few-minute server cache for the slow reads behind a page
--   team_assignee_names / team_tasks_by_names        one person's tasks in two short reads instead of the window
alter table training_people add column if not exists photo_path text, add column if not exists about jsonb, add column if not exists about_at timestamptz;

create or replace function team_person_counts(p_year int)
returns table(who text, cleans_year bigint, cleans_all bigint, tasks_year bigint, tasks_all bigint, first_day date, last_day date)
language sql stable set search_path = public as $$
  with names as (
    select s.id, s.name as tname, s.finished_at, lower(regexp_replace(trim(u.n), '\s+', ' ', 'g')) as who
    from breezeway_tasks_sync s
    cross join lateral (
      select distinct q.n from (
        select nullif(trim(s.finished_by_name), '') as n
        union all
        select nullif(trim(a->>'name'), '') from jsonb_array_elements(case when jsonb_typeof(s.assignees) = 'array' then s.assignees else '[]'::jsonb end) a
      ) q where q.n is not null
    ) u
    where s.finished_at is not null and s.status = 'finished'
  )
  select who,
    count(*) filter (where finished_at >= make_date(p_year, 1, 1) and tname ~* '(departur\w*|turnover|move-?out|check-?out)[\s\-_/]*(clean|limpieza)|limpieza de salida'),
    count(*) filter (where tname ~* '(departur\w*|turnover|move-?out|check-?out)[\s\-_/]*(clean|limpieza)|limpieza de salida'),
    count(*) filter (where finished_at >= make_date(p_year, 1, 1)),
    count(*),
    min(finished_at)::date, max(finished_at)::date
  from names group by who
$$;
revoke execute on function team_person_counts(int) from public, anon, authenticated;

-- A small server-side cache: the slow reads behind a person's page (Homebase shifts and timecards, 90 days of
-- inspection reports, lifetime counts) are kept here for a few minutes so a cold server does not redo them.
create table if not exists app_cache (key text primary key, value jsonb not null, at timestamptz not null default now());
alter table app_cache enable row level security;

-- Everyone a task in the window is assigned to (one spelling per row). The app matches these to a person.
create or replace function team_assignee_names(p_from date, p_to date) returns table(name text)
language sql stable set search_path = public as $$
  select distinct trim(case when jsonb_typeof(a) = 'string' then a #>> '{}'
           else coalesce(nullif(trim(a->>'name'), ''), trim(concat_ws(' ', a->>'first_name', a->>'last_name'))) end) as name
  from breezeway_tasks_sync s
  cross join lateral jsonb_array_elements(case when jsonb_typeof(s.assignees) = 'array' then s.assignees else '[]'::jsonb end) a
  where s.scheduled_date between p_from and p_to
$$;

-- The tasks in the window assigned to any of those spellings.
create or replace function team_tasks_by_names(p_names text[], p_from date, p_to date)
returns table(id text, reference_property_id text, name text, status text, scheduled_date date, assignees jsonb, finished_at timestamptz)
language sql stable set search_path = public as $$
  select s.id, s.reference_property_id, s.name, s.status, s.scheduled_date, s.assignees, s.finished_at
  from breezeway_tasks_sync s
  where s.scheduled_date between p_from and p_to and lower(coalesce(s.status, '')) <> 'deleted'
    and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(s.assignees) = 'array' then s.assignees else '[]'::jsonb end) a
      where trim(case when jsonb_typeof(a) = 'string' then a #>> '{}'
              else coalesce(nullif(trim(a->>'name'), ''), trim(concat_ws(' ', a->>'first_name', a->>'last_name'))) end) = any(p_names))
  order by s.scheduled_date, s.id
$$;
revoke execute on function team_assignee_names(date, date) from public, anon, authenticated;
revoke execute on function team_tasks_by_names(text[], date, date) from public, anon, authenticated;
