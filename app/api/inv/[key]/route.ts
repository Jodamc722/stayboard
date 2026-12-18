// THE CREW LINK TO A WALKTHROUGH COUNT SHEET (Vic 12-18): /inv/<walk key>. The key alone opens the sheet, so a link
// sent to staff (Slack DMs, the desk's Send) never carries the owner's onboarding code. Same sheet and saves as
// /api/join/<code>/walk (lib/owner-walk-api).
//   GET              → the sheet
//   PATCH { counts?, note?, by?, done? } → saves as they go
import { NextRequest, NextResponse } from 'next/server'
import { readRecordByWalkKey } from '@/lib/owner-onboard-server'
import { NO_STORE, limited, NOPE, walkSheet, walkSave } from '@/lib/owner-walk-api'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: { key: string } }) {
  if (limited('inv:' + (req.ip || 'x'), 120)) return NextResponse.json({ ok: false, error: 'Too many requests. Wait a moment.' }, { status: 429, headers: NO_STORE })
  const r = await readRecordByWalkKey(String(params.key || ''))
  if (!r || r.archived || !r.walk) return NOPE()
  return NextResponse.json(await walkSheet(r), { headers: NO_STORE })
}
export async function PATCH(req: NextRequest, { params }: { params: { key: string } }) {
  if (limited('inv:' + (req.ip || 'x'), 120)) return NextResponse.json({ ok: false, error: 'Too many saves. Wait a moment.' }, { status: 429, headers: NO_STORE })
  const r = await readRecordByWalkKey(String(params.key || ''))
  const b = await req.json().catch(() => ({} as any))
  if (!r || r.archived || !r.walk) return NOPE()
  return walkSave(r, b)
}
