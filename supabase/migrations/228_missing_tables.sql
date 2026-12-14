-- 228: tables whose migrations never ran live (Eve audit 2026-12-14, section 8). Same definitions as 140, 141 and 146.
-- Without eve_said the duplicate-post guard and the 6-a-day room cap were silently off; without eve_reminders
-- Eve's "I'll remind you" never fired. area_facts gets RLS ON here (146 had it off); only the service key reads it.
-- cs_reviews (198) and inspection_reports/feedback (175) are left out on purpose: they switch on features that
-- wait on Jon's call.

-- WHAT EVE HAS ALREADY SAID (2026-09-30 audit). One registry for every desk that posts to Slack —
-- the loop nudges, on-watch flags, board digests, no-show alerts, the CCS handoff, her answers — so
-- the same thing is said once, whoever noticed it. lib/eve/said.ts reads and writes it; the agent
-- gate (lib/eve/agent-mode.ts stepDown) and the Slack answer path consult it before posting.
create table if not exists public.eve_said (
  key          text primary key,               -- djb2 of channel | thread | fingerprint (or subject)
  desk         text not null default 'watch',  -- lib/eve/desks.ts DeskKey
  channel      text not null,                  -- Slack channel id
  thread_ts    text not null default '',       -- '' for a top-level post
  subject      text,                           -- a unit, task id, loop id — when the post named one
  fingerprint  text,                           -- the first significant words of the post
  text         text,                           -- the post, for the Thinking tab (600 chars)
  slack_ts     text,
  first_at     timestamptz not null default now(),
  last_at      timestamptz not null default now(),
  times        integer not null default 1
);
create index if not exists eve_said_words_idx   on public.eve_said (channel, thread_ts, fingerprint, last_at desc);
create index if not exists eve_said_subject_idx on public.eve_said (channel, subject, last_at desc);
create index if not exists eve_said_last_idx    on public.eve_said (last_at desc);
alter table public.eve_said enable row level security;

-- EVE'S REMINDERS (2026-10-01, Jon: "remind me at 11 am" → Eve reminds you in the Slack channel).
-- One row per reminder: what to say, when (an instant; the tool converts South Florida wall time),
-- where it was asked (channel + thread, or nothing for the web chat → DM), who asked, and when it
-- was fired or cancelled. lib/eve/reminders.ts reads and writes it; /api/cron/eve-reminders fires.
create table if not exists public.eve_reminders (
  id            uuid primary key default gen_random_uuid(),
  text          text not null,
  due_at        timestamptz not null,
  channel       text,
  thread_ts     text,
  slack_user    text,
  created_by    text,
  source        text not null default 'slack',
  created_at    timestamptz not null default now(),
  fired_at      timestamptz,
  cancelled_at  timestamptz,
  cancelled_by  text,
  attempts      integer not null default 0,
  error         text
);
create index if not exists eve_reminders_due_idx on public.eve_reminders (due_at) where fired_at is null and cancelled_at is null;
create index if not exists eve_reminders_user_idx on public.eve_reminders (slack_user, due_at);
alter table public.eve_reminders enable row level security;

-- AREA FACTS (2026-10-05, Jon: "use photo and location address to share important local activities
-- and popular areas … setting expectation, painting a story and getting people to book").
--
-- One row per ~100 m grid cell (lat/lng to 3 decimals): the measured walk / drive times from that
-- spot to the curated South Florida places (lib/south-florida-places), computed by lib/local-area
-- on first use and refreshed after 60 days; plus the staff layer — places hidden for this spot,
-- places added by hand, per-place notes, a note about the spot. The listing copywriter is handed
-- this as a VERIFIED block it may quote by name and by minute.
create table if not exists area_facts (
  key          text primary key,            -- "26.122,-80.137"
  lat          double precision not null,
  lng          double precision not null,
  facts        jsonb not null default '{}'::jsonb,   -- { items: AreaItem[], routed: bool }
  edits        jsonb not null default '{}'::jsonb,   -- { hidden: [], added: [], notes: {}, spotNote, by, at }
  computed_at  timestamptz,
  created_at   timestamptz not null default now()
);
alter table area_facts enable row level security;
comment on table area_facts is 'Measured walk/drive times from a spot to the places guests book South Florida for, with staff edits. Read by the listing copywriter (lib/local-area).';

revoke all on public.eve_said, public.eve_reminders, public.area_facts from anon, authenticated;

notify pgrst, 'reload schema';
