// THE BREEZEWAY FORM (/facts/<code>; lib/fact-asks). Public: the 24-hex code in the task is the capability,
// stored only as its SHA-256. It shows one unit's open questions, never any code, password or other unit.
//   GET  ?code=                    the unit name and its questions
//   POST ?code=  JSON { name, answers: { key: text }, photos: { key: [path] } }   submit once; fills the FAQ, completes the task
//   POST ?code=&photo=1  multipart file                                         one photo → { path }
import { NextRequest, NextResponse } from 'next/server'
import { formByCode, submitForm, formPhoto } from '@/lib/fact-asks'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'no-store, max-age=0' }

export async function GET(req: NextRequest) {
  const r = await formByCode(String(req.nextUrl.searchParams.get('code') || ''))
  return NextResponse.json(r, { status: r.status, headers: noStore })
}

export async function POST(req: NextRequest) {
  const code = String(req.nextUrl.searchParams.get('code') || '')
  if (req.nextUrl.searchParams.get('photo') === '1') {
    const fd = await req.formData().catch(() => null)
    const file = fd?.get('file')
    if (!file || typeof file === 'string') return NextResponse.json({ ok: false, error: 'Pick a photo.' }, { status: 400 })
    const r = await formPhoto(code, Buffer.from(await (file as Blob).arrayBuffer()), (file as Blob).type)
    return NextResponse.json(r, { status: r.ok ? 200 : 400, headers: noStore })
  }
  const b = await req.json().catch(() => ({} as any))
  const answers: Record<string, string> = {}, photos: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(b?.answers || {}).slice(0, 20)) answers[String(k)] = String(v ?? '').slice(0, 2000)
  for (const [k, v] of Object.entries(b?.photos || {}).slice(0, 20)) photos[String(k)] = Array.isArray(v) ? v.map(String).slice(0, 8) : []
  const r = await submitForm(code, { name: String(b?.name || ''), answers, photos })
  return NextResponse.json(r, { status: r.status, headers: noStore })
}
