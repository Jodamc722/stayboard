-- 266: BUILDING RULES (Jon, 2026-12-31: "almost like maybe an FAQ or something where all the building rules live ... anytime
-- we're onboarding in that property, you should be able to assist us in organizing all of those details, based on what was
-- needed in the past"). One row per rule: what the building asks for, who it applies to, where we learned it and when.
-- onboarding = true rows are the building's checklist when a new home there comes on (Property FAQ, Building rules; and the
-- Onboarding page, under each home). Read through service-key routes only. Never a door code, gate code or password here:
-- those stay in the vault, and the save route scrubs them. Safe to run twice. Loads no rows: this repository is public.
create table if not exists public.building_rules (
  id uuid primary key default gen_random_uuid(),
  building text not null,
  category text not null,
  rule text not null,
  applies_to text not null default 'team',
  onboarding boolean not null default false,
  todo text,
  sort integer not null default 100,
  status text not null default 'confirmed' check (status in ('confirmed', 'to_confirm')),
  source text,
  source_link text,
  learned_on date,
  active boolean not null default true,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists building_rules_building_idx on public.building_rules (building) where active;
alter table public.building_rules enable row level security;
revoke all on public.building_rules from anon, authenticated;
notify pgrst, 'reload schema';
