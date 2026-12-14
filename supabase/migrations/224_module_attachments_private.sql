-- MODULE-ATTACHMENTS BUCKET LOCKED DOWN (Vic's weekly scan, 2026-12-14). The bucket was public-read and any
-- signed-in user could upload, overwrite or delete in it. No code in this repo reads or writes it (it holds one
-- object, from June). Private + no client policies: only the service role (server code) can touch it now.
-- Pillar: Absolute clarity (safe systems behind it).
update storage.buckets set public = false where id = 'module-attachments';
drop policy if exists "module-attachments public read" on storage.objects;
drop policy if exists "module-attachments auth write" on storage.objects;
drop policy if exists "module-attachments auth update" on storage.objects;
drop policy if exists "module-attachments auth delete" on storage.objects;
