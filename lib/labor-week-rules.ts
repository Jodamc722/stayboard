// LABOR COST PER CLEAN, THE KPI WEEK OPENED UP (Jon, 2026-12-28: "this is the most important KPI the labor cost
// per clean"; "when you click into it, it should show you the days in that KPI week, the work and then each
// person's assigned tasks very clearly ... and should give you things to look for and look into").
//
// Input = the labor engine's own counted cleans and clocked days (LaborEcon.hkLedger) plus the week's Breezeway
// tasks. Output = the figure by market, the seven days, each housekeeper's day and what to look into. The
// engine stays the one author of cost per clean: the areas here add up to its market buckets.
//
// Pure (the one import is pure too), so the plain-node tests run it.
import { marketLaborShares, type MarketShares } from './market-labor-rules'

export type HkClean = { id: string; day: string; who: string; byHk: boolean; area: string; unit: string; expCost: number }
export type HkPerson = { name: string; home: string; hours: number; payroll: number; agency: string | null; salaried: boolean; days: { day: string; hours: number; wages: number }[] }
export type HkLedger = { cleans: HkClean[]; people: HkPerson[] }

/** One Breezeway task of the week. `people` = every housekeeper on it (two often clean a unit together), `team` = every
 *  name on it, `who` = the one the figure credits a clean to. `minutes` = its timer; null when nobody started one. */
export type WeekTask = { id: string; day: string; who: string | null; people: string[]; team: string[]; name: string; unit: string; clean: boolean; done: boolean; started: boolean; minutes: number | null; usualMin: number | null }

// ---------------------------------------------------------------- MARKETS
/** Jon's KPI markets. "West Palm" = Capri + Lucerne (Jon, 2026-12-28); Boynton stands apart from it. */
export const AREAS: { key: string; label: string }[] = [
  { key: 'broward', label: 'Broward' }, { key: 'miami', label: 'Miami' }, { key: 'westpalm', label: 'West Palm' }, { key: 'boynton', label: 'Boynton' },
  { key: 'north', label: 'Other Palm Beach' }, { key: 'vendor-inhouse', label: 'Vendor units, our crew' }, { key: 'unassigned', label: 'No market set' },
]
export const areaLabel = (k: string) => AREAS.find(a => a.key === k)?.label || k
/** The KPI market of a unit: Lighthouse's market, with its "North" split into West Palm and Boynton. */
export function kpiAreaOf(market: string, building?: string | null, name?: string | null, city?: string | null): string {
  const m = String(market || '').toLowerCase()
  if (m !== 'north') return m || 'unassigned'
  const s = `${building || ''} ${name || ''}`.toLowerCase()
  if (/\bcapri\b|\blucerne\b/.test(s) || /^lake worth/i.test(String(city || '').trim())) return 'westpalm'
  if (/boynton/i.test(String(city || '')) || /boynton/.test(s)) return 'boynton'
  return 'north'
}

// ---------------------------------------------------------------- THE FIGURE
export type AreaRow = { key: string; label: string; cleans: number; byOthers: number; hours: number; pay: number | null; perClean: number | null; hoursPerClean: number | null; goal: number | null }
export type DayRow = { day: string; cleans: number; hours: number; pay: number | null; perClean: number | null; hoursPerClean: number | null; people: number; areas: AreaRow[] }
const r2 = (n: number) => Math.round(n * 100) / 100
const r1 = (n: number) => Math.round(n * 10) / 10
type Acc = { cleans: number; byOthers: number; hours: number; pay: number; exp: number }
const blank = (): Acc => ({ cleans: 0, byOthers: 0, hours: 0, pay: 0, exp: 0 })
const row = (key: string, a: Acc): AreaRow => ({
  key, label: areaLabel(key), cleans: a.cleans, byOthers: a.byOthers, hours: r2(a.hours), pay: r2(a.pay),
  perClean: a.cleans > 0 && a.pay > 0 ? r2(a.pay / a.cleans) : null, hoursPerClean: a.cleans > 0 && a.hours > 0 ? r2(a.hours / a.cleans) : null,
  goal: a.cleans > 0 && a.exp > 0 ? r2(a.exp / a.cleans) : null,
})
const order = (k: string) => { const i = AREAS.findIndex(a => a.key === k); return i < 0 ? 99 : i }

/** Counted cleans per area on each day, for one person: the weights their clocked day is split by. */
function cleansByDay(ledger: HkLedger, who: string): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  for (const c of ledger.cleans) if (c.byHk && c.who === who) { const d = out[c.day] = out[c.day] || {}; d[c.area] = (d[c.area] || 0) + 1 }
  return out
}
/** A person's share of each area over the window: the engine's own split, with North cut in two. */
const sharesOf = (ledger: HkLedger, p: HkPerson): MarketShares => marketLaborShares(p.days, cleansByDay(ledger, p.name), p.home)

/** The week by market, and in total. Same rule as the engine: housekeeper pay over every counted clean. */
export function weekAreas(ledger: HkLedger): { areas: AreaRow[]; total: AreaRow } {
  const acc: Record<string, Acc> = {}
  const at = (k: string) => (acc[k] = acc[k] || blank())
  for (const c of ledger.cleans) { const a = at(c.area); a.cleans++; a.exp += c.expCost; if (!c.byHk) a.byOthers++ }
  for (const p of ledger.people) {
    const sh = sharesOf(ledger, p)
    for (const k of Object.keys(sh)) { const a = at(k); a.hours += p.hours * sh[k].hours; a.pay += p.payroll * sh[k].wages }
  }
  const keys = Object.keys(acc).filter(k => acc[k].cleans > 0 || acc[k].hours > 0.05 || acc[k].pay > 0.5).sort((a, b) => order(a) - order(b))
  const t = blank()
  for (const k of Object.keys(acc)) { const a = acc[k]; t.cleans += a.cleans; t.byOthers += a.byOthers; t.hours += a.hours; t.pay += a.pay; t.exp += a.exp }
  return { areas: keys.map(k => row(k, acc[k])), total: { ...row('all', t), label: 'All markets' } }
}

/** What one person's clocked day cost: their pay (agency fee and salary included) spread over their own days. */
function dayPay(p: HkPerson, d: { hours: number; wages: number }): number {
  const w = p.days.reduce((a, x) => a + Math.max(0, x.wages), 0)
  if (w > 0) return p.payroll * Math.max(0, d.wages) / w
  const h = p.days.reduce((a, x) => a + Math.max(0, x.hours), 0)
  return h > 0 ? p.payroll * Math.max(0, d.hours) / h : 0
}

/** Each day of the week: cleans, clocked hours, cost per clean, and the same by market. */
export function weekDays(ledger: HkLedger, days: string[]): DayRow[] {
  return days.map(day => {
    const acc: Record<string, Acc> = {}
    const at = (k: string) => (acc[k] = acc[k] || blank())
    for (const c of ledger.cleans) if (c.day === day) { const a = at(c.area); a.cleans++; a.exp += c.expCost; if (!c.byHk) a.byOthers++ }
    let people = 0
    for (const p of ledger.people) {
      const d = p.days.find(x => x.day === day)
      if (!d || !(d.hours > 0)) continue
      people++
      const mine = cleansByDay(ledger, p.name), week = sharesOf(ledger, p)
      const sh = mine[day] ? marketLaborShares([d], { [day]: mine[day] }, p.home) : marketLaborShares([d], mine, p.home)
      const pay = dayPay(p, d)
      for (const k of Object.keys(Object.keys(sh).length ? sh : week)) { const a = at(k); a.hours += d.hours * sh[k].hours; a.pay += pay * sh[k].wages }
    }
    const t = blank()
    for (const k of Object.keys(acc)) { const a = acc[k]; t.cleans += a.cleans; t.byOthers += a.byOthers; t.hours += a.hours; t.pay += a.pay; t.exp += a.exp }
    const tot = row('all', t)
    return { day, cleans: t.cleans, hours: r2(t.hours), pay: tot.pay, perClean: tot.perClean, hoursPerClean: tot.hoursPerClean, people, areas: Object.keys(acc).sort((a, b) => order(a) - order(b)).map(k => row(k, acc[k])) }
  })
}

// ---------------------------------------------------------------- EACH PERSON
export type PersonDay = { day: string; clockedH: number; /** Departure cleans they were on, shared ones included. */ cleans: number; tasks: WeekTask[]; timedH: number; gapH: number | null; pay: number | null }
export type PersonWeek = { name: string; areas: string[]; hours: number
  /** Finished departure cleans they were on; `shared` of them with somebody else; `share` = the same cleans with a
   *  shared one split evenly, so two people on one clean carry half each. */
  cleans: number; shared: number; share: number; hoursPerClean: number | null; pay: number | null; timedH: number; gapH: number; noTimer: number; days: PersonDay[] }
/** A timer over this ran on after the work was done (overnight, usually): the task counts, its minutes do not. */
export const RUNAWAY_MIN = 600
const timed = (t: WeekTask) => (t.minutes != null && t.minutes > 0 && t.minutes <= RUNAWAY_MIN ? t.minutes : 0)

/** Every housekeeper with clocked hours, a counted clean or an assigned task in the week, day by day. */
export function peopleWeek(ledger: HkLedger, tasks: WeekTask[], days: string[]): PersonWeek[] {
  return ledger.people.map(p => {
    const mine = tasks.filter(t => t.people.includes(p.name))
    const done = mine.filter(t => t.clean && t.done), sh = sharesOf(ledger, p)
    const rows: PersonDay[] = days.map(day => {
      const d = p.days.find(x => x.day === day)
      const ts = mine.filter(t => t.day === day).sort((a, b) => Number(b.clean) - Number(a.clean) || (b.minutes || 0) - (a.minutes || 0))
      const clockedH = d ? r2(d.hours) : 0, timedH = r2(ts.reduce((a, t) => a + timed(t), 0) / 60)
      return { day, clockedH, cleans: ts.filter(t => t.clean && t.done).length, tasks: ts, timedH, gapH: clockedH > 0 ? r2(Math.max(0, clockedH - timedH)) : null, pay: d ? r2(dayPay(p, d)) : null }
    }).filter(d => d.clockedH > 0 || d.tasks.length > 0)
    const share = r2(done.reduce((a, t) => a + 1 / Math.max(1, t.people.length), 0))
    return {
      name: p.name, areas: Object.keys(sh).filter(k => sh[k].hours > 0.02 || sh[k].wages > 0.02).sort((a, b) => sh[b].hours - sh[a].hours),
      hours: r2(p.hours), cleans: done.length, shared: done.filter(t => t.people.length > 1).length, share, hoursPerClean: share > 0 && p.hours > 0 ? r2(p.hours / share) : null, pay: r2(p.payroll),
      timedH: r2(rows.reduce((a, d) => a + d.timedH, 0)), gapH: r2(rows.reduce((a, d) => a + (d.gapH || 0), 0)),
      noTimer: done.filter(t => !(t.minutes != null && t.minutes > 0)).length, days: rows,
    }
  }).filter(p => p.hours > 0 || p.days.length > 0).sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name))
}

// ---------------------------------------------------------------- WHAT TO LOOK INTO
export type Look = { key: string; title: string; detail: string; who?: string; day?: string; areas?: string[]; weight: number; money?: boolean }
export type LookExtra = {
  /** Finished departure cleans with no checkout behind them: real work the figure does not count. */
  noCheckout?: { unit: string; day: string; who: string }[]
  /** Agencies whose fee is still 0 in Lighthouse, so their people read cheaper than they are. */
  noFee?: string[]
  /** Housekeepers with no agency set who are not on salary. */
  noAgency?: string[]
  /** Timecard weeks Homebase did not return: every cost reads low. */
  payrollMissing?: boolean
}
const hm = (min: number) => { const m = Math.round(min), h = Math.floor(m / 60); return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m` }
const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const dayWord = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const list = (xs: string[], n = 4) => xs.slice(0, n).join(', ') + (xs.length > n ? ` and ${xs.length - n} more` : '')
const onIt = (t: WeekTask) => t.team.join(' and ') || t.who || 'Nobody named'
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** The short list a manager should ask about, biggest first. Facts and what they cost, never a verdict on a person. */
export function lookInto(ledger: HkLedger, people: PersonWeek[], tasks: WeekTask[], days: DayRow[], total: AreaRow, areas: AreaRow[], x: LookExtra = {}): Look[] {
  const out: Look[] = []
  if (x.payrollMissing) out.push({ key: 'payroll', title: 'Homebase did not return every timecard', detail: 'Hours and cost read low until it does.', weight: 1000 })
  const few = new Set<string>()
  // The markets behind a line, so picking one market leaves out what happened elsewhere.
  const unitArea = new Map(ledger.cleans.map(c => [c.unit, c.area]))
  const byName = new Map(people.map(p => [p.name, p.areas]))
  const areasOf = (ts: WeekTask[]): string[] | undefined => { const a = new Set<string>(); for (const t of ts) { const u = unitArea.get(t.unit); if (u) a.add(u); else for (const n of t.people) (byName.get(n) || []).forEach(k => a.add(k)) } return a.size ? Array.from(a) : undefined }
  const areasOfPeople = (ps: PersonWeek[]): string[] => Array.from(new Set(ps.flatMap(p => p.areas)))
  for (const p of people) {
    // Hours with hardly any cleans: more than 10 clocked hours for each clean, over a real part of a week.
    if (p.hours >= 12 && p.hours / Math.max(1, p.share) > 10) {
      few.add(p.name)
      const main = areas.find(a => a.key === p.areas[0])
      const other = p.days.reduce((n, d) => n + d.tasks.filter(t => !t.clean).length, 0)
      const adds = main && main.cleans > 0 && p.pay ? ` Their pay is ${usd(p.pay / main.cleans)} of every ${main.label} clean.` : ''
      out.push({ key: 'few:' + p.name, who: p.name, areas: p.areas, title: `${p.name}: ${r1(p.hours)} h clocked, ${plural(p.cleans, 'clean')}${p.shared ? (p.shared === p.cleans ? ' (shared)' : ` (${p.shared} shared)`) : ''}`, detail: `${plural(other, 'other task')} in Breezeway, ${r1(p.timedH)} h on timers.` + adds, weight: 500 + p.hours, money: !!adds })
    }
  }
  for (const p of people) {
    if (few.has(p.name) || p.hours < 8) continue
    // Clocked time no task accounts for. Cleans with no timer are named, because they explain part of it.
    if (p.gapH >= 6 && p.gapH / p.hours >= 0.4) out.push({ key: 'gap:' + p.name, who: p.name, areas: p.areas, title: `${p.name}: ${r1(p.gapH)} of ${r1(p.hours)} clocked hours have no task running`, detail: p.noTimer ? `${plural(p.noTimer, 'finished clean')} had no timer, which explains some of it.` : `${plural(p.cleans, 'clean')} that week, all of them timed.`, weight: 200 + p.gapH })
  }
  // Cleans that ran far past what the unit usually takes.
  for (const t of tasks) {
    if (!t.clean || t.minutes == null || !t.who) continue
    if (t.minutes > RUNAWAY_MIN) { out.push({ key: 'run:' + t.id, who: t.who, day: t.day, areas: areasOf([t]), title: `${t.unit}: the timer ran ${hm(t.minutes)}`, detail: `${onIt(t)}, ${dayWord(t.day)}. It was probably left on, so it is not in the task hours.`, weight: 60 }); continue }
    if (t.usualMin && t.minutes >= t.usualMin * 1.5 && t.minutes - t.usualMin >= 60) out.push({ key: 'long:' + t.id, who: t.who, day: t.day, areas: areasOf([t]), title: `${t.unit}: ${hm(t.minutes)}, usually ${hm(t.usualMin)}`, detail: `${onIt(t)}, ${dayWord(t.day)}.`, weight: 100 + (t.minutes - t.usualMin) / 10 })
  }
  const short = tasks.filter(t => t.clean && t.done && t.usualMin && t.minutes != null && t.minutes > 0 && t.minutes < t.usualMin / 3)
  if (short.length) out.push({ key: 'short', areas: areasOf(short), title: `${plural(short.length, 'clean')} timed at under a third of the usual`, detail: list(short.map(t => `${t.unit} ${hm(t.minutes!)}, usually ${hm(t.usualMin!)} (${onIt(t)})`), 3) + '. The timer was probably started late.', weight: 95 + short.length })
  // Clocked days with nothing assigned in Breezeway: the hours are in the cost and nobody can see the work.
  const bare = people.flatMap(p => p.days.filter(d => d.clockedH >= 2 && !d.tasks.length).map(d => ({ p, d })))
  if (bare.length) out.push({ key: 'bare', areas: areasOfPeople(bare.map(b => b.p)), title: `${plural(bare.length, 'clocked day')} with no task in Breezeway`, detail: list(bare.map(({ p, d }) => `${p.name} ${dayWord(d.day)}, ${r1(d.clockedH)} h`)) + '.', weight: 350 + bare.length })
  // A day that cost far more hours a clean than the week did.
  const dry = days.filter(d => d.cleans >= 3 && d.hours < 0.5)
  if (dry.length) out.push({ key: 'dry', title: `No clocked hours for ${list(dry.map(d => dayWord(d.day)))}`, detail: `${plural(dry.reduce((a, d) => a + d.cleans, 0), 'clean')} that day and no timecards, so the week reads low.`, weight: 950 })
  if (total.hoursPerClean) for (const d of days) {
    if (d.hours < 16) continue
    if (d.cleans === 0) out.push({ key: 'day:' + d.day, day: d.day, title: `${dayWord(d.day)}: ${r1(d.hours)} h clocked and no counted clean`, detail: `${plural(d.people, 'person').replace('persons', 'people')} on the clock.`, weight: 300 + d.hours })
    else if (d.hoursPerClean && d.hoursPerClean >= total.hoursPerClean * 1.3) out.push({ key: 'day:' + d.day, day: d.day, title: `${dayWord(d.day)}: ${r1(d.hoursPerClean)} h a clean, against ${r1(total.hoursPerClean)} for the week`, detail: `${r1(d.hours)} h clocked by ${d.people} people for ${plural(d.cleans, 'clean')}.`, weight: 180 + d.hours / 2 })
  }
  const ot = people.filter(p => p.hours > 40.5 && !few.has(p.name))
  if (ot.length) out.push({ key: 'overtime', areas: areasOfPeople(ot), title: `${r1(ot.reduce((a, p) => a + p.hours - 40, 0))} h of overtime`, detail: list(ot.map(p => `${p.name} ${r1(p.hours - 40)} h`)) + '.', weight: 150 + ot.length })
  for (const p of people) if (p.hours <= 0 && p.cleans > 0) out.push({ key: 'nohours:' + p.name, who: p.name, areas: p.areas, title: `${p.name}: ${plural(p.cleans, 'clean')} and no Homebase hours`, detail: 'The cleans count and their time does not, so cost per clean reads low.', weight: 260 })
  const others = new Map<string, number>()
  for (const c of ledger.cleans) if (!c.byHk) others.set(c.who, (others.get(c.who) || 0) + 1)
  const cov = Array.from(others.entries()).sort((a, b) => b[1] - a[1])
  if (cov.length) out.push({ key: 'covered', areas: Array.from(new Set(ledger.cleans.filter(c => !c.byHk).map(c => c.area))), title: `${plural(cov.reduce((a, c) => a + c[1], 0), 'clean')} done by someone outside housekeeping`, detail: `${list(cov.map(c => `${c[0]} ${c[1]}`))}. They count as cleans and their hours are not in the cost.`, weight: 40 })
  const nt = tasks.filter(t => t.clean && t.done && t.who && !(t.minutes != null && t.minutes > 0))
  if (nt.length) { const by = new Map<string, number>(); nt.forEach(t => by.set(t.who!, (by.get(t.who!) || 0) + 1)); out.push({ key: 'notimer', areas: areasOf(nt), title: `${plural(nt.length, 'finished clean')} had no timer`, detail: list(Array.from(by.entries()).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`)) + '.', weight: 90 + nt.length }) }
  const open = tasks.filter(t => t.clean && !t.done)
  if (open.length) out.push({ key: 'open', areas: areasOf(open), title: `${plural(open.length, 'departure clean')} still open in Breezeway`, detail: list(open.map(t => `${t.unit} ${dayWord(t.day)}${t.who ? '' : ' (nobody assigned)'}`), 3) + '.', weight: 110 + open.length })
  const nc = x.noCheckout || []
  if (nc.length) out.push({ key: 'nocheckout', title: `${plural(nc.length, 'finished clean')} not counted, no checkout behind ${nc.length === 1 ? 'it' : 'them'}`, detail: list(nc.map(c => `${c.unit} ${dayWord(c.day)}`), 3) + '. The time is in the cost.', weight: 80 + nc.length })
  if (x.noFee && x.noFee.length) out.push({ key: 'nofee', title: `No agency fee entered for ${list(x.noFee)}`, detail: 'Cost per clean reads low until the fee is set in People & agencies.', weight: 900, money: true })
  if (x.noAgency && x.noAgency.length) out.push({ key: 'noagency', title: `No agency set for ${list(x.noAgency)}`, detail: 'If an agency bills for them, its fee is missing from the cost.', weight: 400, money: true })
  return out.sort((a, b) => b.weight - a.weight)
}

/** Some markets together, from the area rows: what the big figure shows when the desk is on one market. */
export function sumAreas(areas: AreaRow[], keys: string[] | null): AreaRow {
  const pick = keys ? areas.filter(a => keys.includes(a.key)) : areas
  const t = blank(); let money = pick.length > 0
  for (const a of pick) { t.cleans += a.cleans; t.byOthers += a.byOthers; t.hours += a.hours; t.exp += (a.goal || 0) * a.cleans; if (a.pay == null) money = false; else t.pay += a.pay }
  const out = row(pick.length === 1 ? pick[0].key : 'all', t)
  return { ...out, label: pick.length === 1 ? pick[0].label : keys ? pick.map(a => a.label).join(' + ') : 'All markets', pay: money ? out.pay : null, perClean: money ? out.perClean : null, goal: money ? out.goal : null }
}

/** People without the money permission get hours and counts by market and nothing about a person. */
export function hideMoney<T extends { areas: AreaRow[]; total: AreaRow }>(w: T): T {
  const z = (a: AreaRow): AreaRow => ({ ...a, pay: null, perClean: null, goal: null })
  return { ...w, areas: w.areas.map(z), total: z(w.total) }
}
