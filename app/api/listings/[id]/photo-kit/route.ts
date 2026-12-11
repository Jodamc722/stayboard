// GET /api/listings/<id>/photo-kit?order=3,1,2[&edit=0] — admins only. A zip of the listing's own photos in that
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
  return new NextResponse(Buffer.from(r.zip), { headers: {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${r.name}"`,
    'Cache-Control': 'no-store',
    'X-Photo-Count': String(r.count), 'X-Photo-Skipped': String(r.skipped),
  } })
}
