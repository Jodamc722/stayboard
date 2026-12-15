// DAILY TIME CARD REVIEW — loader, snapshot, review and the morning pass (rules: lib/timecard-review-rules.ts).
//
// SAFE BY DEFAULT: app_settings timecard_review is null → off → no snapshot, no email, no task, no Slack.
//   { enabled: true, test: true }  → snapshot + the morning email to the test address only (Jon), nothing else.
//   { enabled: true, test: false } → the managers' emails (cc list), a Breezeway task and a Slack reminder per open day.
// Managers, emails, the sending mailbox, Slack ids/channels and Breezeway ids live in that setting only, never in code.
// An HR or payroll-provider address is refused outright (Jon's rule, the same guard as lib/staff-day).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, setSetting, getSettingFresh } from './app-settings'
import { getShifts, nameMatches } from './homebase'
import { getTimecardsAudited } from './homebase-labor'
import { etMinutes } from './hk-kpi-rules'
import { flagsFor, personKey, shiftFromPunch, editedSince, morningEmail, slackReminder, openDays, dayDone, inMorningSlot, mayApprove, approveRefusal, forViewer, TC_MARKETS,
  type TcFacts, type TcRow, type TcWas, type TcAlert, type TcMarket, type TcPlace, type TcManager, type TcFlag } from './timecard-review-rules'

export const TC_KEY = 'timecard_review'
const SENT_KEY = 'timecard_review_sent'
const TASKS_KEY = 'timecard_review_tasks'
const TZ = 'America/New_York'
const str = (x: any) => (x == null ? '' : String(x))
const ymd = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms))
const addDays = (day: string, n: number) => ymd(Date.parse(day + 'T12:00:00Z') + n * 86400000)
const NEVER_TO = /monarch|(^|[._-])hr@|^hr[._-]|human.?resources|benefits|payroll/i
const email = (x: any) => typeof x === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim()) && !NEVER_TO.test(x.trim()) ? x.trim().toLowerCase() : null
const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL || 'https://lighthouse-stay.vercel.app').replace(/\/$/, '')

export type TcMgrSetting = TcManager & { slackId: string | null; slackChannel: string | null; bzHomeId: number | null; bzPersonId: number | null }
export type TcSettings = {
  enabled: boolean; test: boolean; from: string | null; testTo: string[]; cc: string[]; unplacedTo: string[]
  managers: Partial<Record<TcMarket, TcMgrSetting>>; slackAgent: string
  /** per-cleaner KPI hours on the managers' page and email (default off: Jon 12-13, KPI is his only until he says) */
  kpiToManagers: boolean
  /** the per-person Homebase link pattern ({date}, {userId}); unset → the timesheets page */
  homebaseLink: string | null
}
export async function tcSettings(): Promise<TcSettings> {
  const s = await getSettingFresh<any>(TC_KEY, null).catch(() => null)
  const list = (x: any, n = 5) => (Array.isArray(x) ? x : []).map(email).filter(Boolean).slice(0, n) as string[]
  const managers: Partial<Record<TcMarket, TcMgrSetting>> = {}
  for (const m of TC_MARKETS) {
    const v = s?.managers?.[m]
    if (!v || !str(v.name).trim() || !email(v.email)) continue
    const id = (x: any) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : null)
    managers[m] = { name: str(v.name).trim().slice(0, 80), email: email(v.email) as string,
      slackId: /^[UW][A-Z0-9]{6,12}$/.test(str(v.slackId)) ? str(v.slackId) : null,
      slackChannel: /^[CG][A-Z0-9]{8,12}$/.test(str(v.slackChannel)) ? str(v.slackChannel) : null,
      bzHomeId: id(v.bzHomeId), bzPersonId: id(v.bzPersonId) }
  }
  const from = email(s?.from)
  return { enabled: s?.enabled === true && !!from, test: s?.test !== false, from, testTo: list(s?.testTo).length ? list(s?.testTo) : (from ? [from] : []),
    cc: list(s?.cc), unplacedTo: list(s?.unplacedTo), managers, slackAgent: str(s?.slackAgent).trim().slice(0, 40) || 'Rosa, time cards', kpiToManagers: s?.kpiToManagers === true,
    homebaseLink: typeof s?.homebaseLink === 'string' && /^https:\/\/([a-z0-9-]+\.)*joinhomebase\.com\//i.test(s.homebaseLink) ? s.homebaseLink.slice(0, 300) : null }
}

// ── reading one day ───────────────────────────────────────────────────────────────────────────────────────
/** Every person who worked, was scheduled, or has Breezeway work on `day`, with their facts and flags. Throws when the
 *  Homebase read is incomplete: a missing week is a failed snapshot, never "nobody clocked in". */
export async function readDay(day: string): Promise<TcFacts[]> {
  const noonMs = Date.parse(day + 'T17:00:00Z')
  const [tc, shifts, pp, staffRows] = await Promise.all([
    getTimecardsAudited(day, day),
    getShifts(day, TZ),
    import('./hk-kpi').then(m => m.peopleByMarket(noonMs)),
    Promise.resolve(supabaseAdmin().from('staff').select('name,area,active,salaried').limit(1000)).then(r => (r.data || []) as any[], () => [] as any[]),
  ])
  if (!tc.complete) throw new Error('Homebase timecards could not be read completely; snapshot not written')
  const { hiddenPeople } = await import('./hk-kpi')
  const { visibleNames } = await import('./briefs/field-run-rules')
  const hidden = await hiddenPeople()
  const visible = (n: string) => !hidden.length || visibleNames([n], hidden).length > 0

  // Homebase cards → one entry per person
  type Card = { name: string; firstIn: string | null; lastOut: string | null; open: boolean; hours: number; cards: number; approved: boolean; userId: string | null }
  const cards: Card[] = []
  for (const c of tc.cards) {
    if (c.date && c.date !== day) continue
    let p = cards.find(x => nameMatches(x.name, c.name))
    if (!p) cards.push(p = { name: c.name.trim(), firstIn: null, lastOut: null, open: false, hours: 0, cards: 0, approved: true, userId: null })
    p.cards++
    if (c.approved !== true) p.approved = false
    if (!p.userId && c.userId) p.userId = c.userId
    if (c.clockIn && (!p.firstIn || c.clockIn < p.firstIn)) p.firstIn = c.clockIn
    if (c.clockOut && (!p.lastOut || c.clockOut > p.lastOut)) p.lastOut = c.clockOut
    if (c.open) p.open = true
    p.hours += Number(c.hours) || 0
  }
  // Homebase schedule → hours per person
  // A shift that is only the punch (Homebase keeps one for an unscheduled clock-in) is not a schedule (Jon 12-15 audit).
  const sched: { name: string; h: number; fromPunch: boolean }[] = []
  for (const s of shifts) {
    if (s.open || !s.startAt || !s.endAt) continue
    const hh = Math.max(0, (Date.parse(s.endAt) - Date.parse(s.startAt)) / 3600000)
    const c = cards.find(x => nameMatches(x.name, s.name))
    const fromPunch = !!c && shiftFromPunch(s, c)
    const p = sched.find(x => nameMatches(x.name, s.name))
    if (p) { p.h += hh; p.fromPunch = p.fromPunch && fromPunch } else sched.push({ name: s.name.trim(), h: hh, fromPunch })
  }
  const salaried = (n: string) => staffRows.some(x => x.salaried === true && nameMatches(str(x.name), n))

  const out: TcFacts[] = []
  const seen = (n: string) => out.some(x => nameMatches(x.name, n))
  const facts = (name: string, place: TcPlace, extra: Partial<TcFacts>): TcFacts => {
    const c = cards.find(x => nameMatches(x.name, name)), s = sched.find(x => nameMatches(x.name, name))
    return { name, place, firstIn: c?.firstIn || null, lastOut: c?.open ? null : (c?.lastOut || null), open: !!c?.open, cards: c?.cards || 0,
      hours: Math.round((c?.hours || 0) * 100) / 100, scheduledH: s?.fromPunch ? 0 : Math.round((s?.h || 0) * 100) / 100, schedFromPunch: !!s?.fromPunch,
      salaried: salaried(name), hbApproved: !!c && c.approved, hbUserId: c?.userId || null, kpiH: null, cleans: 0, tasks: 0, ...extra }
  }
  for (const m of TC_MARKETS) {
    for (const p of pp.cleaners[m] || []) out.push(facts(p.name, m, { kpiH: Math.round(p.kpiH * 100) / 100, cleans: p.cleans, tasks: p.tasks.length }))
    for (const p of pp.staff[m] || []) if (!seen(p.name)) out.push(facts(p.name, m, { tasks: p.tasks.length, outsideBz: !!p.outside }))
  }
  for (const p of pp.unplaced || []) if (!seen(p.name)) out.push(facts(p.name, 'Unplaced', { tasks: p.tasks.length }))
  // Cards or shifts the KPI engine did not list (scheduled and never clocked in; a vendor account is filtered by name)
  const areaOf = (n: string): TcPlace => {
    const r = staffRows.find(x => x.active !== false && nameMatches(str(x.name), n))
    const a = str(r?.area).toLowerCase()
    return /miami/.test(a) ? 'Miami' : /broward|north|palm|lauderdale|pompano|hollywood/.test(a) ? 'Broward' : 'Unplaced'
  }
  for (const n of [...cards.map(c => c.name), ...sched.map(s => s.name)]) if (!seen(n) && visible(n)) out.push(facts(n, areaOf(n), {}))
  return out.filter(f => visible(f.name)).map(f => ({ ...f, name: f.name.trim() }))
}

/** Write (or refresh) a day's rows. Facts and flags are refreshed; a review (status, reviewer, note) is never touched. */
export async function snapshotDay(day: string): Promise<{ ok: boolean; rows?: number; error?: string }> {
  let facts: TcFacts[]
  try { facts = await readDay(day) } catch (e: any) { return { ok: false, error: String(e?.message || e).slice(0, 200) } }
  const now = new Date().toISOString()
  // EDITED IN HOMEBASE (Jon 12-15): a row already on the page keeps what it first showed (`was`) once Homebase differs,
  // so the manager sees "was 9h 45m" after fixing the card. Only the first version is kept; later edits move edited_at.
  const prev = new Map<string, any>((((await supabaseAdmin().from('timecard_reviews').select('person_key,first_in,last_out,hours,open_card,was,edited_at').eq('day', day).limit(1000)).data) || []).map((r: any) => [r.person_key, r]))
  const rows = facts.map(f => {
    const key = personKey(f.name), p = prev.get(key)
    const nowFacts: TcWas = { firstIn: f.firstIn, lastOut: f.lastOut, hours: f.hours, open: f.open }
    const first: TcWas | null = p ? { firstIn: p.first_in, lastOut: p.last_out, hours: Number(p.hours) || 0, open: !!p.open_card } : null
    const changed = !!first && editedSince(first, nowFacts)
    return { day, person_key: key, name: f.name, place: f.place, first_in: f.firstIn, last_out: f.lastOut, open_card: f.open,
      cards: f.cards, hours: f.hours, scheduled_h: f.scheduledH, kpi_h: f.kpiH, cleans: f.cleans, tasks: f.tasks, outside_bz: !!f.outsideBz, flags: flagsFor(f), snapshot_at: now,
      sched_from_punch: !!f.schedFromPunch, hb_approved: !!f.hbApproved, hb_user_id: f.hbUserId || null,
      was: p?.was ?? (changed ? first : null), edited_at: changed ? now : (p?.edited_at ?? null) }
  })
  if (!rows.length) return { ok: true, rows: 0 }
  // upsert on (day, person_key): the review columns are not in the payload, so they keep their values
  const { error } = await supabaseAdmin().from('timecard_reviews').upsert(rows, { onConflict: 'day,person_key' })
  return error ? { ok: false, error: error.message } : { ok: true, rows: rows.length }
}

const fromDb = (r: any): TcRow => ({ day: str(r.day).slice(0, 10), key: r.person_key, name: r.name, place: r.place, firstIn: r.first_in, lastOut: r.last_out, open: !!r.open_card,
  cards: Number(r.cards) || 0, hours: Number(r.hours) || 0, scheduledH: Number(r.scheduled_h) || 0, kpiH: r.kpi_h == null ? null : Number(r.kpi_h), cleans: Number(r.cleans) || 0,
  tasks: Number(r.tasks) || 0, outsideBz: !!r.outside_bz, flags: (Array.isArray(r.flags) ? r.flags : []) as TcFlag[], status: r.status === 'approved' ? 'approved' : 'open',
  reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at, note: r.note, schedFromPunch: !!r.sched_from_punch, hbApproved: !!r.hb_approved, hbUserId: r.hb_user_id ?? null,
  was: r.was && typeof r.was === 'object' ? (r.was as TcWas) : null, editedAt: r.edited_at ?? null, alerts: [] })

/** Rows for the page: every open day, plus the last `recentDays` days (reviewed rows too). */
export async function listRows(opts: { place?: TcPlace | null; recentDays?: number; nowMs?: number } = {}): Promise<TcRow[]> {
  const since = addDays(ymd(opts.nowMs ?? Date.now()), -(opts.recentDays ?? 7))
  const db = supabaseAdmin()
  let q1 = db.from('timecard_reviews').select('*').eq('status', 'open').gte('day', addDays(since, -60)).order('day', { ascending: true }).limit(2000)
  let q2 = db.from('timecard_reviews').select('*').gte('day', since).order('day', { ascending: true }).limit(2000)
  if (opts.place) { q1 = q1.eq('place', opts.place); q2 = q2.eq('place', opts.place) }
  const [a, b] = await Promise.all([q1, q2])
  const by = new Map<string, TcRow>()
  for (const r of [...(a.data || []), ...(b.data || [])]) by.set(str(r.day).slice(0, 10) + '|' + r.person_key, fromDb(r))
  // Same-day alerts (early clock-in, running long) from the KPI check-ins, on their person's row (Jon 12-15).
  const days = Array.from(new Set(Array.from(by.values()).map(r => r.day)))
  if (days.length) {
    const { data: al } = await db.from('timecard_alerts').select('day,person_key,kind,at,line').in('day', days).order('at', { ascending: true }).limit(2000)
    for (const x of (al || []) as any[]) {
      const row = by.get(str(x.day).slice(0, 10) + '|' + x.person_key)
      if (row) row.alerts = [...(row.alerts || []), { kind: x.kind, at: x.at, line: str(x.line) } as TcAlert]
    }
  }
  return Array.from(by.values())
}

// ── a review ─────────────────────────────────────────────────────────────────────────────────────────────
export type TcWho = { email: string; admin: boolean; market: TcMarket | null }
/** Which market a signed-in person manages (by their login email in the settings), and whether they are an admin. */
export async function whoIs(loginEmail: string | null, admin: boolean): Promise<TcWho> {
  const s = await tcSettings()
  const e = str(loginEmail).trim().toLowerCase()
  const market = (TC_MARKETS.find(m => s.managers[m]?.email === e) || null) as TcMarket | null
  return { email: e, admin, market }
}

export async function review(who: TcWho, body: any): Promise<{ ok: boolean; error?: string; approved?: number; closed?: string[] }> {
  const action = str(body?.action), day = str(body?.day)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: 'day must be YYYY-MM-DD' }
  const s = await tcSettings()
  const db = supabaseAdmin()
  const note = str(body?.note).trim().slice(0, 500) || null
  const now = new Date().toISOString()
  const all = (await db.from('timecard_reviews').select('*').eq('day', day).limit(500)).data || []
  // a manager approves what they can see (no KPI flag unless KPI is shown to managers)
  const rows = all.map(fromDb).map(r => (who.admin ? r : forViewer(r, s.kpiToManagers)))
  let targets: TcRow[] = []
  if (action === 'approve' || action === 'reopen' || action === 'note') {
    const r = rows.find(x => x.key === str(body?.key))
    if (!r) return { ok: false, error: 'no such row' }
    const no = mayApprove(r, who, r.place === 'Unplaced' ? null : s.managers[r.place], nameMatches)
    if (no) return { ok: false, error: no }
    if (action === 'approve') { const n2 = approveRefusal(r, note ?? r.note); if (n2) return { ok: false, error: n2 } }
    targets = [r]
  } else if (action === 'approve_clean') {
    const place = str(body?.place) as TcPlace
    targets = rows.filter(r => r.place === place && r.status === 'open' && !r.flags.length && !mayApprove(r, who, r.place === 'Unplaced' ? null : s.managers[r.place], nameMatches))
    if (!targets.length) return { ok: true, approved: 0 }
  } else return { ok: false, error: 'unknown action' }
  const patch = action === 'reopen' ? { status: 'open', reviewed_by: null, reviewed_at: null }
    : action === 'note' ? { note }
    : { status: 'approved', reviewed_by: who.email, reviewed_at: now, ...(note ? { note } : {}) }
  const { error } = await db.from('timecard_reviews').update(patch).eq('day', day).in('person_key', targets.map(t => t.key))
  if (error) return { ok: false, error: error.message }
  // A day fully reviewed closes its Breezeway task (best effort; the page is the record).
  const closed: string[] = []
  if (action === 'approve' || action === 'approve_clean') {
    const after = ((await db.from('timecard_reviews').select('day,status,place').eq('day', day).limit(500)).data || []).map((r: any) => ({ day: str(r.day).slice(0, 10), status: r.status, place: r.place }))
    const tasks = await getSetting<Record<string, any>>(TASKS_KEY, {}).catch(() => ({} as Record<string, any>))
    for (const m of TC_MARKETS) {
      const k = m + '|' + day, t = tasks?.[k]
      if (!t?.taskId || t.closedAt || !dayDone(after as any, m, day)) continue
      const { completeBreezewayTask } = await import('./breezeway')
      const c = await completeBreezewayTask(t.taskId).catch(() => ({ ok: false }))
      if (c.ok) { tasks[k] = { ...t, closedAt: now }; closed.push(k) }
    }
    if (closed.length) await setSetting(TASKS_KEY, tasks, 'timecard-review').catch(() => null)
  }
  return { ok: true, approved: action.startsWith('approve') ? targets.length : 0, closed }
}

// ── the morning pass (cron, 7:15 AM ET) ──────────────────────────────────────────────────────────────────────
export async function morningPass(nowMs = Date.now(), opts: { force?: boolean } = {}) {
  if (!opts.force && !inMorningSlot(etMinutes(nowMs))) return { ok: true, skipped: 'not 7:15 AM ET' }
  const s = await tcSettings()
  if (!s.enabled || !s.from) return { ok: true, skipped: 'off' }
  const today = ymd(nowMs), yesterday = addDays(today, -1)
  // CLAIM FIRST (as lib/staff-day): an overlapping or retried run finds today's claim and stops.
  const sent = await getSetting<any>(SENT_KEY, null).catch(() => null)
  if (sent?.day === today) return { ok: true, skipped: 'already ran today' }
  const at = new Date(nowMs).toISOString()
  const claim = await setSetting(SENT_KEY, { day: today, state: 'running', at }, 'timecard-review')
  if (!claim.ok) return { ok: false, reason: 'could not claim today' }
  const again = await getSettingFresh<any>(SENT_KEY, null).catch(() => null)
  if (again?.day !== today || again?.at !== at) return { ok: true, skipped: 'another run claimed today' }

  // Yesterday, then every still-open day of the last two weeks again (a card fixed in Homebase shows the fix).
  const snap = await snapshotDay(yesterday)
  const prior = await listRows({ recentDays: 0, nowMs })
  const refresh = Array.from(new Set(prior.filter(r => r.status === 'open' && r.day >= addDays(today, -14) && r.day !== yesterday).map(r => r.day))).sort()
  for (const d of refresh) await snapshotDay(d)
  if (!snap.ok) {
    // Never an email built on a half-read day: Jon hears why instead (test address only).
    const { sendGmail } = await import('./gmail-send')
    await sendGmail({ fromEmail: s.from, to: s.testTo, subject: '[Time cards] Yesterday could not be read from Homebase', html: `<p>The time card review for ${yesterday} was not built: ${str(snap.error)}. It will try again tomorrow; the page still shows older open days.</p>`, source: 'timecard-review' }).catch(() => null)
    await setSetting(SENT_KEY, { day: today, state: 'failed', error: str(snap.error).slice(0, 160), at }, 'timecard-review')
    return { ok: false, reason: 'snapshot failed: ' + snap.error }
  }

  const rows = await listRows({ recentDays: 0, nowMs })
  const link = (p: TcPlace) => SITE() + '/timecards' + (p === 'Unplaced' ? '?place=Unplaced' : '?place=' + p)
  const { sendGmail } = await import('./gmail-send')
  const report: Record<string, any> = {}
  for (const place of [...TC_MARKETS, 'Unplaced'] as TcPlace[]) {
    const { days, more } = openDays(rows, place)
    if (!days.length) { report[place] = 'nothing open'; continue }
    // the managers' email carries KPI only when the setting says so; Jon's test and unplaced emails always do
    const mine = rows.filter(r => r.place === place && days.includes(r.day)).map(r => (s.test || place === 'Unplaced' ? r : forViewer(r, s.kpiToManagers)))
    const mgr = place === 'Unplaced' ? null : s.managers[place]
    const to = s.test ? s.testTo : place === 'Unplaced' ? (s.unplacedTo.length ? s.unplacedTo : s.testTo) : mgr ? [mgr.email] : []
    if (!to.length) { report[place] = 'no manager set'; continue }
    const since = nowMs - 24 * 3600000
    const reviewed = rows.filter(r => r.place === place && r.status === 'approved' && r.reviewedAt && Date.parse(r.reviewedAt) >= since).length
    const e = morningEmail(place, mine, link(place), { test: s.test, more, reviewedSince: reviewed })
    const g = await sendGmail({ fromEmail: s.from, to, cc: s.test || place === 'Unplaced' ? [] : s.cc, subject: e.subject, html: e.html, text: e.text, source: 'timecard-review' })
    report[place] = g.ok ? `sent to ${to.length}` : 'send failed: ' + str(g.error).slice(0, 100)
    if (s.test || place === 'Unplaced' || !mgr) continue
    // LIVE ONLY: one Breezeway task per open day (not repeated), one Slack reminder per morning.
    report[place + ' tasks'] = await ensureTasks(place, days, mgr)
    if (mgr.slackChannel) {
      const { error } = await supabaseAdmin().from('agent_ops').insert({ op: 'slack_post', dry: false, requested_by: 'timecard-review',
        args: { channel: mgr.slackChannel, text: slackReminder(s.slackAgent, place, days, mgr.slackId, link(place)) } })
      report[place + ' slack'] = error ? 'queue failed' : 'queued'
    }
  }
  await setSetting(SENT_KEY, { day: today, state: 'sent', at: new Date().toISOString(), report }, 'timecard-review')
  return { ok: true, test: s.test, snapshot: snap.rows, refreshed: refresh.length, report }
}

async function ensureTasks(market: TcMarket, days: string[], mgr: TcMgrSetting): Promise<string> {
  if (!mgr.bzHomeId) return 'no Breezeway home set'
  const tasks = await getSetting<Record<string, any>>(TASKS_KEY, {}).catch(() => ({} as Record<string, any>))
  const { createBreezewayTask } = await import('./breezeway')
  const today = ymd(Date.now())
  let made = 0
  for (const d of days) {
    const k = market + '|' + d
    if (tasks[k]?.taskId) continue
    const r = await createBreezewayTask({ home_id: mgr.bzHomeId, name: `Review time cards ${d}`, type_department: 'inspection', scheduled_date: today,
      description: `Review ${market} time cards for ${d} in Lighthouse, fix any card in Homebase, then mark them reviewed: ${SITE()}/timecards?place=${market}`,
      ...(mgr.bzPersonId ? { assignments: [mgr.bzPersonId] } : {}), source: 'timecard-review', by: 'timecard-review' }).catch(() => null)
    const id = r?.ok ? (r.data?.id ?? r.data?.task?.id) : null
    if (id) { tasks[k] = { taskId: id, at: new Date().toISOString() }; made++ }
  }
  if (made) await setSetting(TASKS_KEY, tasks, 'timecard-review').catch(() => null)
  return `${made} new`
}
