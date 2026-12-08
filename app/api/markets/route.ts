// /api/markets — the Market board (Jon, 2026-12-08: "create a market dashboard… each supervisor should
// manage"). All of the counting is in lib/market-board.ts; the rules in lib/market-board-core.ts.
//
//   GET  ?from=YYYY-MM-DD&to=YYYY-MM-DD   → the board for that period (default: the last 7 days to today)
//   POST { targets }                      → save the KPI targets (edit on the board)
//   POST { supervisors }                  → save who manages which market (edit on the board)
//
// Who may read it: anyone with the board (key `markets`, which follows the Ops board's level until a role
// sets its own — lib/features LEVEL_FALLBACK), so the supervisors who run a market see it. No dollar amount
// is on it. Changing targets or who manages a market needs edit.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { buildMarketBoard, plusDays, todayET, SUPERVISORS_KEY, TARGETS_KEY, SUPERVISORS_DEFAULT } from '@/lib/market-board'
import { KPI_DEFS } from '@/lib/market-board-core'
import { setSetting } from '@/lib/app-settings'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const isYmd = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

// One board per period, kept 90 seconds: a supervisor and the GM opening it together pay once.
const CACHE = new Map<string, { at: number; body: any }>()
const INFLIGHT = new Map<string, Promise<any>>()

export async function GET(req: NextRequest) {
  const g = await requireLevel('markets', 'view')
  if (!g.ok) return g.res
  const today = todayET()
  let to = String(req.nextUrl.searchParams.get('to') || '')
  let from = String(req.nextUrl.searchParams.get('from') || '')
  if (!isYmd(to)) to = today
  if (!isYmd(from)) from = plusDays(to, -6)
  if (from > to) { const x = from; from = to; to = x }
  if (Date.parse(to) - Date.parse(from) > 92 * 864e5) from = plusDays(to, -92)
  const key = from + '|' + to
  const fresh = req.nextUrl.searchParams.get('fresh') === '1'
  const hit = CACHE.get(key)
  if (!fresh && hit && Date.now() - hit.at < 90_000) return NextResponse.json({ ...hit.body, canEdit: g.access.levels['markets'] === 'edit' || g.access.levels['markets'] === 'full' })
  try {
    let p = INFLIGHT.get(key)
    if (!p) { p = buildMarketBoard(from, to).finally(() => INFLIGHT.delete(key)); INFLIGHT.set(key, p) }
    const body = await p
    CACHE.set(key, { at: Date.now(), body })
    if (CACHE.size > 30) { const oldest = Array.from(CACHE.entries()).sort((a, b) => a[1].at - b[1].at)[0]; if (oldest) CACHE.delete(oldest[0]) }
    return NextResponse.json({ ...body, canEdit: g.access.levels['markets'] === 'edit' || g.access.levels['markets'] === 'full' })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireLevel('markets', 'edit')
  if (!g.ok) return g.res
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ ok: false, error: 'bad body' }, { status: 400 })
  const by = g.access.email || 'markets'
  if (body.targets && typeof body.targets === 'object') {
    const out: Record<string, number> = {}
    for (const d of KPI_DEFS) {
      const v = Number(body.targets[d.key])
      if (!Number.isFinite(v)) continue
      if (d.fmt === 'pct' && (v < 0 || v > 100)) return NextResponse.json({ ok: false, error: d.label + ': a share is 0 to 100' }, { status: 400 })
      if (d.fmt === 'stars' && Math.abs(v) > 2) return NextResponse.json({ ok: false, error: d.label + ': stars against the normal, between −2 and +2' }, { status: 400 })
      if (d.fmt === 'count' && v < 0) return NextResponse.json({ ok: false, error: d.label + ': a count cannot be negative' }, { status: 400 })
      out[d.key] = v
    }
    const r = await setSetting(TARGETS_KEY, out, by)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || 'could not save' }, { status: 500 })
  }
  if (body.supervisors && typeof body.supervisors === 'object') {
    const out: Record<string, string[]> = {}
    for (const k of Object.keys(SUPERVISORS_DEFAULT)) {
      const v = body.supervisors[k]
      out[k] = Array.isArray(v) ? v.map((x: any) => String(x || '').replace(/\s+/g, ' ').trim()).filter((x: string) => x && x.length <= 60).slice(0, 12) : SUPERVISORS_DEFAULT[k]
    }
    const r = await setSetting(SUPERVISORS_KEY, out, by)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || 'could not save' }, { status: 500 })
  }
  CACHE.clear()
  return NextResponse.json({ ok: true })
}
