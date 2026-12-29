// GET /api/mail/threads?mailbox&folder&q&page: one page of a folder, read live from Gmail (GM desk inbox, step 1).
import { NextRequest, NextResponse } from 'next/server'
import { mailGate } from '@/lib/mail-gate'
import { listThreads } from '@/lib/mail-inbox'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const gate = await mailGate(sp.get('mailbox'))
  if (!gate.ok) return gate.res
  const r = await listThreads(gate.mailbox, String(sp.get('folder') || 'inbox'), String(sp.get('q') || ''), sp.get('page'))
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status === 401 || r.status === 403 ? 409 : 502 })
  return NextResponse.json({ ok: true, mailbox: gate.mailbox, items: r.items, next: r.next, estimate: r.estimate, older: r.older || 0 }, { headers: { 'Cache-Control': 'no-store' } })
}
