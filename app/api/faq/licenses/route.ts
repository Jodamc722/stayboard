// BUILDING LICENSES (migration 203; lib/building-licenses). Signed-in VR logins with view on the FAQ (or listings) read;
// admins add, edit and retire.
//   GET ?building=          the active licenses (all buildings when blank), each with status and reminder date
//   POST { action: 'save', id?, ...fields } · { action: 'retire', id }      (admin)
import { NextRequest, NextResponse } from 'next/server'
import { requireAnyLevel, requireAdmin, isSuperadmin } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { cleanText } from '@/lib/api-v1-text'
import { licensesFor, saveLicense, retireLicense } from '@/lib/building-licenses'
import { cleanLicense } from '@/lib/building-licenses-rules'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const gate = await requireAnyLevel(['faq', 'listings'], 'view')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const building = String(req.nextUrl.searchParams.get('building') || '').slice(0, 120)
  const canEdit = isSuperadmin(gate.access.email) || gate.access.role === 'admin'
  return NextResponse.json({ ...(await licensesFor(building || undefined)), canEdit })
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin('admin')
  if (!gate.ok) return gate.res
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
  // Notes and results are free text shown to the team: scrub codes (as on the Ops board).
  const row = { ...c.row, notes: c.row.notes ? cleanText(c.row.notes) : null, last_inspection_result: c.row.last_inspection_result ? cleanText(c.row.last_inspection_result) : null }
  const r = await saveLicense(id, row, by)
  return NextResponse.json(r, { status: r.ok ? 200 : 500 })
}
