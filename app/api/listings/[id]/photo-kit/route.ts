// GET /api/listings/<id>/photo-kit?order=3,1,2[&edit=0] — admins only. A 10-minute signed link to a zip of the listing's own photos in that
// order with a light exposure/warmth edit (edit=0 for the originals). Read-only on Guesty. Never mirrors photos.
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { buildPhotoKit } from '@/lib/photo-kit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const g = await requireAdmin('admin')
  if (!g.ok) return g.res
  const id = String(params.id || '')
  if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({ error: 'bad listing id' }, { status: 400 })
  const u = new URL(req.url)
  const order = (u.searchParams.get('order') || '').slice(0, 400)
  const r = await buildPhotoKit(id, order, u.searchParams.get('edit') !== '0')
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  // JSON with a 10-minute signed link: a zip of 30 photos is past Vercel's ~4.5 MB response cap.
  return NextResponse.json({ ok: true, url: r.url, name: r.name, count: r.count, skipped: r.skipped, bytes: r.bytes }, { headers: { 'Cache-Control': 'no-store' } })
}
