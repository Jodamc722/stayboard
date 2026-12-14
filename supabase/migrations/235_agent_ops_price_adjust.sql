-- guesty_price_adjust (Jon 2026-12-14, David's booking): move existing folio lines of one Guesty booking by set amounts,
-- exact subtotal or nothing. Never on a standing yes. training_seed (Jon 12-14): load the role course as drafts.
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing', 'guesty_listing_update', 'guesty_listing_photos_reorder', 'training_sync', 'guesty_block_nights', 'bz_task_close', 'onboard_record_create', 'slack_post', 'guesty_reservation_create', 'slack_update', 'slack_delete', 'guesty_price_adjust', 'training_seed'));
