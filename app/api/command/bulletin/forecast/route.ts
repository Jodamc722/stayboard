// THE SCREENSAVER'S MONTH READ: JON ONLY (Jon 2026-12-11 5:57 PM ET: "Everyone else should not have that").
// Booked room revenue for the current month vs the 2026 budget. The gate is the owner check on the signed-in email
// (requireAdmin('owner') = lib/access isSuperadmin, the same check as his private tab), so no other login ever gets
// a dollar or a percentage from here. The DRR forecast line stays off until Dana confirms its basis matches.
// Spec: /mnt/project-files/screensaver/screensaver-v2-spec.md, PR A item 2.
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { etDay } from '@/lib/bulletin'
import { pctOf, normalNight, rateMultiple, bigDatesFrom } from '@/lib/bulletin-saver'
import { bigDatesBooked, nightStats, homesBooked } from '@/lib/big-dates'
import { getSetting } from '@/lib/app-settings'

export const dynamic = 'force-dynamic'

const BUDGET_VERSION = 'pnl-budget-2026'

export async function GET() {
  const g = await requireAdmin('owner')
  if (!g.ok) return g.res
  try {
    const month = etDay().slice(0, 7)
    const sb: any = supabaseAdmin()
    let booked = 0, rows = 0
    for (let from = 0; from < 5000; from += 1000) {
      const { data, error } = await sb.from('rev_unit_month').select('net_accom').eq('month', month).eq('kind', 'live').range(from, from + 999)
      if (error) throw error
      for (const r of (data || []) as any[]) { booked += Number(r.net_accom) || 0; rows++ }
      if (!data || data.length < 1000) break
    }
    const { data: b } = await sb.from('rev_budget_month').select('net_accom').eq('month', month).eq('scope', 'portfolio').eq('version', BUDGET_VERSION).maybeSingle()
    const budget = b && Number.isFinite(Number(b.net_accom)) ? Number(b.net_accom) : null
    const bigDates = await bigDateRates(etDay()).catch(() => null)
    const rate = await rateTonight(etDay()).catch(() => null)
    if (!rows) return NextResponse.json({ ok: true, month, booked: null, budget, pct: null, bigDates, rate }, { headers: { 'cache-control': 'private, no-store' } })
    return NextResponse.json({ ok: true, month, booked: Math.round(booked), budget: budget == null ? null : Math.round(budget), pct: budget == null ? null : pctOf(booked, budget), bigDates, rate }, { headers: { 'cache-control': 'private, no-store' } })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

// Big dates, Jon only (spec PR A 2b): the average nightly rate per date, its multiple over a normal weekday night
// 7+ days out, and the room revenue on the books for those nights. Pace vs last year waits for a year of
// rev_snapshot_day history (guesty_reservations 2025 createdAt is the migration date, so no pace from there).
async function bigDateRates(today: string) {
  const normal = normalNight(today, bigDatesFrom(await getSetting<unknown>('big_dates', null)))
  const bd = await bigDatesBooked(today, [normal])
  if (!bd.dates.length) return null
  const all = Array.from(new Set([normal, ...bd.dates.flatMap(d => d.nights)]))
  const st = nightStats(bd.resv, all)
  const normalRate = st.rate[normal] ?? null
  return {
    normal: { night: normal, rate: normalRate, pct: pctOf(homesBooked(bd.resv, bd.covers, [normal])[normal] || 0, bd.base) },
    dates: bd.dates.map(d => {
      const rated = d.nights.filter(n => st.rate[n] != null)
      const rate = rated.length ? Math.round(rated.reduce((a, n) => a + (st.rate[n] as number), 0) / rated.length) : null
      return { start: d.start, rate, multiple: rateMultiple(rate, normalRate), revenue: d.nights.reduce((a, n) => a + (st.rev[n] || 0), 0) }
    }),
  }
}

// v3 wall (Jon only): tonight's average nightly rate over occupied homes, and the same weekday last week.
// Gross room revenue per occupied night from fact_unit_day; null with fewer than 5 rated nights.
async function rateTonight(today: string) {
  const sb: any = supabaseAdmin()
  const lw = new Date(Date.parse(today + 'T12:00:00Z') - 7 * 86400000).toISOString().slice(0, 10)
  const avg = async (day: string) => {
    const { data, error } = await sb.from('fact_unit_day').select('gross_accom').eq('day', day).eq('state', 'occupied').gt('gross_accom', 0).limit(3000)
    if (error) throw error
    const xs = ((data || []) as any[]).map(r => Number(r.gross_accom)).filter(n => Number.isFinite(n) && n > 0)
    return xs.length >= 5 ? Math.round(xs.reduce((a, n) => a + n, 0) / xs.length) : null
  }
  const [now, prev] = await Promise.all([avg(today), avg(lw)])
  return now == null ? null : { now, prev }
}
