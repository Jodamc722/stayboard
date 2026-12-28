-- Agent op owner_invite (Jon 2026-12-27): send the owner portal invite from the server, not from a browser.
-- Keeps every op already allowed, including set_pacer_insights (no migration of its own) and photo_import_push (252).
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check check (op = any (array[
  'review_reply','agreement_import','garden_port','garden_reconcile','slack_join','garden_status','garden_member',
  'guidebook_retag','bz_task','guesty_listing_create','guesty_listing_set','onboard_link_listing','guesty_listing_update',
  'guesty_listing_photos_reorder','training_sync','guesty_block_nights','bz_task_close','onboard_record_create','slack_post',
  'guesty_reservation_create','slack_update','slack_delete','guesty_price_adjust','training_seed','bz_task_delete',
  'bz_task_comment','guesty_rooms_set','photo_import_push','set_pacer_insights','owner_invite'
]::text[]));
