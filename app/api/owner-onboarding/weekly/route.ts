// THE WEEKLY OWNER UPDATE TO ACCOUNTING, FOR THE DESK (Jon, 2026-12-16; lib/owner-weekly-accounting).
//   GET               the settings (on/off, To, Cc, last sent)
//   GET ?preview=1    the exact email this week would send, as HTML (nothing is sent)
//   POST { on, to, cc }  save the settings (full access)
// Preview shows last-four digits like the email itself, so it needs full access, as downloading the forms does.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { siteOrigin } from '@/lib/site-origin'
import { readWeekly, saveWeekly, weeklyNow } from '@/lib/owner-weekly-accounting-run'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const preview = req.nextUrl.searchParams.get('preview') === '1'
  const g = await requireLevel('owner-onboarding', preview ? 'full' : 'view'); if (!g.ok) return g.res
  if (preview) {
    const { email } = await weeklyNow({ origin: siteOrigin(req.nextUrl.origin) })
    return new NextResponse(email.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
  }
  return NextResponse.json({ ok: true, settings: await readWeekly() })
}
export async function POST(req: NextRequest) {
  const g = await requireLevel('owner-onboarding', 'full'); if (!g.ok) return g.res
  return NextResponse.json({ ok: true, settings: await saveWeekly(await req.json().catch(() => ({})), g.access.email || null) })
}
