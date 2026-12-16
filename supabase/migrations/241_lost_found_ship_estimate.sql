-- LOST & FOUND SHIPPING ESTIMATE (Jon, 2026-12-16: "Can you help get estimated cost with 20% markup for our time").
-- The last estimate on the item: postage by package and destination zone, the markup for our time, the total to
-- charge the guest, when and by whom. Optional: until this runs, the page still estimates and the estimate is kept
-- as a history line (app/api/lost-found PATCH shipEstimate falls back without the column).
alter table lost_found_items add column if not exists ship_estimate jsonb;
