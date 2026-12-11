// OWNER CONTACTS (Jon, 2026-12-11): every Guesty owner with what onboarding knows (lib/owner-contacts).
// Gated on its own key, owners_contacts: admins, and the people Jon names per person on /users. requireLevel
// logs every read to the activity log (who, when, allowed or not).
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { loadOwnerBoard } from '@/lib/owner-contacts-data'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const gate = await requireLevel('owners_contacts', 'view')
  if (!gate.ok) return gate.res
  try {
    const board = await loadOwnerBoard()
    const canEdit = atLeast(gate.access.levels.owners_contacts, 'edit')
    return NextResponse.json({ ok: true, canEdit, ...board }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
