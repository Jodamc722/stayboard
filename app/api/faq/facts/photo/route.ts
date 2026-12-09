// A photo for an in-app answer ("Questions for you" on /faq). Signed in; only for a question put to you.
// multipart: file, askId → { ok, path }. The path goes back with the answer (lib/fact-asks answerAsk).
import { NextRequest, NextResponse } from 'next/server'
import { requireAnyLevel, isSuperadmin } from '@/lib/access'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { savePhoto, myQuestions } from '@/lib/fact-asks'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const gate = await requireAnyLevel(['faq', 'listings'], 'view')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const fd = await req.formData().catch(() => null)
  const file = fd?.get('file')
  const askId = String(fd?.get('askId') || '')
  if (!file || typeof file === 'string' || !/^[0-9a-f-]{36}$/.test(askId)) return NextResponse.json({ ok: false, error: 'Pick a photo.' }, { status: 400 })
  const mine = await myQuestions({ email: gate.access.email || '', owner: isSuperadmin(gate.access.email), isCs: String(gate.access.accessRole || '').toLowerCase() === 'cs' })
  if (!mine.rows.some(r => r.id === askId)) return NextResponse.json({ ok: false, error: 'This question was sent to someone else.' }, { status: 403 })
  const r = await savePhoto({ askId }, Buffer.from(await (file as Blob).arrayBuffer()), (file as Blob).type)
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
