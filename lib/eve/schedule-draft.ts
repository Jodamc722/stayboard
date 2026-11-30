import 'server-only'
// EVE DRAFTS THE DAY AND THE WEEK (Jon, 2026-11-30: "so Eve can draft the weekly schedule and the
// daily schedule when asked").
//
//   draftDay(date)   who takes which unit, in the order the team runs a day — one building at a time,
//                    same-day turns first, cleans from 11:00 — with a start and finish for each unit and
//                    any turn that would land after its guest. The assignment is the Scheduler's own
//                    suggester (lib/eve/scheduler-shadow projectDay: the people on shift, their
//                    buildings, Broward never in Miami); the order and the times are from the study.
//   draftWeek(from)  who works which day — the people needed each day (the next-week plan's KPI need)
//                    filled from who usually works that weekday, five days at most, with the roster's
//                    own Working marks kept.
//
// Both are DRAFTS for a person to read and change. Nothing is written to Breezeway, Homebase or the
// roster; the Scheduler and the Week plan are where a draft becomes the schedule.
import { projectDay, rosterOnDates } from './scheduler-shadow'
import { scheduleStudy, todayET } from './schedule-study'
import { DOW, IN_HOUSE, clock, dayTimeline, draftWeek, orderCleans, shiftYmd, weekText, whoKey, type DraftClean, type PersonShape } from '@/lib/schedule-study-rules'

const YMD = /^\d{4}-\d{2}-\d{2}$/
const dowOf = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay()
const label = (ymd: string) => `${DOW[dowOf(ymd)]} ${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8))}`
const marketIn = (m: any): string | null => { const s = String(m || '').trim().toLowerCase(); return s.startsWith('mia') ? 'Miami' : s.startsWith('bro') ? 'Broward' : null }
const shapeOf = (people: PersonShape[], name: string): PersonShape | null => {
  const k = whoKey(name)
  return people.find(p => whoKey(p.name) === k) || people.find(p => whoKey(p.name).split(' ')[0] === k.split(' ')[0]) || null
}

export type DayDraft = {
  ok: boolean; date: string; day: string; market: string | null
  basis: string
  cleans: number; people: number; unassigned: string[]
  rows: { name: string; market: string | null; usualDay: boolean; cleans: number; from: string; to: string; before11: string[]; stops: { n: number; unit: string; building: string; turn: boolean; start: string; end: string; guest?: string; late?: boolean }[] }[]
  late: string[]
  notes: string[]
  text: string
}

export async function draftDay(dateIn?: string | null, marketArg?: string | null): Promise<DayDraft> {
  const date = YMD.test(String(dateIn || '')) ? String(dateIn) : shiftYmd(todayET(), 1)
  const market = marketIn(marketArg)
  const dow = dowOf(date)
  const empty = (basis: string, notes: string[]): DayDraft => ({ ok: false, date, day: label(date), market, basis, cleans: 0, people: 0, unassigned: [], rows: [], late: [], notes, text: '' })
  const study = await scheduleStudy()
  const regulars = study.people.filter(p => p.active && p.role === 'cleaner' && p.market && IN_HOUSE.includes(p.market) && p.weekdays[dow] >= 0.5).map(p => p.name)
  const notes: string[] = []
  let basis = 'The people Homebase and the roster have on that day.'
  let plan = await projectDay(date).catch(() => null)
  // A day nobody has published yet: draft it with the people who usually work that weekday.
  if ((!plan || plan.unassigned > 0) && regulars.length) {
    const roster = (await rosterOnDates([date]).catch(() => ({} as Record<string, string[]>)))[date] || []
    const seeded = await projectDay(date, { rosterOn: Array.from(new Set(roster.concat(regulars))) }).catch(() => null)
    if (seeded && (!plan || seeded.unassigned < plan.unassigned)) {
      plan = seeded
      basis = `The roster for ${label(date)} is not complete, so the draft adds the people who usually work a ${DOW[dow]}: ${regulars.join(', ')}.`
    }
  }
  if (!plan) return empty(basis, ['No in-house departure cleans are on the board for that day, or nobody could be placed on it.'])
  const cleansById = plan.cleansById || {}
  const mine: Record<string, DraftClean[]> = {}
  const unassigned: string[] = []
  let cleans = 0
  for (const key of Object.keys(cleansById)) {
    const c = cleansById[key]
    if (market && String(c.market || '') !== market) continue
    cleans++
    const who = plan.assign[key]
    if (!who) { unassigned.push(String(c.unit)); continue }
    ;(mine[who] ||= []).push({ key, unit: String(c.unit), building: String(c.hub || 'Other'), turn: !!c.sameDayTurn, minutes: Number(c.minutes) || 90, due: c.due ?? null })
  }
  const p = study.practice
  const rows: DayDraft['rows'] = []
  const late: string[] = []
  for (const name of Object.keys(mine).sort((a, b) => mine[b].length - mine[a].length || a.localeCompare(b))) {
    const shape = shapeOf(study.people, name)
    const timed = dayTimeline(orderCleans(mine[name]), { startMin: plan.startMin?.[name] ?? null, gapSame: p.gapSameMin, gapMove: p.gapMoveMin })
    for (const t of timed) if (t.late) late.push(`${t.unit} (${name}) would finish ${clock(t.end)}, guest due ${clock(t.due ?? 960)}`)
    rows.push({
      name, market: shape?.market || null, usualDay: shape ? shape.weekdays[dow] >= 0.5 : false, cleans: timed.length,
      from: clock(timed[0].start), to: clock(timed[timed.length - 1].end),
      before11: (shape?.otherWork || []).slice(0, 2),
      stops: timed.map((t, i) => ({ n: i + 1, unit: t.unit, building: t.building, turn: t.turn, start: clock(t.start), end: clock(t.end), ...(t.turn ? { guest: clock(t.due ?? 960) } : {}), ...(t.late ? { late: true } : {}) })),
    })
  }
  if (unassigned.length) notes.push(`${unassigned.length} clean${unassigned.length === 1 ? '' : 's'} could not be placed with the people on: ${unassigned.slice(0, 12).join(', ')}.`)
  const off = rows.filter(r => !r.usualDay).map(r => r.name)
  if (off.length) notes.push(`Not a day they usually work: ${off.join(', ')}.`)
  const heavy = rows.filter(r => { const s = shapeOf(study.people, r.name); return s && s.maxCleans && r.cleans > s.maxCleans }).map(r => r.name)
  if (heavy.length) notes.push(`More cleans than they have done in a day in the last twelve weeks: ${heavy.join(', ')}.`)
  const text = rows.map(r => `${r.name} — ${r.cleans} clean${r.cleans === 1 ? '' : 's'}, ${r.from} to ${r.to}\n` + r.stops.map(s => `  ${s.n}. ${s.unit}${s.turn ? ` (same-day turn, guest ${s.guest})` : ''} ${s.start}–${s.end}${s.late ? ' LATE' : ''}`).join('\n')).join('\n')
  return { ok: true, date, day: label(date), market, basis, cleans, people: rows.length, unassigned, rows, late, notes, text }
}

export type WeekDraftOut = {
  ok: boolean; from: string; to: string; market: string | null
  basis: string
  days: { date: string; day: string; market: string; cleans: number; need: number; usuallyOn: number | null; drafted: number; short: number; names: string[]; homebase: number | null }[]
  people: { name: string; role: string; market: string | null; days: number; on: string[]; buildings: string[] }[]
  notes: string[]
  text: string
}

export async function draftWeekSchedule(fromIn?: string | null, marketArg?: string | null): Promise<WeekDraftOut> {
  const today = todayET()
  // "The week" is Sunday to Saturday (the roster's week). No date: the coming Sunday, or today when it is one.
  const nextSun = shiftYmd(today, (7 - dowOf(today)) % 7)
  const from = YMD.test(String(fromIn || '')) ? String(fromIn) : nextSun
  const market = marketIn(marketArg)
  const dates = Array.from({ length: 7 }, (_, i) => shiftYmd(from, i))
  const { buildNextWeekPlan } = await import('@/lib/forecast/plan')
  const [plan, study, fixed] = await Promise.all([
    buildNextWeekPlan({ from, days: 7, market }),
    scheduleStudy(),
    rosterOnDates(dates).catch(() => ({} as Record<string, string[]>)),
  ])
  const inHouse = plan.days.filter(d => IN_HOUSE.includes(d.market))
  const needs = inHouse.map(d => ({ date: d.date, market: d.market, need: Math.max(0, Math.round(d.need)), cleans: Math.round(d.likely) }))
  const people = market ? study.people.filter(p => p.market === market) : study.people
  const w = draftWeek(needs, people, { maxDays: 5, fixed })
  const hb: Record<string, number | null> = {}
  for (const d of inHouse) hb[d.market + '|' + d.date] = d.rosterKnown ? d.working : null
  const notes = w.notes.slice()
  if (plan.rosterPublishedThrough && plan.rosterPublishedThrough >= from) notes.push(`Homebase is published through ${plan.rosterPublishedThrough}; where it is, compare the draft with it before changing anyone's day.`)
  else notes.push('Homebase has nothing published for this week yet, so the draft is from who usually works each weekday.')
  const markets = market ? [market] : IN_HOUSE
  // The need is the KPI's; the team's own practice is fewer people doing more cleans each. Say both.
  for (const m of markets) {
    const mine = w.perDay.filter(d => d.market === m)
    const need = mine.reduce((a, d) => a + d.need, 0), per = study.practice.cleansPerPersonDay[m]
    const cleansWk = mine.reduce((a, d) => a + d.cleans, 0)
    if (per && need > 0 && cleansWk / need < per.med - 0.4) notes.push(`${m}: the people needed are the KPI's (${Math.round((cleansWk / need) * 10) / 10} cleans a person). The team usually runs ${per.med} cleans a person and ${per.p90} on a heavy day, so a day marked short may still be covered the way it usually is.`)
  }
  const text = markets.map(m => { const t = weekText(w, m); return t ? `${m}\n${t}` : '' }).filter(Boolean).join('\n\n')
  return {
    ok: true, from, to: dates[6], market,
    basis: `People needed each day are the next-week plan's (${plan.basis.slice(0, 220)}). Who is on comes from the last ${study.weeks} weeks of finished work: each cleaner on the weekdays they usually work, five days at most; supervisors and maintenance on their own usual weekdays.`,
    days: w.perDay.map(d => ({ date: d.date, day: label(d.date), market: d.market, cleans: d.cleans, need: d.need, usuallyOn: study.practice.peopleByDow[d.market]?.[dowOf(d.date)] ?? null, drafted: d.drafted, short: d.short, names: d.names, homebase: hb[d.market + '|' + d.date] ?? null })),
    people: w.rows.map(r => ({ name: r.name, role: r.role, market: r.market, days: r.days, on: dates.filter(d => w.grid[r.name]?.[d] && w.grid[r.name][d] !== 'OFF').map(d => DOW[dowOf(d)] + (w.grid[r.name][d] === 'W?' ? '?' : '')), buildings: r.buildings })),
    notes, text,
  }
}
