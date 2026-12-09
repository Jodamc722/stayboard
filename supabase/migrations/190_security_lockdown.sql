-- SECURITY LOCKDOWN (Security agent scan 1, 2026-12-09). Closes what the public anon key could reach.
--
-- 1. team_access (migration 189) was created with RLS off and full anon/authenticated grants, so anyone
--    holding the anon key (it ships in every page) could read, edit or truncate it. Every caller
--    (lib/team-admin.ts) uses the service key, which bypasses RLS, so enabling RLS with no policy and
--    revoking the grants changes nothing for the app.
-- 2. active_financial_forms was a SECURITY DEFINER view (runs as its owner, so it skips RLS on
--    financial_forms) with SELECT granted to anon. Nothing in app/ or lib/ reads it. Make it run as the
--    caller and take it away from the public roles.
-- 3. SECURITY DEFINER functions the public roles should not call over /rest/v1/rpc.
--    - Trigger functions: a trigger fires regardless of EXECUTE grants, so revoking is safe.
--    - eve_touch_memories: only called from lib/eve/memory.ts through supabaseAdmin (service key).
--    - link_owner_after_signin, resolve_pending_invite_after_signin are triggers on auth.users too.
--    - link_owner_self, link_external_trainee_self are called by a signed-in user: revoke from anon only.
--    The public_form_* / public_training_* token functions stay open on purpose.
-- 4. Pin search_path on the flagged functions so a caller cannot shadow public objects.

-- 1
alter table public.team_access enable row level security;
revoke all on public.team_access from anon, authenticated;

-- 2
alter view public.active_financial_forms set (security_invoker = true);
revoke all on public.active_financial_forms from anon, authenticated;

-- 3
revoke execute on function public.handle_new_auth_user() from anon, authenticated, public;
revoke execute on function public.sync_profile() from anon, authenticated, public;
revoke execute on function public.sync_last_seen() from anon, authenticated, public;
revoke execute on function public.eve_touch_memories(uuid[]) from anon, authenticated, public;
revoke execute on function public.link_owner_self() from anon, public;
revoke execute on function public.link_owner_after_signin() from anon, authenticated, public;
revoke execute on function public.link_external_trainee_self() from anon, public;
revoke execute on function public.resolve_pending_invite_after_signin() from anon, authenticated, public;
-- Keep signed-in callers working after the PUBLIC revoke above.
grant execute on function public.link_owner_self() to authenticated;
grant execute on function public.link_external_trainee_self() to authenticated;

-- 4
alter function public.is_internal_user() set search_path = public;
alter function public.my_owner_id() set search_path = public;
alter function public.sync_profile() set search_path = public;
alter function public.can_view_sensitive() set search_path = public;
alter function public.handle_new_auth_user() set search_path = public;
alter function public.eve_touch_memories(uuid[]) set search_path = public;
alter function public.projects_set_ref() set search_path = public;
alter function public.project_steps_sync_done() set search_path = public;
alter function public.project_invoices_touch() set search_path = public;
alter function public.daily_checklist_items_touch() set search_path = public;
