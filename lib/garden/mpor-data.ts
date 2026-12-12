// GARDEN MPOR: the loader (rules in lib/garden/mpor.ts). Reads garden_timecards (Homebase punches),
// garden_hk_log `cleaned` events and garden_staff names; sides come from lib/garden/segments.
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { todayET } from './sync'
import { segmentRooms, roomNumber } from './segments'
import { mporDays, windowMpor, hourGaps, roleMap, byAttendant, laborPerRoom, unmatchedNames, shortPunches, addDays, type Punch, type Clean, type Scope, type Due } from './mpor'

async function pageAll(q: (lo: number, hi: number) => PromiseLike<{ data: any[] | null; error: any }>): Promise<any[]> {
  const out: any[] = []
  for (let lo = 0; lo < 50000; lo += 1000) { const { data, error } = await q(lo, lo + 999); if (error) throw new Error(error.message); out.push(...(data || [])); if (!data || data.length < 1000) break }
  return out
}

/** money: include labor $ (the route passes canSeeMoney). Without it no $ figure leaves the server. */
/** to = the last full day (yesterday ET) unless given; the trend is 60 days back from it; the table covers [from, to]. */
export async function gardenMpor(opts: { from?: string; to?: string; span?: number; scope?: Scope; money?: boolean } = {}) {
  const scope: Scope = opts.scope === 'garden' || opts.scope === 'botanica' ? opts.scope : 'all'
  const yesterday = todayET(-1)
  const to = opts.to && opts.to <= todayET(0) ? opts.to : yesterday
  const from = opts.from && opts.from <= to ? opts.from : addDays(to, -((opts.span || 7) - 1))
  const trendFrom = addDays(to, -59)
  const lo = from < trendFrom ? from : trendFrom
  const db = supabaseAdmin()
  const [tc, log, staffQ, seg, st, aliasQ, dailyQ] = await Promise.all([
    pageAll((a, b) => db.from('garden_timecards').select('date,name,staff_id,homebase_employee_id,role,hours,open,wage_rate').gte('date', lo).lte('date', to).order('date').range(a, b)),
    pageAll((a, b) => db.from('garden_hk_log').select('date,room_id,room_name,kind,housekeeper').eq('event', 'cleaned').gte('date', lo).lte('date', to).order('date').range(a, b)),
    db.from('garden_staff').select('id,name,wage_rate'),
    segmentRooms().catch(() => null),
    db.from('garden_sync_status').select('entity,last_sync_at,last_error').in('entity', ['homebase_timecards', 'homebase_backfill']),
    // Before migration 212 the table is missing: no aliases, everything else unchanged.
    Promise.resolve(db.from('garden_name_aliases').select('homebase_id,alias')).then(r => (r.error ? [] : r.data || []) as any[]).catch(() => [] as any[]),
    db.from('garden_hk_daily').select('date,data').gte('date', lo).lte('date', to),
  ])
  const aliasesOf: Record<string, string[]> = {}
  for (const a of aliasQ) (aliasesOf[String(a.homebase_id)] = aliasesOf[String(a.homebase_id)] || []).push(String(a.alias))
  // The stayover due list: in house that day, not skipped (DND, refused, no HK).
  const due: Due = {}
  for (const d of ((dailyQ.data || []) as any[])) { const s = d.data?.stayover; if (s && s.total != null) due[String(d.date)] = Math.max(0, Number(s.total) - Number(s.skip || 0)) }
  const staffName: Record<string, string> = {}
  const staffRate: Record<string, number> = {}
  for (const s of ((staffQ.data || []) as any[])) { staffName[String(s.id)] = String(s.name || ''); if (Number(s.wage_rate) > 0) staffRate[String(s.id)] = Number(s.wage_rate) }
  const botanica = seg?.botanica || new Set<string>()
  const punches: Punch[] = tc.map(t => ({ date: String(t.date), name: t.name || null, staffName: t.staff_id ? staffName[String(t.staff_id)] || null : null, role: t.role || null, hours: t.hours == null ? null : Number(t.hours), open: !!t.open, aliases: t.homebase_employee_id ? aliasesOf[String(t.homebase_employee_id)] : undefined,
    rate: Number(t.wage_rate) > 0 ? Number(t.wage_rate) : (t.staff_id && staffRate[String(t.staff_id)]) || null }))
  const cleans: Clean[] = log.map(l => ({ date: String(l.date), room: String(l.room_name || l.room_id), kind: String(l.kind || 'dirty'), housekeeper: l.housekeeper || null, side: botanica.has(roomNumber(String(l.room_name || ''))) ? 'botanica' : 'garden' }))

  const trend = mporDays(punches, cleans, trendFrom, to, scope, due)
  const whole = scope === 'all' ? trend : mporDays(punches, cleans, trendFrom, to, 'all', due)
  const last = trend[trend.length - 1] || null
  const range = mporDays(punches, cleans, from, to, scope, due)
  const people = byAttendant(punches, cleans, from, to, scope)
  const rr = range.reduce((a, d) => a + d.serviced - d.contractRooms, 0)
  const labor = opts.money && scope === 'all' ? laborPerRoom(people, punches, from, to, rr) : null
  const firstHours = punches.length ? punches.reduce((m, p) => (p.date < m ? p.date : m), punches[0].date) : null
  return {
    ok: true, scope, from, to, today: todayET(0),
    day: last,
    avg7: windowMpor(whole.slice(-7)), avg30: windowMpor(whole.slice(-30)), range: windowMpor(scope === 'all' ? range : mporDays(punches, cleans, from, to, 'all', due)),
    rangeRooms: range.reduce((a, d) => ({ serviced: a.serviced + d.serviced, departures: a.departures + d.departures, stayovers: a.stayovers + d.stayovers, other: a.other + d.other, arrivals: a.arrivals + d.arrivals, noName: a.noName + d.noName, punchedRooms: a.punchedRooms + d.punchedRooms, contractRooms: a.contractRooms + d.contractRooms, estStayovers: a.estStayovers + d.estStayovers }), { serviced: 0, departures: 0, stayovers: 0, other: 0, arrivals: 0, noName: 0, punchedRooms: 0, contractRooms: 0, estStayovers: 0 }),
    unmatched: unmatchedNames(punches, cleans, from, to),
    shortPunches: shortPunches(punches, from, to),
    trend: trend.map(d => ({ date: d.date, mpor: whole.find(w => w.date === d.date)?.mpor ?? null, mporEst: whole.find(w => w.date === d.date)?.mporEst ?? null, allMpor: whole.find(w => w.date === d.date)?.allMpor ?? null, target: d.target, serviced: d.serviced, partial: d.partial })),
    people: people.map(({ _cost, _ratedMin, _minutes, costPerRoom, rateKnown, ...p }) => (opts.money ? { ...p, costPerRoom, rateKnown } : p)),
    labor,
    gaps: hourGaps(whole.filter(d => d.date >= (firstHours || to)), punches),
    roles: roleMap(punches.filter(p => p.date >= from)),
    hoursFrom: firstHours,
    sync: st.data || [],
  }
}
