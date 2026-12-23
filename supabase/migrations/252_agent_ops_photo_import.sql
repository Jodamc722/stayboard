-- photo_import_push (Jon 2026-12-23, Gale 2008 SwiftPix photos): add the op. Keeps every existing op, and also lists set_pacer_insights
-- (PR 584, parked, no migration of its own) so whichever lands second can't drop the other (Vic 12-23).
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing', 'guesty_listing_update', 'guesty_listing_photos_reorder', 'training_sync', 'guesty_block_nights', 'bz_task_close', 'onboard_record_create', 'slack_post', 'guesty_reservation_create', 'slack_update', 'slack_delete', 'guesty_price_adjust', 'training_seed', 'bz_task_delete', 'bz_task_comment', 'guesty_rooms_set', 'photo_import_push', 'set_pacer_insights'));
