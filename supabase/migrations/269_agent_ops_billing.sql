-- billing_adjust + billing_translate (Penny 12-31, Jon's December billables audit): agents do the Billing desk's
-- hours / leave-off / note edits and the ES -> EN pass through agent_ops, dry first, then live on Jon's per-row yes.
-- Keeps every op the live check holds today (incl. set_pacer_insights and owner_invite), so nothing is dropped.
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing', 'guesty_listing_update', 'guesty_listing_photos_reorder', 'training_sync', 'guesty_block_nights', 'bz_task_close', 'onboard_record_create', 'slack_post', 'guesty_reservation_create', 'slack_update', 'slack_delete', 'guesty_price_adjust', 'training_seed', 'bz_task_delete', 'bz_task_comment', 'guesty_rooms_set', 'photo_import_push', 'set_pacer_insights', 'owner_invite', 'billing_adjust', 'billing_translate'));
