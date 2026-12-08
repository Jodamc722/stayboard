// THE TEAM SCORECARD (lib/team-scorecard), for the Scorecards tab on Team portals.
//   GET  ?month=YYYY-MM          that month's stored cards + its data check + what needs attention
//                                (computed on the spot the first time a month is opened)
//   GET  ?person=<key>           one person's history, newest month first
//   POST { action: 'recompute', month }            rebuild a month from source now
//   POST { action: 'review', reviewId, call, month }  a manager's call on one guest rating ('count' | 'exclude' |
//                                                  '' = back to the reader's verdict), then rebuild that month
//   POST { action: 'link', name, personKey }       credit a spelling to a person ('ignore' = not on the team,
//                                                  '' = undo), then rebuild the month it was found in
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { saveMonth, readMonth, readHistory, storedMonths, attentionFor, allMonths, prevMonth, setNameLink, nameLinks, monthOf, todayET, SCORE_PARTS, MIN_CLEANS_FOR_SCORE } from '@/lib/team-scorecard'
import { listPeople } from '@/lib/training'
import { setManagerCall } from '@/lib/review-fault'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
const isMonth = (m: any) => /^\d{4}-\d{2}$/.test(String(m || ''))

export async function GET(req: NextRequest) {
  const gate = await requireLevel('training', 'edit')
  if (!gate.ok) return gate.res
  const sp = new URL(req.url).searchParams
  try {
    const person = sp.get('person')
    if (person) return NextResponse.json({ ok: true, history: await readHistory(person) })
    const month = isMonth(sp.get('month')) ? String(sp.get('month')) : monthOf(todayET())
    let cur = await readMonth(month)
    if (!cur) { await saveMonth(month); cur = await readMonth(month) }
    if (!cur) return bad('Could not build ' + month + '.', 500)
    const prev = await readMonth(prevMonth(month))
    const [stored, links, people] = await Promise.all([storedMonths(), nameLinks(), listPeople()])
    return NextResponse.json({
      ok: true, month, months: allMonths(), stored, computedAt: cur.computedAt, check: cur.check, cards: cur.cards,
      prev: prev ? prev.cards.map(c => ({ key: c.key, score: c.score, cleans: c.cleans, onTime: c.onTime, guestAvg: c.guestAvg })) : [],
      attention: attentionFor(cur, prev), links,
      people: people.map(p => ({ key: p.key, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)),
      rules: { parts: SCORE_PARTS, minCleans: MIN_CLEANS_FOR_SCORE },
    })
  } catch (e: any) { return bad(String(e?.message || e), 500) }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('training', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  try {
    if (body.action === 'recompute') {
      if (!isMonth(body.month)) return bad('Which month?')
      const r = await saveMonth(String(body.month))
      return NextResponse.json({ ok: true, ...r })
    }
    if (body.action === 'review') {
      const call = body.call === 'count' || body.call === 'exclude' ? body.call : ''
      const by = String((gate as any).access?.profile?.name || (gate as any).access?.email || 'manager')
      const r = await setManagerCall(String(body.reviewId || ''), call, by)
      if (!r.ok) return bad(r.error || 'Could not save that.')
      if (isMonth(body.month)) await saveMonth(String(body.month))
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'link') {
      const r = await setNameLink(String(body.name || ''), String(body.personKey || ''))
      if (!r.ok) return bad(r.error || 'Could not save the link.')
      if (isMonth(body.month)) await saveMonth(String(body.month))
      return NextResponse.json({ ok: true })
    }
    return bad('Unknown action.')
  } catch (e: any) { return bad(String(e?.message || e), 500) }
}
