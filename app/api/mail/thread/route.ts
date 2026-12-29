// GET /api/mail/thread?mailbox&id: a whole thread for the reading pane (GM desk inbox, step 1). Read only: opening it
// here does not mark it read in Gmail.
import { NextRequest, NextResponse } from 'next/server'
import { mailGate } from '@/lib/mail-gate'
import { readThread } from '@/lib/mail-inbox'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const gate = await mailGate(sp.get('mailbox'))
  if (!gate.ok) return gate.res
  const r = await readThread(gate.mailbox, String(sp.get('id') || ''))
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status === 400 ? 400 : r.status === 404 ? 404 : r.status === 401 || r.status === 403 ? 409 : 502 })
  return NextResponse.json(r, { headers: { 'Cache-Control': 'no-store' } })
}
