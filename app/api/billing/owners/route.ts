// PULL OWNERS NOW (Jon, 2026-12-09: "Bethany fixed and updated this so it should be updated, not showing it
// flagged"). Owners come from Guesty twice a day (/api/sync/owner-statements, 5:44 and 17:44 UTC). After
// someone fixes an owner in Guesty, this reads them again at once so "No owner" clears without waiting.
// Reads Guesty, writes only our guesty_owners mirror. Billing edit rights.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { syncOwners } from '@/lib/guesty-owner-sync'
import { supabaseAdmin } from '@/lib/supabase-admin'

const COOLDOWN_MS = 60_000   // one pull a minute, whoever presses it (Security, 2026-12-09)

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST() {
  const gate = await requireLevel('billing', 'edit')
  if (!gate.ok) return gate.res
  const { data } = await supabaseAdmin().from('guesty_owners').select('synced_at').order('synced_at', { ascending: false }).limit(1)
  const last = Date.parse(String((data || [])[0]?.synced_at || ''))
  if (Number.isFinite(last) && Date.now() - last < COOLDOWN_MS) {
    return NextResponse.json({ ok: true, owners: 0, cooldown: true, wait: Math.ceil((COOLDOWN_MS - (Date.now() - last)) / 1000) })
  }
  try { return NextResponse.json({ ok: true, owners: await syncOwners() }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 502 }) }
}
