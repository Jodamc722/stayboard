-- received_at (Remi audit 2026-12-11, fix 1): the day Guesty RECEIVED a review (raw.createdAtGuesty).
-- created_at is the day the guest wrote it; Airbnb's 14-day double-blind window puts most Airbnb
-- reviews 11-14 days behind it, so "newest created_at" made the Bulletin call Airbnb silent almost
-- always. Arrival is what the silent-channel alarm, the 7/30-day counts, the awaiting-reply age and
-- the action board need. created_at stays for ratings by stay period.
alter table public.guesty_reviews add column if not exists received_at timestamptz;

-- Filled by a trigger so every writer (sync, reply route, backfills) gets it, never by hand.
-- A bad or missing value falls back to created_at instead of failing the whole upsert.
create or replace function public.guesty_reviews_set_received_at() returns trigger
language plpgsql set search_path = public as $$
begin
  begin
    new.received_at := coalesce(nullif(new.raw->>'createdAtGuesty', '')::timestamptz, new.received_at, new.created_at);
  exception when others then
    new.received_at := coalesce(new.received_at, new.created_at);
  end;
  return new;
end $$;

drop trigger if exists guesty_reviews_received_at on public.guesty_reviews;
create trigger guesty_reviews_received_at before insert or update on public.guesty_reviews
  for each row execute function public.guesty_reviews_set_received_at();

-- Backfill (all 4,918 rows carry a well-formed createdAtGuesty on 2026-12-14).
update public.guesty_reviews
   set received_at = case when raw->>'createdAtGuesty' ~ '^\d{4}-\d{2}-\d{2}T' then (raw->>'createdAtGuesty')::timestamptz else created_at end
 where received_at is null;

create index if not exists guesty_reviews_received_at_idx on public.guesty_reviews (received_at desc);
