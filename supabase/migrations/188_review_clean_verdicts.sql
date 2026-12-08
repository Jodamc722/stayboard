-- 188: was a low guest cleanliness rating about the clean? (Jon, 2026-12-08: "it should be smart enough to
-- remove reviews that were clearly out of her control"). One row per low (4 or under) Airbnb cleanliness
-- rating: the reader's verdict and reason (lib/review-fault), and a manager's call when they overrule it.
-- The team scorecard counts a rating against the cleaner unless the verdict (or the manager) says it was not
-- about the clean.
create table if not exists review_clean_verdicts (
  review_id text primary key,
  rating numeric,
  verdict text not null,            -- her_clean | not_her_clean | mixed
  reason text,
  decided_by text not null,         -- ai | rule
  model text,
  decided_at timestamptz not null default now(),
  manager_call text,                -- count | exclude | null
  manager_by text,
  manager_at timestamptz
);
alter table review_clean_verdicts enable row level security;
