// ONE-PAGE DESK BULK BAR: "Ask AI". One sentence ("strip the vacant Eden units Friday, Guillermo") → a DRAFT task
// (name, team, day, person, units). The AI looks at the day first (lib/day-context: stays, owner blocks, tasks
// already there, who is on shift and how loaded) in ONE Haiku call inside the automatic AI cap; it may only name
// units and people from that day, and the task guard then judges every unit it picked. Creates nothing.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { taskTypeOf, windowFor, keywordParse } from '@/lib/schedule-prompt-rules'
import { ymdET, liveListings } from '@/lib/multical-data'
import { dayContext, askDay } from '@/lib/day-context'
import { marketOfBuilding, draftReason, freest, candidateUnits, resolvePerson, hoursAfter, dateLock } from '@/lib/day-context-rules'
import { guardTypeOf } from '@/lib/task-guard-rules'
import { OTHER_TASK } from '@/lib/capacity'
import { checkTasks } from '@/lib/task-guard'
import { noCodes } from '@/lib/briefs/field-recap'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const MARKETS = ['All', 'Miami', 'Broward', 'North']

export async function POST(req: Request) {
  const gate = await requireLevel('plan', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const prompt = String(body?.prompt || '').trim().slice(0, 400)
  const market = MARKETS.includes(body?.market) ? String(body.market) : 'All'
  if (!prompt) return NextResponse.json({ ok: false, error: 'Type what you want done.' }, { status: 400 })
  try {
    const today = ymdET(new Date())
    // The day is read once, for the day the sentence names (keywords, no AI), before the one model call.
    const guessDay = windowFor(keywordParse(prompt, today).when, today)[0] || today
    let ctx = await dayContext(market, guessDay)
    const r = await askDay(prompt, ctx, today)
    const date = windowFor(r.intent.when, today)[0] || guessDay
    if (date !== ctx.date) ctx = await dayContext(market, date)
    // DATE-LOCKED (Jon 2026-12-17): the desk plans today (tomorrow at most); another day asks to switch.
    const lock = dateLock(today, date)
    if (lock) return NextResponse.json({ ok: false, error: lock, switchTo: date }, { status: 409 })
    const tt = taskTypeOf(r.intent.taskType)
    const strip = /\bstrip/i.test(prompt)
    const name = (r.intent.title || (strip ? 'Strip unit' : tt ? tt.title : '') || prompt).slice(0, 120)
    const department = strip ? 'housekeeping' : tt ? tt.department : 'maintenance'
    // UNITS FROM THE ALLOWED SET, never a blanket list: the units or building the request names (a planned type may
    // fall back to the whole market), then the guard's whitelist keeps only the eligible ones.
    const type = guardTypeOf(name)
    const cands = candidateUnits(ctx, { building: r.intent.building, units: r.intent.units }, type !== 'other')
    // A building on another desk (e.g. 17 West asked from the North desk): ask to switch to its market.
    if (!cands.length && r.intent.building && market !== 'All') {
      const other = marketOfBuilding(await liveListings(), r.intent.building)
      if (other && other !== market) return NextResponse.json({ ok: false, error: noCodes(String(r.intent.building).slice(0, 40)) + ' is on the ' + (other === 'North' ? 'Palm Beach' : other) + ' desk. Switch to it and ask again?', switchMarket: other }, { status: 409 })
    }
    const v = cands.length ? await checkTasks(cands.map(u => ({ listingId: u.id, name, date }))) : []
    const unitIds = cands.filter((_, i) => v[i].level !== 'block').map(u => u.id)
    const why: Record<string, string> = {}
    cands.forEach((u, i) => { if (v[i].level === 'block') why[u.id] = v[i].reason })
    // The person: named → matched on the day's roster (none / several / off shift → ask); not named → the freest on shift.
    const named = resolvePerson(ctx, r.intent.assignee)
    const person = named.person || (r.intent.assignee ? null : freest(ctx))
    const hours = person && unitIds.length ? hoursAfter(person, unitIds.length, OTHER_TASK.defaultMinutes) + '.' : null
    const notes = [r.note, named.note, !cands.length ? (type === 'other' ? 'Name the units or the building for this task.' : 'No units in that building on this desk.') : null, cands.length && !unitIds.length ? 'None of them are eligible that day.' : null, hours]
    return NextResponse.json({
      ok: true, reader: r.reader,
      draft: { name, department, date, person: person ? person.name : null, unitIds, reason: noCodes(draftReason(ctx, unitIds, hours ? null : person ? person.name : null, !!named.person)) },
      why,
      verdicts: cands.map((u, i) => ({ id: u.id, level: v[i].level, reason: v[i].reason })),
      note: notes.filter(Boolean).length ? noCodes(notes.filter(Boolean).join(' ')).slice(0, 400) : null,
    })
  } catch (e: any) {
    console.error('one-page bulk-draft', e)
    return NextResponse.json({ ok: false, error: 'Could not read that. Try a preset.' }, { status: 500 })
  }
}
