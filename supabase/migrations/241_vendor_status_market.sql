-- VENDOR STATUS AND MARKET (Jon, 2026-12-16: "a section in Lighthouse: a list of vendors we can contact in
-- the market areas, but separated as 'never used / never contacted' vs vendors that are approved and used, to
-- delineate vendors that are approved and used versus vendors we just filled in so our team has people to
-- contact").
--
--   status   approved       Approved & used: we have used them.
--            contacted      Contacted, awaiting reply: we reached out, no job yet.
--            not_contacted  Not contacted / never used: listed for reference only, not vetted.
--   market   'Palm Beach' | 'Broward' | 'Miami-Dade', or null (Unassigned). The group on the Local vendor list.
--
-- The backfill uses the SAME rules as lib/vendor-status-rules.ts (deriveStatus, deriveMarket), which the app
-- also uses to fill these in while this file has not been run. lib/__tests__/vendor-status.test.mjs checks
-- that every market word in the lib is also in this file.
--
-- Safe to run twice: the columns are added if missing, and the backfill only fills rows that are still null.

alter table public.vendors add column if not exists status text;
alter table public.vendors add column if not exists market text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'vendors_status_check') then
    alter table public.vendors add constraint vendors_status_check check (status in ('approved', 'contacted', 'not_contacted'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'vendors_market_check') then
    alter table public.vendors add constraint vendors_market_check check (market is null or market in ('Palm Beach', 'Broward', 'Miami-Dade'));
  end if;
end $$;

-- The Ours/New tags and single-market tags saved on the Vendors page since 2026-12-02 (setting vendor_tags,
-- lib/vendor-tags-rules). "Ours" is a vendor we use, so it counts as approved. Read only if it parses. It is
-- written out in both statements below (a CTE, not a temporary table, so the SQL editor's per-statement
-- commits cannot drop it between them).
--
-- STATUS: approved when used (a favorite, work on record, or tagged Ours); contacted when the notes say
-- "Contacted <month>" and not "Not contacted"; otherwise not contacted.
with tags as (
  select t.key as vendor_key, t.value ->> 'use' as use, t.value -> 'markets' as markets
  from public.app_settings s,
       lateral jsonb_each(case when s.value ~ '^\s*\{' then s.value::jsonb else '{}'::jsonb end) t
  where s.key = 'vendor_tags'
)
update public.vendors v set status = case
    when coalesce(v.regular, false)
      or exists (select 1 from public.vendor_work w where w.vendor_key = v.key and coalesce(w.status, '') <> 'dismissed')
      or exists (select 1 from tags g where g.vendor_key = v.key and g.use = 'ours')
      then 'approved'
    when coalesce(v.notes, '') ~* '\mcontacted (on )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)'
      and coalesce(v.notes, '') !~* '\m(not|never) contacted\M'
      then 'contacted'
    else 'not_contacted'
  end
where v.status is null;

alter table public.vendors alter column status set default 'not_contacted';
alter table public.vendors alter column status set not null;

-- MARKET: the first market named in the area line; failing that the buildings, then the notes; failing that a
-- single market saved in the tags. Whole words on a line folded to lower-case letters and digits.
with tags as (
  select t.key as vendor_key, t.value ->> 'use' as use, t.value -> 'markets' as markets
  from public.app_settings s,
       lateral jsonb_each(case when s.value ~ '^\s*\{' then s.value::jsonb else '{}'::jsonb end) t
  where s.key = 'vendor_tags'
),
words(w, m) as (values
  ('lake worth', 'Palm Beach'), ('lantana', 'Palm Beach'), ('west palm', 'Palm Beach'), ('boynton', 'Palm Beach'),
  ('palm springs', 'Palm Beach'), ('greenacres', 'Palm Beach'), ('palm beach', 'Palm Beach'), ('riviera beach', 'Palm Beach'),
  ('delray', 'Palm Beach'), ('boca raton', 'Palm Beach'), ('jupiter', 'Palm Beach'), ('capri', 'Palm Beach'),
  ('lucerne', 'Palm Beach'), ('amrit', 'Palm Beach'),
  ('fort lauderdale', 'Broward'), ('ft lauderdale', 'Broward'), ('lauderdale', 'Broward'), ('hollywood', 'Broward'),
  ('pompano', 'Broward'), ('broward', 'Broward'), ('davie', 'Broward'), ('plantation', 'Broward'),
  ('coral springs', 'Broward'), ('oakland park', 'Broward'), ('deerfield', 'Broward'), ('lauderhill', 'Broward'),
  ('tamarac', 'Broward'), ('sunrise', 'Broward'), ('salato', 'Broward'), ('rustic', 'Broward'),
  ('miami', 'Miami-Dade'), ('dade', 'Miami-Dade'), ('brickell', 'Miami-Dade'), ('wynwood', 'Miami-Dade'),
  ('doral', 'Miami-Dade'), ('coral gables', 'Miami-Dade'), ('coconut grove', 'Miami-Dade'), ('edgewater', 'Miami-Dade'),
  ('elser', 'Miami-Dade'), ('arya', 'Miami-Dade'), ('17 west', 'Miami-Dade')
),
txt as (
  select v.key, s.src, ' ' || trim(regexp_replace(lower(coalesce(s.body, '')), '[^a-z0-9]+', ' ', 'g')) || ' ' as body
  from public.vendors v,
       lateral (values (1, v.address), (2, array_to_string(v.buildings, ' / ')), (3, v.notes)) s(src, body)
  where v.market is null
),
hits as (
  select distinct on (t.key) t.key, w.m
  from txt t join words w on strpos(t.body, ' ' || w.w || ' ') > 0
  order by t.key, t.src, strpos(t.body, ' ' || w.w || ' ')
),
tagged as (
  select g.vendor_key as key,
         case g.markets ->> 0 when 'palm-beach' then 'Palm Beach' when 'broward' then 'Broward' when 'miami' then 'Miami-Dade' end as m
  from tags g
  where jsonb_typeof(g.markets) = 'array' and jsonb_array_length(g.markets) = 1
)
update public.vendors v set market = coalesce(h.m, tg.m)
from public.vendors v2
left join hits h on h.key = v2.key
left join tagged tg on tg.key = v2.key
where v.key = v2.key and v.market is null and coalesce(h.m, tg.m) is not null;
