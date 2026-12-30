// THE DESKS — the one map of the app (Jon, 2026-09-29).
//
// "Break it down into simple tabs… data need to all connect and pull from one centralized truth
// source." Then: "I want this app to be primary ops, guest experience, listing optimization, owner
// reporting and onboarding, review management, team management and operational KPI management",
// built so the team sees the work and Eve can learn it and, in time, run it.
//
// So the app is Today, Eve, and seven desks, one per job, plus an Admin desk behind a gear. Each desk
// owns its pages ("views"). The sidebar lists every page under its desk's heading (2026-09-30: no
// strip across the top — "pages are buried"), the roles grid groups permissions by desk, the Jump box searches views, and Eve's
// map of the app reads the same list. Nothing else keeps its own copy of the nav.
//
// Rules that keep this honest (lib/__tests__/desks.test.mjs enforces them on every test run):
//   - Every feature path in lib/features.ts belongs to exactly one desk (a view, a `match` of a
//     view, or an `also` path), and its `group` there is that desk's label.
//   - No path belongs to two desks.
//   - A view is drawn only if the person can open it; a desk shows only if one of its views does.
//
// Permissions do NOT live here. Who may open a page is still the feature key and its level
// (lib/features.ts, enforced by middleware and every API route). Moving a view between desks
// changes where it is found, never who can open it.
//
// No JSX and no imports, so plain-node tests and the build census can read it. Icons are chosen
// in components/Shell.tsx by desk key.
//
// 2026-11-20: the seven desks became five headings (Operations, Guests, Properties, Owners & sales,
// Money & team) with Today and Eve above them and Settings behind the gear. The rules above did not
// change; what changed is that a view is now either a sidebar row or `jump: true` (see DeskView).

export type DeskView = {
  to: string
  label: string
  /** Hover text for the tab: what you do there, in a line. */
  hint: string
  /** Off the sidebar (2026-11-20): reachable by Jump (⌘K), by links and by its URL, with the same
   *  permissions as before, but not drawn as a row. A row is either in the menu or it is not: this
   *  replaced `more` (the "+N more" line of 2026-11-09), which folded rows instead of deciding. */
  jump?: boolean
  /** Other paths that light this tab up (sub-pages, old URLs, redirects). */
  match?: string[]
}

export type Desk = {
  key: string
  label: string
  /** One line for the sidebar hover and the Jump box. */
  blurb: string
  views: DeskView[]
  /** Paths that belong to the desk without a tab of their own (parked or redirect pages). */
  also?: string[]
}

// 2026-11-20 (Jon: "get rid of tabs that we do not use… think a professional webapp")
//
// From the full app audit: "We need a full audit of the app, want to clean it up, get rid of tabs that
// we do not use, consolidate them or rebuild them", "organized and easy to use". The sidebar had grown
// to 58 rows in 11 groups, 21 of them behind "+N more". PHASE 1 (this change) regroups, relabels and
// hides; it merges no page, changes no route, adds no redirect and touches no permission.
//   - The menu is Today and Eve, five headings with 28 rows between them, and Settings behind the gear:
//     31 rows, every one of them always visible. No "+N more", nothing folded (Jon, 2026-09-30: "hate
//     the drop downs", "pages are buried").
//   - The other 27 pages are `jump: true`: off the sidebar, still in Jump (⌘K), still at their URL,
//     still gated by the same feature key. The 30-day usage read behind the choice: nobody on the team
//     opened /links, /sales/projections, /catalogs, /guests, /contacts, /marketing, /revenue-app,
//     /projections, /brain, /orders, /system-health, /training, /guest-orders, /front-desk, /revenue,
//     /cleaners or /audits. To put a page back on the menu, delete its `jump: true`.
//   - Week plan, Open & Close, Blocked units and Lost & Found stay as rows of their own: Jon asked for
//     each by name, and merging them is a decision he has not made.
//   - A row is called what the person looks for: /plan is "Ops board" (it said "Today board" beside a
//     page called Today), Reviews sits with Guests, the listing administrator's page (/admin) and
//     new-unit setup (/onboarding) sit with Properties, Labor is the Team row beside the money pages.
export const DESKS: Desk[] = [
  {
    // GM HOME (Jon, 2026-12-07: "build a full app homepage for GM… the GM page should be high level
    // KPI. Revenue, Admin, Review scores… team, onboarding owners… Verify if listing live, how long
    // from created"). A row of its own above Today, drawn only for someone who may open it (admins),
    // so for everyone else the sidebar still starts at Today.
    key: 'gm', label: 'GM home',
    blurb: 'The business on one page: revenue, reviews, listings, owner onboarding, the team and what is waiting on a decision.',
    views: [
      { to: '/gm', label: 'GM home', hint: 'High-level KPIs and what is waiting on a decision: revenue, reviews, listings live or not, owner onboarding, the team' },
    ],
  },
  {
    key: 'today', label: 'Today',
    blurb: 'The day on one page: what to decide, fix and clear across every desk, and what is yours.',
    views: [
      { to: '/command', label: 'Today', hint: 'The day on one page: decide, fix, clear, and what is yours' },
      { to: '/bulletin/tv', label: 'Bulletin TV', hint: 'The bulletin board full screen for the office TV: today by building, wins, guest love, people', jump: true },
      // Bulletin Live (PR 207, leaders only): the same screen, live. Was in no desk, which failed desks.test since 207.
      { to: '/bulletin/live', label: 'Bulletin Live', hint: 'The bulletin board live for leaders: who is working, on break, and today by building', jump: true },
      // Messages was never a row of its own up here: it is the Messages line with its badge at the foot of the sidebar.
      { to: '/messages', label: 'Messages', hint: 'Internal — what teammates said to you: tags, replies, assignments, alerts — open until you deal with it', jump: true },
    ],
  },
  {
    // MY BOARDS IS ITS OWN TAB (Jon, 2026-12-11: "My Boards should be stand alone tab"). My board for every
    // login, and the shared boards they are on (Tasks & Projects first). The Agent desk folded in the same day (Jon:
    // "the agent desk and my board should combine"): for the owner it is the Agents board here, and /agents redirects.
    key: 'boards', label: 'My Boards',
    blurb: 'My board, private to you, and the boards you share: priority lanes, areas, due dates, subtasks; email, Slack, your Lighthouse work and the agent team as cards.',
    views: [
      { to: '/boards', match: ['/agents'], label: 'My Boards', hint: 'My board, private to you, and the boards you share: email, Slack, your Breezeway tasks, glitches and approvals as cards; the agent desk and its feed for the owner' },
    ],
  },
  {
    // Eve is her own tab (Jon, 2026-09-30: "I think Eve should be its own individual tab").
    // 2026-12-09 (Jon: "Clean up the eve tab, also this is a mess"). The Agent desk row left this tab on 2026-12-11: it is
    // the Agents board on My Boards now (tasks, statuses, feed, owner only), and /agents redirects there.
    key: 'eve', label: 'Eve',
    blurb: 'Eve’s own page — what she needs from a person, what she is watching, her questions — and what the agents learned. The agent desk is on My Boards.',
    views: [
      // Jon's private tab (Jon, 2026-12-11): owner only (Shell hides the row; the page and API check the owner email).
      { to: '/private', label: 'Private', hint: 'Only you: your private tracker' },
      { to: '/eve', label: 'Eve', hint: 'What Eve needs from a person, what she is watching in Slack, her questions — and chat with her', match: ['/loops'] },
      // Learning PR 2 (2026-12-10): rules the agents learned from the team's edits, waiting for approval, live, and the scoreboard.
      { to: '/learning', label: 'Learning', hint: 'Rules the agents learned from your team’s edits: approve or reject proposals, retire live rules, see the scoreboard', jump: true },
    ],
  },
  {
    // Its own tab (Jon, 2026-12-23: "make it accessible and viewable on the tabs and should be simple"). It was in Jump only.
    // Drawn for whoever's role opens the page; what is inside still needs the owner to let them in, and their PIN.
    key: 'vault', label: 'Vault',
    blurb: 'Logins and passwords: open it with your PIN, search, copy. Every open and copy is logged.',
    views: [
      { to: '/vault', label: 'Vault', hint: 'Logins and passwords: open it with your PIN, search, copy. Every open and copy is logged' },
    ],
  },
  {
    key: 'operations', label: 'Operations',
    blurb: 'The field: the ops board, the cleaning schedule and week plan, Open & Close, maintenance, blocked units, upkeep and Tasks & Projects.',
    views: [
      { to: '/plan', label: 'Ops board', hint: 'Every unit’s work today against the 4pm deadline; assign and add tasks. The command center is a tab' },
      { to: '/market', label: 'Market desk', hint: 'Your market(s): today’s work, the schedule and the morning brief' },
      { to: '/schedule', label: 'Schedule', hint: 'Turnovers by day: stage, assign and push to Breezeway' },
      { to: '/task-questions', label: 'Staff questions', hint: 'Crew questions tagged @Stay Help on Breezeway tasks: draft, approve and post the answer' },
      // Scheduling sits together (Jon, 2026-09-30: "Scheduler — all the scheduling features").
      // OFF THE SIDEBAR 2026-12-07 (Jon: "get rid of open and close and week plan"). Still a page: in Jump and
      // at its link, and the Scheduler's week draft covers the planning.
      { to: '/team', label: 'Week plan', hint: 'Who works which day, by trade and market, with the 14-day forecast', jump: true },
      // Open & Close (Jon, 2026-10-19): the opening and closing roadmap — gates with their real rows, carry-over, handover, print sheet.
      // Briefs (Jon, 2026-11-25: "Need market plans… This should be in ops" · "We should have a briefs page").
      { to: '/briefs', label: 'Briefs', hint: 'The morning plan for Ops, Broward, Miami, North and Customer Care: top priorities, the schedule, arrivals, VIPs, cleans, cleans not assigned, glitches, claims. Add a note or change it before it goes out' },
      // Weekly meeting (Jon, 2026-12-21): the Monday team report. Drawn only for whoever may open it (admins until a role is given it).
      { to: '/weekly', label: 'Weekly meeting', hint: 'The Monday team report: last week\'s KPIs, hours against tasks, bills, pending items, topics and action items' },
      // OFF THE SIDEBAR 2026-12-07 (Jon: "get rid of open and close and week plan"). Still in Jump and at its link.
      { to: '/checklist', label: 'Open & Close', hint: 'Opening and closing roadmap: who is in, every clean has a person, extensions, arrivals, glitches — sign off, carry to tomorrow, print', jump: true },
      { to: '/ops-board', label: 'Ops board', hint: 'Who owns each recurring ops duty, today\'s duties to tick, and reminders to the owner and backup', jump: true },
      { to: '/maintenance', label: 'Maintenance', hint: 'Work orders, open Breezeway maintenance and glitches in one aged list', match: ['/requests'] },
      // Vendors (Jon, 2026-12-02): the vendor list, open to everyone, beside the work it is called for.
      { to: '/vendors', label: 'Vendors', hint: 'Who to call, by trade and area: plumbers, A/C, roofing, pest, linen, staffing — with the phone number' },
      // OFF THE SIDEBAR 2026-12-07 (Jon: "I also want to get rid of useless tabs"): nobody opened it in the
      // 14 days to Dec 7. Still a page: in Jump, at its link, on Today's lane and in the Open & Close roadmap.
      { to: '/blocked', label: 'Blocked units', hint: 'Units off the calendar right now, longest first, with the block note', jump: true },
      // Upkeep (Jon, 2026-10-03): the recurring programs — PM, deep cleans, A/C filters and coils, batteries, inspections, FF&E — late / due soon / on track, per unit.
      { to: '/upkeep', label: 'Upkeep', hint: 'PM audits, deep cleans, A/C filters & coils, batteries, inspections, FF&E — what is late, due soon and on track, per unit' },
      // Renamed and rebuilt 2026-11-25 (Jon: "revamp that… let's rename it too"): it was "Leadership" at /leadership.
      { to: '/tasks', label: 'Tasks & Projects', hint: 'Tasks, projects, vendors and future projects, plus the listings that are offline; who, when and how urgent; group by due date, person or property', match: ['/projects', '/leadership'] },
      { to: '/audits', label: 'Quality', hint: 'Unit walks and what they found, dispatched to Breezeway', jump: true },
    ],
  },
  {
    key: 'guests', label: 'Guests',
    blurb: 'Every guest touch: the inbox, calls, reservations, glitches, claims, lost & found, reviews and parking.',
    views: [
      { to: '/inbox', label: 'Inbox', hint: 'Guest inbox — Guesty and Talkroute threads, who is waiting on a reply, and sentiment' },
      { to: '/welcome-calls', label: 'Calls', hint: 'Calls owed today: welcome, recovery and post-checkout' },
      { to: '/reservations', label: 'Reservations', hint: 'Arriving, departing, in-house and upcoming bookings' },
      { to: '/glitches', label: 'Glitches', hint: 'Guest-reported problems: fix, refund advice, vendor, history and patterns', match: ['/refunds'] },
      { to: '/cs-review', label: 'CS review', hint: 'Claims and glitches waiting on Customer Service, and its Flags and Denies to override or act on' },
      { to: '/claims', label: 'Claims', hint: 'Damage claims with the filing countdown per channel' },
      // BACK ON THE SIDEBAR (Jon, 2026-12-16: "Also ensure the Lost and Found tab is in the panel"). It went to Jump
      // only on 2026-12-07; it is a Guests row again, for everyone (lib/features EVERYONE_EDIT_PAGES).
      { to: '/lost-found', label: 'Lost & Found', hint: 'Items found in units, read from the lost-and-found Slack channel: attach the stay, contact the guest, ship (address lookup, shipping estimate) or close' },
      { to: '/reviews', label: 'Reviews', hint: 'Reply, see failing units and buildings, and the jobs feedback created' },
      // Parking (Jon, 2026-10-26): the lots we sell and enforce ourselves — Eden first.
      { to: '/lots', label: 'Parking', hint: 'Our lots: the calendar of spots, who is parked where, the staff link, and the cars that should not be there' },
      // Kept on the menu (2026-11-20): 12 team opens by 3 people in 30 days. Used, so not hidden.
      { to: '/reservation-emails', label: 'Front-desk notices', hint: 'Arrival notices for buildings with a front desk' },
      { to: '/faq', label: 'Property FAQ', hint: 'Per-unit knowledge: facts, FAQs, how-tos and key details', jump: true },
      { to: '/guest-orders', label: 'Guest orders', hint: 'Pre-arrival orders, links, catalog, stock and coupons', jump: true },
      { to: '/guests', label: 'Guests', hint: 'Guest directory and profiles (VIP, tags, notes)', jump: true },
      { to: '/contacts', label: 'Email list', hint: 'Past guests as a mailing list: filters, export, Mailchimp', jump: true },
    ],
    // /front-desk lost its tab (Jon, 2026-10-02: "it feels like a double") — its arrival cards live on
    // Today now; the page still answers for the link from that lane.
    also: ['/salato', '/front-desk'],
  },
  {
    key: 'properties', label: 'Properties',
    blurb: 'The buildings and units: health and fix-next, copy and photos, guidebooks, the listing administrator’s desk and new-unit setup.',
    views: [
      { to: '/buildings', label: 'Properties', hint: 'Buildings and units: health, fix next, copy and photos; unit pages open from here', match: ['/listings', '/optimize', '/health'] },
      // Back on the menu the same morning (Jon, 2026-11-20: "map can't find… should be in properties").
      // 2026-12-07 (Jon: "Lets keep map and add a robust multicalendar to it"): the multi-calendar sits under
      // the map and the two filter each other, so the row says both and moves up to second.
      // Later that evening ("The map should be a tab on the page vs showing at top, multi cal should be full
      // page"): the calendar is the page and the map is its second tab, so the row leads with the calendar.
      { to: '/buildings/map', label: 'Calendar & map', hint: 'The multi-calendar as a full page (stays, blocks, short gaps, each night\'s occupancy) with the property map as its second tab' },
      { to: '/guidebooks', label: 'Guidebooks', hint: 'Guest guidebooks by building: build, fix and push to Guesty' },
      // The administrator's working page (Jon, 2026-10-26: "a full admin dashboard page that directs our
      // administrator"). It is listing work, so it is a Properties row; Settings is the gear.
      { to: '/admin', label: 'Listing desk', hint: 'What needs an administrator today: listings not for sale or not connected, reply owed, optimization and photo work, blocked units — and the review report' },
      { to: '/onboarding', match: ['/onboarding/quick'], label: 'Unit setup', hint: 'New-unit inventory links: rooms, counts, photos and the buy list' },
      { to: '/channels', label: 'Channels', hint: 'Which listing is live on which channel, and what broke', jump: true },
      { to: '/photos', label: 'Photos', hint: 'The photo library: every property and unit photo, full size — view, pick, download as a ZIP', jump: true },
      // Kept on the menu (2026-11-20): Jon asked for Linens as a tab for Roberto (2026-11-05) and it is in use.
      { to: '/onboarding/linens', label: 'Linens', hint: 'Your linen standard, and the linen order for any set of units' },
      // Catalog (Jon, 2026-10-27): the default onboarding catalog and one per property — approved replacement lists with links.
      { to: '/catalogs', match: ['/catalog'], label: 'Catalog', hint: 'Approved furniture and amenity catalogs per property, with the links to buy from; build one from a listing’s photos', jump: true },
      { to: '/orders', label: 'Purchasing', hint: 'Buying desk: approve, buy, receive and install', jump: true },
    ],
    also: ['/ffe'],
  },
  {
    // SALES & MARKETING (Jon, 2026-11-11: "move Ad Studio to the sales and marketing section"). One
    // section for winning owners and filling the calendar: sales decks and the projections library,
    // Ad Studio, the direct-booking numbers, the guest email list, guest profiles and the photo library.
    // (Marketing was its own section from 2026-11-10; Sales from 2026-11-11.)
    // 2026-11-20: Owner reports joined it and the heading became "Owners & sales": winning an owner,
    // onboarding them and reporting to them, in that order.
    key: 'owners', label: 'Owners & sales',
    blurb: 'Winning owners and keeping them: sales decks and building packages, owner onboarding, owner reports and Ad Studio.',
    views: [
      { to: '/sales', label: 'Sales', hint: 'Proposals and building packages: floor-plan rental comparisons, comps, the agent partner program; keynote and magazine from one link' },
      // ONBOARDING COST (Jon, 2026-11-20: "build a cheat sheet for average onboarding cost… this is for sales… build it in app").
      { to: '/sales/onboarding-cost', label: 'Onboarding cost', hint: 'What a new unit costs to get guest-ready: linen at par, the onboarding clean and inventory, from the unit’s beds, kitchen and appliances' },
      // OWNER ONBOARDING (Jon, 2026-11-12: "the owner onboarding link should be under sales, post signature").
      { to: '/owner-onboarding', label: 'Owner onboarding', hint: 'After the agreement is signed: the owner’s link and intro email, then their home, supplies, W-9 and ACH, the timeline and the handoff to accounting' },
      // ONBOARDING TO-DOS (Jon, 2026-12-16): every owner in onboarding, what is next, when to follow up, notes organised by AI.
      { to: '/owner-onboarding/board', label: 'Onboarding board', hint: 'Every home being set up and every step: paperwork, photos, fee, taxes, automations, PriceLabs, channels; add tasks and tick them off' },
      { to: '/owner-onboarding/todos', label: 'Onboarding to-dos', hint: 'Every owner in onboarding: what is next, when to follow up, open to-dos and notes; add rough notes and AI turns them into a clean note and to-dos' },
      // OWNER NOTES (Jon, 2026-12-16): what was said with each owner, and what we owe them.
      { to: '/owner-notes', label: 'Owner notes', hint: 'Internal notes on calls, mail and meetings with owners, and the to-dos that came out of them' },
      // OWNER CONTACTS (Jon, 2026-12-11: "have a owner contact page with all owner details please pull from guesty like vendor").
      { to: '/owners', label: 'Owner contacts', hint: 'Every owner from Guesty: email, phone, mailing address and units, with the LLC, fee, agreement, W-9 and ACH from onboarding' },
      { to: '/reports', label: 'Owner reports', hint: 'Owner reviews, projections and onboarding decks (sales decks are on the Sales tab)' },
      { to: '/ads', label: 'Ad Studio', hint: 'Video ads: write from a brief, edit scenes on a timeline, add the voice and music, export for any platform' },
      { to: '/sales/projections', label: 'Projections library', hint: 'Every building’s floor plans and rental projections, edited in one place; new decks start from them', jump: true },
      { to: '/projections', label: 'Projections', hint: 'Next season’s owner revenue model behind the projection decks', jump: true },
      { to: '/marketing', label: 'Direct bookings', hint: 'Direct bookings by the date they were made, vs the period before and last year; the partner share link', jump: true },
    ],
  },
  {
    // THE MONEY PAGES TOGETHER (Jon, 2026-09-30: "owner statement audits are kind of like financials
    // or billables, so making sure that it's just clear and visible").
    // 2026-11-20: payroll and the people it pays sit beside them, so the heading is "Money & team".
    key: 'money', label: 'Money & team',
    blurb: 'The money pages and the team behind them: owner statements, billable hours, revenue, labor and the team scorecards.',
    views: [
      { to: '/owner-audit', label: 'Statements', hint: 'Owner statements checked against bookings — review, approve, sign off' },
      // EXPEDIA SPLIT (Jon, 2026-12-16: "Build the Expedia fee split into Lighthouse, then let's test and audit").
      // Under Statement review's permission: view to look, edit to split.
      { to: '/owner-audit/expedia-split', label: 'Expedia split', hint: 'Paid Expedia bookings: split the Service line into Cleaning fee + Revenue Fee in Guesty, audit the splits already made, and set the Expedia cleaning fee per unit type' },
      { to: '/billing', label: 'Billing', hint: 'Owner billables: ops review, then final review, then export' },
      // The Revenue row is the page the team opens: the booked-revenue report at /revenue/sales. The older
      // Revenue Center (/revenue) had no opens in the 30-day read and is in Jump.
      // OFF THE SIDEBAR 2026-12-07: no opens in 14 days, and GM home (/gm) now leads with these numbers and
      // links straight here. Still in Jump and at its link.
      { to: '/revenue/sales', label: 'Revenue', hint: 'Booked today, this week and this month vs last year; channel mix; units behind pace; cancellations', jump: true },
      { to: '/labor', label: 'Team', hint: 'Payroll against cleans: cost per clean, people, days and the dashboard' },
      // SCORECARDS (Jon, 2026-11-20: "Everything should have a scorecard for things completed and
      // Leaderboard based on KPI"). A row, not a Jump page: it is the page the morning briefs link to.
      { to: '/scoreboard', label: 'Scorecards', hint: 'What each team completed yesterday and in the last 7 days, and the people ranked on the team KPI: admin, guest support, housekeeping, maintenance, inspections, reviews' },
      { to: '/clean-invoices', label: 'Cleaning invoices', hint: 'Upload a vendor cleaning invoice — every line checked against the cleans on record, mismatches flagged before it is paid', jump: true },
      { to: '/revenue', label: 'Revenue Center', hint: 'Revenue, occupancy, ADR and RevPAR by building and unit, with the checks behind them', jump: true },
      { to: '/revenue-app', label: 'Revenue App', hint: 'The Revenue App, where budgets and forecasting live', jump: true },
      { to: '/cleaners', label: 'Cleaners', hint: 'Each cleaner’s last 90 days: pace, same-day rate and quality', jump: true },
      // Training (Jon, 2026-10-26): how-to videos and FAQs, English and Spanish, assigned to people.
      // Our Story (Jon, 2026-11-26): the team's year in numbers and the living timeline.
      { to: '/history', label: 'Our Story', hint: 'The year in numbers — jobs finished, cleans, maintenance, inspections, guest stays, reviews, messages, calls — and the timeline of how we got here', jump: true },
      // Back on the menu (Jon, 2026-12-07: "where are the portals and where can I find that" — it was only in Jump).
      { to: '/training', label: 'Team portals', hint: 'Every team member: their portal, KPIs, cleans, inspections, documents and details — plus the training course, in English and Spanish' },
      // Team scoreboard (Jon, 2026-11-06: "a scoreboard for our team, a way to organize the feedback, read
      // the inspection and be able to share the inspection reports with the girls"). Gated by training.
      { to: '/training/scoreboard', label: 'Inspection scoreboard', hint: 'Housekeepers ranked by inspection score, reports to send every 5 inspections, feedback to follow up, every inspection to read', jump: true },
    ],
    // The KPI board stays parked (Jon, 2026-09-09: "hide that for now") until it is rebuilt on the
    // shared numbers; it still belongs here.
    also: ['/kpi'],
  },
  {
    // SETTINGS, BEHIND THE GEAR. The key stays `admin`; the one row is Users & admin (/users), which
    // holds people, roles and every setting. The other admin pages are in Jump.
    key: 'admin', label: 'Settings',
    blurb: 'People and roles and every setting — plus, from Jump, the business brain, system health, share links and API keys.',
    views: [
      { to: '/users', label: 'Users & admin', hint: 'People, roles and every setting' },
      { to: '/brain', label: 'Business brain', hint: 'Which apartments need a decision, what keeps failing, owners, and data gaps', jump: true },
      { to: '/system-health', label: 'Health', hint: 'Is everything working: syncs, feeds and the daily self-audit', jump: true },
      { to: '/links', label: 'Share links', hint: 'Every share link and passcode in one list', jump: true },
      { to: '/fixes', label: 'Fixes', hint: 'Wrong numbers reported with the Fix button: what the agent found, and data or code fixes waiting for an admin to approve', jump: true },
      { to: '/api-keys', label: 'API keys', hint: 'Your personal read-only keys for the API', jump: true },
    ],
    also: ['/integrations', '/settings/labor', '/stay-window'],
  },
]

// THE ARCHIVE (Lighthouse revamp PR 7, 2026-12-10; Jon approved the PR order). Pages nobody opened in the 30 days to
// 2026-12-10 (Supabase user_activity, kind 'page'). They were already off the sidebar, owned by a desk through `also` or
// a view's `match`, and the Jump box could not find them. Archived means: still a page, same desk, same feature key and
// permission, reachable by URL and by Jump under an "Archive" heading, and the page says it is archived.
// /task-questions (Staff questions) was on the zero-views list but only shipped on 2026-12-09 (PR 189), so it stays a row.
export type ArchivedPage = { to: string; label: string; hint: string }
export const ARCHIVE: ArchivedPage[] = [
  { to: '/kpi', label: 'KPI board', hint: 'The old KPI board. Today and the desks carry these numbers now' },
  { to: '/loops', label: 'Open loops', hint: 'The old open-loops list. Eve carries what needs a person now' },
  { to: '/refunds', label: 'Making it right', hint: 'Refund advice. Glitches carries it per glitch now' },
  { to: '/requests', label: 'Work orders', hint: 'The old work-order list. Maintenance carries work orders now' },
  { to: '/ffe', label: 'FF&E audit', hint: 'Furniture, fixtures and equipment audit by unit' },
  { to: '/health', label: 'Health score', hint: 'The old unit health score. Properties carries it now' },
  { to: '/integrations', label: 'Integrations', hint: 'Connected systems and their status' },
  { to: '/salato', label: 'Salato settings', hint: 'Settings for the Salato units' },
  { to: '/front-desk', label: 'Front desk', hint: 'The front-desk page' },
]

export function isArchived(path: string | null | undefined): ArchivedPage | null {
  const p = String(path || '')
  return ARCHIVE.find(a => p === a.to || p.startsWith(a.to + '/')) || null
}

/** The rows the sidebar draws for a desk: its views that are not Jump-only. */
export function menuViews(desk: Desk): DeskView[] {
  return desk.views.filter(v => !v.jump)
}

function covers(path: string, p: string): boolean {
  return path === p || path.startsWith(p + '/')
}

/**
 * The desk and view a path belongs to. The longest matching path wins, so /onboarding/linens can be
 * its own view without /onboarding swallowing it, and /labor/dashboard stays on the Labor tab.
 * `view` is null for an `also` path (the desk owns it, no tab lights up).
 */
export function deskForPath(path: string | null | undefined): { desk: Desk; view: DeskView | null } | null {
  const p = String(path || '')
  if (!p) return null
  let best: { desk: Desk; view: DeskView | null; len: number } | null = null
  for (const desk of DESKS) {
    for (const view of desk.views) {
      for (const m of [view.to].concat(view.match || [])) {
        if (covers(p, m) && (!best || m.length > best.len)) best = { desk, view, len: m.length }
      }
    }
    for (const a of desk.also || []) {
      if (covers(p, a) && (!best || a.length > best.len)) best = { desk, view: null, len: a.length }
    }
  }
  return best ? { desk: best.desk, view: best.view } : null
}

/** Every path a desk claims, for the tests and the build census. */
export function deskPaths(desk: Desk): string[] {
  const out: string[] = []
  for (const v of desk.views) { out.push(v.to); for (const m of v.match || []) out.push(m) }
  for (const a of desk.also || []) out.push(a)
  return out
}
