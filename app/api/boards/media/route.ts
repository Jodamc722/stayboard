// BOARD PHOTOS AND VIDEOS (lib/boards-media). Only on a card of a board the caller sees.
//   GET  ?board=&card=&path=                      → a 302 to a 5-minute signed link (works as <img src>, <video src>, poster)
//   POST { action: 'sign', board, card, kind: image|video, ext, size } → { path, signedUrl, thumbPath?, thumbUrl? }; the browser PUTs the file
//   POST { action: 'add', board, card, item }     → the uploaded file joins the card; { media }
//   POST { action: 'remove', board, card, id }    → off the card and out of storage; { media }
import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/access'
import { boardFor, BoardsNotReady, MIGRATION_HINT } from '@/lib/boards'
import { signMediaUpload, addMedia, removeMedia, mediaLink } from '@/lib/boards-media'

export const dynamic = 'force-dynamic'
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (e: any) => {
  if (e instanceof BoardsNotReady) return NextResponse.json({ ok: false, needsMigration: true, error: MIGRATION_HINT }, { status: 503, headers: NO_STORE })
  console.error('boards media:', str(e?.message || e).slice(0, 300))
  return NextResponse.json({ ok: false, error: 'Something went wrong. Try again.' }, { status: 500, headers: NO_STORE })
}

export async function GET(req: NextRequest) {
  const g = await requireUser(); if (!g.ok) return g.res
  const me = str(g.access.email).toLowerCase()
  const q = req.nextUrl.searchParams
  try {
    const b = await boardFor(str(q.get('board')), me)
    if (!b) return NextResponse.json({ ok: false, error: 'No such board.' }, { status: 404, headers: NO_STORE })
    const url = await mediaLink(b, str(q.get('card')), str(q.get('path')))
    if (!url) return NextResponse.json({ ok: false, error: 'Not found.' }, { status: 404, headers: NO_STORE })
    return NextResponse.redirect(url, { headers: NO_STORE })
  } catch (e) { return fail(e) }
}

export async function POST(req: NextRequest) {
  const g = await requireUser(); if (!g.ok) return g.res
  const me = str(g.access.email).toLowerCase()
  const body = await req.json().catch(() => ({} as any))
  const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400, headers: NO_STORE })
  try {
    const b = await boardFor(str(body.board), me)
    if (!b) return NextResponse.json({ ok: false, error: 'No such board.' }, { status: 404, headers: NO_STORE })
    const action = str(body.action)
    if (action === 'sign') { const r = await signMediaUpload(b, str(body.card), body); return r.ok ? NextResponse.json(r, { headers: NO_STORE }) : bad(r.error) }
    if (action === 'add') { const r = await addMedia(b, str(body.card), body.item, me); return 'error' in r ? bad(r.error) : NextResponse.json(r, { headers: NO_STORE }) }
    if (action === 'remove') { const r = await removeMedia(b, str(body.card), str(body.id)); return 'error' in r ? bad(r.error) : NextResponse.json(r, { headers: NO_STORE }) }
    return bad('Bad action.')
  } catch (e) { return fail(e) }
}
