// GARDEN HOTEL RESERVATIONS (Cloudbeds) for the read API (Jon 12-11, Eric's DRR app). Feature scope 'garden'.
//   ?from=YYYY-MM-DD&to=YYYY-MM-DD   at most 366 days (default today → +30)
//   &by=stay (default: stays touching the window) | booked (booked in the window)
//   &scope=garden|botanica           only reservations on that side. Side is BY CHANNEL since 2026-12-21: Airbnb =
//                                    botanica, HotelTonight and every other channel = garden (lib/garden/botanica-rule)
//   &page=0,1,…                       2,000 rows a page; `more` says whether another page exists
// No guest name, email, phone, notes or raw payload: the columns read are an allowlist (lib/garden/v1-feed).
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { v1Gate, todayET } from '@/lib/api-v1'
import { cleanText } from '@/lib/api-v1-text'
import { gardenRange, shapeGardenRes, GARDEN_RES_COLS, GARDEN_PAGE } from '@/lib/garden/v1-feed'
import { gardenRoomIndex } from '@/lib/garden/v1-data'
export const dynamic = 'force-dynamic'
const SIDE_RULE = 'scope is by booking channel since 2026-12-21: Airbnb = botanica (never HotelTonight), every other channel = garden'

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'garden'); if (!g.ok) return g.res
  const q = req.nextUrl.searchParams
  const r = gardenRange({ from: q.get('from'), to: q.get('to') }, todayET())
  if ('error' in r) return g.refuse(NextResponse.json({ error: 'bad_range', message: r.error }, { status: 400 }))
  const by = q.get('by') === 'booked' ? 'booked' : 'stay'
  const scope = q.get('scope') === 'botanica' ? 'botanica' : q.get('scope') === 'garden' ? 'garden' : null
  const page = Math.max(0, Math.min(500, Math.floor(Number(q.get('page')) || 0)))
  let sel = supabaseAdmin().from('garden_reservations').select(GARDEN_RES_COLS)
  if (by === 'booked') {
    const end = new Date(Date.parse(r.to + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
    sel = sel.gte('booked_at', r.from).lt('booked_at', end)
  } else sel = sel.lte('check_in', r.to).gt('check_out', r.from)
  const [{ data, error }, idx] = await Promise.all([
    sel.order('check_in').order('id').range(page * GARDEN_PAGE, page * GARDEN_PAGE + GARDEN_PAGE), // one extra row says "more"
    gardenRoomIndex(),
  ])
  if (error) return g.refuse(NextResponse.json({ error: 'read_failed' }, { status: 500 }))
  const raw = (data || []) as any[]
  const more = raw.length > GARDEN_PAGE
  const clean = (x: string) => cleanText(x) || ''
  let rows = raw.slice(0, GARDEN_PAGE).map(x => shapeGardenRes(x, idx.rooms, idx.botanica, g.canMoney, clean))
  if (scope) rows = rows.filter(x => x.scope === scope)
  return g.send(rows, { from: r.from, to: r.to, by, scope: scope || 'all', side_rule: SIDE_RULE, page, more, count: rows.length, dollars: g.canMoney })
}
