// CLEANS FIRST (Jon 12-30; Hazel's rules): GET ?date=YYYY-MM-DD → one staffing line per market (Miami, Broward, North):
// the day's departure cleans and same-day turns (Eric's DRR minutes ÷ 0.8, vendor buildings out) against the scheduled
// Homebase hours of field cleaners. Time only, no names, no dollars. Read-only, schedule:view.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { turnsStaffing } from '@/lib/expected-hours'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const ymdET = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms))

export async function GET(req: NextRequest) {
  const g = await requireLevel('schedule', 'view'); if (!g.ok) return g.res
  const qd = String(req.nextUrl.searchParams.get('date') || '')
  const date = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : ymdET(Date.now() + 86400000)
  const today = ymdET(Date.now())
  const nice = new Date(date + 'T12:00:00Z')
  const label = date === today
    ? { en: 'Turns today', es: 'Limpiezas hoy' }
    : { en: 'Turns ' + nice.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }), es: 'Limpiezas ' + nice.toLocaleDateString('es-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) }
  try {
    const st = await turnsStaffing(date, label)
    if (!st) return NextResponse.json({ ok: false, error: "Eric's feed is not current, so no staffing line." })
    return NextResponse.json({ ok: true, ...st })
  } catch (e) {
    console.error('expected-hours/staffing', e)
    return NextResponse.json({ ok: false, error: 'Could not work out the staffing line.' }, { status: 500 })
  }
}
