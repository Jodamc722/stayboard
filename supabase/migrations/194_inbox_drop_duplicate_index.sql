-- INBOX SPEED, PHASE 0 (inbox plan, 2026-12-09). The plan asked for an index on guesty_messages(conversation_id,
-- sent_at desc). That index already exists as guesty_messages_auto_idx (99k scans), and the inbox's per-thread
-- newest-message read uses it: EXPLAIN ANALYZE on 40 threads runs in about 2 ms. The 150-200 ms the audit
-- measured per read is the round trip, not the database, and the code side of Phase 0 (no rebuild while the
-- inbox stamp has not moved; a badge that no longer runs the whole inbox) is what takes most of those reads away.
-- What is left here is the duplicate: idx_guesty_messages_convo on (conversation_id, sent_at) has never been
-- scanned (0 scans) and costs every message write. A b-tree reads either way, so nothing loses its index.
drop index if exists public.idx_guesty_messages_convo;
