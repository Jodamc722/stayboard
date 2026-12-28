// Server read of Eric's kpi-scorecard (rev_feed_row 'doc:kpi-scorecard'), cached 5 minutes per instance. Rules:
// lib/drr-kpi-rules. Never throws: a missing or unreadable feed is { ok: false } and callers use the Lighthouse estimate.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { drrUnitMinutes, drrList } from '@/lib/drr-kpi-rules'

export type DrrDoc = { ok: boolean; unitMin: Map<string, number>; /** Every unit as the feed has it (normal and budget minutes, cleans). */ units: any[]; housekeepers: unknown; meta: unknown; from: string | null; to: string | null; syncedAt: string | null }
let cache: { at: number; doc: DrrDoc } | null = null
const EMPTY: DrrDoc = { ok: false, unitMin: new Map(), units: [], housekeepers: [], meta: null, from: null, to: null, syncedAt: null }

export async function getDrrKpi(): Promise<DrrDoc> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.doc
  try {
    const { data } = await supabaseAdmin().from('rev_feed_row').select('row, synced_at').eq('feed', 'doc:kpi-scorecard').eq('month', '').eq('row_key', 'doc').limit(1)
    const row = (data?.[0] as any)?.row
    if (!row || typeof row !== 'object') return EMPTY
    const unitMin = drrUnitMinutes(row.units)
    const doc: DrrDoc = { ok: unitMin.size > 0, unitMin, units: drrList(row.units), housekeepers: row.housekeepers, meta: row.meta ?? null, from: row.from ? String(row.from).slice(0, 10) : null, to: row.to ? String(row.to).slice(0, 10) : null, syncedAt: (data?.[0] as any)?.synced_at || null }
    cache = { at: Date.now(), doc }
    return doc
  } catch { return EMPTY }
}
