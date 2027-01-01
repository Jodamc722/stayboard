// THE MORNING BRIEFS' SHARED DATA — and the vendor briefs (Jon, 2026-11-05: one brief per role).
// Built ON TOP OF the daysheet engine (lib/daysheet), which already computes the day the way the
// ops boards do: arrivals with walk-in detection, owner stays, departures, vacants with next
// arrival, open glitches and plain-English exceptions — one source of truth, so an email can
// never disagree with the boards. `gather()` adds what the daysheet doesn't carry: cleaner
// assignments per door, new reviews, big money arrivals, inspect-worthy units and the reputation
// pulse (30 days, and the last 7 for the GM morning's tiles).
//
// The briefs themselves live in lib/briefs/: field-run (Miami / Broward), ops-desk (Ops morning),
// gm-morning, maintenance-run. This file renders only the vendor briefs (outside cleaning
// companies) and holds the shared helpers: gather, weekCompliance, niceDay, accessNotice,
// lowReviewInspections. The classic renderers (buildOpsBrief, buildGmBrief) were removed on
// 2026-11-05 — nothing sent them any more.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { marketOf, type Market } from './segments'
import { rollupBuilding, ratingToStars, ratingAsGuestSaw } from './optimize-score'
import { REVIEW_THEMES } from './health-score'
import { THEMES, looksNegative, sentenceAbout } from './review-themes'
import { getOpsPresets, getSetting } from './app-settings'
import { vendorRegex } from './ops-presets'
import { buildDaySheet } from './daysheet'
import { cutWords } from './briefs/field-recap'
import { nameMatches } from './homebase'
import { getStaff } from './staffing'
import { getTimecardsAudited } from './homebase-labor'
import { kindOfTask } from './labor-econ'
import { isLiveStay } from './stay-status'
import { flagArrivals } from './booking-priority'
import { getTiers, tierOfListing } from './property-tier'
import { PRIORITY_WHY_LABEL, type ArrivalFlag } from './signal'
import { billingMonth } from './billing'
import { translator, type BriefLang } from './brief-lang'
import { isRevReservation } from './rev-clean'

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function ymdET(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
// One live-stay rule everywhere (lib/stay-status): exclusion-based, so 'closed'/'reserved' count
// as live instead of silently dropping off the arrivals and big-money lists.

// The stored variant names (2026-08-07), each now its own document (2026-11-05):
//   Miami / Broward → the Field Run for that market's coordinator
//   full            → the Ops morning (the operations manager, every market)
//   GM              → the GM morning (the owner: decisions, the numbers, labor)
// 'North' (Jon, 2026-11-25: "Need market plans… 1 for Broward, 1 for Miami and 1 for North"): the
// Palm Beach cluster. It was vendor-run, so its vendor buildings WERE the market; since 2026-12-07
// (Jon: "lucerne, capri and Boynton. We do them inhouse now") it is our crew's market like the other
// two, and a vendor building there (Amrit) is left out of it the way Park Towers is left out of Miami.
export type BriefVariant = 'Miami' | 'Broward' | 'North' | 'full' | 'GM'

// ---------------------------------------------------------------- data
/** The lines of a reservation note worth a field crew's attention — never Lighthouse's own labels. */
export function fieldNoteForCrew(note: string): string {
  return String(note || '').split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !/^\[\d{4}-\d{2}-\d{2}\]\s*(Guest sentiment:|Auto-flagged Sensitive)/i.test(l))
    .slice(-2).join(' · ')
}

/**
 * Staffing's office people plus Lighthouse admins (the GM, the ops manager). They ride along on a
 * shared job as "with …" and never own a run; the wage and timecard checks never name them either.
 */
async function managementNames(): Promise<string[]> {
  const out: string[] = []
  try { out.push(...(await getStaff(true)).filter(r => r.field === false).map(r => r.name)) } catch { /* everyone is field */ }
  try {
    const { isSuperadmin } = await import('./access')
    const { data } = await supabaseAdmin().from('app_users').select('email,role,access_role,profile').limit(300)
    for (const u of ((data || []) as any[])) {
      const nm = str(u?.profile && typeof u.profile === 'object' ? u.profile.name : '').trim()
      const admin = isSuperadmin(str(u?.email)) || str(u?.role) === 'admin' || str(u?.access_role) === 'admin'
      if (nm && admin && !out.some(o => nameMatches(o, nm))) out.push(nm)
    }
  } catch { /* the Staffing toggle still decides */ }
  return out
}

/**
 * `day` (YYYY-MM-DD) builds the same read for another day: the day sheet, the tasks scheduled, the
 * arrivals and the week ahead are that day's (Jon, 2026-11-25: "we should be able to look at tomorrow's
 * brief"). What is only ever "now" stays now: new reviews, yesterday's numbers, the reputation watch.
 */
export async function gather(variant: BriefVariant, day?: string) {
  const db = supabaseAdmin()
  const today = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : ymdET(new Date())
  const presets = await getOpsPresets()
  // The taxonomy is editable (Users & admin -> Task categories); the brief reads the same saved
  // rules the board does, so the email and the screen can never disagree about what a task is.
  const VENDOR = vendorRegex(presets.vendorBuildings)
  const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString()
  const dayAgo = new Date(Date.now() - 26 * 3600000).toISOString()   // "new since yesterday's brief"
  // OPERATOR THRESHOLDS (slack_rules — editable at /users): ONE definition of a long stay, a big
  // booking and the lookahead window, shared with Slack's "Worth knowing" and the trigger
  // settings page. Loaded up front so the reservation query below can cover the whole window.
  let LONG_N = 14, BIG_USD = 3000, LOOK_D = 7
  try {
    const { getSlackRules } = await import('./slack-rules')
    const R: any = await getSlackRules()
    LONG_N = R.longStayNights || 14
    BIG_USD = R.bigBookingUsd || 3000
    LOOK_D = Math.min(14, Math.max(3, Number(R.notableLookaheadDays) || 7))
  } catch { /* defaults stand */ }
  const inN = ymdET(new Date(Date.parse(today + 'T12:00:00Z') + LOOK_D * 86400000))

  // The daysheet does the heavy lifting — same engine as the boards.
  const sheetMarket = (variant === 'full' || variant === 'GM') ? 'all' : variant
  const [sheet, lRes, tRes, arrRes, actRes, revRes, bzProps, mgmtNames] = await Promise.all([
    buildDaySheet(today, sheetMarket),
    db.from('guesty_listings').select('id,nickname,title,building,address_city,status').limit(1000), // deliberate cap: one row per listing, ~290 in the portfolio
    db.from('breezeway_tasks_sync')
      .select('id,reference_property_id,home_id,name,type_department,status,assignees,started_at,finished_at,linked_reservation_id')
      .eq('scheduled_date', today).limit(1000), // deliberate cap: one day of tasks (~90–300)
    // custom_fields carries the two-way reservation note the welcome-call and front-desk boards
    // write into. A supervisor briefing their crew needs it: "guest arriving 11pm, leave the bag
    // in the closet" changes how the day is run and is invisible everywhere else.
    // PAGED, in check-in order (2026-09-29): up to fifteen days of arrivals of every status can pass
    // 1,000 at the longest lookahead, and past that the single unordered read kept an arbitrary 1,000.
    pageRows<any>((a, b) => db.from('guesty_reservations')
      .select('id,guest_id,listing_id,check_in,check_out,nights,status,guest_name,money_total,custom_fields,source')
      .gte('check_in', today).lte('check_in', inN).order('check_in').order('id').range(a, b), 5)
      .then(r => { if (r.truncated) console.error('[ops-brief] the arrivals read stopped early — the brief may be missing arrivals'); return { data: r.rows } }),
    // REPUTATION IS NOT A FIELD SUBJECT (audit 2026-09-21). These two reads — a 300-row feedback
    // queue and a 3,000-row month of reviews — feed the New reviews, Reputation and Units-to-inspect
    // cards, none of which a day sheet renders. They ran on all four sends every morning and their
    // output was discarded on two of them. The day sheet's own bad-review walks come from
    // `auto_inspections`, not from here, so nothing the field reads is lost.
    variant === 'Miami' || variant === 'Broward'
      ? Promise.resolve({ data: [] as any[] })
      : db.from('review_actions')
          .select('listing_id,unit,building,title,action,kind,severity,mentions,status')
          .in('status', ['open', 'doing']).limit(300),
    variant === 'Miami' || variant === 'Broward'
      ? Promise.resolve({ data: [] as any[] })
      // Paged, NEWEST FIRST (2026-09-29): past 1,000 the unordered read kept an arbitrary 1,000, and the
      // "most recent review" fallback below takes the FIRST row — which only newest-first makes true.
      : pageRows<any>((a, b) => db.from('guesty_reviews')
          .select('listing_id,rating,content,guest_name,channel,has_reply,dismissed,created_at')
          .gte('created_at', monthAgo).order('created_at', { ascending: false }).order('id').range(a, b), 4)
          .then(r => { if (r.truncated) console.error('[ops-brief] the 30-day review read stopped early — reputation figures may be short'); return { data: r.rows } }),
    // BREEZEWAY-ONLY PROPERTIES (Eve audit 2026-10-10): "Eden Building" and "Rustic Exterior" have no
    // Guesty listing, so their tasks printed as "Unknown unit". The property's own name is right there.
    Promise.resolve(db.from('breezeway_properties').select('home_id,name').limit(2000)).then(r => (r.data || []) as any[], () => [] as any[]),
    // MANAGEMENT RIDES ALONG (Eve audit 2026-10-10). A task shared with the GM or the ops manager was
    // credited to whichever of them Breezeway listed first, so Jon "owned" the weekly walkthroughs
    // and they printed under five people. Admins are office for ownership — "with Jon", never the run.
    managementNames(),
  ])

  type Meta = { name: string; market: Market; building: string; active: boolean }
  const meta: Record<string, Meta> = {}
  for (const l of ((lRes.data || []) as any[])) {
    const name = l.nickname || l.title || 'Unit'
    meta[String(l.id)] = {
      name,
      market: marketOf(l.building, l.address_city, name),
      building: rollupBuilding(str(l.building), name) || 'Other',
      active: str(l.status).trim().toLowerCase() === 'active',
    }
  }
  // 'GM' sees the whole portfolio, exactly like 'full' — the two differ in what they SAY about it,
  // not in what they cover.
  const inVariant = (lid: string): boolean => {
    const m = meta[lid]
    if (!m) return variant === 'full' || variant === 'GM'
    if (variant === 'full' || variant === 'GM') return true
    if (VENDOR.test(m.name) || VENDOR.test(m.building)) return false
    return m.market === variant
  }

  // Departure cleans with the cleaner on each door (daysheet market filter already applied via ours).
  // THE SHARED RULE, NOT A LOCAL REGEX (super audit, 2026-08-22): the old
  // /departure clean|turnover clean/ missed "Check-out clean" and "Move-out clean" variants that
  // the labor engine bills — those doors silently vanished from this list and the subject line.
  // kindOfTask() returns 'clean' ONLY for a real departure clean (strips/walkthroughs excluded).
  // FIELD vs OFFICE (Jon, 2026-09-07: "Carla and Roberto… I'm okay with their tasks showing, but
  // they are not in the field, technically"). Office people come from the Staffing toggle. The
  // PREDOMINANT person on a task is the first assignee who is in the field; office names ride
  // along as "with …" and are never the one a clean is credited to.
  const officeNames: string[] = mgmtNames
  const bzNameOf: Record<string, string> = {}
  for (const p of (bzProps as any[])) if (p?.home_id != null && p?.name) bzNameOf[String(p.home_id)] = str(p.name)
  // A task on a Breezeway-only property (a building, an exterior) is named for the property.
  const unitNameOf = (t: any): string => meta[String(t.reference_property_id)]?.name || bzNameOf[String(t.home_id)] || 'Unknown unit'
  const isOfficeName = (n: string) => officeNames.some(o => nameMatches(o, n))
  const leadOf = (ppl: string[]): string => ppl.find(n => !isOfficeName(n)) || ppl[0] || ''
  // id + startedAt feed the live housekeeping KPI (lib/hk-kpi); the briefs ignore them.
  type Clean = { unit: string; lid: string; assignee: string; lead: string; state: 'done' | 'running' | 'not_started'; sameDayArrival: boolean; id?: string; startedAt?: string | null; people?: string[]; rev?: boolean }
  const arrivingToday = new Set<string>((sheet.arrivals || []).map((a: any) => String(a.listingId)))
  // REV CLEANS (Jon 12-11, lib/rev-clean): only a clean linked to a paid, non-owner reservation counts toward
  // planned hours, team capacity and the live KPI. The rest stay on the board as context.
  const linkedIds = Array.from(new Set(((tRes.data || []) as any[]).filter(t => kindOfTask(t) === 'clean' && t.linked_reservation_id).map(t => String(t.linked_reservation_id))))
  const linkedRes: Record<string, any> = {}
  if (linkedIds.length) {
    const { data: rr, error: rrErr } = await db.from('guesty_reservations').select('id,status,source,fare:raw->money->>fareAccommodation').in('id', linkedIds.slice(0, 500))
    if (rrErr) console.error('[ops-brief] linked reservations read failed: no clean counts as rev')
    for (const r of ((rr || []) as any[])) linkedRes[String(r.id)] = r
  }
  const cleans: Clean[] = []
  for (const t of ((tRes.data || []) as any[])) {
    const status = str(t.status).toLowerCase()
    if (/delete|cancel/.test(status)) continue
    if (kindOfTask(t) !== 'clean') continue
    const lid = String(t.reference_property_id)
    if (!inVariant(lid)) continue
    const unit = unitNameOf(t)
    if (variant !== 'full' && VENDOR.test(unit)) continue
    const ppl = (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => str(a?.name || a)).filter(Boolean)
    const assignee = ppl.join(', ') || '—  UNASSIGNED'
    const state: Clean['state'] = (/complete|finish|close|approv/.test(status) || t.finished_at) ? 'done'
      : (/progress|started/.test(status) || t.started_at) ? 'running' : 'not_started'
    cleans.push({ unit, lid, assignee, lead: leadOf(ppl), state, sameDayArrival: arrivingToday.has(lid), id: t.id != null ? String(t.id) : undefined, startedAt: t.started_at || null, people: ppl, rev: isRevReservation(linkedRes[String(t.linked_reservation_id || '')]) })
  }
  cleans.sort((a, b) => (b.sameDayArrival ? 1 : 0) - (a.sameDayArrival ? 1 : 0) || a.unit.localeCompare(b.unit))

  // THE WHOLE TEAM'S DAY, NOT JUST HOUSEKEEPING'S (Jon, 2026-08-27: "it should include all team…
  // let's make sure we give full day of activities so that our team is on it").
  //
  // This started as housekeeping-only, which quietly hid two things a supervisor needs at 7am:
  // the maintenance run (techs got no rows at all, so their day read as empty), and the moment a
  // tech is covering a departure clean — the exact case Jon named. So the department filter is
  // gone. Every job scheduled today, on every crew, lands on somebody's line.
  //
  // Departure cleans are NOT collected here — they already have their own numbered run above, and
  // listing them twice would double every count. What lands here is everything else: strips,
  // linen, restocks, mid-stays, inspections, and the full maintenance board.
  type HkTask = { unit: string; lid: string; assignee: string; lead: string; task: string; dept: string; state: 'done' | 'running' | 'not_started'; late: number; guestReported: boolean }
  const hkOther: HkTask[] = []
  // Which crew each person is really on — labels a person's block, and spots the tech holding a
  // departure clean today.
  const deptOfPerson: Record<string, string> = {}
  try {
    const { getCrew } = await import('./crew')
    const crew = await getCrew()
    const noteDept = (names: string[], fallback: string) => {
      for (const n of names) {
        if (deptOfPerson[n]) continue
        let dd = ''
        try { dd = str(crew.deptOf(n)) } catch { dd = '' }
        deptOfPerson[n] = dd && dd !== 'other' ? dd : fallback
      }
    }
    for (const t of ((tRes.data || []) as any[])) {
      const status = str(t.status).toLowerCase()
      if (/delete|cancel/.test(status)) continue
      const kind = kindOfTask(t)
      const lid = String(t.reference_property_id)
      if (!inVariant(lid)) continue
      const unit = unitNameOf(t)
      if (variant !== 'full' && VENDOR.test(unit)) continue
      const ppl = (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => str(a?.name || a)).filter(Boolean)
      // The crew this job belongs to, in the task's own words where it has them, else from the work.
      const raw = str(t.type_department).toLowerCase()
      const dept = /clean|housekeep/.test(raw) ? 'housekeeping'
        : /maint|repair/.test(raw) ? 'maintenance'
        : /inspect/.test(raw) ? 'inspection'
        : /safe/.test(raw) ? 'safety'
        : kind === 'maintenance' ? 'maintenance' : 'housekeeping'
      noteDept(ppl, dept)
      if (kind === 'clean') continue          // already in the numbered run
      hkOther.push({
        unit, lid, dept,
        assignee: ppl.join(', ') || '—  UNASSIGNED',
        lead: leadOf(ppl),
        guestReported: /^guest reported/i.test(str(t.name).trim()),
        task: cutWords(str(t.name).replace(/^(guest reported|field reported)[^a-z0-9]*/i, '').replace(/\s*·\s*\d+\s+days?\s+late\s*$/i, ''), 60) || 'Task', // at a word (Field Run review 2026-12-11)
        // A recurring program that was not done rolls to today with "· N days late" on its title.
        late: Number((str(t.name).match(/·\s*(\d+)\s+days?\s+late\s*$/i) || [])[1]) || 0,
        state: (/complete|finish|close|approv/.test(status) || t.finished_at) ? 'done'
          : (/progress|started/.test(status) || t.started_at) ? 'running' : 'not_started',
      })
    }
  } catch { /* the cleans list still stands on its own */ }

  // NEW reviews since yesterday — the score everyone should hear about at standup.
  const allRevs = ((revRes.data || []) as any[]).filter(r => inVariant(String(r.listing_id)) && Number.isFinite(Number(r.rating)))
  // MOST RECENT REVIEWS, NOT JUST THE LAST 26 HOURS (Jon, 2026-08-14: "reviews don't seem to be
  // fully populating"). Measured live: 3 reviews arrived in the past day against 8 in the past
  // week — so a strict since-yesterday filter left the card empty most mornings and the team
  // stopped looking at it. Show the latest ten whenever they landed, newest first, and count the
  // genuinely new ones separately. Low scores still sort to the top of attention by colour.
  // SINCE THE LAST BRIEF, NOT SINCE AN ARBITRARY CLOCK (Jon, 2026-08-17: "should be from the last
  // pull — we should not see the same reviews over and over"). The cron stamps a watermark after
  // each successful send; everything newer than that is what this brief has to say. When nothing
  // new has landed the card shrinks to one line instead of repeating yesterday's list.
  const seenMark = str(await getSetting<string>('ops_brief_reviews_seen', '').catch(() => ''))
  const sinceMark = seenMark || dayAgo
  const fresh = allRevs.filter(r => str(r.created_at) > sinceMark)
  const newSinceYesterday = fresh.length
  // Low scores among the GENUINELY new only. lowNew used to read off newReviews, which falls back
  // to the most recent old review when nothing is new — so the subject line could cry "1 low
  // review" about last week's, every morning (super audit, 2026-08-22).
  const freshLow = fresh.filter(r => { const st = ratingToStars(Number(r.rating)); return st != null && st <= 3 }).length
  // A MONTH-OLD REVIEW IS NOT CONTEXT, IT IS FILLER (audit 2026-09-21). When nothing new had
  // landed this fell back to the most recent review whenever it was — today's preview offered one
  // from 29 days ago "for context". The fallback now only reaches back ten days; past that the
  // card says nothing new and stops, which is the honest answer.
  const fallbackFloor = ymdET(new Date(Date.now() - 10 * 86400000))
  const recentEnough = allRevs.filter(r => str(r.created_at).slice(0, 10) >= fallbackFloor).slice(0, 1)
  const newReviews = (fresh.length ? fresh : recentEnough)
    .slice()
    .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))
    .slice(0, 10)
    .map(r => ({
      unit: meta[String(r.listing_id)]?.name ?? 'Unit', rating: Number(r.rating),
      guest: str(r.guest_name).split(' ')[0] || null, channel: str(r.channel),
      snippet: str(r.content).replace(/\s+/g, ' ').slice(0, 110),
      at: str(r.created_at).slice(0, 10),
      isNew: str(r.created_at) >= dayAgo,
    }))

  // Inspect-worthy: open urgent feedback actions.
  const inspect = ((actRes.data || []) as any[])
    .filter(a => inVariant(String(a.listing_id)))
    .filter(a => str(a.severity) === 'urgent' || Number(a.mentions) >= 2)
    .slice(0, 8)
    .map(a => ({ unit: str(a.unit) || (meta[String(a.listing_id)]?.name ?? 'Unit'), why: str(a.title).replace(/ at .*$/, ''), action: str(a.action).slice(0, 90) }))

  // LONG STAYS arriving in the window (Jon, 2026-08-22: "big arrivals should be long stays") — a
  // long-stay guest changes how the unit is prepped and welcomed; the dollar figure rides along
  // for context but no longer qualifies a booking on its own. LONG_N is the operator's own
  // threshold, loaded above.
  const bigArrivals = ((arrRes.data || []) as any[])
    .filter(r => isLiveStay(r.status) && inVariant(String(r.listing_id)))
    .filter(r => Number(r.nights) >= LONG_N)
    .sort((a, b) => Number(b.money_total) - Number(a.money_total))
    .slice(0, 8)
    .map(r => ({
      unit: meta[String(r.listing_id)]?.name ?? 'Unit',
      when: str(r.check_in).slice(5), nights: Number(r.nights) || null,
      total: Math.round(Number(r.money_total) || 0),
      guest: str(r.guest_name).split(' ')[0] || 'Guest',
      today: str(r.check_in).slice(0, 10) === today,
    }))
  // Live stays only — a cancelled $5k booking must not stamp BIG $ on today's real guest.
  const bigTodayIds = new Set(((arrRes.data || []) as any[])
    .filter(r => isLiveStay(r.status))
    .filter(r => str(r.check_in).slice(0, 10) === today && Number(r.nights) >= LONG_N)
    .map(r => String(r.listing_id)))
  // SIGNAL (Jon, 2026-11-20: "the most important things that need to be completed vs busy work"; "delineate a low-income property versus a high-income property, priority bookings versus non-priority").
  // ONE PRIORITY RULE for today's arrivals and the week ahead (lib/signal.ts): owner stay, guest
  // marked Sensitive or VIP, big (BIG_USD), long (LONG_N) or a repeat guest — and "at risk" when a
  // priority booking lands on a same-day turn, in a unit with an open glitch, or after a recent
  // 2-star-or-lower review. The two thresholds are the same settings as before, passed in.
  let arrFlags: Record<string, ArrivalFlag> = {}
  try {
    arrFlags = await flagArrivals(((arrRes.data || []) as any[]).filter(r => isLiveStay(r.status) && inVariant(String(r.listing_id))), { bigBookingUsd: BIG_USD, longStayNights: LONG_N })
  } catch (e: any) { console.error('[ops-brief] priority flags not read: ' + String(e?.message || e).slice(0, 120)) }
  // A partner hotel (Botanica) runs its own turns: its arrivals still read as guests to know, but
  // are never "at risk" and never lead the list.
  try {
    const tiersP = await getTiers()
    const lidOf: Record<string, string> = {}
    for (const r of ((arrRes.data || []) as any[])) lidOf[str(r.id)] = String(r.listing_id)
    for (const id of Object.keys(arrFlags)) {
      const f = arrFlags[id]
      if (f.atRisk && tierOfListing(tiersP, lidOf[id], null, meta[lidOf[id]]?.name).tier === 'partner') arrFlags[id] = { ...f, atRisk: false, tag: 'Priority', risk: [], rank: 1, reason: f.why.map(w => PRIORITY_WHY_LABEL[w]).join(', ') }
    }
  } catch { /* flags stand as read */ }
  /** The priority reasons the OWNER / BIG BOOKING / LONG STAY pills do not already say. */
  const alsoOf = (f?: ArrivalFlag) => (f ? f.why.filter(w => w !== 'owner' && w !== 'big' && w !== 'long').map(w => PRIORITY_WHY_LABEL[w]).join(', ') : '')
  // TODAY'S ARRIVALS, FLAGGED (2026-10-01, for the Field Run): long stay, big dollar, owner — the
  // ones that change how the unit is prepped, with the figure the flag came from.
  const todayFlags: Record<string, { long: boolean; big: boolean; owner: boolean; total: number; nights: number; priority?: boolean; atRisk?: boolean; risk?: string; also?: string }> = {}
  for (const r of ((arrRes.data || []) as any[])) {
    if (!isLiveStay(r.status) || str(r.check_in).slice(0, 10) !== today) continue
    const nights = Number(r.nights) || 0, total = Math.round(Number(r.money_total) || 0)
    const pf = arrFlags[str(r.id)]
    todayFlags[String(r.listing_id)] = { long: nights >= LONG_N, big: total >= BIG_USD, owner: /^owner/i.test(str(r.source)), total, nights, priority: !!pf?.priority, atRisk: !!pf?.atRisk, risk: pf?.atRisk ? pf.risk.join(', ') : '', also: alsoOf(pf) }
  }

  // ── THE WEEK AHEAD (Jon, 2026-08-24: "a section per market, and ops, that shows big
  // reservations, owner stays, forward looking, maybe 7 days out"). Everything landing inside
  // the lookahead window that changes how a unit is prepped: verified owner bookings (Guesty
  // source starts with 'owner' — the daysheet's rule; name-matches are a hint, not a fact, and
  // stay off a prep list), long stays (LONG_N) and big-dollar bookings (BIG_USD — Slack's
  // "Worth knowing" number). One reservation can be all three; the pills stack.
  const forward = ((arrRes.data || []) as any[])
    .filter(r => isLiveStay(r.status) && inVariant(String(r.listing_id)))
    .map(r => {
      const lid = String(r.listing_id)
      const nights = r.nights != null ? Number(r.nights) : null
      const total = Math.round(Number(r.money_total) || 0)
      const pf = arrFlags[str(r.id)]
      return {
        lid,
        unit: meta[lid]?.name ?? 'Unit',
        market: meta[lid]?.market || 'Other',
        when: str(r.check_in).slice(0, 10),
        nights, total,
        guest: str(r.guest_name).split(' ')[0] || 'Guest',
        owner: /^owner/i.test(str(r.source)),
        long: nights != null && nights >= LONG_N,
        big: total >= BIG_USD,
        // SIGNAL (Jon, 2026-11-20): the same rule as today's arrivals — see arrFlags above.
        priority: !!pf?.priority, atRisk: !!pf?.atRisk, risk: pf?.atRisk ? pf.risk.join(', ') : '', also: alsoOf(pf),
      }
    })
    // STRICTLY AHEAD. Today's owner arrival printed on the Arrivals row, in Owner stays, and again
    // here under a red TODAY pill — three copies of one booking in one email.
    .filter(x => x.when > today && x.when <= inN)
    .filter(x => x.owner || x.long || x.big || x.priority)
    // PRIORITY AT RISK LEADS (Jon, 2026-11-20), then by day, then the bigger booking.
    .sort((a, b) => (a.atRisk ? 0 : 1) - (b.atRisk ? 0 : 1) || a.when.localeCompare(b.when) || b.total - a.total)

  // Reputation pulse (30d).
  const avg = allRevs.length ? allRevs.reduce((s, r) => s + Number(r.rating), 0) / allRevs.length : null
  const five = allRevs.length ? allRevs.filter(r => Number(r.rating) >= 5).length / allRevs.length : null
  const owed = allRevs.filter(r => !r.has_reply && !r.dismissed && meta[String(r.listing_id)]?.active).length
  // THE LAST 7 DAYS, TOO (Jon, 2026-11-05): the GM morning states one window on its tiles — last
  // 7 days — with the 30-day figure beside it. Same review set, cut to the week.
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString()
  const revs7 = allRevs.filter(r => str(r.created_at) >= weekAgo)
  const rep7 = { n: revs7.length, avg: revs7.length ? revs7.reduce((s, r) => s + Number(r.rating), 0) / revs7.length : null as number | null }

  const activeIds = Object.keys(meta).filter(id => meta[id].active && inVariant(id))

  // ---- GUEST NOTES on today's arrivals. Same custom field the front-desk and welcome-call boards
  // write, so a note left by whoever spoke to the guest reaches the crew that has to act on it.
  const RES_NOTES_FIELD = '695f16830cb54c001400b3ff'
  const cfVal = (cf: any, fieldId: string): string => {
    if (!Array.isArray(cf)) return ''
    for (const c of cf) {
      const fid = String((c && c.fieldId && (c.fieldId._id || c.fieldId)) || (c && c._id) || '')
      if (fid === fieldId) return str(c.value).trim()
    }
    return ''
  }
  const arrivalNotes: Record<string, string> = {}
  for (const r of ((arrRes.data || []) as any[])) {
    if (str(r.check_in).slice(0, 10) !== today) continue
    // Live stays only — a cancelled booking's note must not attach to the real guest's row.
    if (!isLiveStay(r.status)) continue
    // ONLY THE LINES A CREW ACTS ON (2026-10-01). The notes field also carries Lighthouse's own
    // sentiment labels and auto-flags; they are for the office, and printing "Guest sentiment:
    // Neutral" on a cleaner's row was noise. Keep the newest human/call lines, drop the labels.
    const note = fieldNoteForCrew(cfVal(r.custom_fields, RES_NOTES_FIELD))
    if (note) arrivalNotes[String(r.listing_id)] = note.replace(/\s+/g, ' ').slice(0, 180)
  }

  // ---- YESTERDAY, in three numbers. Jon: "snapshot of kpi, like inspections completed the day
  // before, hours worked in cleaning vs cleaning rev margins — not actuals, directional."
  // Counted from the same Breezeway mirror the boards read; hours are Breezeway's recorded minutes,
  // which is why every number here is labelled directional rather than presented as the books.
  const yest = ymdET(new Date(Date.now() - 86400000))
  // THE SHARED CLASSIFIER (super audit, 2026-08-22). The old local regex counted strips, oven
  // cleans, common-area/pool/trash work as "cleans completed" — inflating the count AND dragging
  // the minutes-per-clean average, on the same email whose labor card excludes them. It also ate
  // every inspection whose name contains "clean". kindOfTask() is the engine's one rule:
  // 'clean' = departure cleans only; strips and the rest are 'other', shown on their own line.
  let yesterday = { cleans: 0, inspections: 0, maintenance: 0, other: 0, hours: 0, cleanMinutes: 0 }
  try {
    const { data: yRows } = await db.from('breezeway_tasks_sync')
      .select('reference_property_id,name,type_department,status,finished_at,total_minutes')
      .eq('scheduled_date', yest).limit(1000) // deliberate cap: one day of tasks (~90–300)
    for (const t of ((yRows || []) as any[])) {
      if (!inVariant(String(t.reference_property_id))) continue
      const done = !!t.finished_at || /complete|finish|close|approv/i.test(str(t.status))
      if (!done) continue
      const mins = Number(t.total_minutes) || 0
      yesterday.hours += mins / 60
      const kind = kindOfTask(t)
      if (kind === 'clean') { yesterday.cleans++; yesterday.cleanMinutes += mins }
      else if (kind === 'inspection') yesterday.inspections++
      else if (kind === 'maintenance') yesterday.maintenance++
      else yesterday.other++
    }
  } catch { /* mirror unavailable — the brief still sends */ }

  // Reputation BY MARKET — Jon's GM ask. Same 30-day review set, split by the market the listing
  // sits in, so "Broward is carrying the score and Miami is dragging" is visible in one line.
  const byMarket: Record<string, { n: number; sum: number; low: number }> = {}
  for (const r of allRevs) {
    const m = meta[String(r.listing_id)]?.market || 'Other'
    const e = byMarket[m] = byMarket[m] || { n: 0, sum: 0, low: 0 }
    e.n++; e.sum += Number(r.rating)
    if (Number(r.rating) <= 3) e.low++
  }
  const repByMarket = Object.keys(byMarket).map(m => ({
    market: m, n: byMarket[m].n, low: byMarket[m].low,
    avg: byMarket[m].n ? Math.round((byMarket[m].sum / byMarket[m].n) * 100) / 100 : null,
  })).sort((a, b) => (a.avg ?? 9) - (b.avg ?? 9))

  // ---- LAST 30 DAYS OF FEEDBACK — the standing watch-list (Jon, 2026-08-17: "it should still show
  // highlights to look for or check on for the last 30 days of feedback"). The New-reviews card is
  // the NEWS — only what landed since the last send, so nothing repeats. This is the WATCH-LIST: every
  // low score still inside the 30-day window, the units it keeps happening to, and the themes guests
  // keep naming. A unit does not stop needing attention just because its bad review is a week old.
  // Ratings run through ratingToStars() so a Booking 6/10 is judged as 3.0★, not "6 stars".
  const lowRevs = allRevs
    .filter(r => { const st = ratingToStars(Number(r.rating)); return st != null && st <= 3 })
    .slice()
    .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))
  // Five is a scoreboard, eight is a spreadsheet — and this card is the last thing in the email,
  // so its rows were the ones Gmail was cutting off (2026-09-21). The count above it stays honest.
  const low30 = lowRevs.slice(0, 5).map(r => ({
    unit: meta[String(r.listing_id)]?.name ?? 'Unit',
    stars: ratingToStars(Number(r.rating)) as number,
    channel: str(r.channel),
    at: str(r.created_at).slice(0, 10),
    replied: !!r.has_reply,
    snippet: str(r.content).replace(/\s+/g, ' ').slice(0, 110),
  }))
  // Units with MORE THAN ONE low score in the window — a pattern, not a bad night. These are the
  // ones to physically walk before the next arrival.
  const lowByUnit: Record<string, number> = {}
  for (const r of lowRevs) { const u = meta[String(r.listing_id)]?.name ?? 'Unit'; lowByUnit[u] = (lowByUnit[u] || 0) + 1 }
  const repeatUnits = Object.keys(lowByUnit).filter(u => lowByUnit[u] >= 2)
    .map(u => ({ unit: u, n: lowByUnit[u] })).sort((a, b) => b.n - a.n).slice(0, 6)
  // What guests actually complained about, counted across every negative review in the window. Same
  // theme dictionary the Health score penalises on, so the brief and the board name faults alike.
  const themeHits: Record<string, number> = {}
  for (const r of allRevs) {
    const st = ratingToStars(Number(r.rating))
    if (st == null || st > 3.5) continue
    const text = str(r.content).toLowerCase()
    if (!text) continue
    const names = Object.keys(REVIEW_THEMES)
    for (let i = 0; i < names.length; i++) {
      if (REVIEW_THEMES[names[i]].some(k => text.indexOf(k) >= 0)) themeHits[names[i]] = (themeHits[names[i]] || 0) + 1
    }
  }
  const themes = Object.keys(themeHits).filter(t => themeHits[t] >= 2)
    .map(t => ({ theme: t, n: themeHits[t] })).sort((a, b) => b.n - a.n).slice(0, 5)
  const watch30 = { low: low30, lowTotal: lowRevs.length, repeatUnits, themes, unanswered: owed, since: monthAgo.slice(0, 10) }

  return {
    // THE BOARD, IN THE BRIEF (Jon, 2026-08-25). Computed here because this is where today's
    // Breezeway rows and the variant's market scope already are — no second query.
    today, sheet, cleans, hkOther, deptOfPerson, officeNames, newReviews, newSinceYesterday, freshLow, reviewsSince: sinceMark, inspect, bigArrivals, bigTodayIds, todayFlags,
    forward, lookaheadDays: LOOK_D,
    rep: { n: allRevs.length, avg, five, owed }, rep7, watch30,
    repByMarket, arrivalNotes, yesterday, yesterdayDate: yest,
    activeCount: activeIds.length,
  }
}

// ---------------------------------------------------------------- render
const S = {
  // Email-safe design system: one accent (indigo), status colors reserved (red=act, amber=watch,
  // green=good, blue=identity) and never color-alone — every pill carries its word. Inline styles
  // only; tables for layout (Gmail ignores grid/flex).
  body: 'margin:0;padding:0;background:#eef0f3;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0b1220',
  wrap: 'max-width:680px;margin:0 auto;padding:20px 14px',
  // Header band — the letterhead.
  bandOuter: 'background:#0b1220;border-radius:14px 14px 0 0;padding:20px 24px 16px',
  bandBrand: 'font-size:11px;font-weight:700;letter-spacing:.22em;color:#a5b4fc;margin:0 0 6px',
  bandTitle: 'font-size:21px;font-weight:700;color:#ffffff;margin:0',
  bandSub: 'font-size:12px;color:#94a3b8;margin:6px 0 0',
  tilesOuter: 'background:#ffffff;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 14px 14px;padding:6px 10px 14px;margin-bottom:14px',
  tileLabel: 'font-size:10px;font-weight:600;color:#6b7280;text-transform:uppercase;letter-spacing:.05em;padding:10px 8px 0;text-align:center',
  tileValue: 'font-size:22px;font-weight:600;color:#0b1220;padding:2px 8px 0;text-align:center',
  tileNote: 'font-size:10px;color:#9ca3af;padding:0 8px;text-align:center',
  card: 'background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;margin-bottom:12px;overflow:hidden',
  cardHead: 'padding:12px 20px 10px;border-bottom:1px solid #f3f4f6',
  cardBody: 'padding:6px 20px 14px',
  h2: 'font-size:13px;font-weight:700;margin:0;color:#0b1220',
  h2n: 'font-weight:400;color:#9ca3af',
  td: 'padding:8px 8px;font-size:13px;border-top:1px solid #f3f4f6;vertical-align:top;line-height:1.5',
  th: 'padding:8px 8px 4px;font-size:10px;color:#9ca3af;text-transform:uppercase;letter-spacing:.05em;text-align:left;font-weight:600',
  red: 'color:#b91c1c;font-weight:600', green: 'color:#047857;font-weight:600', amber: 'color:#b45309;font-weight:600',
  muted: 'color:#6b7280',
  pill: 'display:inline-block;font-size:10px;font-weight:700;letter-spacing:.03em;padding:1px 7px;border-radius:999px;vertical-align:middle',
  foot: 'font-size:11px;color:#9ca3af;margin:14px 4px 0;text-align:center',
}
function esc(s: string): string { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
const pillRed = (t: string) => `<span style="${S.pill};background:#fee2e2;color:#b91c1c">${t}</span>`
const pillAmber = (t: string) => `<span style="${S.pill};background:#fef3c7;color:#b45309">${t}</span>`

// Stat-tile row, table-based for email clients. tone colors the VALUE only when it needs attention.
type Tile = { label: string; value: string; note?: string; tone?: 'red' | 'amber' | 'green' }
function tileRow(tiles: Tile[]): string {
  const toneCss = (t?: string) => t === 'red' ? ';color:#b91c1c' : t === 'amber' ? ';color:#b45309' : t === 'green' ? ';color:#047857' : ''
  return `<table width="100%" cellspacing="0" cellpadding="0"><tr>` +
    tiles.map((t, i) => `<td style="width:${Math.round(100 / tiles.length)}%;padding-bottom:8px${i ? ';border-left:1px solid #f3f4f6' : ''}">
      <div style="${S.tileLabel}">${t.label}</div>
      <div style="${S.tileValue}${toneCss(t.tone)}">${t.value}</div>
      ${t.note ? `<div style="${S.tileNote}">${t.note}</div>` : ''}
    </td>`).join('') + `</tr></table>`
}

// A section card: thin accent bar on the header, count de-emphasised next to the title.
// EVERY CARD SAYS WHAT WINDOW IT COVERS (Jon, 2026-08-14: "label when the data is from — labor by
// day, last 30 days, etc"). A number with no date on it is a number somebody has to ask about.
function card(title: string, count: number | null, inner: string, accent = '#6366f1', when?: string): string {
  return `<div style="${S.card}">
    <div style="${S.cardHead};border-left:3px solid ${accent}">
      <p style="${S.h2}">${title}${count != null ? ` <span style="${S.h2n}">· ${count}</span>` : ''}</p>
      ${when ? `<p style="margin:2px 0 0;font-size:11px;color:#9ca3af;letter-spacing:.02em">${when}</p>` : ''}
    </div>
    <div style="${S.cardBody}">${inner}</div>
  </div>`
}
// ── THE BOARD, IN THE BRIEF (Jon, 2026-08-25: "this mode should also show in the Daily Briefs") ──
//
// The same seven counters the Grid leads with in Today in Ops — Departure, Cleaning, Guest issues,
// Glitches, Maintenance, Housekeeping audit, Inspection — each split finished / in progress / not
// started. Categories come from lib/task-categories, the one rule the board uses, so the email and
// the screen can never disagree about what a glitch is.
//
// It is scoped by whatever the brief is already scoped to: the Broward day sheet counts Broward's
// board, the full brief counts the portfolio. Rows with nothing on them are dropped — a table of
// zeroes teaches nobody anything.


// ── BAD-REVIEW INSPECTIONS ON THE BRIEF (Jon, 2026-08-24) ───────────────────────────────────────
// The engine is `runLowReviewInspections` in lib/auto-inspections: a review at or below the bar
// creates a Breezeway inspection ON THE UNIT'S NEXT CHECKOUT (the unit has to be empty to walk it)
// and rolls it forward if it goes unfinished. Those rows carry no arrival, so they cannot ride
// `upcomingAutoInspections`'s window — they are read here by their own `rev:` key. The read lives
// in this file rather than in the engine's because that file is under active parallel edit; if it
// ever grows an exported reader, delete this one and use it.
type ReviewInspection = {
  unit_name: string; guest_name: string; reason: string; market: string
  check_in: string; task_id: string | null; assignees: string[]; status: string | null; created_at: string
}
export async function lowReviewInspections(sinceDays?: number): Promise<ReviewInspection[]> {
  const db = supabaseAdmin()
  // `sinceDays` (Field Run, 2026-12-11): only reviews that landed in the last N days. Without it the oldest 60
  // rows came back first, so a two-month-old walk could push out this week's.
  let q = db.from('auto_inspections').select('*').like('reservation_id', 'rev:%')
  if (sinceDays) q = q.gte('created_at', new Date(Date.now() - sinceDays * 86_400_000).toISOString())
  const { data } = await q.order('check_in', { ascending: true }).limit(60)
  // No-inspection buildings (Jon, 2026-11-06) never read as a walk due, even from an older row.
  const { getNoService, skipsInspectionsIn } = await import('./no-service')
  const noSvc = await getNoService().catch(() => null)
  const rows = ((data || []) as any[]).filter(r => !(noSvc && skipsInspectionsIn(noSvc, r.unit_name)))
  if (!rows.length) return []
  const ids = rows.map(r => str(r.task_id)).filter(Boolean)
  const st: Record<string, string> = {}
  if (ids.length) {
    const { data: ts } = await db.from('breezeway_tasks_sync').select('id,status').in('id', ids)
    for (const t of (ts || []) as any[]) st[str(t.id)] = str(t.status)
  }
  return rows.map(r => ({
    unit_name: str(r.unit_name), guest_name: str(r.guest_name), reason: str(r.reason),
    market: str(r.market), check_in: str(r.check_in).slice(0, 10),
    task_id: r.task_id ? str(r.task_id) : null, assignees: Array.isArray(r.assignees) ? r.assignees : [],
    status: r.task_id ? (st[str(r.task_id)] || null) : null,
    created_at: str(r.created_at),
  }))
}

/** "Thu, Aug 14" — the human form of a YYYY-MM-DD, for card datelines. */
export function niceDay(ymd: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' })
      .format(new Date(ymd + 'T12:00:00Z'))
  } catch { return ymd }
}
const emptyLine = (t: string) => `<p style="font-size:13px;color:#6b7280;margin:8px 0 2px">${t}</p>`

// ── THE ACCESS NOTICE (Jon, 2026-08-09) ─────────────────────────────────────────────────────────
// "This is auto generated and need to confirm access before entering units. This is not a green
// light." A brief lists units and times; it does NOT know whether a guest extended, whether a late
// checkout was granted, or whether somebody is still inside. Nobody should read a row here as
// permission to open a door, so every brief carries this above the footer, in plain sight.
export const accessNotice = (lang: BriefLang = 'en'): string => {
  const { t } = translator(lang)
  const body = lang === 'es'
    ? t('ACCESS_BODY')
    : `This brief is generated automatically from last night's data — it is <b>not a green light</b>. Guests extend, late checkouts get approved and plans change after this is sent. Always confirm the unit is clear before you enter.`
  return `<div style="border:1px solid #fcd34d;background:#fffbeb;border-radius:12px;padding:12px 16px;margin-bottom:12px">
    <p style="margin:0;font-size:12.5px;line-height:1.6;color:#92400e">
      <b>${t('Confirm access before entering any unit.')}</b> ${body}
    </p>
  </div>`
}

// ── THE LIVE BOARD (2026-08-07, Jon: "attach the link for Botanica reservations, same for PT,
// and Capri, Lucerne") ──────────────────────────────────────────────────────────────────────────
// The email is a snapshot taken at 7am; the board at /vendor/<slug> is the same reservations LIVE,
// with door codes, guest notes and later changes. So every vendor brief now leads with a link to
// its own board rather than being the only copy of the day. No login — the slug is the key, and
// each slug is scoped server-side to that vendor's buildings only.
const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
// Bulletproof-ish email button: a bordered table cell, because Outlook drops padding on <a>.
function btn(href: string, label: string, sub?: string): string {
  return `<table width="100%" cellspacing="0" cellpadding="0" style="margin:2px 0 10px"><tr><td>
    <table cellspacing="0" cellpadding="0"><tr>
      <td style="background:#4338ca;border-radius:10px">
        <a href="${href}" style="display:inline-block;padding:11px 20px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;letter-spacing:.01em">${label}</a>
      </td>
    </tr></table>
    ${sub ? `<div style="font-size:11.5px;color:#6b7280;margin-top:6px">${sub}</div>` : ''}
  </td></tr></table>`
}
// "4:00 PM" and "16:00" both have to sort — the two formats come from different Guesty fields.
function minsOfTime(t: any): number {
  const s = str(t).trim()
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(s)
  if (!m) return 9999
  let h = Number(m[1]); const mi = Number(m[2]); const ap = (m[3] || '').toUpperCase()
  if (ap === 'PM' && h < 12) h += 12
  if (ap === 'AM' && h === 12) h = 0
  return h * 60 + mi
}
// The order-of-work badge. A cleaning crew reads top-to-bottom, so the number IS the instruction.
const numBadge = (n: number, hot: boolean) =>
  `<span style="display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;border-radius:999px;font-size:11px;font-weight:700;` +
  (hot ? 'background:#dc2626;color:#ffffff' : 'background:#eef2ff;color:#4338ca') + `">${n}</span>`

// ── WEEK COMPLIANCE + BILLABLE (the GM morning's Labor block reads its no-timecard list) ──────
// Counts the last 7 closed days: checkouts vs departure cleans actually closed (paperwork
// compliance, non-vendor, kindOfTask decides), owner-billable charges entered (billingMonth, the
// invoice engine), and cleaners on cleans with no Homebase timecard (audited weeks only).
export async function weekCompliance(): Promise<{
  winFrom: string; winTo: string
  winCheckouts: number; winBzClosed: number
  totalBillable: number; billableKnown: boolean
  cleanersNoTimecard: string[]
}> {
  const db = supabaseAdmin()
  const yEcon = ymdET(new Date(Date.now() - 86400000))
  const shiftDays = (ymd: string, n: number) => { const dd = new Date(ymd + 'T12:00:00'); dd.setDate(dd.getDate() + n); return ymdET(dd) }
  const winFrom = shiftDays(yEcon, -6), winTo = yEcon
  let winCheckouts = 0, winBzClosed = 0
  let totalBillable = 0, billableKnown = false
  const cleanersNoTimecard: string[] = []
  try {
    // Paged through lib/db-page, on an id tiebreaker. A page that failed used to end the read as if
    // the week were complete, so a short read printed a low "cleans closed" rate that looked real.
    // Now a short read blanks that one line (it shows "—"); billable and timecards still compute.
    const [lr3, rr3Read, cl3Read] = await Promise.all([
      db.from('guesty_listings').select('id,nickname,title,building,address_city').limit(1000), // deliberate cap: one row per listing, ~290 in the portfolio
      pageRows<any>((a, b) => db.from('guesty_reservations').select('listing_id,check_out,status,cleaning:raw->money->>fareCleaning')
        .gte('check_out', winFrom).lte('check_out', winTo)
        .not('status', 'in', '("canceled","cancelled","declined")')
        .order('check_out', { ascending: false }).order('id').range(a, b)),
      pageRows<any>((a, b) => db.from('breezeway_tasks_sync')
        .select('reference_property_id,name,type_department,status,scheduled_date,finished_at,assignees,assignee_name,finished_by_name')
        .gte('scheduled_date', winFrom).lte('scheduled_date', winTo)
        .order('scheduled_date', { ascending: false }).order('id').range(a, b)),
    ])
    const complianceShort = rr3Read.truncated || cl3Read.truncated
    if (complianceShort) console.error('[ops-brief] weekCompliance: a paged read stopped early — the cleans-closed line reads "—"')
    const rr3 = rr3Read.rows, cl3 = cl3Read.rows
    const presets3 = await getOpsPresets()
    const VEN3 = vendorRegex(presets3.vendorBuildings)
    const vendorOf: Record<string, boolean> = {}
    for (const l of ((lr3.data || []) as any[])) {
      const nm = l.nickname || l.title || ''
      vendorOf[String(l.id)] = VEN3.test(str(l.building)) || VEN3.test(str(nm))
    }
    const inWin = (d2: string) => d2 >= winFrom && d2 <= winTo
    // A CHECKOUT IS A CLEAN — counted off reservations, complete even when the task never closed.
    for (const r of (rr3 as any[])) {
      if (vendorOf[String(r.listing_id)]) continue
      winCheckouts++
    }
    const nameOfAny = (v: any): string => {
      if (!v) return ''
      if (typeof v === 'string') return v
      if (typeof v === 'object') return str(v.name || v.full_name || [v.first_name, v.last_name].filter(Boolean).join(' '))
      return ''
    }
    const didClean: Record<string, boolean> = {}
    for (const t of (cl3 as any[])) {
      if (kindOfTask(t) !== 'clean') continue
      if (str(t.status).toLowerCase() === 'deleted') continue   // moved — its replacement counts
      const done = !!t.finished_at || /complete|finish|close|approv/i.test(str(t.status))
      if (!done) continue
      const who = ([] as any[])
        .concat(Array.isArray((t as any).assignees) ? (t as any).assignees : [])
        .concat([(t as any).finished_by_name, (t as any).assignee_name])
        .map(nameOfAny).filter(Boolean)
      for (const w of who) didClean[w.trim().toLowerCase()] = true
      if (!vendorOf[String(t.reference_property_id)]) winBzClosed++
    }
    // A rate off part of the week is not a rate: zero checkouts is how the brief prints "—".
    if (complianceShort) { winCheckouts = 0; winBzClosed = 0 }
    // Cleaners with no Homebase timecard — claimed ONLY when the timecard weeks are COMPLETE, so
    // a rate-limited Homebase morning can never manufacture a list of "missing" people.
    try {
      const tcAudit = await getTimecardsAudited(winFrom, winTo)
      if (tcAudit.complete) {
        const paidList = Array.from(new Set(tcAudit.cards.map((t: any) => str(t.name).trim()).filter(Boolean))) as string[]
        const paidNames = new Set(paidList.map(n => n.toLowerCase()))
        // NAMES, NOT STRINGS (Eve audit 2026-10-10): "Shaany Espinoza" (Breezeway) is "Shaany Christian"
        // (Homebase); management closes the odd clean with no timecard by design; a vendor account
        // whose first and last name are both the company prints once. None of them is a mismatch to fix.
        const { nameMatchesRoster } = await import('./person-name')
        const mgmt = new Set((await managementNames()).map(n => n.toLowerCase()))
        const seen = new Set<string>()
        for (const key of Object.keys(didClean)) {
          if (paidNames.has(key)) continue
          if (nameMatchesRoster(key, paidList)) continue
          if (Array.from(mgmt).some(m => nameMatches(m, key))) continue
          const words = key.split(/\s+/).filter(Boolean)
          const half = words.length >= 2 && words.length % 2 === 0 ? words.length / 2 : 0
          const base = half && words.slice(0, half).join(' ') === words.slice(half).join(' ') ? words.slice(0, half).join(' ') : key
          if (seen.has(base) || cleanersNoTimecard.some(n => nameMatches(n, base))) continue   // "Anthony Perry" and "Anthony Perry III" are one person
          seen.add(base)
          cleanersNoTimecard.push(base.replace(/\b\w/g, ch => ch.toUpperCase()))
        }
      }
    } catch { /* names list is a bonus, never a blocker */ }
    // BILLABLE — the amount entered against each task in Breezeway. Same engine as the Billable
    // Hours sheet, so the two always agree.
    try {
      const months = Array.from(new Set([winFrom.slice(0, 7), winTo.slice(0, 7)]))
      for (const m of months) {
        const bm = await billingMonth(m, { carry: false })
        for (const t of (bm.tasks || [])) {
          const dte = str((t as any).scheduledDate || (t as any).finishedAt).slice(0, 10)
          if (!inWin(dte)) continue
          const amt = Number((t as any).billedAmount) || 0
          if (!amt) continue
          totalBillable += amt; billableKnown = true
        }
      }
    } catch { /* billing detail unavailable — the tile simply reads as no data */ }
  } catch { /* mirror down — the compliance line degrades, engine numbers still render */ }

  return { winFrom, winTo, winCheckouts, winBzClosed, totalBillable, billableKnown, cleanersNoTimecard }
}

// ---------------------------------------------------------------- VENDOR BRIEFS
// A different product for a different audience: the OUTSIDE cleaning companies for the vendor
// buildings. They get exactly what they need to plan their day — today's checkouts (the cleans),
// today's arrivals (the deadlines), and tomorrow's arrivals (the heads-up) — and NOTHING internal:
// no money, no reviews, no glitches, no other buildings. Groups follow the vendor presets:
//   botanica → Botanica · pt → Park Towers · north → Capri + Lucerne + Amrit
// A GROUP IS ITS BUILDINGS, WHOEVER CLEANS THEM NOW. Capri and Lucerne came in house on 2026-12-07
// (Jon: "We do them inhouse now") and are switched off as vendor buildings in Ops presets. This
// email still covers them: three of our own coordinators read it every morning, and dropping two
// buildings out of it because a preset changed would leave them without their checkouts. Who
// receives it is the setting (Settings → Ops brief → vendors); that is where a vendor comes off.
export type VendorGroup = 'botanica' | 'pt' | 'north'
// `board` is the slug of that group's LIVE reservations board (app/vendor/[v], scoped by the SCOPES
// map in app/api/public/board/route.ts). Keep the two in step: a slug that does not exist there
// renders an empty board, which is worse than no link at all.
export const VENDOR_GROUPS: { key: VendorGroup; label: string; presetIds: string[]; board: string }[] = [
  // GARDEN (Jon, 2026-12-11): this slot now sends the Garden Hotel morning, built from Cloudbeds
  // (lib/briefs/garden-morning.ts). The key stays 'botanica' so recipients and sent stamps carry over.
  { key: 'botanica', label: 'Garden Hotel', presetIds: ['botanica'], board: 'botanica' },
  { key: 'pt', label: 'Park Towers', presetIds: ['park-towers'], board: 'pt' },
  { key: 'north', label: 'Capri · Lucerne · Amrit', presetIds: ['capri', 'lucerne', 'amrit'], board: 'amrit-capri-lucerne' },
]

export async function buildVendorBrief(group: VendorGroup, opts: { revenue?: boolean } = {}): Promise<{ subject: string; html: string; htmlWithRevenue?: string; counts: { checkouts: number; arrivals: number } }> {
  if (group === 'botanica') { const { buildGardenMorning } = await import('./briefs/garden-morning'); return buildGardenMorning(opts) }
  const today = ymdET(new Date())
  const tomorrow = ymdET(new Date(Date.now() + 86400000))
  const presets = await getOpsPresets()
  const def = VENDOR_GROUPS.find(g => g.key === group)!
  const subset = presets.vendorBuildings.filter(v => def.presetIds.includes(v.id))
  const RE = vendorRegex(subset.length ? subset.map(v => ({ ...v, enabled: true })) : presets.vendorBuildings)
  const label = def.label
  const mine = (unit: string) => RE.test(unit)

  const sheet: any = await buildDaySheet(today, 'all')
  const dateNice = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())

  const checkouts = (sheet.departures || []).filter((d: any) => mine(str(d.unit)))
  const arrivals = (sheet.arrivals || []).filter((a: any) => mine(str(a.unit)))
  const sameDayIds = new Set(arrivals.map((a: any) => String(a.listingId)))

  // Tomorrow's arrivals — a light read-ahead from reservations (daysheet is today-scoped).
  const db = supabaseAdmin()
  const { data: tomRes } = await db.from('guesty_reservations')
    .select('listing_id,check_in,status,nights').eq('check_in', tomorrow).limit(500)
  const { data: lRes2 } = await db.from('guesty_listings').select('id,nickname,title').limit(1000) // deliberate cap: one row per listing, ~290 in the portfolio
  const nameOf: Record<string, string> = {}
  for (const l of ((lRes2 || []) as any[])) nameOf[String(l.id)] = l.nickname || l.title || 'Unit'
  const tomorrowArrivals = ((tomRes || []) as any[])
    .filter(r => isLiveStay(r.status))
    .map(r => ({ unit: nameOf[String(r.listing_id)] || 'Unit', nights: r.nights != null ? Number(r.nights) : null }))
    .filter(r => mine(r.unit))

  // ---- Guest feedback for THEIR buildings (Jon 2026-08-07). Vendors were getting the day's work
  // with no sense of how it landed, so this adds the two things they asked for: the review data
  // itself, and what to watch for. Themes and the "look for" wording come from the same taxonomy
  // the unit care panels use (lib/review-themes), filtered to what housekeeping actually owns —
  // no point telling a cleaner about a noisy A/C compressor.
  const REVIEW_DAYS = 60
  const myIds = Object.keys(nameOf).filter(id => mine(nameOf[id]))
  const revSince = new Date(Date.now() - REVIEW_DAYS * 86400000).toISOString()
  let revRows: any[] = []
  if (myIds.length) {
    const { data } = await db.from('guesty_reviews')
      .select('listing_id,rating,content,channel,created_at,excluded_from_score')
      .in('listing_id', myIds).gte('created_at', revSince)
      .order('created_at', { ascending: false }).limit(500)
    revRows = (data || []) as any[]
  }
  // Normalize before averaging — a Booking 9/10 must not average in as a 9 against Airbnb's 5.
  const scored = revRows.filter(r => !r.excluded_from_score && ratingToStars(r.rating) != null)
  const revAvg = scored.length
    ? Math.round((scored.reduce((s, r) => s + (ratingToStars(r.rating) || 0), 0) / scored.length) * 100) / 100
    : null

  // Themes housekeeping owns, counted only where the guest was actually complaining.
  const CLEAN_THEMES = THEMES.filter(t => t.owner === 'clean')
  type Hit = { label: string; action: string; n: number; units: Set<string>; quote: string; quoteUnit: string }
  const hits: Record<string, Hit> = {}
  const lowlights: { unit: string; stars: number; quote: string; channel: string }[] = []
  for (const r of revRows) {
    const txt = str(r.content); if (!txt) continue
    const unit = nameOf[String(r.listing_id)] || 'Unit'
    const stars = ratingToStars(r.rating)
    for (const t of CLEAN_THEMES) {
      if (!t.re.test(txt)) continue
      const sentence = sentenceAbout(txt, t.re)
      if (!looksNegative(sentence, stars == null ? 5 : stars)) continue
      const h = hits[t.key] || (hits[t.key] = { label: t.label, action: t.action, n: 0, units: new Set(), quote: sentence, quoteUnit: unit })
      h.n += 1; h.units.add(unit)
      if (stars != null && stars <= 3 && lowlights.length < 4 && !lowlights.some(l => l.quote === sentence)) {
        lowlights.push({ unit, stars, quote: sentence, channel: str(r.channel) })
      }
    }
  }
  const topThemes = Object.values(hits).sort((a, b) => b.units.size - a.units.size || b.n - a.n).slice(0, 4)

  const themeRows = topThemes.map(h => `
    <tr><td style="${S.td}"><b>${esc(h.label)}</b><div style="font-size:12px;color:#6b7280;margin-top:2px">${h.n} mention${h.n === 1 ? '' : 's'} · ${h.units.size} unit${h.units.size === 1 ? '' : 's'}</div></td>
    <td style="${S.td}">${esc(h.action)}<div style="font-size:12px;color:#6b7280;margin-top:4px">Guest, ${esc(h.quoteUnit)}: “${esc(h.quote)}”</div></td></tr>`).join('')

  const lowRows = lowlights.map(l => `
    <tr><td style="${S.td}"><b>${esc(l.unit)}</b><div style="font-size:12px;color:#6b7280;margin-top:2px">${esc(ratingAsGuestSaw(l.stars, l.channel) || l.stars.toFixed(1) + '★')}</div></td>
    <td style="${S.td}">“${esc(l.quote)}”</td></tr>`).join('')

  const boardUrl = `${APP_URL}/vendor/${def.board}`

  // ---- ORDER OF WORK. The list used to arrive in whatever order the daysheet produced, which
  // made the crew decide priority from a wall of equal-looking rows. Same-day turns come first
  // (those cannot slip — a guest is arriving into that unit today), earliest arrival inside that
  // group, then everything else by checkout time. The row number IS the instruction.
  const arrivalFor = (c: any) => arrivals.find((a: any) => String(a.listingId) === String(c.listingId))
  const orderedCheckouts = checkouts.slice().sort((a: any, b: any) => {
    const sa = sameDayIds.has(String(a.listingId)) ? 0 : 1
    const sb = sameDayIds.has(String(b.listingId)) ? 0 : 1
    if (sa !== sb) return sa - sb
    if (sa === 0) return minsOfTime((arrivalFor(a) || {}).checkInTime) - minsOfTime((arrivalFor(b) || {}).checkInTime)
    return minsOfTime(a.checkOutTime) - minsOfTime(b.checkOutTime)
  })
  const sameDayCount = orderedCheckouts.filter((c: any) => sameDayIds.has(String(c.listingId))).length

  // PLAIN SUBJECTS (Jon, 2026-11-05): who, what, the day, one number. Same-day turns lead the body.
  const subject = `${label} · Housekeeping · ${niceDay(today)} · ${checkouts.length} checkout${checkouts.length === 1 ? '' : 's'}`

  const coRows = orderedCheckouts.map((c: any, i: number) => {
    const hot = sameDayIds.has(String(c.listingId))
    const arr = arrivalFor(c) || {}
    const bg = hot ? ';background:#fff5f5' : ''
    // The deadline is the whole point of the row: a same-day turn is due before that guest lands.
    const due = hot
      ? `<span style="${S.red}">READY BY ${arr.checkInTime ? esc(str(arr.checkInTime)) : '4:00 PM'}</span>`
      : `<span style="${S.muted}">by 4:00 PM</span>`
    return `<tr>
      <td style="${S.td}${bg};width:34px;text-align:center">${numBadge(i + 1, hot)}</td>
      <td style="${S.td}${bg}"><b>${esc(str(c.unit))}</b>${hot ? ' ' + pillRed('SAME-DAY TURN') : ''}
        <div style="font-size:12px;color:#6b7280;margin-top:2px">guest leaves ${c.checkOutTime ? esc(str(c.checkOutTime)) : 'today'}${c.nights ? ` · ${c.nights}-night stay` : ''}</div></td>
      <td style="${S.td}${bg};text-align:right;white-space:nowrap">${due}${hot && arr.nights ? `<div style="font-size:11px;color:#6b7280;margin-top:2px">${arr.nights}-night booking</div>` : ''}</td>
    </tr>`
  }).join('')

  const arrRows = arrivals.slice().sort((a: any, b: any) => minsOfTime(a.checkInTime) - minsOfTime(b.checkInTime)).map((a: any) => `
    <tr><td style="${S.td}"><b>${esc(str(a.unit))}</b>${sameDayIds.has(String(a.listingId)) ? ' ' + pillAmber('AFTER A CLEAN') : ''}</td>
    <td style="${S.td};text-align:right;white-space:nowrap">${a.checkInTime ? esc(str(a.checkInTime)) : 'today'}${a.nights ? ` <span style="${S.muted}">· ${a.nights} nights</span>` : ''}</td></tr>`).join('')

  const tomRows = tomorrowArrivals.map(t => `
    <tr><td style="${S.td}"><b>${esc(t.unit)}</b></td><td style="${S.td};text-align:right;white-space:nowrap">${t.nights ? `${t.nights} nights` : 'arriving'}</td></tr>`).join('')

  const tbl = (rows: string) => `<table width="100%" cellspacing="0" cellpadding="0">${rows}</table>`
  // Botanica is no longer built here: the 'botanica' slot returns the Garden Hotel morning (Cloudbeds) above.
  const cloudbedsNote = ''

  const html = `<!doctype html><html><body style="${S.body}"><div style="${S.wrap}">
  <div style="${S.bandOuter}">
    <p style="${S.bandBrand}">LIGHTHOUSE · STAY HOSPITALITY</p>
    <p style="${S.bandTitle}">${label} — Housekeeping</p>
    <p style="${S.bandSub}">${dateNice}</p>
  </div>
  <div style="${S.tilesOuter}">${tileRow([
    { label: 'Checkouts to clean', value: String(checkouts.length), tone: checkouts.length ? 'amber' : 'green' },
    { label: 'Same-day turns', value: String(sameDayCount), tone: sameDayCount ? 'red' : undefined,
      note: sameDayCount ? 'clean these first' : 'none today' },
    { label: 'Arriving tomorrow', value: String(tomorrowArrivals.length) },
    { label: `Guest rating · ${REVIEW_DAYS}d`, value: revAvg != null ? revAvg.toFixed(2) + '★' : '—',
      tone: revAvg == null ? undefined : revAvg >= 4.6 ? 'green' : revAvg >= 4.2 ? 'amber' : 'red',
      note: scored.length ? `${scored.length} review${scored.length === 1 ? '' : 's'}` : 'no reviews yet' },
  ])}</div>
  ${btn(boardUrl, 'Open your live reservations board →',
    'Today, tomorrow and everything upcoming for ' + esc(label) + ' — with door codes, guest notes and any changes made after this email was sent. No password needed; bookmark it.')}
  ${accessNotice()}
  ${cloudbedsNote}
  ${card(sameDayCount ? `Clean in this order — ${sameDayCount} same-day turn${sameDayCount === 1 ? '' : 's'} first` : "Today's checkouts — please clean",
    checkouts.length,
    checkouts.length ? tbl(coRows) : emptyLine('No checkouts today.'),
    sameDayCount ? '#dc2626' : '#d97706')}
  ${arrivals.length ? card("Arriving today — these units must be guest-ready", arrivals.length, tbl(arrRows), '#dc2626') : ''}
  ${tomorrowArrivals.length ? card('Tomorrow — heads-up', tomorrowArrivals.length, tbl(tomRows)) : ''}
  ${topThemes.length ? card(`Things to look for — what guests flagged in the last ${REVIEW_DAYS} days`, topThemes.length, tbl(themeRows), '#7c3aed') : ''}
  ${lowlights.length ? card('In their words — recent low scores', lowlights.length, tbl(lowRows), '#0891b2') : ''}
  ${scored.length && !topThemes.length ? card('Guest feedback', null, emptyLine(`${scored.length} review${scored.length === 1 ? '' : 's'} in the last ${REVIEW_DAYS} days, averaging ${revAvg != null ? revAvg.toFixed(2) : '—'}★, with no cleaning issues raised. Nice work.`), '#047857') : ''}
  <p style="${S.foot}">
    Sent automatically each morning by Stay Hospitality · questions: reply to this email.<br>
    Your live board: <a href="${boardUrl}" style="color:#4338ca">${boardUrl.replace(/^https:\/\//, '')}</a>
  </p>
  </div></body></html>`

  return { subject, html, counts: { checkouts: checkouts.length, arrivals: arrivals.length } }
}
