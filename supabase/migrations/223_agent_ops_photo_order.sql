-- AGENT OPS: add 'guesty_listing_photos_reorder' (a Jon-approved photo ORDER change on a live Guesty listing: moves
-- existing photos only, never deletes or uploads; 2026-12-13). Only the op list changes; keeps every earlier op.
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing', 'guesty_listing_update', 'guesty_listing_photos_reorder'));
