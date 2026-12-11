-- AD STUDIO — MIA'S REVIEWS AND CHAT EDITS (Jon, 2026-12-11: Mia inside the studio). One row per look review and per
-- chat request, so Mia (and Tess) can see what was flagged, what people asked for and what it cost. Written by
-- /api/adx/mia and /api/adx/chat through the service role; no one reads it from the browser. No guest data: a piece is
-- marketing copy, and the chat line is what a staff member typed about the piece.
create table if not exists public.adx_reviews (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  kind        text not null check (kind in ('look', 'chat', 'override')),
  piece_id    text,
  piece_key   text,                 -- fingerprint of the piece as reviewed (lib/adx/mia-rules pieceKey)
  by_email    text,
  verdict     text,                 -- look: pass | fix; override: override
  must_count  int not null default 0,
  items       jsonb not null default '[]'::jsonb,
  message     text,                 -- chat: what the person typed (trimmed); override: the reason
  reply       text,                 -- chat: Mia's answer
  ops         jsonb not null default '[]'::jsonb,
  usd         numeric(10,4) not null default 0
);
create index if not exists adx_reviews_at on public.adx_reviews (at desc);
create index if not exists adx_reviews_piece on public.adx_reviews (piece_id, at desc);
alter table public.adx_reviews enable row level security;
revoke all on public.adx_reviews from anon, authenticated;
