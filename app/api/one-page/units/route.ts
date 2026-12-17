// ONE-PAGE DESK BULK BAR: the market's units, with who holds today's open tasks there (the "By people" filter),
// and the bulk presets. Read-only, plan:view.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { liveListings, ymdET } from '@/lib/multical-data'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSetting } from '@/lib/app-settings'
import { BULK_PRESETS_KEY, readBulkPresets } from '@/lib/one-page-rules'

export const dynamic = 'force-dynamic'
const MARKETS = ['All', 'Miami', 'Broward', 'North']

export async function GET(req: Request) {
  const gate = await requireLevel('plan', 'view')
  if (!gate.ok) return gate.res
  const m = new URL(req.url).searchParams.get('market') || 'All'
  if (!MARKETS.includes(m)) return NextResponse.json({ ok: true, units: [], presets: readBulkPresets(null) })
  try {
    const all = await liveListings()
    const units = all.filter(u => m === 'All' || u.market === m)
    const ids = units.map(u => u.listingId)
    const who: Record<string, string[]> = {}
    if (ids.length) {
      const { data } = await supabaseAdmin().from('breezeway_tasks_sync').select('reference_property_id,assignees,finished_at')
        .in('reference_property_id', ids).eq('scheduled_date', ymdET(new Date())).is('finished_at', null).limit(2000)
      for (const t of (data || []) as any[]) {
        const k = String(t.reference_property_id), names = Array.isArray(t.assignees) ? t.assignees.map((x: any) => String(x?.name || x)) : []
        who[k] = Array.from(new Set((who[k] || []).concat(names.filter(Boolean))))
      }
    }
    const presets = readBulkPresets(await getSetting<unknown>(BULK_PRESETS_KEY, null).catch(() => null))
    return NextResponse.json({ ok: true, presets, units: units.map(u => ({ id: u.listingId, unit: u.unit, building: u.building, people: who[u.listingId] || [] })).sort((a, b) => a.building.localeCompare(b.building) || a.unit.localeCompare(b.unit, undefined, { numeric: true })) })
  } catch (e: any) {
    console.error('one-page units', e)
    return NextResponse.json({ ok: false, error: 'Could not load units.' }, { status: 500 })
  }
}
