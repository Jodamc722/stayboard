-- NOT RUN BY THE PR. Jon decides (2026-12-09). Moves rows that were ticked "reviewed" on the old Billing
-- Board, but never approved on the review desk, to ops-approved, so they leave To review and wait for the
-- GM's final yes. Overrides, notes and amounts are untouched. 847 rows on 2026-12-09.
-- Preview:
--   select reviewed_by, count(*) from billing_adjustments
--   where review_state = 'open' and reviewed_by is not null and reviewed_by <> 'auto' group by 1;
update public.billing_adjustments
set review_state = 'ops_approved',
    ops_by = reviewed_by,
    ops_at = coalesce(reviewed_at, now()),
    updated_by = 'backfill:board-reviewed (Jon 2026-12-09)',
    updated_at = now()
where review_state = 'open' and reviewed_by is not null and reviewed_by <> 'auto';
