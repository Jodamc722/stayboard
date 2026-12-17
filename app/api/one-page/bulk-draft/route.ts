// ONE-PAGE DESK BULK BAR: "Ask AI". One sentence ("strip the vacant Eden units Friday, Guillermo") → a DRAFT task
// (name, team, day, person, units). The AI looks at the day first (lib/day-context: stays, owner blocks, tasks
// already there, who is on shift and how loaded) in ONE Haiku call inside the automatic AI cap; it may only name
// units and people from that day, and the task guard then judges every unit it picked. Creates nothing.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { taskTypeOf, windowFor, keywordParse } from '@/lib/schedule-prompt-rules'
import { ymdET } from '@/lib/multical-data'
import { dayContext, askDay } from '@/lib/day-context'
import { draftFromContext, draftReason, freest, unitWhy } from '@/lib/day-context-rules'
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
    const tt = taskTypeOf(r.intent.taskType)
    const strip = /\bstrip/i.test(prompt)
    const name = (r.intent.title || (strip ? 'Strip unit' : tt ? tt.title : '') || prompt).slice(0, 120)
    const department = strip ? 'housekeeping' : tt ? tt.department : 'maintenance'
    const picked = draftFromContext(ctx, { units: Array.isArray(r.raw?.units) && r.raw.units.length ? r.raw.units : r.intent.units, person: r.intent.assignee })
    // No person named: suggest whoever is on shift with the most hours free (the Board's own numbers).
    const personNamed = !!picked.person
    const person = picked.person || (r.intent.assignee ? null : freest(ctx)?.name || null)
    const why: Record<string, string> = {}
    for (const u of ctx.units) if (!picked.unitIds.includes(u.id)) why[u.id] = unitWhy(u)
    const v = picked.unitIds.length ? await checkTasks(picked.unitIds.map(listingId => ({ listingId, name, date }))) : []
    const notes = [r.note, picked.personNote, picked.unknownUnits.length ? 'Not in this market that day: ' + picked.unknownUnits.slice(0, 5).join(', ') + '.' : null].filter(Boolean)
    return NextResponse.json({
      ok: true, reader: r.reader,
      draft: { name, department, date, person, unitIds: picked.unitIds, reason: noCodes(draftReason(ctx, picked.unitIds, person, personNamed)) },
      why,
      verdicts: picked.unitIds.map((id, i) => ({ id, level: v[i].level, reason: v[i].reason })),
      note: notes.length ? noCodes(notes.join(' ')).slice(0, 400) : null,
    })
  } catch (e: any) {
    console.error('one-page bulk-draft', e)
    return NextResponse.json({ ok: false, error: 'Could not read that. Try a preset.' }, { status: 500 })
  }
}
