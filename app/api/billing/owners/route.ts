// PULL OWNERS NOW (Jon, 2026-12-09: "Bethany fixed and updated this so it should be updated, not showing it
// flagged"). Owners come from Guesty twice a day (/api/sync/owner-statements, 5:44 and 17:44 UTC). After
// someone fixes an owner in Guesty, this reads them again at once so "No owner" clears without waiting.
// Reads Guesty, writes only our guesty_owners mirror. Billing edit rights.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { syncOwners } from '@/lib/guesty-owner-sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST() {
  const gate = await requireLevel('billing', 'edit')
  if (!gate.ok) return gate.res
  try { return NextResponse.json({ ok: true, owners: await syncOwners() }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 502 }) }
}
