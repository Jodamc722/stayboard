-- 248 · Talkroute texts: fill direction, time and sender from the stored payload (today audit, 2026-12-19).
--
-- Talkroute's API sends `message_direction`, `created_at` and `user_email`. The sync read `direction`,
-- `createdAt` and `userEmail`, so every stored text (2,931 on 2026-12-19) had no direction and no time, and
-- every text conversation had no last direction: a guest who texted never showed as waiting on Today or in
-- the Inbox. lib/talkroute-sync.ts reads both spellings from now on; this fills the rows already stored.
-- Only empty columns are written, from the row's own raw payload. Safe to run twice. (The next sync run
-- rewrites every text conversation row anyway, including its unread flag.)

update public.talkroute_texts
   set direction = lower(raw->>'message_direction')
 where direction is null
   and lower(raw->>'message_direction') in ('incoming', 'outgoing');

update public.talkroute_texts
   set sent_at = (raw->>'created_at')::timestamptz
 where sent_at is null
   and raw ? 'created_at'
   and (raw->>'created_at') ~ '^\d{4}-\d{2}-\d{2}';

update public.talkroute_texts
   set user_email = raw->>'user_email'
 where user_email is null
   and lower(raw->>'message_direction') = 'outgoing'   -- on an incoming text it names our line's owner, not a sender
   and nullif(raw->>'user_email', '') is not null;

update public.talkroute_conversations
   set last_direction = lower(raw->'last_message'->>'message_direction')
 where last_direction is null
   and lower(raw->'last_message'->>'message_direction') in ('incoming', 'outgoing');

