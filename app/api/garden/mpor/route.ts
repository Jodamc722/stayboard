// GARDEN MPOR (lib/garden/mpor-data). GET ?from=&to=&span=1..60&scope=all|garden|botanica  → tile, 60-day trend, by-attendant table.
// Labor $ per room (wages): only for logins that may see money (canSeeMoney: the owner, or features.money).
// Behind the Reports view. The by-attendant table is a manager view: first names, no marks (lib/garden/mpor).
import { NextRequest, NextResponse } from 'next/server'
import { requireGarden } from '@/lib/garden/access'
import { gardenMpor } from '@/lib/garden/mpor-data'
import { canSeeMoney } from '@/lib/access'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const D = /^\d{4}-\d{2}-\d{2}$/

export async function GET(req: NextRequest) {
  const gate = await requireGarden('reports', 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const sc = sp.get('scope'), scope = sc === 'garden' || sc === 'botanica' ? sc : 'all'
  const from = D.test(sp.get('from') || '') ? sp.get('from')! : undefined, to = D.test(sp.get('to') || '') ? sp.get('to')! : undefined
  const span = Math.min(60, Math.max(1, Math.round(Number(sp.get('span')) || 0))) || undefined
  try { return NextResponse.json(await gardenMpor({ from, to, span, scope, money: canSeeMoney(gate.access) })) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
