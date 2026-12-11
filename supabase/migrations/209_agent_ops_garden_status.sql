-- AGENT OPS: add the read-only 'garden_status' op (Adam, 2026-12-11). Only the op list changes.
alter table public.agent_ops drop constraint if exists agent_ops_op_check;
alter table public.agent_ops add constraint agent_ops_op_check
  check (op in ('review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status'));
