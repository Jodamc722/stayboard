// THE LICENSES PAGE (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in Lighthouse that's
// easily accessible."). lib/building-licenses licensesBoard; rules in lib/building-licenses-rules.
//   GET                                          every active license, badge, units vs listings, due items (view on 'licenses')
//   POST { action: 'save', id?, ...fields }      add or change a license (edit on 'licenses')
//   POST { action: 'retire', id }                take a license off the list (edit on 'licenses')
// The 'licenses' key follows Properties (buildings) until a role sets it (lib/features LEVEL_FALLBACK).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { cleanText } from '@/lib/api-v1-text'
import { licensesBoard, saveLicense, retireLicense } from '@/lib/building-licenses'
import { cleanLicense } from '@/lib/building-licenses-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const gate = await requireLevel('licenses', 'view')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const board = await licensesBoard()
  return NextResponse.json({ ...board, canEdit: atLeast(gate.access.levels.licenses, 'edit') })
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('licenses', 'edit')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const b = await req.json().catch(() => ({}))
  const by = String(gate.access.email || '')
  const id = typeof b?.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : null
  if (b?.action === 'retire') {
    if (!id) return NextResponse.json({ ok: false, error: 'Which license?' }, { status: 400 })
    return NextResponse.json(await retireLicense(id, by))
  }
  if (b?.action !== 'save') return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  const c = cleanLicense(b)
  if (!c.ok) return NextResponse.json(c, { status: 400 })
  // Free text shown to the team (and in reminders): scrub codes, as on the Property FAQ licenses route.
  const scrub = (v: string | null | undefined) => v ? cleanText(v) : v
  const row = { ...c.row, notes: scrub(c.row.notes) ?? null, last_inspection_result: scrub(c.row.last_inspection_result) ?? null,
    ...(c.row.open_violations !== undefined ? { open_violations: scrub(c.row.open_violations) ?? null } : {}) }
  const r = await saveLicense(id, row as any, by)
  return NextResponse.json(r, { status: r.ok ? 200 : 500 })
}
