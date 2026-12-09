// THE STAFF ROSTER (Lighthouse's `staff` table, named as in Homebase): name, role, area, agency, active.
// Breezeway task assignees and finishers are matched to it by name.
import { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { v1Gate, json } from '@/lib/api-v1'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'schedule'); if (!g.ok) return g.res
  const all = req.nextUrl.searchParams.get('all') === '1'
  let q = supabaseAdmin().from('staff').select('name,role,area,agency,active').order('name').limit(1000)
  if (!all) q = q.eq('active', true)
  const { data } = await q
  const out = ((data as any[]) || []).map(s => ({ name: s.name, role: s.role, area: s.area, agency: s.agency, active: s.active }))
  return json(out, { count: out.length })
}
