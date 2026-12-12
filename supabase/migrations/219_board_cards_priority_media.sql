-- BOARDS: PRIORITY AND PHOTOS/VIDEOS ON EVERY CARD (Jon, 2026-12-12: "there's no priority or photos or videos…
-- we need to revamp it and improve it and make it good… this should be for all boards").
--
--   priority  high | med | low, or null for "not set". The High/Medium/Low lanes and the priority stay in step
--             (lib/boards setCard): moving a card to a priority lane sets it, and giving an Unassigned or From Claude
--             card a priority moves it to that lane. A card Up in the air keeps its lane and shows its priority.
--             Agent desk asks carry the desk's priority (now → high, week → med, later → low).
--   media     photos and videos on the card: [{ id, kind image|video, path, thumb, name, mime, size, w, h, dur, by, at }].
--             Paths in the private storage bucket 'board-media' (made in code, lib/boards-media), keyed by card id
--             so a card moved to another board keeps its files. Never public links: every view is a 5-minute signed
--             link from /api/boards/media after the board check.
--
-- Safe to run twice.
alter table public.board_cards add column if not exists priority text check (priority in ('high', 'med', 'low'));
alter table public.board_cards add column if not exists media jsonb not null default '[]'::jsonb;
update public.board_cards set priority = bucket where bucket in ('high', 'med', 'low') and priority is null;
