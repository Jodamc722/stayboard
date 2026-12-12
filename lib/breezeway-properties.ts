// THE BREEZEWAY PROPERTY MIRROR (breezeway_properties). Used to refresh only lazily, inside the add-task picker
// (GET /api/breezeway/units) when older than 12 hours, and to return silently when Breezeway failed — so it sat
// stale from Nov 19 and new homes were missing (Dana/Hank 12-11). Now the breezeway-tasks cron also refreshes it
// every 6 hours with a receipt ('breezeway-properties'), and a failed page THROWS so the receipt says so.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { bzApi } from './breezeway'

const asArray = (d: any): any[] => Array.isArray(d?.results) ? d.results : Array.isArray(d) ? d : Array.isArray(d?.data) ? d.data : []

export async function refreshBreezewayProperties(): Promise<{ count: number; pages: number }> {
  const db = supabaseAdmin()
  const all: any[] = []
  let pages = 0
  for (let page = 1; page <= 20; page++) {
    const r = await bzApi(`/property?limit=100&page=${page}`)
    if (!r.ok) throw new Error(`Breezeway /property page ${page} failed (${(r as any).status ?? 'error'})`)
    pages = page
    const arr = asArray(r.data)
    all.push(...arr)
    const total = r.data?.total_results ?? r.data?.total ?? null
    if (arr.length < 100 || (total && all.length >= total)) break
  }
  const rows = all.filter(p => p?.id != null).map(p => ({
    home_id: Number(p.id), reference_property_id: p?.reference_property_id != null ? String(p.reference_property_id) : null,
    name: p?.name || null, status: p?.status || null, updated_at: new Date().toISOString(),
  }))
  if (rows.length) {
    const { error } = await db.from('breezeway_properties').upsert(rows, { onConflict: 'home_id' })
    if (error) throw new Error('breezeway_properties upsert: ' + error.message)
  }
  return { count: rows.length, pages }
}
