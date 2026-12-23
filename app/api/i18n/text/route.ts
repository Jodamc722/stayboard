// TYPED TEXT IN SPANISH (Jon, 2026-12-23). A team member reading Lighthouse in Spanish sends the lines the dictionary does
// not know; back comes the Spanish for each, or null to leave it as typed. Signed-in team only, off until `live_spanish`
// is switched on in app_settings. Display only: nothing typed is changed.
import { NextRequest, NextResponse } from 'next/server'
import { getAccess } from '@/lib/access'
import { typedSpanish, typedSpanishOn } from '@/lib/typed-spanish'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const a = await getAccess()
  if (!a.user || !a.allowed) return NextResponse.json({ on: false }, { status: 401 })
  if (!(await typedSpanishOn())) return NextResponse.json({ on: false })
  const body: any = await req.json().catch(() => null)
  const texts: string[] = Array.isArray(body?.texts) ? body.texts.filter((x: any) => typeof x === 'string' && x.length <= 1200).slice(0, 25) : []
  if (!texts.length || texts.length !== body.texts.length) return NextResponse.json({ error: 'Send 1 to 25 lines of up to 1,200 letters' }, { status: 400 })
  try { return NextResponse.json({ on: true, es: await typedSpanish(texts) }) } catch { return NextResponse.json({ on: true, es: texts.map(() => null) }) }
}
