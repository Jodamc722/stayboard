// THE COMPANY SOPs, READ BY EVE (lib/eve/sop-study.ts). Admins only: it adds to her library.
//   GET                         → { published, filed, read, waiting } (where the SOPs stand)
//   POST { op: 'import' }       → file every published SOP in her library (text and passages; no model call)
//   POST { op: 'study', limit } → read up to `limit` she has not read yet (one model call each). Call until left = 0.
// What an SOP says is filed UNCONFIRMED and put in front of the team on "Teach Eve" (Today). Nothing from one
// becomes a standing rule until a person says it is still how we work.
import { NextRequest, NextResponse } from 'next/server'
import { eveGate } from '../../agent/route'
import { isSuperadmin } from '@/lib/access'
import { importSops, studySops, sopStatus } from '@/lib/eve/sop-study'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function admin() {
  const gate = await eveGate()
  if (!gate.ok) return { ok: false as const, res: gate.res }
  if (!(isSuperadmin(gate.access.email) || gate.access.role === 'admin')) return { ok: false as const, res: NextResponse.json({ ok: false, error: 'Only an admin can add to what Eve reads.' }, { status: 403 }) }
  return { ok: true as const, email: String(gate.access.email || 'admin') }
}

export async function GET() {
  const a = await admin()
  if (!a.ok) return a.res
  return NextResponse.json({ ok: true, ...(await sopStatus()) })
}

export async function POST(req: NextRequest) {
  const a = await admin()
  if (!a.ok) return a.res
  const body = await req.json().catch(() => ({} as any))
  const op = String(body?.op || '')
  if (op === 'import') {
    const r = await importSops(a.email)
    return NextResponse.json({ ...r, status: await sopStatus() }, { status: r.ok ? 200 : 500 })
  }
  if (op === 'study') {
    const r = await studySops(a.email, Number(body?.limit) || 4)
    return NextResponse.json({ ...r, status: await sopStatus() }, { status: 200 })
  }
  return NextResponse.json({ ok: false, error: 'op must be import or study' }, { status: 400 })
}
