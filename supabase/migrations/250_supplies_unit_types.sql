-- 250_supplies_unit_types.sql — CONSUMABLES BY UNIT TYPE, WITH COST (Jon, 2026-12-21: "build a by building consumable
-- list ... then we'll decide by unit type how much consumables we use, a two bedroom might use more than a studio or one
-- bedroom. Once we built those calculations, then every turnover ... deduct those consumables from our inventory").
--
-- 1. A kit rule can be "by unit type": one quantity each for studio, 1BR, 2BR and 3BR+ (the unit's bedrooms pick it).
-- 2. supply_items.pack_confirmed: the pack size is checked (cost per single = price / pack).
-- The loss buffer (Jon: "10 to 12% ... built separately") lives in app_settings supply_loss_buffer_pct, default 10.
-- 3. Data, once: pack sizes for the kit items (from the maker's listing where there is one, else an estimate), unit-type rules set from actual Allure
--    orders per clean (the old per bath / per bedroom rules paused, not deleted), and Crosby, Gale and Bunkhouse given a supply
--    room. Safe to run twice: every data step checks before it writes.

alter table public.supply_kit_rules drop constraint if exists supply_kit_rules_basis_check;
alter table public.supply_kit_rules add constraint supply_kit_rules_basis_check
  check (basis in ('per_unit','per_bath','per_bedroom','per_guest','by_unit_type'));
alter table public.supply_kit_rules add column if not exists qty_studio numeric(8,3) check (qty_studio is null or qty_studio >= 0);
alter table public.supply_kit_rules add column if not exists qty_1br    numeric(8,3) check (qty_1br    is null or qty_1br    >= 0);
alter table public.supply_kit_rules add column if not exists qty_2br    numeric(8,3) check (qty_2br    is null or qty_2br    >= 0);
alter table public.supply_kit_rules add column if not exists qty_3br    numeric(8,3) check (qty_3br    is null or qty_3br    >= 0);

-- A property's own list (Jon, 12-21: "what a Rustic one bedroom uses versus a Rustic two bedroom. The team and I will put
-- together a consumable list ... by unit and by property"). building set = this property only, and once a property has
-- any active rule of its own, its checkouts use only its own list.
alter table public.supply_kit_rules add column if not exists building text check (building is null or length(building) between 1 and 80);
create index if not exists supply_kit_rules_building on public.supply_kit_rules(lower(building)) where building is not null;

alter table public.supply_items add column if not exists pack_confirmed boolean not null default false;

-- Pack sizes. The guest amenities, dish and laundry packets are Diversified Hospitality SKUs whose case counts are on
-- the maker's distributor listings (Ferguson, HD Supply, Imperial Dade), and the 38x60 22 mic Pitt liner is 150 a case:
-- those are marked checked. The rest are ESTIMATES of typical case counts (Allure's own "Lure" paper goods, sponges,
-- coffee) and stay est. until someone checks an Allure invoice. Only touches items nobody has set or checked.
update public.supply_items i set units_per_pack = e.upp, pack_confirmed = e.listed,
  pack_label = case when e.listed then 'case of ' || e.upp || ' (maker listing)' else 'case of about ' || e.upp || ' (estimate)' end,
  updated_at = now()
from (values
  ('IN01-S100', 200, true), ('IN02-C100', 200, true), ('IN04-W100', 200, true), ('IN03-L100', 200, true),
  ('TE01-LIQ350', 72, true), ('TE02-DISH150', 200, true), ('TE03-LAU150', 150, true), ('MR38604MC', 150, true),
  ('BT500LURE', 96, false), ('KT8530', 30, false), ('PHD10RC', 1000, false), ('B001718', 20, false),
  ('CFPCPF250', 250, false), ('NES-INTENSO', 100, false), ('FOL06430', 42, false)
) as e(sku, upp, listed)
where i.vendor_sku = e.sku and i.pack_confirmed = false and i.units_per_pack = 1;

-- PLACEHOLDER unit-type rules, used only until the team enters a property's own list. They come from order history,
-- not from what any one unit uses (Jon, 12-21: "how do you know what it actually uses").
-- Each amount is what Allure actually shipped per departure clean in 2026 (order history to 12/14/2026, about 743
-- departure cleans a month), split across unit types in the ratio the old rules used (a 2BR gets twice a studio's toilet
-- paper and amenities, and so on). They are averages, so a fraction is fine: 0.36 sponges = one sponge every ~3 cleans.
-- Lotion and coffee filters stay 17 West only, at 1 per bath / 1 per clean: they are ordered for other buildings too,
-- which the count will show as loss. Sugar and creamer has no Allure order to measure, so it stays at 1. The old per bath /
-- per bedroom rules are paused, not deleted.
do $$
begin
  if not exists (select 1 from public.supply_kit_rules where basis = 'by_unit_type') then
    insert into public.supply_kit_rules (item_id, profile_id, basis, qty, condition, active, note, qty_studio, qty_1br, qty_2br, qty_3br, updated_at, updated_by)
    select i.id, v.profile_id, 'by_unit_type', v.q1, v.cond, true, v.note, v.qs, v.q1, v.q2, v.q3, now(), 'migration 250'
    from (values
      ('BT500LURE',    null::text, null::text, 0.49, 0.49, 0.97, 1.46, 'Placeholder from Allure orders: 0.65 rolls per clean'),
      ('KT8530',       null, null,             0.33, 0.33, 0.33, 0.33, 'Placeholder from Allure orders: 0.33 rolls per clean'),
      ('MR38604MC',    null, null,             3.01, 3.01, 3.01, 3.01, 'Placeholder from Allure orders: 3.0 bags per clean'),
      ('PHD10RC',      null, null,             4.44, 4.44, 4.44, 4.44, 'Placeholder from Allure orders: 4.4 bags per clean'),
      ('K-CUPCOFFE72', null, null,             0.66, 0.66, 0.99, 1.32, 'Placeholder from Allure orders: 0.77 pods per clean'),
      ('B001718',      null, null,             0.36, 0.36, 0.36, 0.36, 'Placeholder from Allure orders: 0.36 sponges per clean'),
      ('TE02-DISH150', null, 'dishwasher',     0.87, 0.87, 0.87, 0.87, 'Placeholder from Allure orders: 0.40 packets per clean, all units'),
      ('TE03-LAU150',  null, 'washer',         1.22, 1.22, 1.22, 1.22, 'Placeholder from Allure orders: 0.63 packets per clean, all units'),
      ('IN01-S100',    null, null,             0.75, 0.75, 1.49, 2.24, 'Placeholder from Allure orders: 1.0 bottle per clean'),
      ('IN02-C100',    null, null,             0.68, 0.68, 1.36, 2.04, 'Placeholder from Allure orders: 0.91 bottles per clean'),
      ('IN04-W100',    null, null,             0.82, 0.82, 1.64, 2.46, 'Placeholder from Allure orders: 1.1 bottles per clean'),
      ('IN03-L100',    '17west', null,         1,    1,    2,    3,    '17 West only (Jon 12-15)'),
      ('CFPCPF250',    '17west', null,         1,    1,    1,    1,    '17 West only (Jon 12-15)')
    ) as v(sku, profile_id, cond, qs, q1, q2, q3, note)
    join public.supply_items i on i.vendor_sku = v.sku
    where v.profile_id is null or exists (select 1 from public.supply_profiles p where p.id = v.profile_id);

    insert into public.supply_kit_rules (item_id, profile_id, basis, qty, condition, active, note, qty_studio, qty_1br, qty_2br, qty_3br, updated_at, updated_by)
    select i.id, null, 'by_unit_type', 1, null, true, 'Placeholder: no Allure order to measure', 1, 1, 1, 1, now(), 'migration 250'
    from public.supply_items i where i.name = 'Sugar and creamer set';

    update public.supply_kit_rules set active = false, note = coalesce(note || ' · ', '') || 'Paused 12-21: replaced by the unit-type rule.', updated_at = now(), updated_by = 'migration 250'
    where active and basis <> 'by_unit_type';

    insert into public.supply_change_log (actor, kind, ref, before, after)
    values ('migration 250', 'seed', 'unit-type rules', null, jsonb_build_object('note', 'unit-type rules set from 2026 Allure order history per departure clean; old rules paused'));
  end if;
end $$;

-- Supply rooms for the buildings that had none (Park Towers stays out: a vendor cleans it).
insert into public.supply_property_settings (building, listing_id, hub_id, profile_id, updated_at, updated_by)
select b.building, null, b.hub, 'standard-small', now(), 'migration 250'
from (values ('Crosby', 'miami-17west'), ('Gale', 'miami-17west'), ('Bunkhouse', 'broward-eden')) as b(building, hub)
where exists (select 1 from public.supply_hubs h where h.id = b.hub)
  and exists (select 1 from public.supply_profiles p where p.id = 'standard-small')
  and not exists (select 1 from public.supply_property_settings s where lower(s.building) = lower(b.building));
