// LIVE HOUSEKEEPING KPI — the loader and the Slack hand-off (rules: lib/hk-kpi-rules.ts; spec:
// /mnt/project-files/team-briefs/kpi-tracker/live-housekeeping-kpi-spec.md). Every 30 minutes 9–5 ET from
// /api/cron/hk-kpi, one rollup per market (Palm Beach rides with Broward, like the morning plan).
//
// SAFE BY DEFAULT: app_settings hk_kpi_alerts is null → mode 'off' → nothing is sent. 'calibration' sends to Jon
// only; 'live' sends each market to its supervisor. Slack user ids only (U…), by DM through the Eve bot's outbox.
// The dry run (signed-in admin, /api/hk-kpi) renders the same rollups and never calls Slack.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, setSetting } from './app-settings'
import { gather } from './ops-brief'
import { visibleNames } from './briefs/field-run-rules'
import { getShifts, nameMatches } from './homebase'
import { nameMatchesRoster } from './person-name'
import { withLabel, EVENT_AGENT } from './slack-label'
import { CLEAN_RATES_KEY, resolveCleanRates, priceClean } from './clean-rates'
import { MULTI_ASSIGN_KEY, readMultiAssign } from './crew-share'
import { endOfDay, noCleans, paceCheck, otherStaff, displayNames, inPersonCheck, personMarket, PERSON_DEFAULTS, type PersonDay, type PersonTask, type PersonThresholds, type StaffDay } from './hk-kpi-people'
import { quietSettings, stashDm } from './jon-digest'
import { nowUrgent } from './jon-digest-rules'
import { sayLine } from './eve/teammate-voice'
import { evaluate, newItems, mayPost, inCalibrationSlot, rollupText, recipientFor, teamOf, isSlackUserId, etMinutes, overHours, DEFAULT_THRESHOLDS, type HkClean, type HkItem, type HkSettings, type HkMode, type HkTeam, type HoursRow } from './hk-kpi-rules'

export const HK_KPI_KEY = 'hk_kpi_alerts'
const TRIGGER_RANK: Record<string, number> = { turn: 0, long: 1, pace: 2, team: 3, unassigned: 4, over: 5, person: 6 }
const LOG = 'hk_kpi_alerts_log'
export const HK_MARKETS = ['Miami', 'Broward'] as const
type Market = typeof HK_MARKETS[number]
const str = (x: any) => (x == null ? '' : String(x))

const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

export async function hkSettings(): Promise<HkSettings> {
  const s = await getSetting<any>(HK_KPI_KEY, null).catch(() => null)
  const mode: HkMode = s && (s.mode === 'calibration' || s.mode === 'live') ? s.mode : 'off'
  return {
    mode,
    jon: isSlackUserId(s?.jon) ? s.jon : null,
    miami: isSlackUserId(s?.miami) ? s.miami : null,
    broward: isSlackUserId(s?.broward) ? s.broward : null,
    thresholds: s && typeof s.thresholds === 'object' ? s.thresholds : undefined,
  }
}

/** Admin-only (the route checks): change the mode or the recipients. Anything not a Slack user id is refused. */
export async function setHkSettings(patch: any, by: string): Promise<{ ok: boolean; error?: string; settings?: HkSettings }> {
  const cur = await hkSettings()
  // Keep every other key in the setting (the name lists below), not only the parsed ones.
  const raw = await getSetting<any>(HK_KPI_KEY, null).catch(() => null)
  const next: HkSettings & Record<string, any> = { ...(raw && typeof raw === 'object' ? raw : {}), ...cur }
  if (patch.mode != null) {
    if (!['off', 'calibration', 'live'].includes(patch.mode)) return { ok: false, error: 'mode must be off, calibration or live' }
    next.mode = patch.mode
  }
  for (const k of ['jon', 'miami', 'broward'] as const) {
    if (patch[k] === undefined) continue
    if (patch[k] === null || patch[k] === '') { next[k] = null; continue }
    if (!isSlackUserId(patch[k])) return { ok: false, error: `${k} must be a Slack user id (U…)` }
    next[k] = patch[k]
  }
  if (patch.thresholds !== undefined) {
    const t: any = {}
    for (const k of Object.keys(DEFAULT_THRESHOLDS) as (keyof typeof DEFAULT_THRESHOLDS)[]) {
      const v = patch.thresholds?.[k]
      if (v === undefined) continue
      if (k === 'teamChecks') { if (Array.isArray(v) && v.every((n: any) => Number.isFinite(n))) t[k] = v.map(Number).slice(0, 6); continue }
      if (Number.isFinite(Number(v))) t[k] = Number(v)
    }
    // Per-cleaner thresholds (lib/hk-kpi-people): amber/red hours over, and the intraday check times (ET minutes).
    for (const k of ['personAmberH', 'personRedH'] as const) { const v = patch.thresholds?.[k]; if (v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 8) t[k] = Number(v) }
    const pc = patch.thresholds?.personChecks
    if (Array.isArray(pc) && pc.every((n: any) => Number.isInteger(Number(n)) && Number(n) >= 0 && Number(n) < 1440)) t.personChecks = pc.map(Number).slice(0, 6)
    next.thresholds = t
  }
  // The per-person lines and the overtime flags (Jon 12-13) go out only once this is on; the dry run always shows them.
  if (patch.perPerson !== undefined) next.perPerson = patch.perPerson === true
  if (patch.perPersonSupervisors !== undefined) next.perPersonSupervisors = patch.perPersonSupervisors === true
  // Name lists (Gus 12-13): who works mostly off Breezeway, and accounts that are not staff (a vendor). Plain names only.
  for (const k of ['outsideBreezeway', 'excludeStaff'] as const) {
    if (patch[k] === undefined) continue
    if (!Array.isArray(patch[k]) || patch[k].length > 50 || patch[k].some((n: any) => typeof n !== 'string' || !/^[A-Za-zÀ-ÿ' .-]{2,60}$/.test(n))) return { ok: false, error: `${k} must be a list of names` }
    next[k] = patch[k].map((n: string) => n.trim())
  }
  if (next.mode === 'live' && !next.miami && !next.broward) return { ok: false, error: 'live needs a Miami or Broward recipient' }
  const r = await setSetting(HK_KPI_KEY, next, by)
  return r.ok ? { ok: true, settings: next } : { ok: false, error: r.error }
}

/** One market right now: the cleans priced against the KPI, the team, and what the rules flag. */
export type RevClean = { unit: string; people: string[]; kpiMin: number; done: boolean; startedAt: number | null }
export async function marketNow(market: Market, nowMs = Date.now(), s?: HkSettings): Promise<{ market: Market; items: HkItem[]; team: HkTeam; source: string; cleans: number; otherTracked: number; revCleans: RevClean[] }> {
  const today = ymdET(new Date(nowMs))
  const settings = s || await hkSettings()
  const [d, listings, saved, shifts] = await Promise.all([
    gather(market as any, today) as Promise<any>,
    Promise.resolve(supabaseAdmin().from('guesty_listings').select('id,nickname,title,building,bedrooms').limit(1000)).then(r => (r.data || []) as any[], () => [] as any[]), // one row per listing
    getSetting<any>(CLEAN_RATES_KEY, null).catch(() => null),
    getShifts(today, 'America/New_York').catch(() => [] as any[]),
  ])
  const rates = resolveCleanRates(saved)
  const byId: Record<string, any> = {}
  for (const l of listings) byId[str(l.id)] = l
  const arrivalOf: Record<string, string> = {}
  for (const a of ((d.sheet?.arrivals || []) as any[])) arrivalOf[str(a.listingId)] = str(a.checkInTime)
  const kpiMin = (c: any): number => {
    const l = byId[str(c.lid)], beds = l && l.bedrooms != null ? Number(l.bedrooms) : NaN
    const pc = priceClean(rates, { building: l?.building, name: l ? str(l.nickname || l.title || c.unit) : str(c.unit), bedrooms: Number.isFinite(beds) ? beds : null, market })
    return pc.source === 'none' || pc.outsourced || pc.ownerCleans ? 0 : Math.round(pc.hours * 60)
  }
  // Only REV cleans count (Jon 12-11, lib/rev-clean). Non-rev cleans and the rest of housekeeping's day are context.
  const revCleans = ((d.cleans || []) as any[]).filter(c => c.rev === true)
  const otherTracked = ((d.cleans || []) as any[]).length - revCleans.length + ((d.hkOther || []) as any[]).length
  const cleans: HkClean[] = revCleans.filter(c => c.id).map(c => ({
    id: str(c.id), unit: str(c.unit), kpiMin: kpiMin(c),
    startedAt: c.startedAt ? Date.parse(c.startedAt) : null,
    done: c.state === 'done', unassigned: /UNASSIGNED/.test(str(c.assignee)), sameDay: !!c.sameDayArrival, arrival: arrivalOf[str(c.lid)] || undefined,
  }))
  const deptMap: Record<string, string> = d.deptOfPerson || {}
  const roster = Object.keys(deptMap).filter(n => /housekeep|clean/i.test(str(deptMap[n])))
  const team = teamOf({ assignees: revCleans.map(c => (Array.isArray(c.people) ? c.people : []) as string[]), shifts: shifts as any[], roster, matches: nameMatches })
  const ev = evaluate({ cleans, people: team.people, shiftHours: rates.shiftHours, nowMs, t: settings.thresholds })
  const rc: RevClean[] = revCleans.filter(c => c.id).map((c, i) => ({ unit: cleans[i]?.unit ?? str(c.unit), people: (Array.isArray(c.people) ? c.people : []).map(str).filter(Boolean), kpiMin: cleans[i]?.kpiMin ?? 0, done: c.state === 'done', startedAt: c.startedAt ? Date.parse(c.startedAt) : null }))
  return { market, items: ev.items, team: ev.team, source: team.source === 'homebase' ? "Homebase shifts" : "Breezeway cleaners (no Homebase shifts)", cleans: cleans.length, otherTracked, revCleans: rc }
}

/** 🕒 TEAM OVER HOURS (Jon 2026-12-11): Homebase clocked hours vs KPI hours per market (lib/labor-econ buckets, the
 *  numbers /api/labor/kpi shows), week to date (Monday ET → today) and today. North (Capri · Lucerne · Amrit) rides
 *  with Broward, like Palm Beach in the morning plan. Team level only: bucket totals, never a person. */
const BUCKETS_OF: Record<Market, { key: string; label: string; note?: string }[]> = {
  Miami: [{ key: 'miami', label: 'Miami' }],
  Broward: [{ key: 'broward', label: 'Broward' }, { key: 'north', label: 'North', note: 'North KPI covers revenue cleans only' }],
}
export async function hoursByMarket(nowMs = Date.now()): Promise<{ day: string; weekFrom: string; week: Record<Market, HoursRow[]>; today: Record<Market, HoursRow[]> }> {
  const day = ymdET(new Date(nowMs))
  const dow = new Date(day + 'T12:00:00Z').getUTCDay()            // 0 Sun … 6 Sat, of the ET date
  const weekFrom = ymdET(new Date(Date.parse(day + 'T12:00:00Z') - ((dow + 6) % 7) * 86400000))
  const { laborEconomics } = await import('./labor-econ')
  const [w, d] = await Promise.all([laborEconomics({ from: weekFrom, to: day }), laborEconomics({ from: day, to: day })])
  const rows = (e: any, m: Market): HoursRow[] => BUCKETS_OF[m].map(b => {
    const x = (e?.buckets || []).find((y: any) => y.key === b.key)
    return { label: b.label, hours: Number(x?.hours) || 0, kpiHours: Number(x?.expectedHours) || 0, ...(b.note ? { note: b.note } : {}), ...(x?.kpiExcluded ? { excluded: x.kpiExcluded } : {}) }
  })
  return { day, weekFrom, week: { Miami: rows(w, 'Miami'), Broward: rows(w, 'Broward') }, today: { Miami: rows(d, 'Miami'), Broward: rows(d, 'Broward') } }
}

/** app_settings brief_hide_people names (Vic 12-13): never on a per-person line, in the email, or in overtime. */
export async function hiddenPeople(): Promise<string[]> {
  return getSetting<any>('brief_hide_people', null).then(v => (Array.isArray(v?.names) ? v.names.map(str).filter(Boolean) : [])).catch(() => [])
}
/** PER CLEANER (Jon 2026-12-13, lib/hk-kpi-people): today's people per market, from the same engine as /api/labor/kpi
 *  (lib/labor-econ: Homebase hours, KPI hours of their departure cleans, travel) plus today's Breezeway tasks with
 *  their minutes. `eod` = the closed day; `pace` adds the cleans assigned today and the ones still running. */
export async function peopleByMarket(nowMs = Date.now(), opts: { pace?: Record<Market, RevClean[]> } = {}): Promise<{ day: string; cleaners: Record<Market, PersonDay[]>; pace: Record<Market, PersonDay[]>; staff: Record<Market, StaffDay[]>; unplaced: StaffDay[] }> {
  const day = ymdET(new Date(nowMs))
  const { laborEconomics, kindOfTask } = await import('./labor-econ')
  const { etDay } = await import('./clean-day')
  const { marketOf } = await import('./segments')
  const db = supabaseAdmin()
  const pad = (n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
  const [econ, taskRes, listRes, bzProps, saved, raw] = await Promise.all([
    laborEconomics({ from: day, to: day }),
    Promise.resolve(db.from('breezeway_tasks_sync').select('id,name,type_department,assignee_name,finished_by_name,assignees,reference_property_id,home_id,finished_at,status,total_minutes')
      .gte('finished_at', pad(-1)).lte('finished_at', pad(1) + 'T23:59:59').order('id', { ascending: true }).limit(3000)).then(r => (r.data || []) as any[], () => [] as any[]),
    Promise.resolve(db.from('guesty_listings').select('id,nickname,title,building,bedrooms,address_city').limit(1000)).then(r => (r.data || []) as any[], () => [] as any[]),
    Promise.resolve(db.from('breezeway_properties').select('home_id,name').limit(2000)).then(r => (r.data || []) as any[], () => [] as any[]),
    getSetting<any>(CLEAN_RATES_KEY, null).catch(() => null),
    getSetting<any>(HK_KPI_KEY, null).catch(() => null),
  ])
  // SHARED CLEANS (lib/crew-share, Jon 12-15): with shareCredit on, a clean with several cleaners is on each one's day
  // with an even share of its KPI minutes, matching labor-econ's split. Off = first assignee only, as before.
  const shareCredit = readMultiAssign(await getSetting<any>(MULTI_ASSIGN_KEY, null).catch(() => null)).shareCredit
  // Names live in the database (hk_kpi_alerts), never in the code: who works mostly off Breezeway (no-task time is
  // expected, Gus 12-13) and who is not staff (a vendor's account).
  const nameList = (x: any): string[] => (Array.isArray(x) ? x.map(str).filter(Boolean).slice(0, 50) : [])
  const outsideBz = nameList(raw?.outsideBreezeway), notStaff = nameList(raw?.excludeStaff)
  // PEOPLE NEVER NAMED (Vic 12-13): app_settings brief_hide_people, the same list and matcher the briefs use.
  const hidden = await hiddenPeople()
  // FIRST CLOCK-IN per person (Hazel 12-14): on a clean-only day, time clocked before 11 AM is named as early, not idle.
  const cards: { name: string; clockIn: string | null }[] = await import('./homebase-labor').then(h => h.getTimecards(day, day)).then(cs => cs.map(c => ({ name: c.name, clockIn: c.clockIn })), () => [])
  const { etStartMs } = await import('./bulletin-today')
  const { CLEAN_START_H } = await import('./staff-day-rules')
  const cleanStart = etStartMs(day) + CLEAN_START_H * 3600000
  // Clean-only = cleans given (done or assigned) and no other kind of task.
  const earlyOf = (name: string, tasks: PersonTask[], cleansGiven: number): number => {
    if (!(cleansGiven > 0) || !tasks.every(t => t.kind === 'clean')) return 0
    const ins = cards.filter(c => c.clockIn && nameMatches(c.name, name)).map(c => Date.parse(c.clockIn as string)).filter(Number.isFinite)
    if (!ins.length) return 0
    return Math.max(0, Math.round((Math.min(nowMs, cleanStart) - Math.min(...ins)) / 60000))
  }
  const rates = resolveCleanRates(saved)
  const lmap: Record<string, { unit: string; market: string; kpiMin: number }> = {}
  for (const l of listRes) {
    const unit = str(l.nickname || l.title || l.id), beds = l.bedrooms != null ? Number(l.bedrooms) : NaN
    const market = String(marketOf(l.building, l.address_city, unit) || '')
    const pc = priceClean(rates, { building: l.building, name: unit, bedrooms: Number.isFinite(beds) ? beds : null, market: /miami/i.test(market) ? 'Miami' : 'Broward' } as any)
    lmap[str(l.id)] = { unit, market, kpiMin: pc.source === 'none' || pc.outsourced || pc.ownerCleans ? 0 : Math.round(pc.hours * 60) }
  }
  // WHO A TASK BELONGS TO, on the Homebase spelling (Hazel's audit 12-13: a cleaner whose Breezeway last name differs
  // from Homebase got none of her timed cleans, so all her hours read as "no task"). Same roster-aware match as
  // lib/labor-econ. A clean goes to its first assignee (the one labor-econ credits with the clean and its KPI); any
  // other task goes to whoever finished it when they are on it (a task left on someone off that day, finished by a
  // teammate, is the teammate's).
  const roster = ((econ.people || []) as any[]).map(p => str(p.name)).filter(Boolean)
  const canonCache: Record<string, string> = {}
  const canon = (raw: string): string => (raw in canonCache ? canonCache[raw] : (canonCache[raw] = nameMatchesRoster(raw, roster) || raw))
  const whoOf = (t: any): string => {
    const listed = (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => str(a && typeof a === 'object' ? a.name : a).trim()).filter(Boolean)
    const fin = str(t.finished_by_name).trim()
    const raw = kindOfTask(t) !== 'clean' && fin && listed.some((n: string) => nameMatches(n, fin)) ? fin : (listed[0] || str(t.assignee_name || fin).trim())
    return raw
  }
  const todays = taskRes.filter(t => etDay(t.finished_at) === day && !/^(deleted|cancel)/i.test(str(t.status)))
  // A unit Guesty doesn't know (an owner home, an inactive listing): the Breezeway property name (Hazel 12-13).
  const bzName: Record<string, string> = {}
  for (const b of bzProps) if (b.home_id != null && b.name) bzName[str(b.home_id)] = str(b.name)
  const isMine = (raw: string, name: string) => { const w = raw ? canon(raw) : ''; return !!w && (w === name || nameMatches(w, name)) }
  // zeroHours: someone with no Homebase hours today still gets every task they are on (Hazel 12-13: a supervisor off
  // that day with a task a teammate finished is shown "no Homebase hours today · 1 task", not dropped).
  const listedOf = (t: any): string[] => (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => str(a && typeof a === 'object' ? a.name : a).trim()).filter(Boolean)
  // A shared clean: everyone listed has it, each with 1/n of its KPI minutes.
  const crewN = (t: any): number => (shareCredit && kindOfTask(t) === 'clean' ? Math.max(1, Math.min(3, listedOf(t).length)) : 1)
  const tasksOf = (name: string, zeroHours = false): { tasks: (PersonTask & { title: string })[]; markets: string[] } => {
    const mine = todays.filter(t => zeroHours || crewN(t) > 1
      ? listedOf(t).some((n: string) => isMine(n, name)) || isMine(str(t.assignee_name).trim(), name)
      : isMine(whoOf(t), name))
    return {
      tasks: mine.map(t => { const li = lmap[str(t.reference_property_id)]; const kind = kindOfTask(t); const m = Number(t.total_minutes); return { unit: li?.unit || bzName[str(t.home_id)] || 'a unit', kind, minutes: Number.isFinite(m) ? m : null, title: str(t.name || t.type_department), ...(kind === 'clean' && li?.kpiMin ? { kpiMin: Math.round(li.kpiMin / crewN(t)) } : {}) } }),
      markets: mine.map(t => lmap[str(t.reference_property_id)]?.market || ''),
    }
  }
  const cleaners: Record<Market, PersonDay[]> = { Miami: [], Broward: [] }
  const pace: Record<Market, PersonDay[]> = { Miami: [], Broward: [] }
  const staff: Record<Market, StaffDay[]> = { Miami: [], Broward: [] }
  // No market on the roster and no task that says where they worked: listed in the email under "Market not set"
  // (Hazel 12-13), never guessed into a market's Slack post.
  const unplaced: StaffDay[] = []
  for (const p of (econ.people || []) as any[]) {
    if (!(Number(p.hours) > 0) && !(Number(p.tasks) > 0) && !(Number(p.depCleans) > 0)) continue
    if (notStaff.some(n => nameMatches(p.name, n))) continue
    if (hidden.length && !visibleNames([p.name], hidden).length) continue
    const { tasks, markets } = tasksOf(p.name, !(Number(p.hours) > 0))
    const mk = personMarket(p.market, markets)
    if (!mk) { unplaced.push({ name: p.name, dept: `${p.dept} ${str(p.role)}`.trim(), clockedH: Number(p.hours) || 0, tasks, travelMin: Number(p.travel?.minutes) || 0 }); continue }
    const travelMin = Number(p.travel?.minutes) || 0
    if (p.dept !== 'housekeeping') { staff[mk].push({ name: p.name, dept: `${p.dept} ${str(p.role)}`.trim(), clockedH: Number(p.hours) || 0, tasks, travelMin, outside: outsideBz.some(n => nameMatches(p.name, n)) }); continue }
    cleaners[mk].push({ name: p.name, clockedH: Number(p.hours) || 0, kpiH: Number(p.expectedHours) || 0, cleans: Number(p.depCleans) || 0, tasks, travelMin, earlyMin: earlyOf(p.name, tasks, Number(p.depCleans) || 0) })
    if (opts.pace) {
      // Shared: everyone on the clean carries it at 1/n of its KPI minutes (crewShare below). Off: the first assignee.
      const mineAll = (opts.pace[mk] || []).filter(c => shareCredit && c.people.length > 1 ? c.people.some(n => isMine(n, p.name)) : !!c.people[0] && isMine(c.people[0], p.name))
        .map(c => (shareCredit && c.people.length > 1 ? { ...c, kpiMin: Math.round(c.kpiMin / Math.min(3, c.people.length)) } : c))
      const running: PersonTask[] = mineAll.filter(c => !c.done && c.startedAt).map(c => ({ unit: c.unit, kind: 'clean' as const, minutes: Math.max(0, Math.round((nowMs - (c.startedAt as number)) / 60000)), kpiMin: c.kpiMin, running: true }))
      pace[mk].push({ name: p.name, clockedH: Number(p.hours) || 0, kpiH: mineAll.reduce((a, c) => a + c.kpiMin, 0) / 60, cleans: mineAll.length, cleansDone: mineAll.filter(c => c.done).length,
        kpiLeftH: mineAll.filter(c => !c.done).reduce((a, c) => a + c.kpiMin, 0) / 60, tasks: [...tasks, ...running], travelMin, earlyMin: earlyOf(p.name, [...tasks, ...running], mineAll.length) })
    }
  }
  return { day, cleaners, pace, staff, unplaced }
}
/** The person thresholds from settings (hk_kpi_alerts.thresholds), defaults where unset. */
export const personThresholds = (s: HkSettings): PersonThresholds => {
  const x: any = s.thresholds || {}
  return { personAmberH: Number.isFinite(Number(x.personAmberH)) ? Number(x.personAmberH) : PERSON_DEFAULTS.personAmberH,
    personRedH: Number.isFinite(Number(x.personRedH)) ? Number(x.personRedH) : PERSON_DEFAULTS.personRedH,
    personChecks: Array.isArray(x.personChecks) && x.personChecks.every((n: any) => Number.isFinite(Number(n))) ? x.personChecks.map(Number) : PERSON_DEFAULTS.personChecks }
}

const TRANSLATOR_TAG = '<@U0BR6RFTX8R>'
/** OVERTIME CLOSE (Jon 12-13): at the 11 AM, 1 PM and 3 PM checks, anyone projected at 38 h or more this workweek,
 *  once per person per day, in the market their Breezeway/roster record puts them in. Homebase via lib/staff-day. */
async function otItems(nowMs: number, pp: Awaited<ReturnType<typeof peopleByMarket>>): Promise<Record<Market, HkItem[]>> {
  const { overtimeRows } = await import('./staff-day')
  const { overtimeClose } = await import('./staff-day-rules')
  const { rows, limit } = await overtimeRows(nowMs)
  const out: Record<Market, HkItem[]> = { Miami: [], Broward: [] }
  for (const m of HK_MARKETS) {
    const ppl = [...pp.cleaners[m].map(p => p.name), ...pp.staff[m].map(p => p.name)]
    const names = displayNames(ppl)
    const mine = rows.filter(r => ppl.some(n => nameMatches(n, r.name))).map(r => ({ ...r, first: names[ppl.find(n => nameMatches(n, r.name)) as string] }))
    out[m] = overtimeClose(pp.day, mine, Math.max(0, limit - 2), limit)
  }
  return out
}

/** The per-person items for one market: end of day (cleaners worst first, then other staff) and/or the intraday pace
 *  flags. Replaces the market-total hours lines (Jon 12-13: "not helpful at all"). */
function personItems(m: Market, pp: Awaited<ReturnType<typeof peopleByMarket>>, pt: PersonThresholds, what: { eod: boolean; pace: boolean }): HkItem[] {
  const out: (HkItem & { delta?: number })[] = []
  if (what.pace) out.push(...paceCheck(pp.day, pp.pace[m], pt))
  if (what.eod) out.push(...endOfDay(pp.day, pp.cleaners[m], pt), ...noCleans(pp.day, pp.cleaners[m]), ...otherStaff(pp.day, pp.staff[m]))
  return out.map(({ delta, ...i }) => i)
}

/** What would go out now, without touching Slack or the log. ?over=1 shows the 5 PM per-person report as if now
 *  were its slot; ?pace=1 shows the intraday per-cleaner check as if now were one of its slots. */
export async function hkDryRun(nowMs = Date.now(), opts: { overAt?: boolean; paceAt?: boolean } = {}) {
  const s = await hkSettings()
  const out: any[] = []
  const t = { ...DEFAULT_THRESHOLDS, ...(s.thresholds || {}) }
  const pt = personThresholds(s)
  const now = etMinutes(nowMs)
  const eod = !!opts.overAt || (now >= t.overCheckAt && now < t.overCheckAt + 30)
  const pace = !!opts.paceAt || inPersonCheck(now, pt)
  const r0s: Partial<Record<Market, Awaited<ReturnType<typeof marketNow>>>> = {}
  for (const m of HK_MARKETS) r0s[m] = await marketNow(m, nowMs, s).catch(() => undefined)
  const pp = eod || pace ? await peopleByMarket(nowMs, { pace: { Miami: r0s.Miami?.revCleans || [], Broward: r0s.Broward?.revCleans || [] } }).catch((e: any) => ({ error: String(e?.message || e).slice(0, 200) }) as any) : null
  const ot = pp && !pp.error && pace ? await otItems(nowMs, pp).catch(() => null) : null
  for (const m of HK_MARKETS) {
    try {
      const r0 = r0s[m]
      if (!r0) throw new Error('could not read the market')
      const persons = pp && !pp.error ? personItems(m, pp, pt, { eod, pace }) : []
      const items = [...r0.items, ...persons, ...(ot ? ot[m] : [])]
      out.push({ market: m, mode: s.mode, wouldSendTo: recipientFor(s, m) ? 'set' : 'nobody', ...(pp?.error ? { peopleError: pp.error } : {}), team: r0.team, teamSource: r0.source, cleans: r0.cleans, otherTracked: r0.otherTracked, items: items.length, text: items.length ? withLabel(rollupText(m, nowMs, items, r0.otherTracked, s.mode === 'calibration' ? 'en' : 'both'), EVENT_AGENT.hk_kpi) + '\n' + TRANSLATOR_TAG : null })
    } catch (e: any) { out.push({ market: m, error: String(e?.message || e).slice(0, 200) }) }
  }
  return { ok: true, dryRun: true, mode: s.mode, at: new Date(nowMs).toISOString(), markets: out }
}

/** The cron pass: 9–5 ET, mode on, one rollup per market when something is new and the hour cap allows. */
export async function hkPass(nowMs = Date.now()) {
  const s = await hkSettings()
  const now = etMinutes(nowMs)
  const t = { ...DEFAULT_THRESHOLDS, ...(s.thresholds || {}) }
  const pt = personThresholds(s)
  const overSlot = now >= t.overCheckAt && now < t.overCheckAt + 30
  const paceSlot = inPersonCheck(now, pt)
  if (now < t.start || (now > t.dayEnd && !overSlot)) return { ok: true, skipped: 'outside 9–5 ET' }
  if (s.mode === 'off') return { ok: true, skipped: 'off' }
  const db = supabaseAdmin()
  const day = ymdET(new Date(nowMs))
  const calib = s.mode === 'calibration'
  const quietDm = (await quietSettings().catch(() => ({ dm: false }))).dm
  // Keep 30 days of log (Security).
  await db.from(LOG).delete().lt('day', ymdET(new Date(nowMs - 30 * 86400000))).then(() => null, () => null)
  const results: any[] = []
  // The market reads first (the pace check needs both markets' assigned cleans), then the people once.
  const r0s: Partial<Record<Market, { items: HkItem[]; otherTracked: number; revCleans: RevClean[] } | { error: string }>> = {}
  for (const m of HK_MARKETS) {
    if (!recipientFor(s, m)) continue
    // JON'S QUIET PLAN (Jon 12-14): in calibration every run reads the market, so a guest arriving within 3 h with the
    // clean not started reaches Jon at once; everything else waits for his 1 PM / 5 PM digest (lib/jon-digest).
    if (calib && !quietDm && !inCalibrationSlot(now) && !paceSlot) continue
    r0s[m] = now > t.dayEnd && !calib ? { items: [], otherTracked: 0, revCleans: [] }
      : await marketNow(m, nowMs, s).catch((e: any) => ({ error: String(e?.message || e).slice(0, 200) }))
  }
  const rc = (m: Market) => { const x: any = r0s[m]; return x && !x.error ? (x.revCleans as RevClean[]) : [] }
  // PER PERSON (Jon 12-13) once hk_kpi_alerts.perPerson is on; until then the 5 PM run keeps the team-hours lines.
  // Supervisors (live mode) see per-person lines only on Jon's own separate yes: perPersonSupervisors (Vic 12-13).
  const rawS = await getSetting<any>(HK_KPI_KEY, null).catch(() => null)
  const perPerson = rawS?.perPerson === true && (calib || rawS?.perPersonSupervisors === true)
  const pp = perPerson && (overSlot || paceSlot) && Object.keys(r0s).length ? await peopleByMarket(nowMs, { pace: { Miami: rc('Miami'), Broward: rc('Broward') } }).catch(() => null) : null
  const hrs = !perPerson && overSlot ? await hoursByMarket(nowMs).catch(() => null) : null
  const ot = pp && paceSlot ? await otItems(nowMs, pp).catch(() => null) : null
  // ONE ALERT, NOT TWO (Nico's time alerts, Jon 12-30): while app_settings hk_time_alerts is in calibration or live, the
  // per-person pace/person lines are logged here as held and not sent. Turning it off brings them back. The turn alerts
  // (a guest arriving within 3 h, clean not started) and everything else are unchanged.
  const htaOn = await import('./hk-time-alerts').then(x => x.timeAlertsOn()).catch(() => false)
  for (const m of HK_MARKETS) {
    const to = recipientFor(s, m)
    if (!to) { results.push({ market: m, skipped: 'no recipient' }); continue }
    if (calib && !quietDm && !inCalibrationSlot(now) && !paceSlot) { results.push({ market: m, skipped: 'calibration: 11 AM, 1 PM, 3 PM and 5 PM only' }); continue }
    try {
      const x: any = r0s[m]
      if (!x || x.error) throw new Error(x?.error || 'could not read the market')
      const base: HkItem[] = calib && !quietDm && !inCalibrationSlot(now) ? [] : x.items
      const persons0 = pp ? personItems(m, pp, pt, { eod: overSlot, pace: paceSlot }) : []
      const persons = htaOn ? persons0.filter(i => i.trigger !== 'pace' && i.trigger !== 'person') : persons0
      const over = hrs ? overHours({ day: hrs.day, nowMs, week: hrs.week[m], today: hrs.today[m], t }) : []
      const r = { items: [...base, ...persons, ...(ot ? ot[m] : []), ...over], otherTracked: x.otherTracked as number }
      const { data: said } = await db.from(LOG).select('task_id,level,sent_at').eq('day', day).eq('market', m).limit(2000)
      if (persons0.length > persons.length) {
        const held = newItems(persons0.filter(i => !persons.includes(i)), ((said || []) as any[]).map(x => ({ key: str(x.task_id), level: Number(x.level) || 0 })))
        if (held.length) await db.from(LOG).insert(held.map(i => ({ day, market: m, task_id: i.key, trigger: i.trigger, level: i.level, sent_at: new Date(nowMs).toISOString(), mode: s.mode, payload: { line: i.log ?? i.en, held: 'hk_time_alerts' } }))).then(() => null, () => null)
      }
      const fresh = newItems(r.items, ((said || []) as any[]).map(x => ({ key: str(x.task_id), level: Number(x.level) || 0 })))
      const last = ((said || []) as any[]).reduce((a, x) => Math.max(a, Date.parse(x.sent_at) || 0), 0) || null
      if (calib && quietDm && fresh.length) {
        // Jon's digest: the now-urgent turns go at once (below); the rest are held for 1 PM / 5 PM and logged as said.
        const urgentNow = fresh.filter(i => nowUrgent({ trigger: i.trigger, started: !i.notStarted, arrivalMin: i.arrivalMin ?? null, nowMin: now }))
        const later = fresh.filter(i => !urgentNow.includes(i))
        if (later.length) {
          const st = await stashDm('hk_kpi', later.map(i => ({ key: m + ':' + i.key, rank: (TRIGGER_RANK[i.trigger] ?? 6) * 10 - i.level, line: `${m}: ${i.en}` })), nowMs)
          if (!st.ok || !st.held) { results.push({ market: m, items: later.length, posted: false, reason: 'digest: ' + (st.error || 'off') }); continue }
          await db.from(LOG).insert(later.map(i => ({ day, market: m, task_id: i.key, trigger: i.trigger, level: i.level, sent_at: new Date(nowMs).toISOString(), mode: s.mode, payload: { line: i.log ?? i.en, digest: true } })))
        }
        if (!urgentNow.length) { results.push({ market: m, items: later.length, posted: false, reason: `${later.length} held for the digest` }); continue }
        fresh.splice(0, fresh.length, ...urgentNow)
      }
      if (calib ? !fresh.length : !mayPost(fresh, last, nowMs)) { results.push({ market: m, items: fresh.length, posted: false }); continue }
      // The Eve translator tag goes last on every Slack message (Jon 12-12); the "Jon's AI assistant (Hazel, …)" opener is added by lib/slack-label.
      // READ LIVE FIRST (Jon 12-27: "verify by Breezeway, not just Lighthouse"). The figures above come from a copy that can
      // be half an hour old; a clean that has started or finished since is not worth anyone's attention.
      const turnIds = fresh.filter(i => /^\d{6,12}$/.test(i.key)).map(i => i.key)
      if (turnIds.length) {
        const { liveTasks } = await import('./eve/still-open')
        const live = await liveTasks(turnIds)
        const holds = fresh.filter(i => { const x = live[i.key]; return !x || x.state === 'open' || (x.state === 'running' && !i.notStarted) })
        if (!holds.length) { results.push({ market: m, items: fresh.length, posted: false, reason: 'checked live: already under way or done, or Breezeway did not answer' }); continue }
        fresh.splice(0, fresh.length, ...holds)
      }
      const text = calib ? fresh.map(i => sayLine(m + ': ' + i.en)).join('\n') : rollupText(m, nowMs, fresh, r.otherTracked, 'both') + '\n' + TRANSLATOR_TAG
      const { draft } = await import('./slack-queue')
      const q = await draft({ eventKey: 'hk_kpi', groupKey: `hk_kpi:${m}:${day}:${Math.floor(now / 30)}`, dmUserIds: [to], body: text, summary: `Housekeeping KPI · ${m} · ${fresh.length} item${fresh.length === 1 ? '' : 's'}`, itemCount: fresh.length })
      if (!q.ok) { results.push({ market: m, items: fresh.length, posted: false, reason: q.reason }); continue }
      const sentAt = new Date(nowMs).toISOString()
      // Units, triggers and numbers only: no names in the log either (Security). Per-person lines log their nameless form.
      await db.from(LOG).insert(fresh.map(i => ({ day, market: m, task_id: i.key, trigger: i.trigger, level: i.level, sent_at: sentAt, mode: s.mode, payload: { line: i.log ?? i.en } })))
      results.push({ market: m, items: fresh.length, posted: true })
    } catch (e: any) { results.push({ market: m, error: String(e?.message || e).slice(0, 200) }) }
  }
  // One line for the run receipt (automation_runs.detail.reason), so a silent pass says why (Hazel 12-11: the log was empty).
  const reason = results.map(r => `${r.market}: ${r.error ? 'error' : r.posted ? `posted ${r.items}` : r.reason || r.skipped || (r.items ? `${r.items} held` : 'nothing new')}`).join(' · ')
  return { ok: true, mode: s.mode, reason, results }
}
