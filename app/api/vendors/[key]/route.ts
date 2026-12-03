// One vendor, everything about them, for the hover card (lib/project-vendors.ts vendorSummary).
import { NextRequest, NextResponse } from 'next/server'
import { requireVrUser } from '@/lib/vr-gate'
import { vendorSummary } from '@/lib/project-vendors'
import { workFor } from '@/lib/vendor-work'
import { todayISO } from '@/lib/projects-shared'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: { key: string } }) {
  const g = await requireVrUser()
  if (!g.ok) return g.res
  const key = String(params.key || '')
  // The history (lib/vendor-work): every piece of work on record for them, with the property and the invoice.
  const [s, work] = await Promise.all([vendorSummary(key, todayISO()), workFor(key)])
  if (!s) return NextResponse.json({ error: 'not found' }, { status: 404 })
  return NextResponse.json({ ok: true, ...s, work })
}
