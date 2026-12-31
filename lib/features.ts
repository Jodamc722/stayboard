// Single source of truth for pages ("features") AND workspaces (role presets).
// The nav (Shell), the admin console (Users page), and the access gate (middleware) ALL read from
// this file — adding a new page later is a one-line addition to FEATURES (+ add its key to the
// workspace bundles it belongs to) and it automatically gains a per-user on/off toggle.
//
// Access model (fail-open at every layer so nobody is ever locked out by accident):
//   1. WORKSPACE preset — each user has a workspace (ops / cs / gm / data / admin) that defines the
//      set of pages they can see and their landing page. Unknown/missing workspace = 'gm' (all pages).
//   2. Per-user feature OVERRIDES — features[key] === false turns a page off for that user on top of
//      the workspace. The owner (jon@stay-hospitality.com) always has every page.
export type Feature = { key: string; label: string; path: string; group: string }

// Group titles for the /users → Roles grid: the DESKS (lib/desks.ts), in sidebar order. Every
// feature's group is the label of the desk that owns its path (lib/__tests__/desks.test.mjs checks
// it), and every feature MUST name one of these groups — anything else lands in an auto-generated "New tabs" bucket in the grid, so a tab
// can never silently miss the permission editor again.
// 2026-11-20 (Jon: "get rid of tabs that we do not use… think a professional webapp"): eleven groups became
// eight, the same headings the sidebar shows. Only the `group` of each feature below moved with its
// desk; no key, path or level changed, so every role keeps exactly the access it had.
export const GROUP_ORDER = ['GM home', 'Today', 'My Boards', 'Eve', 'Vault', 'Operations', 'Guests', 'Properties', 'Owners & sales', 'Money & team', 'Settings', 'Garden Hotel']

export const FEATURES: Feature[] = [
  // GM HOME (Jon, 2026-12-07: "build a full app homepage for GM… high level KPI"). The business on one
  // page: revenue, reviews, listings (live or not, days since created), owner onboarding, the team and
  // what waits on a decision. A new key on purpose: no role holds a level for it, so out of the box it
  // is the Admin role's ('*') and the owner's, and its data route (/api/gm) is admins only whatever a
  // role is later given.
  { key: 'gm',            label: 'GM home (admins)',  path: '/gm', group: 'GM home' },
  { key: 'command',       label: 'Today (everyone)',  path: '/command', group: 'Today' },
  // The office TV (Bulletin revamp, 2026-12-10): the bulletin board full screen. Same access as Today
  // (LEVEL_FALLBACK), so nobody needs a new setting to put it on the wall.
  { key: 'bulletin-tv',   label: 'Bulletin TV',       path: '/bulletin/tv', group: 'Today' },
  // Live mode (2026-12-10): the ops version for a second screen. Its API is leaders only whatever the level.
  { key: 'bulletin-live', label: 'Bulletin Live (leaders)', path: '/bulletin/live', group: 'Today' },
  // Messages (Jon, 2026-10-16): INTERNAL — what teammates say to you: tags, replies, assignments,
  // alerts. "Inbox" is the guest one (/inbox). The KEYS are the other way round ('inbox' gates
  // /messages, 'messages' gates /inbox) because keys are what per-role permissions are stored
  // against; renaming them would silently reset everyone's access.
  { key: 'inbox',         label: 'Messages — internal (everyone)',  path: '/messages', group: 'Today' },
  // BOARDS (Jon, 2026-12-11: "everyone should have their own board, but a shared one too"): My board, private to each
  // login, and the shared boards they are on, Tasks & Projects first for whoever has it. Everyone (EVERYONE_PAGES).
  { key: 'boards',        label: 'My Boards (everyone)', path: '/boards', group: 'My Boards' },
  // Open loops (Jon, 2026-09-28): the page behind Eve's 'Keeping tabs' — guest asks, problems,
  // promises, unanswered questions, decisions — with Done / Not a loop. Replaces the long roll-up.
  { key: 'loops',         label: 'Open loops (Eve tab)', path: '/loops', group: 'Eve' },
  // Moved off '/' 2026-08-24 (Jon: "home page is a bust"). The KEY stays `home` on purpose — it is
  // what per-role permissions are stored against, so renaming it would silently reset everyone's
  // access to this page. Only the path, label and group moved.
  { key: 'home',          label: 'KPI board',         path: '/kpi', group: 'Money & team' },
  // Eve (2026-08-19, Jon): "Eve should only be for Admin and up users." Registering her as a real
  // feature key replaces the hardcoded jon@-only check that used to live in /api/agent, so she is
  // owner + admin out of the box AND can be switched on for one more role from the Roles grid
  // without a deploy. Migration 045 seeds admin=full and every other role=off.
  { key: 'eve',           label: 'Eve',               path: '/eve', group: 'Eve' },
  // Agent desk (Jon, 2026-12-09): owner only, the page and API check the owner email themselves. Since 2026-12-11 it is the
  // Agents board on My Boards (/agents redirects to /boards?b=agents); the key stays so no stored permission moves.
  { key: 'agents',        label: 'Agent desk (on My Boards)', path: '/agents', group: 'My Boards' },
  // Learning (Learning PR 2, 2026-12-10): proposed rules, live rules and the scoreboard. Follows Eve until a role sets it
  // (LEVEL_FALLBACK); the page and its API also require Jon or a teacher (lib/eve/learning-tab learnerOf).
  { key: 'learning',      label: 'Learning',          path: '/learning', group: 'Eve' },
  { key: 'reservations',  label: 'Reservations',      path: '/reservations', group: 'Guests' },
  { key: 'reservation-emails', label: 'Front-Desk Notices', path: '/reservation-emails', group: 'Guests' },
  { key: 'messages',      label: 'Inbox — guest threads', path: '/inbox', group: 'Guests' },
  { key: 'reviews',       label: 'Reviews',           path: '/reviews', group: 'Guests' },
  // The Calls desk since 2026-09-08 — pre-arrival, bad-review recovery and post-checkout calls on
  // one page. The KEY is unchanged, so every role's existing permission still applies.
  { key: 'welcome-calls', label: 'Calls desk',       path: '/welcome-calls', group: 'Guests' },
  { key: 'guidebooks',    label: 'Guidebooks',        path: '/guidebooks', group: 'Properties' },
  { key: 'claims',        label: 'Claims',            path: '/claims', group: 'Guests' },
  // Guest orders (2026-08-24, Jon): the pre-arrival "vending machine" — approve, charge, push.
  // The guest form (/order/) and the team's live list (/orders-live) are public by design.
  { key: 'guest-orders',  label: 'Guest Orders',      path: '/guest-orders', group: 'Guests' },
  { key: 'faq',           label: 'Property FAQ',       path: '/faq', group: 'Guests' },
  // Guests directory + profiles (2026-08-18, Jon): "a tab where we have all guest info, create a
  // guest profile as well." Aggregated from reservations; VIP on a profile feeds auto-inspections.
  { key: 'guests',        label: 'Guests',            path: '/guests', group: 'Guests' },
  // Contacts (2026-09-14, Jon): the guest list as a MAILING list — and the door to Mailchimp.
  // Separate key from `guests` on purpose: looking a guest up at the front desk and exporting six
  // thousand email addresses are not the same privilege, and should not be granted by one switch.
  { key: 'contacts',      label: 'Contacts',          path: '/contacts', group: 'Guests' },
  // Gated 2026-08-06 (Jon, second pass): guest PII on an auth-only page deserves a role setting.
  // Since 2026-09-28 the bare /salato page is a redirect and this key gates what outlived it: the
  // Salato unit list (/api/salato/units, edited in Users & admin → Settings) and the booking-watch
  // door (/api/salato/watch). The public share/verify links (/salato/share, /salato/verify) stay
  // open — OPEN_PREFIXES wins before the role gate in middleware.
  { key: 'salato',        label: 'Salato settings',   path: '/salato', group: 'Guests' },
  // PARKING (Jon, 2026-10-26): the lots we run ourselves — Eden first: 10 spots sold at $30 a night,
  // 3 held for staff and never sold, a calendar of who is in which spot, and the enforcement chain
  // (flag → 1-hour notice to every in-house guest → tow email drafted). The staff link is /lot/<code>
  // (OPEN_PREFIXES). Path is /lots because /parking/<code> is the 17 West garage-permit vendor link.
  { key: 'parking',       label: 'Parking',           path: '/lots', group: 'Guests' },
  { key: 'plan',          label: 'Today in Ops',      path: '/plan', group: 'Operations' },
  // Upkeep (Jon, 2026-10-03): the recurring programs as a KPI page — late / due soon / on track per
  // unit. Its own key so a role can read it without being able to file tasks from it. Admin and
  // manager inherit it through '*'; other roles get it when somebody switches it on in Roles.
  { key: 'upkeep',        label: 'Upkeep',            path: '/upkeep', group: 'Operations' },
  // THE DBPR INSPECTION CHECKLIST (Jon, 2026-12-02): a live checklist per building, one Breezeway task
  // while a round is open. Its own key so the people doing the inspection can mark lines without the
  // rest of Upkeep: view reads, edit marks lines and closes a round, full picks buildings, people and
  // the interval. Follows Work Orders until a role sets it (LEVEL_FALLBACK). Longest path wins, so
  // /upkeep/dbpr is gated by this key; the same checklist is also a tab on Upkeep.
  { key: 'dbpr',          label: 'DBPR inspection',   path: '/upkeep/dbpr', group: 'Operations' },
  { key: 'maintenance',   label: 'Maintenance',       path: '/maintenance', group: 'Operations' },
  // VENDORS (Jon, 2026-12-02: "create a vendor list in Lighthouse… Make sure everyone gets access"):
  // who to call, by trade and area. Everyone reads it (EVERYONE_VIEW_PAGES); adding and changing a
  // vendor follows Work Orders until a role sets it (LEVEL_FALLBACK).
  { key: 'vendors',       label: 'Vendors (everyone)', path: '/vendors', group: 'Operations' },
  { key: 'schedule',      label: 'Scheduler',         path: '/schedule', group: 'Operations' },
  // STAFF QUESTIONS ON TASKS (Jon via Customer Service, 2026-12-09): "@Stay Help" questions from Breezeway task
  // comments, answered and approved here. Follows the Scheduler until a role sets it (LEVEL_FALLBACK).
  { key: 'task-questions', label: 'Staff questions',  path: '/task-questions', group: 'Operations' },
  { key: 'glitches',      label: 'Glitches',          path: '/glitches', group: 'Guests' },
  // CS REVIEW (Jon via Customer Service, 2026-12-09): claims and glitches waiting on Customer Service's brief and
  // suggestion, and its Flags and Denies nobody has overridden. Follows Claims until a role sets it (LEVEL_FALLBACK).
  { key: 'cs-review',     label: 'CS review',         path: '/cs-review', group: 'Guests' },
  // Lost & Found (Jon, 2026-11-04): what housekeeping found in a unit, pulled from the Slack channel
  // or logged by hand; attach the stay, contact the guest, return / ship / donate.
  { key: 'lost-found',    label: 'Lost & Found',      path: '/lost-found', group: 'Guests' },
  // The refund playbook (2026-09-22, Jon): the ladder, the matrix, the clocks and the training
  // scenarios. Read-only for anyone who handles a guest issue; the money columns still obey the
  // money permission inside the page, so a role without it sees the doctrine and not the dollars.
  { key: 'refunds',       label: 'Making it right',   path: '/refunds', group: 'Guests' },
  { key: 'audits',        label: 'Quality',           path: '/audits', group: 'Operations' },
  { key: 'orders',        label: 'Purchasing',        path: '/orders', group: 'Properties' },
  { key: 'requests',      label: 'Work Orders',       path: '/requests', group: 'Operations' },
  // Blocked Units (2026-08-10, Jon): every unit off the calendar, read live from Guesty's
  // multi-calendar, with the note whoever created the block typed in. An operations page, not a
  // money one — the point is to chase the work behind the block before the nights are gone.
  { key: 'blocked',       label: 'Blocked Units',     path: '/blocked', group: 'Operations' },
  // Projects (2026-08-10, Jon): the ops work that is NOT a task — renovations, rollouts,
  // building onboarding. /project/<token> is the vendor's view and stays public (OPEN_PREFIXES).
  // THE DAILY CHECKLIST (Jon, 2026-09-15): "a time-sensitive checklist that we build based on
  // things that have to happen every single day". Edit rights tick an item; full rights change what
  // is on the list, so the standing list is agreed once and then worked by everybody.
  { key: 'checklist',     label: 'Open & Close',      path: '/checklist', group: 'Operations' },
  // THE OPS BOARD (Jon, 2026-12-10): who owns each recurring ops duty, today's checklist from it, reminders that
  // climb to the backup and the approvals room. View reads, edit ticks; the matrix is Jon and admins only.
  { key: 'ops-board',     label: 'Ops board',         path: '/ops-board', group: 'Operations' },
  // BRIEFS (Jon, 2026-11-25): the morning plans page. Its own key so sending can be limited; its level
  // follows Open & Close until a role sets it (LEVEL_FALLBACK): view reads, edit changes and sends.
  { key: 'briefs',        label: 'Briefs',            path: '/briefs', group: 'Operations' },
  // WEEKLY MEETING (Jon, 2026-12-21: "a team report I can create every Monday for our weekly meeting… review last
  // week's KPIs, bills, pending items" · "operate a lot like the owner reports… an overview GM update and [one] from
  // Yoslenis and Guillermo, so market updates where they get to fill in the data"). Generate a meeting for the week,
  // then each lead adds slides to their own section. Follows Labor until a role sets it (LEVEL_FALLBACK): the page
  // shows the same people and hours the Labor board does, and the market managers who fill in their sections hold
  // Labor. View reads; edit lets a person change the sections they are named on, the action items and the coming-up
  // list. Generating or deleting a meeting, the bills, the topics and other people's sections are admins only (the API).
  { key: 'weekly',        label: 'Weekly meeting',    path: '/weekly', group: 'Operations' },
  // THE BOARD (Jon, 2026-11-06 as "Leadership"; renamed and rebuilt 2026-11-25): tasks, projects, vendors,
  // future projects and the offline listings Lighthouse adds. The key stays 'leadership' so every role
  // keeps the level it had; only the name and the address changed (/leadership redirects).
  { key: 'leadership',    label: 'Tasks & Projects',  path: '/tasks', group: 'Operations' },
  // FF&E Audit (2026-08-10, Jon): one phone link per unit, room by room, EN/ES. A furniture
  // PURCHASING list — deliberately not wired to Breezeway, maintenance or billing.
  { key: 'ffe',           label: 'FF&E Audit',        path: '/ffe', group: 'Properties' },
  // CATALOG (Jon, 2026-10-27: "can we have a Catalog page"): the default onboarding catalog and one per
  // property, each reviewed into an approved replacement list. Its level follows FF&E unless a role
  // sets it on its own (LEVEL_FALLBACK below), so nobody has to be re-permissioned for it to appear.
  { key: 'catalogs',      label: 'Catalog',           path: '/catalogs', group: 'Properties' },
  // Onboarding (2026-09-02, Jon): one public link per NEW unit — details → generated rooms →
  // inventory + room photos — before the unit exists in Guesty; assigned to the listing when it
  // goes live. /onboard/<code> is the phone side and stays public (OPEN_PREFIXES).
  { key: 'onboarding',    label: 'Onboarding',        path: '/onboarding', group: 'Properties' },
  // LINENS (Jon, 2026-11-05: "make sure linen is a tab we can select and give Roberto access"): its own
  // key so it can be switched on without the rest of Onboarding. Longest path wins, so
  // /onboarding/linens is gated by this key. Its level follows Onboarding unless a role sets it
  // (LEVEL_FALLBACK), so nobody who has Linens today loses it.
  { key: 'linens',        label: 'Linens',            path: '/onboarding/linens', group: 'Properties' },
  // OWNER ONBOARDING, FROM SCRATCH (Jon, 2026-11-12): one link per owner — the home, a supplies check, a
  // timeline and the team's report. /join/<code> is the owner's side and stays public (OPEN_PREFIXES).
  { key: 'owner-onboarding', label: 'Owner onboarding', path: '/owner-onboarding', group: 'Owners & sales' },
  // OWNER NOTES (Jon, 2026-12-16): internal notes on conversations with owners and the to-dos from them; Claude adds them
  // from Claude Duet. Its level follows Owner onboarding unless a role sets it (LEVEL_FALLBACK).
  { key: 'owner-notes', label: 'Owner notes', path: '/owner-notes', group: 'Owners & sales' },
  // OWNER CONTACTS (Jon, 2026-12-11: "have a owner contact page with all owner details please pull from guesty like
  // vendor"). Every Guesty owner's details plus what onboarding knows. Owner data is sensitive, so this key is
  // PER_PERSON: admins have it, and otherwise only a person's own setting on /users (or a role that names this
  // key itself) opens it. A role's '*' never does. Jon (12-11): admins plus Bethany, Bernadette, Karla and Ryan.
  // view reads; edit pulls owners from Guesty now and writes the team note.
  { key: 'owners_contacts', label: 'Owner contacts', path: '/owners', group: 'Owners & sales' },
  // THE ADMIN DESK (Jon, 2026-10-26): the administrator's own page — listings not for sale or not
  // connected per channel, offline in Guesty, reply owed, optimization and photo work, blocked units,
  // the per-listing board and the review report. View reads it; edit may rebuild its cache.
  { key: 'admin-desk',    label: 'Admin desk',        path: '/admin', group: 'Properties' },
  { key: 'vault',         label: 'Vault',             path: '/vault', group: 'Vault' },
  // Share Links hub (2026-08-18, Jon): "a place where I can create those links based on
  // properties, units, owners and customize them to show different information." Carries live
  // money data, so like Integrations it is deliberately left out of the ops/cs/data bundles.
  { key: 'share-links',   label: 'Share Links',       path: '/links', group: 'Settings' },
  { key: 'buildings',     label: 'Properties',        path: '/buildings', group: 'Properties' },
  { key: 'listings',      label: 'Listings',          path: '/listings', group: 'Properties' },
  { key: 'optimize',      label: 'Listing Optimizer', path: '/optimize', group: 'Properties' },   // -> /buildings?v=fix; the optimizer itself is per-listing
  // Health Score is a view on /buildings since 2026-09-03 (/buildings?v=health); /health redirects
  // there. The KEY stays so every role's setting still decides who sees the tab.
  { key: 'health',        label: 'Health Score',      path: '/health', group: 'Properties' },
  // Channel connections (Jon, 2026-09-18): every listing × every channel — live, failed,
  // disconnected, suspended or simply not connected — and the daily trigger behind it. View reads
  // the matrix; full runs the check by hand (Refresh). Admin/manager inherit full through '*'.
  { key: 'channels',      label: 'Channels',          path: '/channels', group: 'Properties' },
  // The photo library (Jon, 2026-10-27): every property and unit photo as Guesty holds it — browse,
  // view, download one or a ZIP. View reads and downloads; edit may rebuild the index.
  { key: 'photo-library', label: 'Photo library',     path: '/photos', group: 'Properties' },
  // Lighthouse checking itself. Under Settings rather than Portfolio: it is about the app, not the
  // buildings, and the whole point of moving it off Slack and out of email was to stop app-health
  // noise landing where operational information lives.
  // Business brain (2026-11-10): the nightly unit / maintenance / health tables, read on one page.
  { key: 'brain',         label: 'Business brain',    path: '/brain', group: 'Settings' },
  { key: 'system-health', label: 'System health',      path: '/system-health', group: 'Settings' },
  // Personal read-only API keys (Jon, 2026-09-25). Every role can make their own; a key reads
  // exactly what its owner can see, through /api/v1 only.
  { key: 'api-keys',      label: 'API keys',           path: '/api-keys', group: 'Settings' },
  { key: 'revenue',       label: 'Revenue Center',    path: '/revenue', group: 'Money & team' },
  { key: 'marketing',     label: 'Direct bookings',   path: '/marketing', group: 'Owners & sales' },
  // Billable hours (2026-08-06, Jon): Breezeway task billing by owner + labor vs actual.
  // Money page -> owner/admin-only by default (migration 027 records manager off, like Owner Audit).
  { key: 'billing',       label: 'Billable Hours',    path: '/billing', group: 'Money & team' },
  // Cleaning invoices (Jon, 2026-11-05): the office uploads a vendor invoice and every line is checked
  // against the cleans on record; anything that does not match is flagged before it is paid.
  { key: 'clean-invoices', label: 'Cleaning invoices', path: '/clean-invoices', group: 'Money & team' },
  // Owner projections (2026-08-21, Jon): next season's net owner revenue, editable per month.
  { key: 'projections',   label: 'Projections',       path: '/projections', group: 'Owners & sales' },
  // The boss's Revenue App (stay-hospitalitydrr.netlify.app) inside Lighthouse (Jon, 2026-09-25:
  // "embed this app into my Lighthouse so I can go from this back to my app"). One frame, our nav
  // around it. Its numbers already flow in through lib/revenue-app.ts; this is the screen itself.
  { key: 'revenue-app',   label: 'Revenue App',       path: '/revenue-app', group: 'Money & team' },
  { key: 'reports',       label: 'Owner Reports',     path: '/reports', group: 'Owners & sales' },
  // SALES (Jon, 2026-11-11: "it should be where the owner reports work, but let's create a sales tab…
  // separate, and those builds should live there"). Sales proposals (owner_reports of the sales kind,
  // the same editor, link, PDF and PowerPoint) and the rental CMA and partner packets, for Nick.
  { key: 'sales',         label: 'Sales decks',       path: '/sales', group: 'Owners & sales' },
  // AD STUDIO (Jon, 2026-11-02: "a video editor for ads … prompt, have you write scripts, get
  // previews … think Final Cut Pro but AI, built for custom ads"). View = watch and export; edit =
  // write, voice and change ads; full = delete. Deliberately in no ops/cs/data bundle: admin and GM
  // until Jon hands it to someone.
  { key: 'ads',           label: 'Ad Studio',         path: '/ads', group: 'Owners & sales' },
  // Owner-money page: owner/admin-only by Jon's rule (migration 025 sets manager to off, same as
  // Revenue). Reviewers without a login use /report/owner-audit instead.
  { key: 'owner-audit',   label: 'Statement review', path: '/owner-audit', group: 'Money & team' },
  { key: 'team-schedule', label: 'Weekly Planner',    path: '/team', group: 'Operations' },
  { key: 'cleaners',      label: 'Cleaners',          path: '/cleaners', group: 'Money & team' },
  { key: 'labor',         label: 'Labor',             path: '/labor', group: 'Money & team' },
  // TRAINING (Jon, 2026-10-26): "a training tab — how-to videos for the team, a video + FAQ library we
  // can assign to team." View = watch and finish your own; edit = add items, upload videos, assign;
  // full = archive. The personal links (/learn/<code>) are public by design — the field team has no
  // login — and are listed in OPEN_PREFIXES.
  { key: 'training',      label: 'Training',          path: '/training', group: 'Money & team' },
  // SCORECARDS (Jon, 2026-11-20: "Everything should have a scorecard for things completed and Leaderboard
  // based on KPI"). /scoreboard is the Scorecards page: what each team completed and the people ranked
  // on the team KPI. Its own key because a leaderboard names colleagues: view reads it, and nothing on
  // it can be edited. Its level follows Training (the inspection scoreboard) until a role sets it
  // (LEVEL_FALLBACK), so whoever sees that board today sees this one and nobody else does.
  { key: 'scorecards',    label: 'Scorecards',        path: '/scoreboard', group: 'Money & team' },
  // OUR STORY (Jon, 2026-11-26): "like a history page of our stats" — the team's year in numbers
  // (work done, guests hosted, reviews, messages, calls). Read-only; follows Training until a role sets it.
  { key: 'history',       label: 'Our Story',         path: '/history', group: 'Money & team' },
  // Labor Dashboard (2026-08-10, Jon): the live click-into view behind the daily labor email —
  // day / week / month, per person, with the exceptions leading.
  { key: 'labor-dashboard', label: 'Labor Dashboard',  path: '/labor/dashboard', group: 'Money & team' },
  // Labor settings (2026-08-07): per-market labor% bands, clock-in grace, OT week, attribution
  // gate. Registered here because the build gate caught it unregistered — these thresholds drive
  // the Labor board, the Schedule strip AND the briefs, so it sits in Admin rather than being
  // reachable by anyone who can see /labor.
  { key: 'labor-settings', label: 'Labor Settings',   path: '/settings/labor', group: 'Settings' },
  // Connected apps (Slack, email). Deliberately LEFT OUT of the ops / cs / data bundles below, so
  // out of the box only Admin and GM can reach it — "a few people for now". To give it to someone
  // else, switch them to GM or flip it on for them individually on /users → Edit access.
  { key: 'integrations', label: 'Integrations',       path: '/integrations', group: 'Settings' },
  // THE GARDEN HOTEL (Jon, 2026-09-28): a second business inside Lighthouse — the hotel on
  // Cloudbeds, not the VR portfolio on Guesty. ONE key gates every /garden tab (Today, Rooms &
  // cleans, Calls & verifications, Reports, Setup) because it is one door: either you work the
  // hotel or you do not. Deliberately in no ops/cs/data bundle — admin and GM only until Jon says.
  { key: 'garden',        label: 'Garden Hotel',      path: '/garden', group: 'Garden Hotel' },
]

// ---- Extra permissions: things that are NOT pages. -------------------------------------------
// A FEATURES entry answers "can this person open this tab". These answer "what may this person see
// once they are on a tab they already have". They live in the same `app_users.features` column as
// the per-page overrides, so one JSONB column still holds everything, but they are booleans only —
// off/view/edit/full is meaningless for "may you see a dollar sign".
//
// DEFAULT OFF, ALWAYS. There is no role that grants these; the owner turns each person on by hand
// on /users. That is the whole point (Jon 2026-08-10: "only view of that data should be me ...
// meaning i should be able to toggle on and off per user").
//
// Deliberately no `path:` field — scripts/check-tabs.mjs scrapes this file for `path: '...'` to
// build the route census, and a pathless entry here must not look like a page to it.
// A permission is either a plain on/off, or a CHOICE of named states. Door codes needed the second
// kind: "can this person have one at all" and "do they need someone to approve it" are one decision
// with three answers, not two booleans that can contradict each other.
export type ExtraPerm = {
  key: string; label: string; blurb: string
  /** Absent = boolean. Present = one of these values, first entry is the default. */
  choices?: { value: string; label: string; blurb: string }[]
}
export const EXTRA_PERMS: ExtraPerm[] = [
  { key: 'money', label: 'Dollar amounts',
    blurb: 'See revenue, payroll, wages and margins as amounts. Off = the same boards in percentages.' },
  // DOOR CODES (Jon, 2026-08-26): "It should be dependent on user setting, in the app. Only
  // specific users get codes… all codes released must be approved, except for me, Jon the owner."
  // Default is 'off' and it is the FIRST entry on purpose — a person with no setting yet, a new
  // hire, a row written before this shipped, all resolve to no access rather than to some access.
  { key: 'door_codes', label: 'Door codes', blurb: 'Whether this person can get a door code from Eve, and whether it needs approving first.',
    choices: [
      { value: 'off',    label: 'No access',        blurb: 'Eve will not look one up for them at all.' },
      { value: 'ask',    label: 'Ask for approval', blurb: 'They can request. It parks and goes to the approvals channel in Slack; an approver releases it.' },
      { value: 'direct', label: 'Direct',           blurb: 'The code comes straight back, no approval. Still checked for occupancy and still written to the audit trail.' },
    ] },
  { key: 'door_code_approver', label: 'Approve door codes',
    blurb: 'Can release someone else\u2019s parked request. Nobody can approve their own, whatever this says.' },
  // READ EVERYTHING (Jon, 2026-12-11: "Give eric access read everything in the app"). Opens the owner-only pages and
  // their reads (lib/access canReadAll) to this one person, view only. Never a write, never /private, the vault,
  // integration connects or root invites. Per person, set by the owner only; no role grants it.
  { key: 'read_all', label: 'Read everything',
    blurb: 'Can open the owner-only pages and see what is on them, view only. Cannot change anything there. Never the private tab or the vault.' },
]
export function isExtraPerm(key: string): boolean {
  return EXTRA_PERMS.some(p => p.key === key)
}
/** The allowed values for a choice-style permission, or null if it is a plain boolean. */
export function extraPermChoices(key: string): string[] | null {
  const p = EXTRA_PERMS.find(x => x.key === key)
  return p?.choices ? p.choices.map(c => c.value) : null
}

// ---- Route census (2026-08-06). The build-time check (scripts/check-tabs.mjs, run from
// next.config.mjs) fails the build if a page route is not covered by FEATURES or one of these
// lists — so every new tab is a forced, conscious decision about user settings before it ships.
// Public/share routes (no login). Mirrors middleware.ts isOpenPath — middleware imports from here.
export const OPEN_EXACT = ['/no-access', '/day', '/manifest.json', '/robots.txt', '/book', '/portal']
// NOTE: no apostrophes anywhere in this array. scripts/check-tabs.mjs parses it as text by
// matching single-quoted strings, so one stray apostrophe in a comment swallows every entry after
// it and the build fails claiming a page is unregistered.
export const OPEN_PREFIXES = [
  // /api/ WITH the slash: a bare /api also matched the /api-keys page and skipped its role gate.
  '/login', '/auth', '/api/', '/g/', '/day/', '/guide/', '/r/', '/m/', '/audit/', '/walk/',
  '/field/', '/approve/', '/new-order', '/vendor/', '/delivery', '/owner-orders',
  '/salato/share', '/salato/verify', '/verify/', '/report/', '/favicon', '/project/', '/share/',
  '/order/', '/orders-live',
  // FREE TOOLS (Jon, 2026-11-12). /tools/income, /tools/inventory and /tools/linen are the free
  // calculators an owner or agent can run, email gated before the full quote (app/api/tools).
  '/tools',
  // OWNER JOB LINKS (Jon, 2026-10-07). /job/<token> shows an owner one job with its photos and charge.
  '/job/',
  // WALK REPORTS (Jon, 2026-11-02, the Eden exterior walk). /walks/<code> is the copy of a finished
  // walk the owners get — every line, photos, what is still open. The 16-hex code is the capability.
  // (No apostrophes in this comment: scripts/check-tabs reads this array as text, quote by quote.)
  '/walks/',
  // PROPERTY FAQ FORM (Jon, 2026-12-09). /facts/<code> is the one-unit form a Breezeway "Unit facts check"
  // links to. The 24-hex code is the capability, checked by /api/public/unit-facts on every call.
  '/facts/',
  // APPROVED CATALOG LINK (Jon, 2026-10-27). /catalog/<code> is the read-only approved furniture list for
  // one property; the code is the capability and /api/public/catalog checks it on every call.
  '/catalog/',
  // STARTER KIT REPORT (Jon, 2026-11-10). /kit/<code> is the starter kit report a prospective owner or
  // client opens: every item Stay puts in the home, sized to it, with their choices and Send to Stay.
  // The 20-hex code is the capability, checked by /api/public/starter-kit on every call.
  '/kit/',
  // SALES DECK PHOTOS (Jon, 2026-11-11). /deck-img/ holds the stock photos the sales decks show (the
  // Miami skyline cover), which a prospect opening an /r/ link is not signed in to see.
  '/deck-img/',
  // CATALOG PRODUCT PHOTOS (2026-10-28): the static images the catalog links show. Without this an
  // owner who is not signed in got a redirect to the login page instead of every product photo.
  '/ffe/17west/img/',
  // DIRECT BOOKING (Jon, 2026-10-13). /book is the public booking page: search, price, ID + selfie, pay
  // through Guesty. Its API is /api/public/book, which checks everything server-side.
  '/book/',
  // ONBOARDING INVENTORY (Jon, 2026-09-02). /onboard/<code> is a capability link like /walk and
  // /audit: the code resolves to one onboarding unit, the API checks it on every call.
  '/onboard/',
  '/join/',
  // CREW WALKTHROUGH LINK (Vic 12-18): /inv/<walk key>, the count sheet without the owner code; /api/inv checks the key.
  '/inv/',
  // BOOKING LINKS (Jon, 2026-11-19: "a link where it can function like a Calendly"). /book/<type> is the page a
  // guest or owner picks a time on (lib/booking). No sign-in: the link is the invitation.
  '/book/',
  // FIELD BOARDS (Jon, 2026-08-25). /board/<code> is a share link like any other: the code is the
  // capability and the board carries its own passcode, checked server-side in
  // /api/public/field-board. Open here so a cleaner with no Lighthouse account can open the link
  // their supervisor sent; a signed-in user skips the passcode entirely.
  '/board/',
  // STOCK COUNT LINK (Jon, 2026-09-10): "should be an inventory link that can be managed. They add
  // a count of each item and overwrites what we have in stock." One link, any shelf, no login — the
  // people who can see the shelf are the ones without Lighthouse accounts. The code is the
  // capability and the optional passcode is checked server-side in /api/public/inventory-count.
  '/count/',
  // PHOTO LIBRARY LINK (Jon, 2026-11-05): /library/<code> is the whole photo library, view and
  // download only, for people without a Lighthouse account. The passcode of the link is checked
  // server-side in /api/public/photo-library on every call.
  '/library/',
  // TEAM SCHEDULER LINK (Jon, 2026-09-03): one link per market; picks land in schedule_staged, Submit emails Jon.
  '/scheduler/',
  // PARKING VENDOR LINK (Jon, 2026-09-16): one link per building, sent to the garage that issues
  // the QR codes. The code is the capability and the link carries its own passcode, checked
  // server-side in /api/public/parking. Open here because a garage has no Lighthouse account; a
  // signed-in user skips the passcode and gets the assign-a-spare control the vendor never sees.
  '/parking/',
  // THE GUEST SIDE OF A PARKING PERMIT (Jon, 2026-09-16). /permit/<token> is the stable address
  // written onto the reservation in Guesty, so a guest opens it straight out of their confirmation
  // with no credential of any kind. The 64-character token is the capability and it stops
  // resolving the moment the permit is voided.
  '/permit/',
  // THE STAFF SIDE OF A PARKING LOT (Jon, 2026-10-26): /lot/<code> is the link a person standing in
  // the lot opens on their phone to check or scan a plate, walk the spots and flag the cars that
  // should not be there. No Lighthouse account — the code is the capability, the optional passcode
  // is checked server-side in /api/public/lot, and everything is scoped to that one lot.
  '/lot/',
  // A PERSON'S TRAINING (Jon, 2026-10-26): /learn/<code> lists one person's assigned videos and FAQs
  // on their phone, English or Spanish, with a Done button. No Lighthouse account — housekeepers and
  // technicians do not have one — so the code is the capability, checked in /api/public/training.
  '/learn/',
  // /hire/<code>: the form a new hire fills in after hiring (Jon, 2026-11-25). No login; the code is the key, and nothing it sends does anything until a manager approves it on Training, People.
  '/hire/',
  // HER INSPECTION REPORT (Jon, 2026-11-06: "Personal link shared by supervisor or managers"). /ir/<code>
  // is one housekeeper, five inspections, in her language. No login: the code is the capability,
  // checked in /api/public/inspection-report. Not /r/ because owner reports already live there.
  '/ir/',
  // The did-it-work confirmation after a door-code release. Open on purpose: the people who know
  // whether a code worked are field techs without logins, and a question only answerable by people
  // who were not at the door is a question that never gets a true answer. The token is the auth.
  '/doorcode/worked/',
]
export function isOpenPath(path: string): boolean {
  if (OPEN_EXACT.indexOf(path) >= 0) return true
  for (const p of OPEN_PREFIXES) if (path.startsWith(p)) return true
  return false
}
// Login-required pages that deliberately have NO per-role setting:
// /users gates itself (admin console).
// /stay-window gates itself too (2026-08-17): every mutation on it goes through
// requireLevel('revenue','full'), so a non-revenue user who finds the URL sees the screen and can
// do nothing with it. Kept out of FEATURES so it adds no nav entry without Jon's say-so.
// RESTORED 2026-08-19: it was dropped from this list while app/stay-window/page.tsx still exists,
// which fails scripts/check-tabs.mjs at config load and takes the whole build down.
// /welcome/password is where a magic link lands someone who has no password yet (2026-08-20).
// Login-required by definition — they have just been authenticated — and it is a one-screen
// detour, not a tab, so it deliberately has no role setting.
// /doorcode/<token> is a capability link, not a tab: it is reached from a Slack DM or the Eve
// answer, it enforces its own owner/admin check inside the page, and the token is one-time. It gets
// no role setting because it should never appear in anyone's nav — you arrive at it or you don't.
// NOT in OPEN_PREFIXES on purpose: releasing a door code must require a login, unlike /approve/.
// /front-desk is a view over two gated desks (welcome-calls + reservation-emails); its API requires
// 'view' on either, so it needs no level of its own — whoever can see calls or notices sees it.
// /scoreboard left this list on 2026-11-20: it is the Scorecards page now, gated by the `scorecards` key.
// '/projects' (2026-11-06) and '/leadership' (2026-11-25): redirects to the board at /tasks, which gates itself.
// '/private' (2026-12-11): Jon's private tab. Deliberately NOT a feature key, so no role, per-person setting or API key can
// grant it; the page and its API check the owner email themselves (like /users checks admin).
// '/timecards' (2026-12-14): the daily time card review. Its API lets in only an admin or a market's manager (by login
// email in app_settings timecard_review), so it needs no role setting; managers reach it from the morning email link.
// '/inventory' (2026-12-15): supplies kits, property hubs, shelf. Admin only: the pages and /api/supplies check admin
// themselves (Ivy's spec), so no role can grant it.
// '/given' (2026-12-31): one task Jon gave to one teammate, reached from the Slack message about it. Login required, and the
// page itself checks that the signed-in person is the one it was given to; it shows that one task and nothing else.
export const UNGATED_PAGES = ['/', '/users', '/private', '/stay-window', '/welcome/password', '/doorcode', '/front-desk', '/projects', '/leadership', '/account', '/timecards', '/inventory', '/market', '/team-add', '/ops', '/fixes', '/given']

// ---- Permission LEVELS (2026-08-04). Each DB role (app_roles) assigns one level per feature. ----
// off  = hidden + middleware-blocked (like the old toggle-off)
// view = page loads read-only; mutation APIs reject via requireLevel('edit')
// edit = day-to-day actions (assign, comment, create, mark done)
// full = destructive/settings actions on that tab (delete, policies, share passwords)
export type Level = 'off' | 'view' | 'edit' | 'full'
export const LEVELS: Level[] = ['off', 'view', 'edit', 'full']
const LEVEL_RANK: Record<string, number> = { off: 0, view: 1, edit: 2, full: 3 }

export function normLevel(v: any): Level {
  const s = String(v || '').toLowerCase()
  return (LEVELS as string[]).includes(s) ? (s as Level) : 'off'
}
export function atLeast(have: any, need: Level): boolean {
  return (LEVEL_RANK[normLevel(have)] ?? 0) >= (LEVEL_RANK[need] ?? 0)
}

// A role as stored in app_roles. perms maps featureKey -> level, with optional '*' default.
export type RoleDef = {
  key: string; label: string; blurb?: string; landing: string
  perms: Record<string, string>; is_system?: boolean; sort?: number
}

// A feature that borrows another's level until a role sets it explicitly (new pages that are really
// part of an existing area: nobody should have to touch every role to see them).
// leadership → projects (2026-11-06): the Leadership board REPLACED Projects, so whoever could see
// Projects sees the board until a role says otherwise.
// scorecards → training (2026-11-20): the Scorecards page follows the inspection scoreboard's gate.
const LEVEL_FALLBACK: Record<string, string> = { catalogs: 'ffe', linens: 'onboarding', leadership: 'projects', 'owner-onboarding': 'sales', 'owner-notes': 'owner-onboarding', scorecards: 'training', history: 'training', briefs: 'checklist', vendors: 'requests', dbpr: 'requests', 'task-questions': 'schedule', learning: 'eve', 'bulletin-tv': 'command', 'bulletin-live': 'command', 'ops-board': 'checklist', 'cs-review': 'claims', weekly: 'labor' }
export function roleLevel(role: RoleDef | null | undefined, featureKey: string): Level {
  if (!role || !role.perms || typeof role.perms !== 'object') return 'off'
  // The fallback is followed up to three steps (owner-notes → owner-onboarding → sales), so a page that borrows a
  // borrowed level still opens for whoever has the area.
  let explicit: string | null | undefined = role.perms[featureKey]
  for (let k = featureKey, i = 0; explicit == null && LEVEL_FALLBACK[k] && i < 3; i++) { k = LEVEL_FALLBACK[k]; explicit = role.perms[k] }
  if (explicit != null) return normLevel(explicit)
  const star = role.perms['*']
  return star != null ? normLevel(star) : 'off'
}

// PER-PERSON OVERRIDES (Jon 2026-08-10: "individual settings for user — customise their views vs
// having to assign a role as the only option").
//
// The role is the DEFAULT, not the verdict. `app_users.features` is a JSONB map that may carry a
// level for any feature, and that level wins over whatever the role says. Three accepted shapes,
// because the column already held the first two before levels existed:
//
//   features[key] === false            -> 'off'      (the original per-person hard-off)
//   features[key] === true             -> role level (an explicit "use the role", same as absent)
//   features[key] === 'view'|'edit'|
//                     'full'|'off'     -> that level (the new per-person override)
//
// Anything unrecognised is ignored and the role decides, so a typo can never silently grant access.
// No migration: this reads a column that has existed since the first version of the users table.
export function userOverride(features: Record<string, any> | null | undefined, key: string): Level | null {
  if (!features || typeof features !== 'object') return null
  const v = features[key]
  if (v === false) return 'off'
  if (v === true || v == null) return null
  const s = String(v).toLowerCase()
  return (LEVELS as string[]).includes(s) ? (s as Level) : null
}

/** Which features this person has an explicit override on — so the editor can show role vs custom. */
export function overriddenKeys(features: Record<string, any> | null | undefined): string[] {
  return FEATURES.map(f => f.key).filter(k => userOverride(features, k) != null)
}

// Resolve the full level map for a user: the role's level for each feature, overridden per-person
// where one is set.
// HAND-PICKED FEATURES (Jon, 2026-09-28: "only specific users will get access to the Garden
// drop-down… a different business with different staff… they will be hand-selected. For now, it
// should only be me"). No role, workspace bundle or admin flag grants these — only a per-person
// setting on /users → Edit access (features.garden = view|edit|full), or the superadmin.
export const HAND_PICKED: string[] = ['garden']
// TODAY IS FOR EVERYONE (Jon, 2026-10-07: "make Today available to all users and have it in user
// settings"). These pages are on for every Stay Hospitality login whatever their role says — a role
// can only raise the level, never switch it off. The one way to turn it off is per person: the
// "Today page" switch in Users → person → Edit (features.command = 'off'). Each section on Today is
// still gated by its own API (money, Eve, approvals), so opening the page grants nothing else.
export const EVERYONE_PAGES: string[] = ['command', 'inbox', 'boards']
/** A role's level for an everyone-page is never below full (Today's own buttons each check their own tab). */
// OUR STORY IS FOR EVERYONE TOO (Jon, 2026-11-26: "give everyone access"), but to READ: the floor is
// view, so adding milestones and photos stays with whoever a role gives edit to.
// THE VENDOR LIST TOO (Jon, 2026-12-02: "Make sure everyone gets access"): every login reads it.
export const EVERYONE_VIEW_PAGES: string[] = ['history', 'vendors']
// LOST & FOUND FOR THE WHOLE TEAM (Jon, 2026-12-16: "Give all CCS and all team access to it"): every login can open
// it, log a find, attach the stay, fill the ship-to and estimate the shipping (edit). Choosing the Slack channel and
// the markup setting stay with full. Only an 'off' is lifted, so a role already at view (Partner) stays at view, and
// a per-person "off" on Users → Edit access still wins.
export const EVERYONE_EDIT_PAGES: string[] = ['lost-found']
export function everyoneFloor(key: string, lv: Level): Level {
  if (lv !== 'off') return lv
  return EVERYONE_PAGES.includes(key) ? 'full' : EVERYONE_EDIT_PAGES.includes(key) ? 'edit' : EVERYONE_VIEW_PAGES.includes(key) ? 'view' : lv
}
export function applyHandPicked(levels: Record<string, Level>, features?: Record<string, any> | null): Record<string, Level> {
  for (const k of HAND_PICKED) levels[k] = userOverride(features, k) ?? 'off'
  return levels
}
// PER PERSON, BUT ADMINS TOO (owner contacts, 2026-12-11). Unlike HAND_PICKED an admin has these, but nothing broad
// grants them to anyone else: not a role's '*' (partner_viewer reads every page with it), not a workspace bundle, not a
// fallback. Only a per-person setting, or a role that names the key itself. The admin path (lib/access resolveLevels)
// never calls this, so admins keep full.
export const PER_PERSON: string[] = ['owners_contacts']
export function applyPerPerson(levels: Record<string, Level>, role: RoleDef | null | undefined, features?: Record<string, any> | null): Record<string, Level> {
  for (const k of PER_PERSON) {
    const named = role && role.perms && typeof role.perms === 'object' && role.perms[k] != null ? normLevel(role.perms[k]) : null
    levels[k] = userOverride(features, k) ?? named ?? 'off'
  }
  return levels
}

export function levelsForRole(role: RoleDef | null | undefined, features?: Record<string, any> | null): Record<string, Level> {
  const out: Record<string, Level> = {}
  for (const f of FEATURES) {
    out[f.key] = userOverride(features, f.key) ?? everyoneFloor(f.key, roleLevel(role, f.key))
  }
  return applyPerPerson(applyHandPicked(out, features), role, features)
}

// Legacy fallback when app_roles is missing or the user has no access_role yet: the old
// workspace bundle. Allowed pages map to 'full' — that is what page access meant before levels
// existed (no write gating), so nobody loses ability mid-migration. Fail-open by design.
export function legacyLevels(ws: any, features?: Record<string, any> | null): Record<string, Level> {
  const out: Record<string, Level> = {}
  for (const f of FEATURES) {
    // A per-person override still wins here, so someone can be customised before they are ever
    // assigned a role — otherwise the override would silently do nothing for legacy users.
    out[f.key] = userOverride(features, f.key) ?? (workspaceAllows(ws, f.key) ? 'full' : everyoneFloor(f.key, 'off'))   // workspaceAllows includes EVERYONE_PAGES
  }
  return applyPerPerson(applyHandPicked(out, features), null, features)
}

// Landing for a level map: preferred landing if visible, else first visible page, else /no-access.
export function landingFor(levels: Record<string, Level>, preferred?: string | null): string {
  // '/' is no longer a page, it is a redirect to /plan. Roles saved before 2026-08-24 still hold
  // '/' as their landing; translate it rather than letting the lookup miss and drop them on
  // whatever happens to be the first visible feature.
  if (preferred === '/') preferred = '/command'
  // TODAY IS THE FRONT DOOR (Jon, 2026-10-02: "have page open to today as default"). A landing of
  // /plan (the old default, and the value many saved roles still hold) opens on Today for anyone
  // who can see it; a role that cannot see Today still lands on the board.
  if (preferred === '/plan') {
    const cmd = FEATURES.find(f => f.path === '/command')
    if (cmd && levels[cmd.key] && levels[cmd.key] !== 'off') return '/command'
  }
  if (preferred) {
    const hit = FEATURES.find(f => f.path === preferred)
    if (hit && levels[hit.key] !== 'off') return hit.path
  }
  for (const f of FEATURES) if (levels[f.key] && levels[f.key] !== 'off') return f.path
  return '/no-access'
}

// ---- Workspaces (LEGACY role presets — the fail-open fallback pre-migration-021). ----
export type Workspace = 'admin' | 'gm' | 'ops' | 'cs' | 'data'

export const WORKSPACES: { key: Workspace; label: string; landing: string; blurb: string; pages: 'all' | string[] }[] = [
  { key: 'admin', label: 'Admin',            landing: '/command', blurb: 'Everything + user management', pages: 'all' },
  { key: 'gm',    label: 'GM',               landing: '/command', blurb: 'Everything except admin tools', pages: 'all' },
  { key: 'ops',   label: 'Ops',              landing: '/command',    blurb: 'Field operations: cleans, glitches, audits, orders',
    pages: ['home', 'plan', 'upkeep', 'schedule', 'glitches', 'lost-found', 'audits', 'orders', 'requests', 'leadership', 'ffe', 'catalogs', 'onboarding', 'linens', 'cleaners', 'labor', 'labor-dashboard', 'buildings', 'blocked', 'faq', 'guest-orders', 'api-keys', 'loops'] },
  { key: 'cs',    label: 'Customer Service', landing: '/reservations', blurb: 'Guests: reservations, messages, reviews, calls',
    pages: ['home', 'reservations', 'reservation-emails', 'messages', 'reviews', 'welcome-calls', 'guidebooks', 'faq', 'glitches', 'lost-found', 'requests', 'claims', 'guests', 'guest-orders', 'api-keys', 'loops'] },
  { key: 'data',  label: 'Data',             landing: '/revenue', blurb: 'Money & performance: revenue, channels, reports',
    pages: ['home', 'revenue', 'revenue-app', 'marketing', 'reports', 'health', 'blocked', 'buildings', 'listings', 'claims', 'contacts', 'channels', 'api-keys'] },
]

export function normWorkspace(v: any): Workspace {
  const s = String(v || '').toLowerCase()
  return (['admin', 'gm', 'ops', 'cs', 'data'] as Workspace[]).includes(s as Workspace) ? (s as Workspace) : 'gm'
}

export function workspaceDef(ws: any) {
  const key = normWorkspace(ws)
  return WORKSPACES.find(w => w.key === key) || WORKSPACES[1]
}

// Does this workspace include the page? ('all' or listed). Fail-open on unknown workspace (gm=all).
export function workspaceAllows(ws: any, key: string): boolean {
  if (EVERYONE_PAGES.includes(key)) return true
  const def = workspaceDef(ws)
  return def.pages === 'all' || def.pages.includes(key)
}

export function featureEnabled(features: Record<string, any> | null | undefined, key: string): boolean {
  if (!features) return true
  return features[key] !== false && features[key] !== 'off'
}

// Combined check: the workspace must include the page AND the per-user toggle must not disable it.
export function pageAllowed(ws: any, features: Record<string, any> | null | undefined, key: string): boolean {
  return workspaceAllows(ws, key) && featureEnabled(features, key)
}

// The gated feature that owns a given pathname (longest path match), or null if the path isn't gated.
export function featureForPath(pathname: string): Feature | null {
  let best: Feature | null = null
  for (const f of FEATURES) {
    const match = f.path === '/' ? pathname === '/' : (pathname === f.path || pathname.startsWith(f.path + '/'))
    if (match && (!best || f.path.length > best.path.length)) best = f
  }
  return best
}

// Where to send this user: their workspace landing page if allowed, else the first allowed page.
export function firstEnabled(features: Record<string, any> | null | undefined, ws?: any): string {
  const def = workspaceDef(ws)
  const landing = FEATURES.find(f => f.path === def.landing)
  if (landing && pageAllowed(ws, features, landing.key)) return landing.path
  for (const f of FEATURES) if (pageAllowed(ws, features, f.key)) return f.path
  return '/no-access'
}
