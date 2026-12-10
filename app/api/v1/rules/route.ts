// LIVE TEAM RULES FOR THE AGENT THREADS (Learning PR 2, 2026-12-10). Read-only: rules a person approved, the same
// lines Lighthouse's own AI features read through houseRulesFor. ?agent= keeps rules learned for that agent plus
// those of its specialist; ?specialist= keeps one specialist. Logged per key (lib/api-key-log).
import { NextRequest } from 'next/server'
import { v1Gate } from '@/lib/api-v1'
import { allHouseRules } from '@/lib/eve/house-rules'
import { agentSpecialist } from '@/lib/learning/rules'
export const dynamic = 'force-dynamic'
export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'rules'); if (!g.ok) return g.res
  const sp = req.nextUrl.searchParams
  const agent = String(sp.get('agent') || '').toLowerCase().trim()
  const specialist = String(sp.get('specialist') || '').toLowerCase().trim() || (agent ? agentSpecialist(agent) || '' : '')
  const rules = (await allHouseRules()).filter(r => {
    if (agent && r.agent && r.agent.toLowerCase() === agent) return true
    if (specialist) return r.specialist === specialist
    return !agent
  })
  const rows = rules.slice(0, 500).map(r => ({ id: r.id, text: r.text, scope: r.scope, specialist: r.specialist, agent: r.agent || null, confirmedBy: r.by, updatedAt: r.updatedAt }))
  return g.send(rows, { agent: agent || null, specialist: specialist || null, count: rows.length })
}
