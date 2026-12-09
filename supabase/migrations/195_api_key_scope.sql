-- API KEY SCOPE AND APP KEYS (Security, 2026-12-09, before Eric's app gets a key).
--   features  : the /api/v1 feeds a key may read (lib/api-key-scope KEY_FEATURES; 'money' = dollar
--               fields). NULL keeps the original rule: an approved key reads every feed.
--   kind      : 'person' (acts as `email`, the original keys) or 'app' (an outside app; `email` is
--               the owner who answers for it, Jon; needs a feature list or it is refused).
--   app_name  : what an app key is for, shown in the list and the audit log.
-- Additive only: existing keys keep working exactly as before.
alter table api_keys add column if not exists features text[];
alter table api_keys add column if not exists kind text not null default 'person';
alter table api_keys add column if not exists app_name text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'api_keys_kind_check') then
    alter table api_keys add constraint api_keys_kind_check check (kind in ('person', 'app'));
  end if;
end $$;
