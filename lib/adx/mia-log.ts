// AD STUDIO — writes one adx_reviews row (migration 210). Never blocks the studio: before the table exists, or when the
// write fails, the review still comes back.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'

export async function logMia(row: { kind: 'look' | 'chat'; piece_id?: string; piece_key?: string; by_email?: string; verdict?: string; must_count?: number; items?: unknown; message?: string; reply?: string; ops?: unknown; usd?: number }): Promise<void> {
  try { await supabaseAdmin().from('adx_reviews').insert({ ...row, usd: Math.round((row.usd || 0) * 10000) / 10000 }) } catch { /* logging never blocks */ }
}
