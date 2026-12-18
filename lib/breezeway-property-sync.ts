import 'server-only'
import { bzApi } from '@/lib/breezeway'
import { supabaseAdmin } from '@/lib/supabase-admin'

function asArray(d: any): any[] {
  if (Array.isArray(d)) return d
  if (Array.isArray(d?.results)) return d.results
  if (Array.isArray(d?.data)) return d.data
  return []
}

/** Pull every Breezeway home into breezeway_properties (Guesty id -> home_id map). Was manual-only until
 *  2026-12-12: new Guesty listings never showed up until someone ran /api/sync/breezeway?sync=properties. */
export async function syncBreezewayProperties(): Promise<{ ok: true; synced: number; withGuestyId: number } | { ok: false; error: string; status?: number }> {
  const all: any[] = []
  for (let page = 1; page <= 12; page++) {
    const r = await bzApi(`/property?limit=100&page=${page}`)
    if (!r.ok) return { ok: false, status: r.status, error: `Breezeway ${r.status}: ${r.text.slice(0, 200)}` }
    const arr = asArray(r.data)
    all.push(...arr)
    const total = r.data?.total_results ?? r.data?.total ?? null
    if (arr.length < 100) break
    if (total && all.length >= total) break
  }
  const rows = all.filter((p: any) => p?.id != null).map((p: any) => ({
    home_id: Number(p.id),
    reference_property_id: p?.reference_property_id != null ? String(p.reference_property_id) : null,
    name: p?.name || null,
    status: p?.status || null,
    updated_at: new Date().toISOString(),
  }))
  const { error } = await supabaseAdmin().from('breezeway_properties').upsert(rows, { onConflict: 'home_id' })
  if (error) return { ok: false, error: `breezeway_properties upsert: ${error.message}` }
  return { ok: true, synced: rows.length, withGuestyId: rows.filter(r => r.reference_property_id).length }
}
