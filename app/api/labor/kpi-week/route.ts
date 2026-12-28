// LABOR COST PER CLEAN FOR ONE KPI WEEK (Sunday to Saturday), by market, and what is behind it. Jon, 2026-12-28.
//   GET /api/labor/kpi-week?day=YYYY-MM-DD   any day in the week; default = the last full week
// Who sees what: labor access opens the hours and clean counts by market. Dollars, the days, each person and the
// look-into list need the money permission as well, the same gate as every payroll figure: without it they are not
// sent, not merely hidden.
import { NextRequest, NextResponse } from 'next/server'
import { canSeeMoney, requireLevel } from '@/lib/access'
import { kpiWeek } from '@/lib/one-page-dash-rules'
import { laborWeek } from '@/lib/labor-week'
import { hideMoney } from '@/lib/labor-week-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const YMD = /^\d{4}-\d{2}-\d{2}$/
const back = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10) }

export async function GET(req: NextRequest) {
  const gate = await requireLevel('labor', 'view')
  if (!gate.ok) return gate.res
  const money = canSeeMoney(gate.access)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const asked = String(req.nextUrl.searchParams.get('day') || '')
  let day = YMD.test(asked) && Number.isFinite(Date.parse(asked + 'T12:00:00Z')) ? asked : back(kpiWeek(today).from, 1)
  if (day > today) day = today
  if (day < back(today, 370)) day = back(today, 370)
  try {
    const w = await laborWeek(day, today)
    if (money) return NextResponse.json({ ok: true, money: true, today, ...w })
    return NextResponse.json({ ok: true, money: false, today, ...hideMoney(w), days: [], people: [], look: [], agencyFees: null, drr: null })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
