-- SUPPLIES: what one turn uses, where it lives, what is on the shelf (Jon 2026-12-15: "just need to make this easy,
-- easy way to count, manage and implement ... assign quantities per unit in Lighthouse and make assumptions of how much
-- we're using of each item based on departure cleans" and "assign properties to particular hubs, hubs will be where
-- inventory is housed and we will assign supply type by property"). Spec: Ivy, inventory/lighthouse-inventory-spec.md v2.
--
-- The model: each property points at a hub (where its stock lives) and a supply type (profile). Each item has per-turn
-- kit rules (per unit / bath / bedroom / guest, optionally only with a dishwasher, washer, drip coffee or Nespresso).
-- Every completed departure clean draws its kit from the hub (computed in lib/supplies.ts, nothing stored per clean).
-- A count resets the shelf to the truth; the gap between expected and counted is the waste signal.
-- Server-only tables: RLS on, no policies, nothing for anon/authenticated.

create table if not exists public.supply_profiles (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9_-]{1,40}$'),
  name text not null,
  note text,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.supply_hubs (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9_-]{1,40}$'),
  name text not null,
  market text not null,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.supply_items (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  category text not null check (category in ('consumable','bath','cleaning','laundry','tool','parts')),
  pack_label text,
  units_per_pack int not null default 1 check (units_per_pack > 0),
  vendor text,
  vendor_sku text,
  last_price_usd numeric(10,2) check (last_price_usd is null or last_price_usd >= 0),
  fast_mover boolean not null default false,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One rule = one item's per-turn quantity. profile_id null = every supply type.
create table if not exists public.supply_kit_rules (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.supply_items(id) on delete cascade,
  profile_id text references public.supply_profiles(id) on delete cascade,
  basis text not null check (basis in ('per_unit','per_bath','per_bedroom','per_guest')),
  qty numeric(8,3) not null check (qty >= 0),
  condition text check (condition is null or condition in ('dishwasher','washer','drip_coffee','nespresso')),
  active boolean not null default true,
  note text,
  updated_at timestamptz not null default now(),
  updated_by text
);
create index if not exists supply_kit_rules_item on public.supply_kit_rules(item_id);

-- The odd unit: a fixed per-turn qty for one listing replaces the rules for that item.
create table if not exists public.supply_unit_override (
  listing_id text not null,
  item_id uuid not null references public.supply_items(id) on delete cascade,
  qty numeric(8,3) not null check (qty >= 0),
  note text,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (listing_id, item_id)
);

-- Property -> hub + supply type. A row names a building (canonical name, lib/segments buildingOf) OR one listing
-- (Guesty id) when that unit differs from its building. A unit with neither is flagged, never guessed.
create table if not exists public.supply_property_settings (
  id uuid primary key default gen_random_uuid(),
  building text,
  listing_id text,
  hub_id text not null references public.supply_hubs(id),
  profile_id text not null references public.supply_profiles(id),
  updated_at timestamptz not null default now(),
  updated_by text,
  check ((building is null) <> (listing_id is null))
);
create unique index if not exists supply_property_building on public.supply_property_settings(lower(building)) where building is not null;
create unique index if not exists supply_property_listing on public.supply_property_settings(listing_id) where listing_id is not null;

-- The shelf. Expected on hand = on_hand_counted - draws since counted_at (+ receipts, phase 3).
create table if not exists public.supply_stock (
  hub_id text not null references public.supply_hubs(id) on delete cascade,
  item_id uuid not null references public.supply_items(id) on delete cascade,
  on_hand_counted numeric(10,2),
  counted_at timestamptz,
  counted_by text,
  par numeric(10,2),
  low_at numeric(10,2),
  primary key (hub_id, item_id)
);

-- Every change to items, rules, overrides, property settings or par is logged (who, before, after).
create table if not exists public.supply_change_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor text not null,
  kind text not null,
  ref text,
  before jsonb,
  after jsonb
);
create index if not exists supply_change_log_at on public.supply_change_log(at desc);

alter table public.supply_profiles enable row level security;
alter table public.supply_hubs enable row level security;
alter table public.supply_items enable row level security;
alter table public.supply_kit_rules enable row level security;
alter table public.supply_unit_override enable row level security;
alter table public.supply_property_settings enable row level security;
alter table public.supply_stock enable row level security;
alter table public.supply_change_log enable row level security;
revoke all on public.supply_profiles, public.supply_hubs, public.supply_items, public.supply_kit_rules,
  public.supply_unit_override, public.supply_property_settings, public.supply_stock, public.supply_change_log
  from anon, authenticated;
