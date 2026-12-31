-- LISTINGS EVERY TEN MINUTES (Jon, 2026-12-30: "Refresh it more often"). The listings pull used to read every row's `raw`
-- back (about 16 MB) and rewrite it whole. That is fine twice a day, not every ten minutes. guesty_listings_apply() does
-- the same merge inside the database: only rows that differ are rewritten, the rest just get a new synced_at.
--
-- Run this BEFORE the code that calls it (lib/guesty syncListings) goes live. Additive, and safe to run twice.

-- When Lighthouse itself last changed Guesty's part of a listing here (a photo order, a title, a price it had just pushed).
-- For a few minutes after that, Guesty's list can still answer with the old value, so the scheduled pull leaves the row be.
alter table public.guesty_listings add column if not exists local_write_at timestamptz;

-- Guesty's own part of `raw`: everything but Lighthouse's notes, which start with an underscore (_photoIndex, _lastOptimized…).
-- _id and __v are Guesty's.
create or replace function public.guesty_listing_core(p_raw jsonb) returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(case when jsonb_typeof(p_raw) = 'object' then p_raw else '{}'::jsonb end) e
  where left(e.key, 1) <> '_' or e.key in ('_id', '__v')
$$;

create or replace function public.guesty_listings_note_local_write() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if new.title is distinct from old.title or new.pictures is distinct from old.pictures or new.amenities is distinct from old.amenities
     or (new.raw is distinct from old.raw and public.guesty_listing_core(new.raw) is distinct from public.guesty_listing_core(old.raw)) then
    new.local_write_at := now();
  end if;
  return new;
end $$;

-- The sync below marks its own transaction, so only writes made by anything else count.
drop trigger if exists guesty_listings_local_write on public.guesty_listings;
create trigger guesty_listings_local_write before update on public.guesty_listings
  for each row when (coalesce(current_setting('lighthouse.listing_sync', true), '') <> '1')
  execute function public.guesty_listings_note_local_write();

-- One page of listings, as lib/guesty mapListing makes them. Returns what happened to each: new, changed (and which of
-- Guesty's keys moved), same, or held (Lighthouse changed it within p_hold_minutes; the next pull takes it).
create or replace function public.guesty_listings_apply(p_rows jsonb, p_hold_minutes int default 0)
returns table (listing_id text, outcome text, changed_keys text[])
language plpgsql set search_path = pg_catalog, public as $$
declare
  n record;
  o public.guesty_listings%rowtype;
  v_raw jsonb;
  v_amen text[];
begin
  perform set_config('lighthouse.listing_sync', '1', true);
  for n in
    select * from jsonb_to_recordset(p_rows) as x(
      id text, title text, nickname text, building text, unit text, room_type text, tags text[], address_full text,
      address_city text, address_state text, bedrooms int, bathrooms numeric, beds int, max_occupancy int, status text,
      pictures text[], amenities text[], synced_at timestamptz, raw jsonb)
    where x.id is not null
    order by x.id
  loop
    listing_id := n.id; changed_keys := '{}';
    select * into o from public.guesty_listings g where g.id = n.id for update;

    if not found then
      insert into public.guesty_listings (id, title, nickname, building, unit, room_type, tags, address_full, address_city, address_state,
        bedrooms, bathrooms, beds, max_occupancy, status, pictures, amenities, synced_at, raw)
      values (n.id, n.title, n.nickname, n.building, n.unit, n.room_type, n.tags, n.address_full, n.address_city, n.address_state,
        n.bedrooms, n.bathrooms, n.beds, n.max_occupancy, n.status, n.pictures, n.amenities, n.synced_at, n.raw)
      on conflict (id) do nothing;
      outcome := 'new'; return next; continue;
    end if;

    if p_hold_minutes > 0 and o.local_write_at > now() - make_interval(mins => p_hold_minutes) then
      outcome := 'held'; return next; continue;
    end if;

    -- Guesty's copy wins on every key it sends; Lighthouse's own notes stay.
    v_raw := coalesce((select jsonb_object_agg(e.key, e.value)
                       from jsonb_each(case when jsonb_typeof(o.raw) = 'object' then o.raw else '{}'::jsonb end) e
                       where left(e.key, 1) = '_'), '{}'::jsonb) || n.raw;
    v_amen := n.amenities;
    -- Amenities pushed from here in the last 30 minutes stay (the rule syncListings has always had).
    if o.amenities_pushed_at > now() - interval '30 minutes' and o.amenities is not null then
      v_amen := o.amenities;
      v_raw := v_raw || jsonb_build_object('amenities', to_jsonb(o.amenities));
    end if;

    if v_raw is not distinct from o.raw
       and (n.title, n.nickname, n.building, n.unit, n.room_type, n.tags, n.address_full, n.address_city, n.address_state,
            n.bedrooms, n.bathrooms, n.beds, n.max_occupancy, n.status, n.pictures, v_amen)
           is not distinct from
           (o.title, o.nickname, o.building, o.unit, o.room_type, o.tags, o.address_full, o.address_city, o.address_state,
            o.bedrooms, o.bathrooms, o.beds, o.max_occupancy, o.status, o.pictures, o.amenities) then
      update public.guesty_listings g set synced_at = n.synced_at where g.id = n.id;
      outcome := 'same'; return next; continue;
    end if;

    select coalesce(array_agg(k order by k), '{}') into changed_keys
    from (select jsonb_object_keys(v_raw) union select jsonb_object_keys(case when jsonb_typeof(o.raw) = 'object' then o.raw else '{}'::jsonb end)) u(k)
    where v_raw -> k is distinct from o.raw -> k;

    update public.guesty_listings g set
      title = n.title, nickname = n.nickname, building = n.building, unit = n.unit, room_type = n.room_type, tags = n.tags,
      address_full = n.address_full, address_city = n.address_city, address_state = n.address_state, bedrooms = n.bedrooms,
      bathrooms = n.bathrooms, beds = n.beds, max_occupancy = n.max_occupancy, status = n.status, pictures = n.pictures,
      amenities = v_amen, synced_at = n.synced_at, raw = v_raw
    where g.id = n.id;
    outcome := 'changed'; return next;
  end loop;
end $$;

-- The server's key only.
revoke all on function public.guesty_listings_apply(jsonb, int) from public, anon, authenticated;
revoke all on function public.guesty_listing_core(jsonb) from public, anon;
revoke all on function public.guesty_listings_note_local_write() from public, anon, authenticated;
grant execute on function public.guesty_listings_apply(jsonb, int) to service_role;
grant execute on function public.guesty_listing_core(jsonb) to service_role, authenticated;   -- the trigger calls it as whoever writes

notify pgrst, 'reload schema';
