// OPS DESK ROUND 2 · Field brief "Owners" (owner-only preview /ops). GET ?market=All|Miami|Broward|North|PalmBeach&date=
// → { ok, owners: [{ listingId, unit, checkIn, nights, kind, inHouse }], blocksRead }: owner STAYS (Guesty source 'owner') AND
// owner BLOCKS on the Guesty calendar (piece 2, ops desk audit 12-22: an owner who blocks the dates never shows as a booking),
// that begin in the 7 days from the day OR are already under way on it (inHouse), in the market's live listings. In house
// first, then soonest. Same loader as the calendar (lib/multical-data loadMultiCal). No names, contacts, labels or notes: the
// unit and the dates only. blocksRead false = Guesty's calendar didn't answer, so blocks may be missing (said on the card).
// Read-only; the rail's "Add both" stages the prep tasks through /api/ops-v3/add (task guard, Push sends).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { liveListings, loadMultiCal } from '@/lib/multical-data'
import { ownerRows } from '@/lib/ops-today-rules'
import { deskUnit } from '@/lib/segments'

export const dynamic = 'force-dynamic'
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const add = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['Broward', 'North'], PalmBeach: ['North'] }

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  if (!isSuperadmin(str(g.access.email))) return NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  const market = str(sp.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const day = /^\d{4}-\d{2}-\d{2}$/.test(str(sp.get('date'))) ? str(sp.get('date')) : todayET()
  try {
    const units = new Map((await liveListings()).filter(u => !SCOPE[market] || SCOPE[market]!.includes(u.market)).map(u => [u.listingId, u]))
    const ids = Array.from(units.keys())
    // A week ahead plus up to two weeks back, so a stay or block that began before the day still shows as in house.
    const cal = ids.length ? await loadMultiCal({ start: add(day, -14), days: 22, listingIds: ids, maxDays: 22 }) : { stays: [], blocks: [], unsure: [] as string[] }
    const blocksRead = !cal.unsure.some(u => /blocks could not be read/i.test(u))
    const owners = ownerRows(cal.stays, cal.blocks, day, add(day, 7)).filter(r => units.has(r.listingId)).map(r => {
      const u = units.get(r.listingId)!
      return { listingId: r.listingId, unit: deskUnit(u.unit, u.building), checkIn: r.from, nights: r.nights || null, kind: r.kind, inHouse: r.inHouse }
    })
    return NextResponse.json({ ok: true, day, owners, blocksRead })
  } catch (e) {
    console.error('ops-v3 owners', e)
    return NextResponse.json({ ok: false, error: 'Could not read owner stays.' }, { status: 500 })
  }
}
