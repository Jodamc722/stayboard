-- 250_supplies_unit_types.sql — CONSUMABLES BY UNIT TYPE, WITH COST (Jon, 2026-12-21: "build a by building consumable
-- list ... then we'll decide by unit type how much consumables we use, a two bedroom might use more than a studio or one
-- bedroom. Once we built those calculations, then every turnover ... deduct those consumables from our inventory").
--
-- 1. A kit rule can be "by unit type": one quantity each for studio, 1BR, 2BR and 3BR+ (the unit's bedrooms pick it).
-- 2. supply_items.pack_confirmed: someone checked how many singles are in a pack (cost per single = price / pack).
-- 3. Data, once: pack sizes for the kit items as ESTIMATES (pack_confirmed stays false), the 15 per bath / per bedroom
--    rules copied into unit-type rules (the old ones paused, not deleted), and Crosby, Gale and Bunkhouse given a supply
--    room. Safe to run twice: every data step checks before it writes.

alter table public.supply_kit_rules drop constraint if exists supply_kit_rules_basis_check;
alter table public.supply_kit_rules add constraint supply_kit_rules_basis_check
  check (basis in ('per_unit','per_bath','per_bedroom','per_guest','by_unit_type'));
alter table public.supply_kit_rules add column if not exists qty_studio numeric(8,3) check (qty_studio is null or qty_studio >= 0);
alter table public.supply_kit_rules add column if not exists qty_1br    numeric(8,3) check (qty_1br    is null or qty_1br    >= 0);
alter table public.supply_kit_rules add column if not exists qty_2br    numeric(8,3) check (qty_2br    is null or qty_2br    >= 0);
alter table public.supply_kit_rules add column if not exists qty_3br    numeric(8,3) check (qty_3br    is null or qty_3br    >= 0);

alter table public.supply_items add column if not exists pack_confirmed boolean not null default false;

-- Pack sizes: ESTIMATES from typical case counts for these Allure SKUs. Only touches items nobody has set or checked.
update public.supply_items i set units_per_pack = e.upp, updated_at = now()
from (values
  ('BT500LURE', 96), ('KT8530', 30), ('MR38604MC', 150), ('PHD10RC', 1000), ('B001718', 20),
  ('TE01-LIQ350', 100), ('TE02-DISH150', 100), ('TE03-LAU150', 100),
  ('IN01-S100', 288), ('IN02-C100', 288), ('IN04-W100', 288), ('IN03-L100', 288),
  ('CFPCPF250', 250), ('NES-INTENSO', 100), ('FOL06430', 42)
) as e(sku, upp)
where i.vendor_sku = e.sku and i.pack_confirmed = false and i.units_per_pack = 1;

-- Unit-type rules from the existing ones, read for a typical unit of each type:
-- baths 1 / 1 / 2 / 3, bedrooms 1 / 1 / 2 / 3 (a studio counts as one), guests 2 / 2 / 4 / 6.
do $$
begin
  if not exists (select 1 from public.supply_kit_rules where basis = 'by_unit_type') then
    insert into public.supply_kit_rules (item_id, profile_id, basis, qty, condition, active, note, qty_studio, qty_1br, qty_2br, qty_3br, updated_at, updated_by)
    select item_id, profile_id, 'by_unit_type',
      sum(qty * case basis when 'per_guest' then 2 else 1 end),
      condition, true, 'Started from the per bath / per bedroom rules on 12-21. Edit freely.',
      sum(qty * case basis when 'per_guest' then 2 else 1 end),
      sum(qty * case basis when 'per_guest' then 2 else 1 end),
      sum(qty * case basis when 'per_unit' then 1 when 'per_guest' then 4 else 2 end),
      sum(qty * case basis when 'per_unit' then 1 when 'per_guest' then 6 else 3 end),
      now(), 'migration 250'
    from public.supply_kit_rules
    where active and basis <> 'by_unit_type'
    group by item_id, profile_id, condition;

    update public.supply_kit_rules set active = false, note = coalesce(note || ' · ', '') || 'Paused 12-21: replaced by the unit-type rule.', updated_at = now(), updated_by = 'migration 250'
    where active and basis <> 'by_unit_type';

    insert into public.supply_change_log (actor, kind, ref, before, after)
    values ('migration 250', 'seed', 'unit-type rules', null, jsonb_build_object('note', 'per bath / per bedroom rules copied to unit-type rules; old rules paused'));
  end if;
end $$;

-- Supply rooms for the buildings that had none (Park Towers stays out: a vendor cleans it).
insert into public.supply_property_settings (building, listing_id, hub_id, profile_id, updated_at, updated_by)
select b.building, null, b.hub, 'standard-small', now(), 'migration 250'
from (values ('Crosby', 'miami-17west'), ('Gale', 'miami-17west'), ('Bunkhouse', 'broward-eden')) as b(building, hub)
where exists (select 1 from public.supply_hubs h where h.id = b.hub)
  and exists (select 1 from public.supply_profiles p where p.id = 'standard-small')
  and not exists (select 1 from public.supply_property_settings s where lower(s.building) = lower(b.building));
