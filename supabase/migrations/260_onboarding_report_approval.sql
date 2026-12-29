-- ONBOARDING REPORTS: CONNECTED, APPROVED, THEN IN THE OWNER'S PORTAL (Jon, 2026-12-29: "that data gets ported into the
-- owner onboarding reports and … once generated and approved they should be able to see it from their owner onboard
-- portal; this should be a cohesive system and process").
--
--   oo_code            the owner onboarding this report belongs to (app_settings key 'oo:<code>'). Null = not connected,
--                      and nothing about the report changes.
--   approval           null = draft · 'waiting' = sent for approval · 'changes' = sent back with a note
--   approval_*         who moved it there, when, and the note that came with it
--   approved_content   THE COPY THE OWNER SEES: the report as it was when it was approved, with everything internal
--                      removed. The live content can go on being edited; the owner's copy only changes on a new approval.
--                      Null = nothing in the portal.
--
-- Additive and nullable: every existing report reads exactly as before. RLS stays on with no policies (011): only the
-- service role reads or writes this table.

alter table owner_reports add column if not exists oo_code text;
alter table owner_reports add column if not exists approval text;
alter table owner_reports add column if not exists approval_note text;
alter table owner_reports add column if not exists approval_by text;
alter table owner_reports add column if not exists approval_at timestamptz;
alter table owner_reports add column if not exists approved_content jsonb;
alter table owner_reports add column if not exists approved_by text;
alter table owner_reports add column if not exists approved_at timestamptz;

create index if not exists owner_reports_oo_code_idx on owner_reports (oo_code) where oo_code is not null;
