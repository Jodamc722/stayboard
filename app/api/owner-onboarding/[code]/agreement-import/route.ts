// ATTACH THE SIGNED AGREEMENT FROM DRIVE OR GMAIL (Jon 12-11). Owner only: it searches and reads the owner's own
// mailbox and Drive through the Google read grant (lib/agreement-import).
//   GET  ?q=<words>                                         → candidate files (names, dates, sizes; never contents)
//   POST { source:'drive', fileId }                         → fetch, check it is a PDF, store it, record it on the onboarding
//   POST { source:'gmail', messageId, attachmentId }        → same, from a Gmail attachment
// Sends no email (the new-owner note is NOT triggered) and writes nothing to Google. Each attach leaves an audit row
// (user_activity, feature "owner-onboarding:agreement-import").
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { logAdmin } from '@/lib/activity'
import { readRecord, saveRecord } from '@/lib/owner-onboard-server'
import { uploadAgreementBytes } from '@/lib/owner-onboard-files'
import { findCandidates, fetchAgreement } from '@/lib/agreement-import'
import { driveIdOf, gmailIdOf, defaultQuery } from '@/lib/agreement-import-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  const r = await readRecord(params.code)
  if (!r) return NextResponse.json({ ok: false, error: 'No such onboarding link.' }, { status: 404 })
  const q = (req.nextUrl.searchParams.get('q') || defaultQuery(r.attach)).slice(0, 80)
  const found = await findCandidates(q)
  return NextResponse.json({ ...found, q })
}

export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  const r = await readRecord(params.code)
  if (!r) return NextResponse.json({ ok: false, error: 'No such onboarding link.' }, { status: 404 })
  const b = await req.json().catch(() => ({} as any))
  let src: { source: 'drive'; fileId: string } | { source: 'gmail'; messageId: string; attachmentId: string } | null = null
  if (b?.source === 'drive') { const id = driveIdOf(String(b.fileId || '')); if (id) src = { source: 'drive', fileId: id } }
  else if (b?.source === 'gmail') { const id = gmailIdOf(String(b.messageId || '')); const att = String(b.attachmentId || ''); if (id && /^[\w-]{10,}$/.test(att)) src = { source: 'gmail', messageId: id, attachmentId: att } }
  if (!src) return NextResponse.json({ ok: false, error: 'Give a Drive link or file id, or a Gmail message and attachment.' }, { status: 400 })
  try {
    const f = await fetchAgreement(src)
    if (!f.ok) return NextResponse.json({ ok: false, error: f.error }, { status: 422 })
    const path = await uploadAgreementBytes(r.code, f.name, f.bytes)
    const previous = r.agreement?.name || null
    const by = String(g.access.email || '')
    r.agreement = { path, name: f.name.slice(0, 160), size: f.bytes.length, at: new Date().toISOString(), by }
    const w = await saveRecord(r, by || null)
    if (!w.ok) return NextResponse.json(w, { status: 500 })
    await logAdmin({ email: by, area: 'owner-onboarding', action: 'agreement-import', target: r.code, req,
      detail: { source: src.source, file: src.source === 'drive' ? src.fileId : src.messageId, name: f.name, size: f.bytes.length, replaced: previous } })
    return NextResponse.json({ ok: true, agreement: r.agreement })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
