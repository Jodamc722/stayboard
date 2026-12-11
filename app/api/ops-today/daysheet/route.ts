// Day sheets for the logged-in app. All the work happens in lib/daysheet so the share link
// serves byte-identical data.
import { NextRequest, NextResponse } from 'next/server'
import { buildDaySheet } from '@/lib/daysheet'
import { requireVrUser } from '@/lib/vr-gate'
import { doorCodePolicy } from '@/lib/access'
import { codesFor } from '@/lib/door-code-strip'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  try {
    const sp = req.nextUrl.searchParams
    // DOOR CODES (Security audit 2026-12-11): only a 'direct' door-code login gets them.
    return NextResponse.json(codesFor(await buildDaySheet(sp.get('date') || '', sp.get('market') || ''), doorCodePolicy(gate.access)))
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
