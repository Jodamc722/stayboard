-- VENDOR WORK: what each vendor has done for us, when, at which property, and the invoice.
--
-- Jon, 2026-12-02: "Should track all the work we have done, and have all invoices, work completed,
-- and when it was completed and what property. We can see vendors based on owner reports."
--
-- Until now a vendor's history could only be pieced together from project tasks, guest issues and
-- work orders that happened to name them. The owner statements hold the real record: every charge
-- to an owner carries the property, the date, the amount and, most of the time, the receipt or
-- invoice itself. What they do not carry is the vendor: that name is only printed on the attachment.
--
-- One row here is one piece of work:
--   vendor_key   the vendor on the list (vendors.key). Null while a receipt's name matches nobody yet.
--   seen_name    the name as printed on the receipt, or as typed. Kept so an unmatched name can be
--                added to the list later and take its work with it.
--   kind         vendor (a company or person did work) | store (a shop receipt) | internal (our own
--                staff) | unclear. Only `vendor` rows are a vendor's history.
--   source       manual (someone logged it) | owner_statement (read off a ledger line's attachment).
--   source_ref   the ledger line id, so the same line is never read twice.
--
-- Additive only. Nothing existing changes.
create table if not exists public.vendor_work (
  id uuid primary key default gen_random_uuid(),
  vendor_key text,
  seen_name text,
  seen_phone text,
  seen_email text,
  kind text not null default 'vendor',
  done_on date,
  listing_id text,
  property text,
  what text,
  amount_cents bigint,
  invoice_no text,
  invoice_url text,
  source text not null default 'manual',
  source_ref text,
  status text not null default 'ok',          -- ok | dismissed
  read_by text,                               -- 'ai' or the person who logged it
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists vendor_work_source_uniq on public.vendor_work (source, source_ref) where source_ref is not null;
create index if not exists vendor_work_vendor_idx on public.vendor_work (vendor_key, done_on desc);
create index if not exists vendor_work_unmatched_idx on public.vendor_work (kind, status) where vendor_key is null;
create index if not exists vendor_work_url_idx on public.vendor_work (invoice_url);

alter table public.vendor_work enable row level security;

notify pgrst, 'reload schema';
