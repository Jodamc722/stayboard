// BUILDING RULES (migration 266; lib/building-rules). Signed-in VR logins read; Property FAQ editors add, change and retire.
//   GET                      every building's rules, and how to email each building
//   POST { action: 'save', id?, ...fields } · { action: 'retire', id } · { action: 'profile', building, city, email_to, ... }
// A home's steps on the Onboarding page: /api/owner-onboarding/building-steps.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { cleanText } from '@/lib/api-v1-text'
import { profiles, rulesFor, saveProfile, saveRule, retireRule } from '@/lib/building-rules'
import { cleanRule } from '@/lib/building-rules-shape'
import { cleanProfile } from '@/lib/building-steps'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await requireLevel('faq', 'view')
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const r = await rulesFor()
  if (!r.ok) return NextResponse.json(r)
  try { return NextResponse.json({ ...r, profiles: await profiles(), canEdit: atLeast(gate.access.levels['faq'], 'edit') }) }
  catch (e: any) { return NextResponse.json({ ...r, ok: false, error: String(e?.message || e) }) }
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
  if (b?.action === 'profile') {
    const c = cleanProfile(b)
    if (!c.ok) return NextResponse.json(c, { status: 400 })
    const r = await saveProfile({ ...c.row, greeting: cleanText(c.row.greeting), subject: cleanText(c.row.subject) }, by)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  }
  if (b?.action !== 'save' || (b?.id && !id)) return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  const c = cleanRule(b)
  if (!c.ok) return NextResponse.json(c, { status: 400 })
  // Codes and passwords live in the vault, never here: whatever looks like one is taken out before it is stored.
  const row = { ...c.row, rule: cleanText(c.row.rule) || '', todo: cleanText(c.row.todo), source: cleanText(c.row.source), send_to: cleanText(c.row.send_to), attach: cleanText(c.row.attach) }
  const scrubbed = row.rule !== c.row.rule || row.todo !== c.row.todo || row.source !== c.row.source || row.send_to !== c.row.send_to || row.attach !== c.row.attach
  const r = await saveRule(id, row, by)
  return NextResponse.json({ ...r, scrubbed }, { status: r.ok ? 200 : 500 })
}
