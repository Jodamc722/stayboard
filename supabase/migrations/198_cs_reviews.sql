-- CUSTOMER SERVICE REVIEW OF CLAIMS AND GLITCHES (Jon via the Customer Service Manager, 2026-12-09). One row per claim
-- or glitch: Customer Service's brief, its suggestion (open / ok / flagged / denied) with reasons and the claim
-- checklist, and the team's override (who, when, the one-line reason). The chat is app_comments on the same entity.
-- Written only by Lighthouse API routes with the service key (lib/cs-review, /api/cs-review). Additive only.
create table if not exists public.cs_reviews (
  id             bigserial primary key,
  entity_type    text not null check (entity_type in ('claim', 'glitch')),
  entity_id      text not null,
  brief          text,
  verdict        text not null default 'open' check (verdict in ('open', 'ok', 'flagged', 'denied')),
  reasons        text[] not null default '{}',
  checklist      jsonb not null default '{}'::jsonb,
  reviewed_by    text,
  reviewed_at    timestamptz,
  decision       text check (decision in ('overridden')),
  decision_note  text,
  decided_by     text,
  decided_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (entity_type, entity_id)
);
create index if not exists cs_reviews_queue_idx on public.cs_reviews (verdict, created_at desc) where decided_at is null;

alter table public.cs_reviews enable row level security;
revoke all on public.cs_reviews from anon, authenticated;
revoke all on sequence public.cs_reviews_id_seq from anon, authenticated;

-- AUTO-QUEUE: every new claim (draft or review) and every new glitch gets an empty row so Customer Service sees it.
-- Never blocks the insert it rides on.
create or replace function public.cs_review_queue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into public.cs_reviews (entity_type, entity_id) values (tg_argv[0], new.id::text) on conflict do nothing;
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function public.cs_review_queue() from public, anon, authenticated;

drop trigger if exists cs_review_queue_claims on public.claims;
create trigger cs_review_queue_claims after insert on public.claims
  for each row when (new.stage in ('draft', 'review')) execute function public.cs_review_queue('claim');

drop trigger if exists cs_review_queue_glitches on public.glitches;
create trigger cs_review_queue_glitches after insert on public.glitches
  for each row execute function public.cs_review_queue('glitch');
