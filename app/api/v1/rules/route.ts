// LIVE TEAM RULES FOR THE AGENT THREADS (Learning PR 2, 2026-12-10). Read-only: rules a person approved, the same
// lines Lighthouse's own AI features read through houseRulesFor. ?agent= keeps rules learned for that agent plus
// those of its specialist; ?specialist= keeps one specialist. Logged per key (lib/api-key-log). Keys must name 'rules'.
import { NextRequest, NextResponse } from 'next/server'
import { v1Gate } from '@/lib/api-v1'
import { allHouseRules } from '@/lib/eve/house-rules'
import { agentSpecialist } from '@/lib/learning/rules'
export const dynamic = 'force-dynamic'
export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'rules'); if (!g.ok) return g.res
  // Internal team rules: a key must name 'rules' explicitly (Trainer review, 2026-12-10). A key with no feature list,
  // which reads every other feed, does not read these.
  if (g.viaKey && !(Array.isArray(g.features) && g.features.includes('rules'))) {
    return g.refuse(NextResponse.json({ error: 'forbidden', message: 'Reading team rules needs an API key with the rules scope named on it.' }, { status: 403 }))
  }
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
