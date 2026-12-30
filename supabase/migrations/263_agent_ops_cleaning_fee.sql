-- 263: allow agent op guesty_cleaning_fee (PR 681: a live listing's cleaning fee, pinned to the current fee).
-- Rebuilt from the LIVE agent_ops_op_check (read 2026-12-30), so no op is dropped, plus the new one.
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check check (op = any (array[
  'review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member',
  'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing', 'guesty_listing_update',
  'guesty_listing_photos_reorder', 'training_sync', 'guesty_block_nights', 'bz_task_close', 'onboard_record_create', 'slack_post',
  'guesty_reservation_create', 'slack_update', 'slack_delete', 'guesty_price_adjust', 'training_seed', 'bz_task_delete',
  'bz_task_comment', 'guesty_rooms_set', 'photo_import_push', 'set_pacer_insights', 'owner_invite',
  'guesty_cleaning_fee'
]::text[]));
