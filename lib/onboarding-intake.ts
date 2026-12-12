// A LISTING DRAFT FOR EVERY ONBOARDING UNIT (lib/onboarding-intake-rules). Server side: writes the missing drafts
// onto the New unit intake board, and links a pushed draft's Guesty listing back to its onboarding unit.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { intakeDrafts, type OIRecord } from './onboarding-intake-rules'

/** Drafts for this onboarding's units that have none yet. A draft the team already has is never touched. */
export async function syncIntakeDrafts(r: OIRecord, by: string | null): Promise<number> {
  const db = supabaseAdmin()
  const { data: rows, error } = await db.from('unit_intake').select('data').eq('data->onboarding->>code', r.code)
  if (error) return 0
  const have = new Set(((rows || []) as any[]).map(x => Number(x?.data?.onboarding?.unit)).filter(n => Number.isFinite(n)))
  const drafts = intakeDrafts(r, have)
  if (!drafts.length) return 0
  const { error: ie } = await db.from('unit_intake').insert(drafts.map(d => ({ nickname: d.nickname, building: d.building, data: d.data, created_by: by || 'owner-onboarding' })))
  return ie ? 0 : drafts.length
}
