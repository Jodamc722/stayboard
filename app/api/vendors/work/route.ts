// VENDOR WORK on the Vendors page (lib/vendor-work; Jon, 2026-12-02).
// GET  → the names printed on owner statement receipts that match nobody on the list, and where the
//        reading stands (how many read, how many left, what the rest costs).
// POST { op }:
//   log      { vendor_key, done_on, property, what, amount, invoice_no, invoice_url }  a piece of work, by hand
//   remove   { id }                    take one line off a vendor's history
//   add      { name }                  a name on receipts becomes a vendor, with its work
//   give     { name, vendor_key }      the name is a vendor already on the list
//   dismiss  { name }                  not a vendor: stop showing it
//   reading  { on }                    start or stop reading the owner statements (full)
// Gated like the page: everyone may read; a change needs the Vendors edit level, the switch needs full.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { logWork, removeWork, seenOnReceipts, addSeenVendor, giveSeenTo, dismissSeen, readStatus, setReading } from '@/lib/vendor-work'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const gate = await requireLevel('vendors', 'view')
  if (!gate.ok) return gate.res
  const [seen, reading] = await Promise.all([seenOnReceipts(), readStatus()])
  return NextResponse.json({ ok: true, seen, reading })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const op = String(body?.op || '')
  const gate = await requireLevel('vendors', op === 'reading' ? 'full' : 'edit')
  if (!gate.ok) return gate.res
  const by = String(gate.access.email || 'vendors')
  const name = String(body?.name || '')
  if (op === 'log') { const r = await logWork(body, by); return NextResponse.json(r, { status: r.ok ? 200 : 400 }) }
  if (op === 'remove') { const r = await removeWork(String(body?.id || ''), by); return NextResponse.json(r, { status: r.ok ? 200 : 400 }) }
  if (op === 'add') { const r = await addSeenVendor(name, by); return NextResponse.json(r, { status: r.ok ? 200 : 400 }) }
  if (op === 'give') return NextResponse.json(await giveSeenTo(name, String(body?.vendor_key || '')))
  if (op === 'dismiss') return NextResponse.json(await dismissSeen(name, by))
  if (op === 'reading') { await setReading(body?.on === true, by); return NextResponse.json({ ok: true, reading: await readStatus() }) }
  return NextResponse.json({ ok: false, error: 'unknown op' }, { status: 400 })
}
