// GET /api/mail/attachment?mailbox&messageId&part: one attachment, always as a download (never shown inline, so an
// HTML or SVG file can't run on our domain). GM desk inbox, step 1.
import { NextRequest, NextResponse } from 'next/server'
import { mailGate } from '@/lib/mail-gate'
import { readAttachment } from '@/lib/mail-inbox'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const gate = await mailGate(sp.get('mailbox'))
  if (!gate.ok) return gate.res
  const r = await readAttachment(gate.mailbox, String(sp.get('messageId') || ''), String(sp.get('part') || ''))
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 403 ? r.status : 502 })
  const ascii = r.filename.replace(/[^\x20-\x7e]/g, '_')
  return new NextResponse(new Uint8Array(r.bytes), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(r.filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    },
  })
}
