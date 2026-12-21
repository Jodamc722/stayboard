// ONE-PAGE DESK, INVENTORY TAB (Jon, 2026-12-17: "Inventory tab per market, read-only"). One card per supply hub in
// the market: last count, what is at or under its low mark (only where a low mark is set: no par, no red), fast
// movers never counted. No costs, no vendors, no writes: counting and pars stay on /inventory (admin).
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { loadSupplyConfig, hubShelf } from '@/lib/supplies'
import { hubInMarket, hubCard, type DeskMarket } from '@/lib/one-page-upkeep-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function GET(req: Request) {
  const gate = await requireLevel('plan', 'view')
  if (!gate.ok) return gate.res
  const q = new URL(req.url).searchParams.get('market') || 'All'
  if (!['All', 'Miami', 'Broward', 'North'].includes(q)) return NextResponse.json({ ok: true, hubs: [] })
  try {
    const cfg = await loadSupplyConfig()
    const hubs = cfg.hubs.filter(h => h.active && hubInMarket(h.market, q as DeskMarket)).sort((a, b) => a.sort - b.sort)
    const cards = await Promise.all(hubs.map(async h => {
      const s = await hubShelf(h.id, cfg)
      return hubCard(h, s.lines.map(l => ({ name: l.item.name, counted: l.counted, countedAt: l.countedAt, lowAt: l.lowAt, par: l.par, expected: l.expected, fast: !!l.item.fast_mover })))
    }))
    return NextResponse.json({ ok: true, hubs: cards })
  } catch (e: any) {
    console.error('one-page inventory', e)
    return NextResponse.json({ ok: false, error: 'Could not load inventory.' }, { status: 500 })
  }
}
