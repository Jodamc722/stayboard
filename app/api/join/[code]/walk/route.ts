// THE WALKTHROUGH COUNT SHEET (lib/owner-onboard `walk`), for whoever walks the unit. No login: the long random key in
// the emailed link is the pass, checked on every call. It shows only what a person standing in the unit needs: the
// place, the items and how many the home should have. Nothing about the owner beyond what they said is there.
// Crew links use /api/inv/<key> instead (no owner code in the URL); both share lib/owner-walk-api.
//   GET   ?k=            → the sheet
//   PATCH { k, counts?, note?, by?, done? } → saves as they go; done finishes it and tells the team
import { NextRequest, NextResponse } from 'next/server'
import { readRecord } from '@/lib/owner-onboard-server'
import { NO_STORE, limited, keyOk, NOPE, walkSheet, walkSave } from '@/lib/owner-walk-api'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  if (limited(params.code)) return NextResponse.json({ ok: false, error: 'Too many requests. Wait a moment.' }, { status: 429, headers: NO_STORE })
  const r = await readRecord(params.code)
  if (!r || r.archived || !keyOk(r.walk?.key, String(req.nextUrl.searchParams.get('k') || ''))) return NOPE()
  return NextResponse.json(await walkSheet(r), { headers: NO_STORE })
}
export async function PATCH(req: NextRequest, { params }: { params: { code: string } }) {
  if (limited(params.code)) return NextResponse.json({ ok: false, error: 'Too many saves. Wait a moment.' }, { status: 429, headers: NO_STORE })
  const r = await readRecord(params.code)
  const b = await req.json().catch(() => ({} as any))
  if (!r || r.archived || !r.walk || !keyOk(r.walk.key, String(b?.k || ''))) return NOPE()
  return walkSave(r, b)
}
