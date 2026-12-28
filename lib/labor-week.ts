// THE KPI WEEK'S LABOR COST PER CLEAN, READ ONCE FOR EVERY PAGE THAT SHOWS IT (Jon, 2026-12-28). The Ops desk
// preview, the ops board and the GM page all draw this answer. The figure is the labor engine's (lib/labor-econ);
// the tasks are Breezeway's; "usually" is Eric's DRR minutes for the unit. Rules: lib/labor-week-rules.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { laborEconomics, isDepartureCleanTask } from '@/lib/labor-econ'
import { getAgencies } from '@/lib/staffing'
import { getDrrKpi } from '@/lib/drr-kpi'
import { unitKey, drrList } from '@/lib/drr-kpi-rules'
import { nameMatchesRoster } from '@/lib/person-name'
import { kpiWeek } from '@/lib/one-page-dash-rules'
import { weekAreas, weekDays, peopleWeek, lookInto, type WeekTask, type AreaRow, type DayRow, type PersonWeek, type Look } from '@/lib/labor-week-rules'

export type DrrLine = { name: string; score: number | null; minPerClean: number | null; vsBudget: number | null }
export type LaborWeek = {
  from: string; to: string
  /** The last settled day in the figure: yesterday in a running week. Null = no full day yet. */
  through: string | null
  total: AreaRow; areas: AreaRow[]; days: DayRow[]; people: PersonWeek[]; look: Look[]
  /** The agency fees in the cost, in dollars, so the page can say they are in. */
  agencyFees: number
  drr: { from: string | null; to: string | null; people: DrrLine[] } | null
}

const TZ = 'America/New_York'
const etDay = (iso: any) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ }) : '')
const plus = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const GONE = /delet|cancel/i

async function weekTasks(from: string, to: string): Promise<any[]> {
  const sb = supabaseAdmin(), cols = 'id,name,type_department,assignee_name,assignees,finished_by_name,reference_property_id,started_at,finished_at,scheduled_date,status,total_minutes'
  const out = new Map<string, any>()
  const read = async (col: 'scheduled_date' | 'finished_at', a: string, b: string) => {
    for (let i = 0; i < 20; i++) {
      const { data, error } = await sb.from('breezeway_tasks_sync').select(cols).gte(col, a).lte(col, b).order('id', { ascending: true }).range(i * 1000, i * 1000 + 999)
      if (error) throw new Error('Breezeway tasks: ' + error.message)
      for (const t of data || []) out.set(String((t as any).id), t)
      if (!data || data.length < 1000) break
    }
  }
  await Promise.all([read('scheduled_date', from, to), read('finished_at', from, plus(to, 1) + 'T12:00:00')])
  return Array.from(out.values())
}

async function unitNames(): Promise<Map<string, string>> {
  const { data, error } = await supabaseAdmin().from('guesty_listings').select('id,nickname,title').order('id', { ascending: true }).limit(1000)
  if (error) throw new Error('Listings: ' + error.message)
  return new Map((data || []).map((l: any): [string, string] => [String(l.id), String(l.nickname || l.title || '')]))
}

const HELD = new Map<string, { at: number; p: Promise<LaborWeek> }>()
/** The KPI week holding `day`, settled days only. Held five minutes per server, because the engine is a heavy sweep. */
export function laborWeek(day: string, today: string): Promise<LaborWeek> {
  const wk = kpiWeek(day), key = wk.from + '|' + today, hit = HELD.get(key)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.p
  const p = build(wk.from, wk.to, today)
  HELD.set(key, { at: Date.now(), p })
  p.catch(() => { if (HELD.get(key)?.p === p) HELD.delete(key) })   // a failed read is never held
  return p
}

async function build(from: string, to: string, today: string): Promise<LaborWeek> {
  const yesterday = plus(today, -1), through = to <= yesterday ? to : yesterday
  const none: AreaRow = { key: 'all', label: 'All markets', cleans: 0, byOthers: 0, hours: 0, pay: null, perClean: null, hoursPerClean: null, goal: null }
  // Sunday: the new week has no finished day, and today's open shifts would read as cheap cleans.
  if (through < from) return { from, to, through: null, total: none, areas: [], days: [], people: [], look: [], agencyFees: 0, drr: null }
  const [eco, raw, drr, agencies, unitOf] = await Promise.all([
    laborEconomics({ from, to: through, market: 'all' }), weekTasks(from, through), getDrrKpi(), getAgencies(), unitNames(),
  ])
  const L = eco.hkLedger
  const days: string[] = []
  for (let d = from; d <= through; d = plus(d, 1)) days.push(d)
  // Usual minutes per unit: what the unit normally takes on Eric's timers, else his budget for it.
  const usual = new Map<string, number>()
  for (const u of drr.units) {
    const n = Number(u?.normal), b = Number(u?.budgetMinutes), m = n > 0 && Number(u?.cleans) >= 3 ? n : b > 0 ? b : 0
    if (m > 0) usual.set(unitKey(u?.unit), Math.round(m))
  }
  // One spelling per person: the engine's (Homebase's). The counted cleans already carry it.
  const roster = L.people.map(p => p.name), counted = new Map(L.cleans.map(c => [c.id, c])), alias = new Map<string, string | null>()
  const canon = (n: string) => { if (!alias.has(n)) alias.set(n, nameMatchesRoster(n, roster)); return alias.get(n) || null }
  const tasks: WeekTask[] = []
  for (const t of raw) {
    if (GONE.test(String(t.status || ''))) continue
    const finished = !!t.finished_at, c = counted.get(String(t.id))
    const day = c ? c.day : finished ? etDay(t.finished_at) : String(t.scheduled_date || '').slice(0, 10)
    if (day < from || day > through) continue
    const listed = (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => String((a && typeof a === 'object' ? a.name : a) || '').trim()).filter(Boolean)
    const names: string[] = listed.length ? listed : [t.assignee_name || t.finished_by_name].filter(Boolean).map(String)
    // Two people on one clean both show it; the figure still credits it once.
    const people = Array.from(new Set(names.map(canon).filter(Boolean) as string[])), who = c ? c.who : people[0] || null
    const clean = c ? true : isDepartureCleanTask(t.name)
    // Only housekeepers' tasks belong here, plus departure cleans nobody was given.
    if (!people.length && !c && !(clean && !names.length)) continue
    const unit = unitOf.get(String(t.reference_property_id)) || ''
    tasks.push({ id: String(t.id), day, who, people, team: Array.from(new Set(names.map(n => canon(n) || n.replace(/\s+/g, ' ')))), name: String(t.name || 'Task').slice(0, 90), unit: unit || 'No unit', clean, done: finished || /finish|closed|complete|approved/i.test(String(t.status || '')), started: !!t.started_at, minutes: Number(t.total_minutes) > 0 ? Number(t.total_minutes) : null, usualMin: clean ? usual.get(unitKey(unit)) ?? null : null })
  }
  const { areas, total } = weekAreas(L), dayRows = weekDays(L, days), people = peopleWeek(L, tasks, days)
  const feeSet = new Set(agencies.filter(a => a.fee_percent > 0 || a.fee_per_hour > 0 || a.fee_flat > 0).map(a => a.key))
  const used = L.people.filter(p => !p.salaried && p.hours > 0)
  const look = lookInto(L, people, tasks, dayRows, total, areas, {
    noCheckout: eco.cleanAudit?.noCheckoutExamples || [],
    noFee: agencies.filter(a => !feeSet.has(a.key) && used.some(p => p.agency === a.key)).map(a => a.label),
    noAgency: used.filter(p => !p.agency).map(p => p.name),
    payrollMissing: !eco.payrollAudit.complete,
  })
  const hk = drrList(drr.housekeepers)
  const line = (h: any): DrrLine | null => { const name = canon(String(h?.name || '')); if (!name || h?.shared === true) return null; const n = (v: any) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v)); return { name, score: h?.ranked === true && n(h.score) != null ? Math.round(n(h.score)!) : null, minPerClean: n(h.minutesPerClean) != null ? Math.round(n(h.minutesPerClean)!) : null, vsBudget: n(h.vsBudget) != null ? Math.round(n(h.vsBudget)! * 100) / 100 : null } }
  // What one person is paid stays on the server: the page shows hours and work by person, dollars by market and day.
  const noPay = people.map(p => ({ ...p, pay: null, days: p.days.map(d => ({ ...d, pay: null })) }))
  return { from, to, through, total, areas, days: dayRows, people: noPay, look, agencyFees: Math.round(Number((eco.kpi as any)?.agencyLoad?.total) || 0), drr: drr.ok ? { from: drr.from, to: drr.to, people: hk.map(line).filter(Boolean) as DrrLine[] } : null }
}
