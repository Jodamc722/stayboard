// BUILDING RULES (migration 266; lib/building-rules). Signed-in VR logins read; Property FAQ editors add, change and retire.
//   GET                      every building's rules
//   GET ?home=<home name>    the rules of the building that home is in, and what we still have to ask it (the Onboarding page)
//   POST { action: 'save', id?, ...fields } · { action: 'retire', id }
import { NextRequest, NextResponse } from 'next/server'
import { requireAnyLevel, requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { cleanText } from '@/lib/api-v1-text'
import { rulesBuilding, rulesFor, saveRule, retireRule } from '@/lib/building-rules'
import { cleanRule, gaps } from '@/lib/building-rules-shape'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const gate = await requireAnyLevel(['faq', 'owner-onboarding'], 'view')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const home = req.nextUrl.searchParams.get('home')
  if (home != null) {
    const building = rulesBuilding(home.slice(0, 200))
    if (!building) return NextResponse.json({ ok: true, ready: true, building: null, rows: [], ask: gaps([]) })
    const r = await rulesFor(building)
    return NextResponse.json({ ...r, building, ask: r.ok ? gaps(r.rows) : [] })
  }
  return NextResponse.json({ ...(await rulesFor()), canEdit: atLeast(gate.access.levels['faq'], 'edit') })
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('faq', 'edit')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const b: any = await req.json().catch(() => ({}))
  const by = String(gate.access.email || ''), id = typeof b?.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : null
  if (b?.action === 'retire') {
    if (!id) return NextResponse.json({ ok: false, error: 'Which rule?' }, { status: 400 })
    const r = await retireRule(id, by)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  }
  if (b?.action !== 'save' || (b?.id && !id)) return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  const c = cleanRule(b)
  if (!c.ok) return NextResponse.json(c, { status: 400 })
  // Codes and passwords live in the vault, never here: whatever looks like one is taken out before it is stored.
  const row = { ...c.row, rule: cleanText(c.row.rule) || '', todo: cleanText(c.row.todo), source: cleanText(c.row.source) }
  const scrubbed = row.rule !== c.row.rule || row.todo !== c.row.todo || row.source !== c.row.source
  const r = await saveRule(id, row, by)
  return NextResponse.json({ ...r, scrubbed }, { status: r.ok ? 200 : 500 })
}
