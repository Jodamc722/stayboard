-- NOT RUN BY THE PR. For whoever applies it with Jon's yes (2026-12-09 Eve tab audit).
-- Open questions that say neither what they are about nor where they came from (4 on 2026-12-09, all from
-- the Slack watcher before it kept its evidence). They cannot be traced back to a message reliably, so they
-- are closed with a note; the watcher now files the same questions WITH the room, message and speaker.
-- Preview:
--   select id, question, source, scope, created_at from eve_questions
--   where status = 'open' and source = 'system' and coalesce(scope, 'portfolio') = 'portfolio'
--     and (evidence is null or evidence = 'null'::jsonb or evidence = '{}'::jsonb);
update public.eve_questions
set status = 'dismissed',
    answer = 'Closed 2026-12-09: asked without saying where it came from or what it was about. It will be asked again with its Slack message if it still matters.',
    answered_by = 'builder (Jon 2026-12-09 audit)', answered_at = now(), updated_at = now()
where status = 'open' and source = 'system' and coalesce(scope, 'portfolio') = 'portfolio'
  and (evidence is null or evidence = 'null'::jsonb or evidence = '{}'::jsonb);
