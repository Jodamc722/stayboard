// A PHOTO ON A LINE OF THE DBPR CHECKLIST (Jon, 2026-12-02: "have option to upload photos for each of
// those … the photos could be optional"). Stores the image and hands back its address; the page then
// attaches it to the line with POST /api/upkeep/dbpr { op: 'photo' }. Edit on the 'dbpr' key.
// The page shrinks a phone photo before sending it; this re-encodes whatever arrives to a JPEG no
// wider than 1600px, turned the right way up.
import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BUCKET = 'dbpr-photos'
const MAX_BYTES = 12 * 1024 * 1024
const safe = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x'

export async function POST(req: NextRequest) {
  const gate = await requireLevel('dbpr', 'edit')
  if (!gate.ok) return gate.res
  try {
    const form = await req.formData()
    const file = form.get('file') as File | null
    if (!file) return NextResponse.json({ ok: false, error: 'No photo.' }, { status: 400 })
    if (file.size > MAX_BYTES) return NextResponse.json({ ok: false, error: 'That photo is too large.' }, { status: 400 })
    const sb = supabaseAdmin()
    const { data: have } = await sb.storage.getBucket(BUCKET)
    if (!have) { const { error } = await sb.storage.createBucket(BUCKET, { public: true }); if (error && !/already exists/i.test(error.message || '')) throw new Error('storage: ' + error.message) }
    // rotate() honours the orientation a phone records; without it half the photos arrive sideways.
    const jpeg = await sharp(Buffer.from(await file.arrayBuffer())).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()
    const key = `${safe(String(form.get('place') || ''))}/${safe(String(form.get('item') || ''))}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
    const { error } = await sb.storage.from(BUCKET).upload(key, jpeg, { contentType: 'image/jpeg', upsert: false })
    if (error) return NextResponse.json({ ok: false, error: 'The photo did not upload: ' + error.message }, { status: 500 })
    return NextResponse.json({ ok: true, url: sb.storage.from(BUCKET).getPublicUrl(key).data.publicUrl })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
