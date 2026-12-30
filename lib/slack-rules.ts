// SLACK ALERT RULES — who hears what, and when. Editable from /users.
//
// Jon, 2026-08-19: "This should be editable in user settings, ect where we can set rules."
//
// THE ROUTING MODEL IS AREA × DEPARTMENT, NOT PER-BUILDING. Jon: "we have broward which will be
// all our broward units so HK broward, Broward maintenance ect, we have Miami same then you will
// have our vendor operated building like Botanica, PT, Capri Lucerne, etc."
//
// So a ROUTING GROUP owns a list of buildings and TWO channels — housekeeping and maintenance —
// because that is how his Slack is actually organised (#vr-broward-housekeeping is a different
// room from #vr-broward-maintenance, and 17West has its own pair). Late cleans are housekeeping
// work and go to the HK channel; a glitch routes on its own category, the same way the Breezeway
// push already decides which department gets the task. The cleaners never get pinged about an AC
// compressor, and the maintenance crew never gets pinged about a missed clean.
//
// VENDOR GROUPS tag `@here` instead of individuals (Jon's call) — those crews are not ours, they
// are mostly not in this Slack, and an @-mention that resolves to nobody is worse than useless.
import 'server-only'
import { getSetting, setSetting } from './app-settings'
import { type SlackUser } from './slack'
import { nameMatches, nameMatchesRoster } from './homebase'

export const RULES_KEY = 'slack_rules'

/** The alerts this system can send. Adding one here + a default rule is all it takes. */
export type EventKey =
  | 'late_cleans' | 'glitches' | 'overtime' | 'sync' | 'digest'
  // added 2026-08-19 after reading 30 days of every ops channel — see [[reference-slack-channels]]
  | 'repeat_offenders' | 'door_codes' | 'blocked_arrival' | 'market_brief' | 'handover'
  | 'walk_in_risk'
  | 'readiness_3pm' | 'labor_report' | 'notable_arrivals'
  | 'weekly_planner'
  // Guest orders (2026-08-24): new basket → approvers; paid order → area HK channel on delivery day.
  | 'guest_orders'
  // Direct posters that never went through the rules engine, named here so they can be turned off
  // from the same place as everything else (2026-08-27).
  | 'eve_audit' | 'notice_drafts'
  // Channel connections (2026-09-18): a listing dropped off Airbnb / Booking.com / Vrbo / Expedia.
  | 'channel_health'
  // Owner arriving today: did they get everything? Morning + 3:45pm (Jon, 2026-10-17).
  | 'owner_arrivals'
  // The listing watch (Jon, 2026-11-24): a property with no cleaning fee; a listing offline on Airbnb.
  | 'no_cleaning_fee' | 'airbnb_offline'
  // The Expedia watch (Jon, 2026-12-01): a promotion on our Expedia bookings, or a jump in them.
  | 'expedia_promo'
  // The unpaid watch (Jon, 2026-12-02): reservations with money owed, to collect within 48 hours.
  | 'unpaid_reservations'
  // A clean an extension moved to a later day (Jon, 2026-12-17): its cleaner is taken off in Breezeway.
  | 'extension_move'
  // A task pushed onto a unit with a guest in it (Jon, 2026-12-17): confirm PTE with customer service.
  | 'pte_needed'
  // The booking audit (Jon, 2026-12-02): a booking with a low cleaning fee, no tax, a low rate, a large promotion or no Revenue Fee.
  | 'booking_audit'
  // The Ops board (Jon, 2026-12-10): a duty due now, then its backup at +2 h, then the approvals room at +4 h.
  | 'ops_duty'
  // The live housekeeping KPI (Jon, 2026-12-11): cleans running long, ⚡ turns at risk, the team running high. DM only.
  | 'hk_kpi'
  // Board inactivity flags (Jon, 2026-12-11: "Send to me, and their supervisors", "If clocked in"). DM only.
  | 'saver_inactivity'
  // Housekeeping time alerts (Jon 12-30: private to each manager, test to Jon first). DM only. Own switch: hk_time_alerts.
  | 'hk_time_alerts'
  // Botanica checkouts (hotel / Airbnb) and stayover cleans, one morning post (Jon, 2026-12-16). Own switch: garden_botanica_slack.
  | 'botanica_turnover'

export const EVENT_LABELS: Record<EventKey, string> = {
  late_cleans: 'Cleans running behind',
  glitches: 'Glitches & guest issues',
  overtime: 'Someone running over hours',
  sync: 'Sync failures (system)',
  digest: 'Morning ops digest',
  repeat_offenders: 'Same problem coming back',
  door_codes: 'Door code duplicates & gaps',
  blocked_arrival: 'Guest booked into a blocked unit',
  market_brief: 'Top priorities per market',
  handover: 'Nightly handover draft (leadership)',
  walk_in_risk: 'Could be a walk-in tonight',
  readiness_3pm: '3pm check — ready for 4pm?',
  weekly_planner: 'Weekly planner (who is working, per market)',
  guest_orders: 'Guest orders (new order → CCS/ops channel as a notice; delivery day → housekeeping)',
  labor_report: 'Hours, no-shows, over hours',
  notable_arrivals: 'Owner stays & big bookings',
  eve_audit: 'Eve audit findings (system health)',
  notice_drafts: 'Front-desk notice drafts',
  channel_health: 'Listing dropped off a channel',
  owner_arrivals: 'Owner arriving today — did they get everything? (morning + 3:45pm)',
  no_cleaning_fee: 'Property with no cleaning fee',
  airbnb_offline: 'Listing offline on Airbnb',
  expedia_promo: 'Expedia promotion or a jump in Expedia bookings',
  unpaid_reservations: 'Unpaid reservations — collect within 48 hours',
  extension_move: 'Clean moved by an extension — cleaner taken off',
  pte_needed: 'Task in a unit with a guest — confirm PTE with customer service',
  booking_audit: 'Booking audit — low cleaning fee, no tax, low rate, large promotion, no Revenue Fee',
  ops_duty: 'Ops board — a duty due, then its backup and the approvals room when still open',
  hk_kpi: 'Housekeeping KPI — cleans running long, same-day turns at risk, team running high (DM)',
  botanica_turnover: 'Botanica — today\'s checkouts (hotel / Airbnb) and stayover cleans, one morning post',
  saver_inactivity: 'Board inactivity — clocked in with no task activity for an hour, or a task running twice as long (DM to Jon + supervisor)',
  hk_time_alerts: 'Housekeeping time — a clean not started after an hour, or a day heading 2 h past its time (DM to the market manager)',
}

/** The two rooms every area has. Safety issues ride with maintenance — there is no third channel. */
export type Dept = 'housekeeping' | 'maintenance'

/**
 * Which department owns a glitch, matching `deptFor` in app/api/glitches/action/route.ts so the
 * Slack routing and the Breezeway task always agree about whose job it is.
 */
export function deptForCategory(category: string | null | undefined): Dept {
  const c = String(category || '').toLowerCase()
  if (c.startsWith('cleanliness')) return 'housekeeping'
  return 'maintenance'
}

export type RoutingGroup = {
  id: string
  label: string
  /** canonical building labels from lib/segments */
  buildings: string[]
  housekeeping: string | null   // Slack channel id
  maintenance: string | null    // Slack channel id
  supervisors: string[]         // Slack user ids
  /** vendor-run: tag @here rather than naming people who are not in this workspace */
  vendor: boolean
}

export type EventRule = {
  enabled: boolean
  /** Hold in the approval queue instead of sending straight away. */
  approval: boolean
  /** Minutes-of-day window. Nothing sends outside it — an 11pm alert helps nobody. */
  quietStart: number
  quietEnd: number
  /** Minimum minutes between two sends about the same thing. The anti-spam floor. */
  cooldownMin: number
}

export type SlackRules = {
  /**
   * MASTER MUTE. When this is a list, ONLY these events may reach Slack — every other broadcast is
   * held, including any event added to the system after this list was written.
   *
   * Jon, 2026-08-27, after the Eve audit started posting every 45 minutes: "stop posting this in
   * slack, turn off all slack updates other then running late cleans".
   *
   * WHY AN ALLOW-LIST AND NOT SIXTEEN OFF SWITCHES. Turning each event off one at a time leaves the
   * next one somebody adds switched on by default, and the way this channel got noisy in the first
   * place was a job nobody knew was posting. An allow-list is quiet by default and has to be opened
   * on purpose. null = no master mute, every event follows its own `enabled` flag.
   *
   * This does NOT touch request/response traffic — door-code approvals, Eve answering a question,
   * anything a person asked for — because those are replies, not updates.
   */
  onlyEvents: EventKey[] | null
  /** Gets a copy of everything, so Jon can see the whole picture in one place. */
  firehose: string | null
  /** Used when a group has no channel for that department. */
  defaultChannel: string | null
  /** The short per-market priorities brief goes here. Jon: "in the VR ops channel". */
  opsChannel: string | null
  /** The nightly handover draft goes here for leadership to edit before it goes out. */
  leadershipChannel: string | null
  /** Tagged on the handover: Karla, Roberto, Sulaman, Bernadette, Jon. */
  leadership: string[]
  /** Field-facing messages lead with Spanish, then English. */
  bilingualFieldChannels: boolean
  groups: RoutingGroup[]
  /** Always tagged on every alert, whatever the area. Jon + Roberto + Karla. */
  core: string[]
  /** Manual staff-name -> Slack id overrides, for when the fuzzy match cannot get there. */
  people: Record<string, string>
  events: Record<EventKey, EventRule>
  /** Slack ids who receive the approve/skip DM. */
  approvers: string[]
  /** An unapproved item older than this is dropped rather than sent. */
  approvalExpiryMin: number
  /** Hours on the clock in one day before we flag someone as running long. */
  overtimeHours: number
  /** A reservation at or above this total counts as a "big booking" worth flagging. */
  bigBookingUsd: number
  /** Nights at or above this counts as a long stay. */
  longStayNights: number
  /** How far ahead the owner-stay / big-booking heads-up looks. */
  notableLookaheadDays: number
  /** Free-text steer folded into every generated message. */
  tone: string
}

// The people who are on everything, by Jon's instruction. Verified Slack ids, 2026-08-19.
export const JON_SLACK_ID = 'U04G9B24ECT'
export const ROBERTO_SLACK_ID = 'U07FSK2BBG8'
export const KARLA_SLACK_ID = 'U0AFT9LM0RH'
// The handover audience Jon named: Karla, Roberto, Sulaman, Bernadette and Jon, in the Leadership
// channel, where they can edit it as needed.
export const SULAMAN_SLACK_ID = 'U07PXLLK0LR'
export const BERNADETTE_SLACK_ID = 'U0A0MS29MNG'
/** The @ccs user group in Slack (the customer care team). A group is tagged as <!subteam^ID>, not <@ID>. */
export const CCS_SLACK_GROUP_ID = 'S02UY6H1Y9G'

// Jon's real channels, read off the workspace 2026-08-19. Seeded so this works on day one rather
// than shipping empty and routing nothing; every one of them is editable in the admin.
const CH = {
  brow_hk: 'C04BE7CL90W',      // #vr-broward-housekeeping (private — bot must be invited)
  brow_mt: 'C02S24UE1EZ',      // #vr-broward-maintenance  (private — bot must be invited)
  miami: 'C094TA92QGM',        // #vr-miami-hk-maintenance-arya-elser-district225
  w17_hk: 'C09PGAX5ARL',       // #vr-miami-houskeeping-17west (private — bot must be invited)
  w17_mt: 'C09T9T65VGU',       // #vr-maintenance-17west
  north: 'C08HW9XBZ8U',        // #vr-lakeworth-palmbeach-amri-capri-lucerne
  botanica: 'C0B8VTD0BFC',     // #vr-botanica
  parktower: 'C0AFLUUE8BH',    // #vr-parktower (private — bot must be invited)
  // Not routing groups — the two rooms Eve talks TO rather than about. Both private.
  leadership: 'C0BQ4EZR3DM', // #leadership (private — bot must be invited)
  ccsJon: 'G01TT278P2L',     // #vr-customercareteam (private — bot must be invited). Was #ccs-and-jon C07SBALUTU2 until Jon moved Eve, 2026-10-01
  ccsBoard: 'C09DTAL4ZEW',   // #vr-ccs-messageboard — where guest-thread trouble gets flagged
  eveApprovals: 'C0C13B7LPJ5', // #vr-eve — Jon made this 2026-09-10 for approvals (was #vr-eveapprovals)
}

/**
 * The rooms Eve posts INTO that are not routing groups, exported so no other module hardcodes an
 * id a second time and the two copies drift. All four are private: the bot posts nothing until it
 * has been invited, and `postToChannel` returns `not_in_channel` rather than failing silently.
 */
export const EVE_CHANNELS = {
  /** All approvals, per Jon: door codes, vacant units, anything Eve wants a yes for. */
  approvals: CH.eveApprovals,
  /** Escalations and the nightly handover. Anyone in the room can clear an escalation. */
  leadership: CH.leadership,
  /** The customer care team's room (#vr-customercareteam). Usable for approvals too — Jon's call, 2026-09-10. */
  ccsJon: CH.ccsJon,
  /** Where a guest thread going wrong gets flagged with the team tagged. */
  ccsBoard: CH.ccsBoard,
}

/**
 * Where a HANDOFF ALERT can post (lib/handoff — Jon, 2026-10-07: "notifies them in the VR customer
 * care team channel / they can assign it to any channel"). Customer care first: it is the default.
 * Every one is private, so the bot must be a member or the alert says it could not post.
 */
export const HANDOFF_CHANNELS: { id: string; label: string }[] = [
  { id: CH.ccsJon, label: '#vr-customercareteam' },
  { id: CH.ccsBoard, label: '#vr-ccs-messageboard' },
  { id: CH.leadership, label: '#leadership' },
  { id: CH.miami, label: '#vr-miami-hk-maintenance' },
  { id: CH.w17_hk, label: '#vr-miami-housekeeping-17west' },
  { id: CH.w17_mt, label: '#vr-maintenance-17west' },
  { id: CH.brow_hk, label: '#vr-broward-housekeeping' },
  { id: CH.brow_mt, label: '#vr-broward-maintenance' },
  { id: CH.north, label: '#vr-lakeworth-palmbeach' },
  { id: CH.botanica, label: '#vr-botanica' },
  { id: CH.parktower, label: '#vr-parktower' },
]

/**
 * Buildings come from lib/segments KNOWN_BUILDINGS. Nomad and Miami House have no channel of
 * their own — the Miami room is the only sensible home, and Jon can move them in one dropdown.
 */
export const DEFAULT_GROUPS: RoutingGroup[] = [
  {
    id: '17west', label: '17West',
    buildings: ['17WEST'],
    housekeeping: CH.w17_hk, maintenance: CH.w17_mt,
    supervisors: [], vendor: false,
  },
  {
    id: 'miami', label: 'Miami',
    buildings: ['Arya', 'Elser', 'District 225', 'Nomad', 'Miami House'],
    housekeeping: CH.miami, maintenance: CH.miami,
    supervisors: [], vendor: false,
  },
  {
    id: 'broward', label: 'Broward',
    buildings: ['Eden', 'Rustic', 'Hendricks', 'Oasis', 'Waves', 'Pelican', 'Salato', '336 Arthur', '7071 SW', '906', '3316', '1587'],
    housekeeping: CH.brow_hk, maintenance: CH.brow_mt,
    supervisors: [], vendor: false,
  },
  {
    id: 'north', label: 'North — Capri / Lucerne / Amrit (vendor)',
    buildings: ['Capri', 'Lucerne', 'Amrit'],
    housekeeping: CH.north, maintenance: CH.north,
    supervisors: [], vendor: true,
  },
  {
    id: 'botanica', label: 'Botanica (vendor)',
    buildings: ['Botanica'],
    housekeeping: CH.botanica, maintenance: CH.botanica,
    supervisors: [], vendor: true,
  },
  {
    id: 'parktowers', label: 'Park Towers (vendor)',
    buildings: ['Park Towers'],
    housekeeping: CH.parktower, maintenance: CH.parktower,
    supervisors: [], vendor: true,
  },
]

const workHours = (approval: boolean): EventRule => ({
  enabled: true,
  approval,
  quietStart: 7 * 60,
  quietEnd: 20 * 60,
  cooldownMin: 180,
})

export const DEFAULT_RULES: SlackRules = {
  // Quiet by default, and only late cleans get through — see the field docs above.
  onlyEvents: ['late_cleans'],
  firehose: null,
  defaultChannel: null,
  // #vr-ops-team-projects — low volume, already report-shaped, supervisors expect structure here.
  opsChannel: 'C083X66C17W',
  // #leadership — Jon, 2026-09-10: "#leadership and you can do CCS-and-Jon… and Leadership you can
  // use for all approvals." The DEFAULT sat at null for three weeks because auto-detect only found
  // #vr-jjleadership, which is the VENDOR's leadership room — a handover posted there would have put
  // our internal picture in front of an outside company. Somebody set the real one in the admin long
  // ago; this only brings the code default in line, so a reset config lands in the right room.
  leadershipChannel: CH.leadership,
  leadership: [KARLA_SLACK_ID, ROBERTO_SLACK_ID, SULAMAN_SLACK_ID, BERNADETTE_SLACK_ID, JON_SLACK_ID],
  bilingualFieldChannels: true,
  groups: DEFAULT_GROUPS,
  core: [JON_SLACK_ID, ROBERTO_SLACK_ID, KARLA_SLACK_ID],
  people: {},
  events: {
    // superseded by readiness_3pm — the same information at the only hour it changes anything.
    late_cleans: { ...workHours(true), enabled: false },
    glitches: { ...workHours(true), enabled: false },
    // folded into labor_report, which says the same thing with the rest of the payroll picture.
    overtime: { ...workHours(true), enabled: false },
    // A dead feed is not a judgement call and waiting on a human defeats the point.
    sync: { enabled: true, approval: false, quietStart: 0, quietEnd: 24 * 60, cooldownMin: 360 },
    digest: { enabled: false, approval: false, quietStart: 6 * 60, quietEnd: 12 * 60, cooldownMin: 20 * 60 },
    // No personal_brief: the per-person DM brief never had an engine (2026-09-28 audit). A stored
    // rule for it is dropped by mergeRules, which only keeps keys defined here.
    // Once a day is plenty — a repeat is a week-old pattern, not breaking news.
    repeat_offenders: { enabled: false, approval: true, quietStart: 8 * 60, quietEnd: 18 * 60, cooldownMin: 20 * 60 },
    // Codes matter before check-in, so this one is allowed to speak early.
    door_codes: { enabled: false, approval: true, quietStart: 7 * 60, quietEnd: 20 * 60, cooldownMin: 12 * 60 },
    // The one alert that should never wait: a guest is already booked into a dead unit.
    blocked_arrival: { enabled: false, approval: true, quietStart: 7 * 60, quietEnd: 21 * 60, cooldownMin: 6 * 60 },
    // approval:true since 2026-08-19 — the first auto-sent version was unusable ("so bad... no
    // clarity or detail") and went out before anyone could stop it. Flip it off in settings once
    // the wording has earned trust.
    market_brief: { enabled: false, approval: true, quietStart: 6 * 60, quietEnd: 12 * 60, cooldownMin: 20 * 60 },
    // Written in the evening for the next day, like the human version it replaces.
    handover: { enabled: true, approval: true, quietStart: 16 * 60, quietEnd: 23 * 60, cooldownMin: 20 * 60 },
    // NO APPROVAL, and a short cooldown so it re-raises while the problem is still unfixed. Jon
    // asked for anything that could cause a walk-in to be stated as it is caught — a guest who
    // cannot get in tonight will not wait for someone to click approve. It re-checks all day and
    // goes quiet the moment the unit is clear.
    walk_in_risk: { enabled: false, approval: false, quietStart: 7 * 60, quietEnd: 21 * 60, cooldownMin: 90 },
    // THE 3PM CHECK. One narrow window on purpose: at 15:00 every arrival either has a finished
    // clean or it does not, and there is still an hour to act. Before 3pm it is noise, after 4pm it
    // is too late. Auto-sends — an hour of warning is the entire value.
    readiness_3pm: { enabled: true, approval: false, quietStart: 15 * 60, quietEnd: 15 * 60 + 45, cooldownMin: 20 * 60 },
    // Hours late in the afternoon, when "over hours" and "never showed" are both answerable.
    labor_report: { enabled: true, approval: false, quietStart: 17 * 60, quietEnd: 18 * 60, cooldownMin: 20 * 60 },
    // A heads-up, so it goes out with the morning rather than interrupting the day.
    notable_arrivals: { enabled: true, approval: false, quietStart: 8 * 60, quietEnd: 11 * 60, cooldownMin: 20 * 60 },
    // OWNER ARRIVALS. The morning of the arrival and 3:45pm, no approval — a reminder that waits for a
    // click is too late at 3:45. Each post has its own group key (date + slot), so no cooldown needed.
    owner_arrivals: { enabled: true, approval: false, quietStart: 7 * 60 + 30, quietEnd: 16 * 60, cooldownMin: 6 * 60 },
    // THE WEEK AHEAD FOR THE CREW. Sunday evening, so people can plan before Monday. Starts OFF and
    // behind approval on purpose: market_brief taught us that the first auto-sent version of a new
    // format goes out before anyone can stop it. Read one, then flip approval off in settings.
    // Cooldown is a week minus a few hours so a re-run cannot double-post the same week.
    weekly_planner: { enabled: false, approval: true, quietStart: 16 * 60, quietEnd: 21 * 60, cooldownMin: 6 * 24 * 60 },
    // GUEST ORDERS. A guest can submit at 11pm, and the human already approved the order before the
    // delivery-day message goes to housekeeping — so no window and no second approval gate. Each
    // message carries its own order id in the group key, so there is nothing to cool down.
    guest_orders: { enabled: true, approval: false, quietStart: 0, quietEnd: 0, cooldownMin: 0 },
    // Off on its own account as well as behind the master mute — this one posted every 45 minutes.
    eve_audit: { enabled: false, approval: false, quietStart: 0, quietEnd: 24 * 60, cooldownMin: 12 * 60 },
    notice_drafts: { enabled: false, approval: false, quietStart: 0, quietEnd: 24 * 60, cooldownMin: 60 },
    // A LISTING FELL OFF A CHANNEL (Jon, 2026-09-18: "creates a trigger if a listing is suspended").
    // Sends without approval: it only fires on a CHANGE (live yesterday, failed / disconnected /
    // suspended / gone today) on one of the four channels that carry the bookings, and every day it
    // waits is a day the unit is unbookable there. One message per run carries every transition, so
    // there is nothing to cool down. NO quiet window on purpose: the listings sync it rides on runs
    // at 00:21 ET, and a window would silently drop that run's message (the outbox does not queue
    // past a window, and the snapshot has already moved on by the next run).
    channel_health: { enabled: true, approval: false, quietStart: 0, quietEnd: 24 * 60, cooldownMin: 0 },
    // THE LISTING WATCH (Jon, 2026-11-24: "have Eve message us in Slack in the leadership chat"). No
    // approval: a property with no cleaning fee loses the fee on every booking, and a listing offline
    // on Airbnb is unbookable there. A window on purpose, unlike channel_health: the 23:03 ET listings
    // sync falls outside it, so what it finds is said by the morning run, not at midnight (the watch
    // only marks a listing as said when its message went out). No cooldown: each message carries the
    // day (or the new listings) in its group key.
    no_cleaning_fee: { enabled: true, approval: false, quietStart: 7 * 60, quietEnd: 20 * 60, cooldownMin: 0 },
    airbnb_offline: { enabled: true, approval: false, quietStart: 7 * 60, quietEnd: 20 * 60, cooldownMin: 0 },
    // THE EXPEDIA WATCH (Jon, 2026-12-01: "flag it … and send an automation in Slack to our team").
    // On from the start because he asked for it by name. Said once per new promotion or new jump, and
    // on Mondays while one is live; the group key carries the day, so no cooldown.
    expedia_promo: { enabled: true, approval: false, quietStart: 7 * 60, quietEnd: 20 * 60, cooldownMin: 0 },
    // THE UNPAID WATCH (Jon, 2026-12-02: "send message in slack and tag CCS and Bernadette … collect
    // payment in 48 hours or less. Please make this a new automation"). On from the start because he
    // asked for it by name. Its group key carries the day and the reservations, so no cooldown.
    unpaid_reservations: { enabled: true, approval: false, quietStart: 8 * 60, quietEnd: 20 * 60, cooldownMin: 0 },
    // EXTENSION MOVES (Jon, 2026-12-17): asked for by name, so on. Each move is said once (group key = task + date).
    extension_move: { enabled: true, approval: false, quietStart: 7 * 60, quietEnd: 21 * 60, cooldownMin: 0 },
    pte_needed: { enabled: true, approval: false, quietStart: 6 * 60, quietEnd: 22 * 60, cooldownMin: 0 },
    // THE BOOKING AUDIT (Jon, 2026-12-02: "flags them and notifies us in Slack and tags leadership
    // team"). On from the start because he asked for it by name. Each flag is said once; the group
    // key carries the day and the flags, so no cooldown.
    booking_audit: { enabled: true, approval: false, quietStart: 7 * 60, quietEnd: 20 * 60, cooldownMin: 0 },
    // Ships OFF and needs approval: no staff Slack from the Ops board until Jon says so (2026-12-10).
    ops_duty: { enabled: false, approval: true, quietStart: 7 * 60, quietEnd: 20 * 60, cooldownMin: 0 },
    // The real switch is app_settings hk_kpi_alerts.mode (ships 'off'; 'calibration' = Jon only). The group key carries
    // the market, day and half hour, and lib/hk-kpi keeps its own once-a-day log, so no cooldown here.
    hk_kpi: { enabled: true, approval: false, quietStart: 8 * 60 + 30, quietEnd: 17 * 60 + 30, cooldownMin: 0 },
    // Live on merge (Jon 12-11). The real switch is app_settings saver_inactivity.mode; lib/saver-inactivity keeps a
    // once-per-episode log, and the group key is the episode, so no cooldown here.
    saver_inactivity: { enabled: true, approval: false, quietStart: 9 * 60, quietEnd: 18 * 60, cooldownMin: 0 },
    // The real switch is app_settings hk_time_alerts.mode (ships 'off'; 'calibration' = Jon only). lib/hk-time-alerts
    // claims each send in its own log (once per person / manager per day, 3 per manager), so no cooldown here.
    hk_time_alerts: { enabled: true, approval: false, quietStart: 9 * 60, quietEnd: 16 * 60 + 15, cooldownMin: 0 },
    // BOTANICA CHECKOUTS & STAYOVERS (Jon, 2026-12-16). The real switch is app_settings garden_botanica_slack.on (ships
    // OFF; Garden Hotel → Users & admin → Settings). No approval: Jon reviews the preview, then switches it on. Once a
    // day by its own check (lib/garden/botanica-turnover postsToday), so no cooldown here.
    botanica_turnover: { enabled: true, approval: false, quietStart: 7 * 60, quietEnd: 20 * 60, cooldownMin: 0 },
  },
  approvers: [JON_SLACK_ID],
  approvalExpiryMin: 240,
  overtimeHours: 9,
  bigBookingUsd: 3000,
  longStayNights: 14,
  notableLookaheadDays: 7,
  tone: 'Warm, encouraging, on the team’s side. Name the situation plainly, then point at the next action. Never scold, never blame an individual, never imply someone is in trouble.',
}

const clampInt = (v: any, lo: number, hi: number, dflt: number): number => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt
}

const strList = (v: any, cap: number): string[] => {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  const seen: Record<string, boolean> = {}
  for (const raw of v.slice(0, cap)) {
    const s = String(raw || '').trim()
    if (!s || seen[s]) continue
    seen[s] = true
    out.push(s.slice(0, 80))
  }
  return out
}

const strMap = (v: any, cap: number): Record<string, string> => {
  const out: Record<string, string> = {}
  if (!v || typeof v !== 'object') return out
  for (const k of Object.keys(v).slice(0, cap)) {
    const key = String(k || '').trim().slice(0, 80)
    const val = String((v as any)[k] || '').trim().slice(0, 40)
    if (key && val) out[key] = val
  }
  return out
}

const chan = (v: any): string | null => {
  const s = String(v || '').trim().slice(0, 40)
  return s || null
}

function mergeGroup(stored: any, index: number): RoutingGroup | null {
  if (!stored || typeof stored !== 'object') return null
  const label = String(stored.label || '').trim().slice(0, 80)
  if (!label) return null
  return {
    id: String(stored.id || 'group' + index).trim().slice(0, 40) || 'group' + index,
    label,
    buildings: strList(stored.buildings, 60),
    housekeeping: chan(stored.housekeeping),
    maintenance: chan(stored.maintenance),
    supervisors: strList(stored.supervisors, 20),
    vendor: !!stored.vendor,
  }
}

function mergeRule(stored: any, dflt: EventRule): EventRule {
  if (!stored || typeof stored !== 'object') return { ...dflt }
  return {
    enabled: stored.enabled === undefined ? dflt.enabled : !!stored.enabled,
    approval: stored.approval === undefined ? dflt.approval : !!stored.approval,
    quietStart: clampInt(stored.quietStart, 0, 24 * 60, dflt.quietStart),
    quietEnd: clampInt(stored.quietEnd, 0, 24 * 60, dflt.quietEnd),
    cooldownMin: clampInt(stored.cooldownMin, 0, 7 * 24 * 60, dflt.cooldownMin),
  }
}

/**
 * MAY THIS BROADCAST GO OUT? The one question every Slack update has to answer.
 *
 * Checks the master allow-list first, then the event's own switch. Anything that posts to Slack
 * without asking this is, by definition, a channel nobody can turn off — which is how the audit
 * ended up firing every 45 minutes into a room full of people who had not asked for it.
 *
 * Replies are not updates: a door-code approval, Eve answering a question, a thread response to
 * something a person sent us. Those do not come through here and are not affected.
 */
/** Follow-ups Jon asked for by name: they speak through the master mute (each can still be switched off with its own toggle). */
// hk_kpi (Jon 12-11, calibration DMs to Jon only): it has its own on/off (app_settings hk_kpi_alerts.mode), so the
// onlyEvents allowlist must not silence it. Before this, every pass returned 'event disabled' and nothing was sent.
const ASKED_FOR = new Set<EventKey>(['owner_arrivals', 'no_cleaning_fee', 'airbnb_offline', 'expedia_promo', 'unpaid_reservations', 'extension_move', 'pte_needed', 'booking_audit', 'hk_kpi', 'saver_inactivity', 'hk_time_alerts', 'botanica_turnover'])
export function broadcastAllowed(rules: SlackRules, key: EventKey): boolean {
  if (rules.onlyEvents && !rules.onlyEvents.includes(key) && !ASKED_FOR.has(key)) return false
  const rule = rules.events[key]
  return !!rule && rule.enabled
}

/** Normalise whatever is on disk into a complete, safe rule set. Never throws. */
export function mergeRules(stored: any): SlackRules {
  const d = DEFAULT_RULES
  if (!stored || typeof stored !== 'object') {
    return { ...d, onlyEvents: d.onlyEvents ? d.onlyEvents.slice() : null, core: d.core.slice(), approvers: d.approvers.slice(), leadership: d.leadership.slice(), groups: d.groups.map(g => ({ ...g })), events: { ...d.events } }
  }
  const events = {} as Record<EventKey, EventRule>
  const keys = Object.keys(d.events) as EventKey[]
  for (const k of keys) events[k] = mergeRule((stored.events || {})[k], d.events[k])

  // The master mute. `null` stored on purpose means "no mute"; absent means "use the default",
  // which is the quiet one — so a settings blob written before this existed stays quiet rather
  // than silently re-opening every channel.
  const onlyEvents: EventKey[] | null =
    stored.onlyEvents === null ? null
    : Array.isArray(stored.onlyEvents) ? (stored.onlyEvents as any[])
        .map(v => String(v)).filter(v => (keys as string[]).includes(v)).slice(0, 40) as EventKey[]
    : d.onlyEvents

  const rawGroups = Array.isArray(stored.groups) ? stored.groups.slice(0, 40) : []
  const groups = rawGroups.map(mergeGroup).filter(Boolean) as RoutingGroup[]

  const core = strList(stored.core, 30)
  const approvers = strList(stored.approvers, 20)
  const leadership = strList(stored.leadership, 30)
  return {
    onlyEvents,
    firehose: chan(stored.firehose),
    defaultChannel: chan(stored.defaultChannel),
    opsChannel: stored.opsChannel === undefined ? d.opsChannel : chan(stored.opsChannel),
    // `=== undefined`, matching opsChannel above, so an explicit clear in the admin still sticks.
    //
    // I briefly made this `|| d.leadershipChannel` on the theory that a stored null could not be
    // distinguished from "never set". It could: #leadership has been receiving the labor report and
    // the arrivals heads-up for weeks, and runNotableArrivals falls back to opsChannel — so a null
    // here would have sent those to #vr-ops-team-projects instead. The stored value was set all
    // along. The `||` form only removed the ability to blank the field, and bought nothing.
    leadershipChannel: stored.leadershipChannel === undefined ? d.leadershipChannel : chan(stored.leadershipChannel),
    leadership: leadership.length ? leadership : d.leadership.slice(),
    bilingualFieldChannels: stored.bilingualFieldChannels === undefined ? d.bilingualFieldChannels : !!stored.bilingualFieldChannels,
    // Never leave the app with nowhere to route: an empty list falls back to the seeded areas.
    groups: groups.length ? groups : d.groups.map(g => ({ ...g })),
    // Jon asked for these three on everything. If someone empties the list we put them back.
    core: core.length ? core : d.core.slice(),
    people: strMap(stored.people, 300),
    events,
    approvers: approvers.length ? approvers : d.approvers.slice(),
    approvalExpiryMin: clampInt(stored.approvalExpiryMin, 15, 7 * 24 * 60, d.approvalExpiryMin),
    overtimeHours: clampInt(stored.overtimeHours, 4, 24, d.overtimeHours),
    bigBookingUsd: clampInt(stored.bigBookingUsd, 0, 1000000, d.bigBookingUsd),
    longStayNights: clampInt(stored.longStayNights, 2, 365, d.longStayNights),
    notableLookaheadDays: clampInt(stored.notableLookaheadDays, 1, 30, d.notableLookaheadDays),
    tone: String(stored.tone || d.tone).slice(0, 600),
  }
}

export async function getSlackRules(): Promise<SlackRules> {
  return mergeRules(await getSetting<any>(RULES_KEY, null))
}

export async function saveSlackRules(next: any, actor: string): Promise<{ ok: boolean; error?: string; rules: SlackRules }> {
  const clean = mergeRules(next)
  const res = await setSetting(RULES_KEY, clean, actor)
  return { ok: res.ok, error: res.error, rules: clean }
}

// ── Resolution ─────────────────────────────────────────────────────────────────────────────────

/** Which area owns this building. Null when nothing claims it — those fall through to the firehose. */
export function groupForBuilding(rules: SlackRules, building: string | null | undefined): RoutingGroup | null {
  const b = String(building || '').trim()
  if (!b) return null
  for (const g of rules.groups) {
    if (g.buildings.indexOf(b) >= 0) return g
  }
  return null
}

/** The room this piece of work belongs in. Falls back to the group's other room, then defaults. */
export function channelFor(rules: SlackRules, group: RoutingGroup | null, dept: Dept): string | null {
  if (group) {
    const primary = dept === 'housekeeping' ? group.housekeeping : group.maintenance
    const other = dept === 'housekeeping' ? group.maintenance : group.housekeeping
    if (primary) return primary
    if (other) return other
  }
  return rules.defaultChannel || rules.firehose || null
}

/**
 * Everyone tagged on an alert. Order is deliberate: the people doing the work, then the area's
 * supervisor, then the core three. A VENDOR group contributes no individuals — the message uses
 * @here instead, because those crews are not in this workspace.
 */
export function audienceFor(
  rules: SlackRules,
  group: RoutingGroup | null,
  personIds: (string | null | undefined)[],
): string[] {
  const out: string[] = []
  const seen: Record<string, boolean> = {}
  const push = (id: string | null | undefined) => {
    const s = String(id || '').trim()
    if (!s || seen[s]) return
    seen[s] = true
    out.push(s)
  }
  if (!group || !group.vendor) for (const p of personIds) push(p)
  if (group) for (const s of group.supervisors) push(s)
  for (const c of rules.core) push(c)
  return out
}

/**
 * Staff name -> Slack id. Manual overrides win; then exact email; then the same fuzzy matcher the
 * staffing check uses, which already bridges the married/maiden drift ("Shaany Espinoza" is
 * "Shaany Christian" in Slack). Returns null rather than guessing wrong.
 */
export function resolveSlackId(
  name: string | null | undefined,
  users: SlackUser[],
  rules: SlackRules,
): string | null {
  const raw = String(name || '').trim()
  if (!raw) return null
  const key = raw.toLowerCase()
  if (rules.people[key]) return rules.people[key]
  if (raw.indexOf('@') > 0) {
    const byEmail = users.find(u => (u.email || '').toLowerCase() === key)
    if (byEmail) return byEmail.id
  }
  for (const u of users) {
    if (u.name && nameMatches(u.name, raw)) return u.id
  }
  const roster = users.map(u => u.name).filter(Boolean)
  const hit = nameMatchesRoster(raw, roster)
  if (hit) {
    const u = users.find(x => x.name === hit)
    if (u) return u.id
  }
  return null
}

/** Is `event` allowed to send right now, given its quiet hours? `nowMin` is minutes-of-day ET. */
export function withinWindow(rule: EventRule, nowMin: number): boolean {
  if (rule.quietStart === rule.quietEnd) return true
  if (rule.quietStart < rule.quietEnd) return nowMin >= rule.quietStart && nowMin <= rule.quietEnd
  // Window wraps midnight.
  return nowMin >= rule.quietStart || nowMin <= rule.quietEnd
}
