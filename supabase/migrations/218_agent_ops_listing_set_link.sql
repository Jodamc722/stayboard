-- AGENT OPS: add 'guesty_listing_set' (list/unlist an onboarding listing) and 'onboard_link_listing' (put a Guesty
-- listing id on an onboarding record's unit), 2026-12-12. Only the op list changes; keeps every earlier op.
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing'));
