-- AGENT OPS: add the 'bz_task' op (one Jon-approved Breezeway task, created by the server; 2026-12-12). Only the op list
-- changes. Keeps 'guidebook_retag' (migration 214, PR 293) so the two can land in either order.
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task'));
