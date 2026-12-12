-- AGENT OPS: add the 'guesty_listing_create' op (one Jon-approved onboarding listing in Guesty, created by the server;
-- 2026-12-12). Only the op list changes; keeps every earlier op including guidebook_retag and bz_task (migration 215).
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create'));
