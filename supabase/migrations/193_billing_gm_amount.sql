-- THE AMOUNT AT FINAL APPROVAL (Security review of PR 174, 2026-12-09). Jon: "Flags and approved should not be
-- repopulated." A final-approved row keeps its flags quiet only while its amount still matches the amount
-- the GM approved; if the amount changes afterwards it is flagged "changed after approval". Rows approved
-- before this column existed keep showing their flags until they are approved again.
alter table public.billing_adjustments add column if not exists gm_amount numeric;
notify pgrst, 'reload schema';
