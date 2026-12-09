import { NextRequest } from 'next/server'
import { v1Gate, json, V1_ENDPOINTS } from '@/lib/api-v1'
import { atLeast } from '@/lib/features'
import { scopeAllows } from '@/lib/api-key-scope'
export const dynamic = 'force-dynamic'
export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'me'); if (!g.ok) return g.res
  const can = V1_ENDPOINTS.filter(e => (g.viaKey ? scopeAllows(g.features, e.feature) : e.feature === 'me' || atLeast(g.access.levels[e.feature], 'view'))).map(e => e.path)
  return json({ app: g.app || undefined, scope: g.features, // an app key does not say whose it is (Security, 2026-12-09)
    email: g.app ? undefined : g.access.email, role: g.app ? undefined : g.access.role, viaKey: g.viaKey, dollars: g.canMoney, readable: can, endpoints: V1_ENDPOINTS })
}
