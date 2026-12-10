// AN AGENT THREAD PROPOSES A RULE (Learning PR 2, 2026-12-10). The ONLY write in /api/v1: it files a PENDING
// proposal (evidence.from 'agent-thread') that waits on /learning for whom lib/learning/rules approverFor names.
// It is never live on arrival. Needs a key whose feature list names 'rules' explicitly (a key with no list, which
// reads every feed, may not write), 10 a day per key.
import { NextRequest, NextResponse } from 'next/server'
import { v1Gate } from '@/lib/api-v1'
import { proposeFromAgent } from '@/lib/learning/trainer'
import { supabaseAdmin } from '@/lib/supabase-admin'
export const dynamic = 'force-dynamic'
const PER_DAY = 10
export async function POST(req: NextRequest) {
  const g = await v1Gate(req, 'rules'); if (!g.ok) return g.res
  if (!g.viaKey || !Array.isArray(g.features) || !g.features.includes('rules')) {
    return g.refuse(NextResponse.json({ error: 'forbidden', message: 'Proposing needs an API key with the rules scope named on it.' }, { status: 403 }))
  }
  const b = await req.json().catch(() => null as any)
  if (!b || typeof b !== 'object') return g.refuse(NextResponse.json({ error: 'body must be JSON: { agent, text, why?, specialist?, scope? }' }, { status: 400 }))
  const via = String(g.app || g.access.email || 'key')
  try {
    const since = new Date(Date.now() - 864e5).toISOString()
    const { count } = await supabaseAdmin().from('eve_memory').select('id', { count: 'exact', head: true })
      .eq('evidence->>from', 'agent-thread').eq('evidence->>via', via).gte('created_at', since)
    if ((count || 0) >= PER_DAY) return g.refuse(NextResponse.json({ error: 'rate_limited', message: `At most ${PER_DAY} proposals a day per key.` }, { status: 429 }))
  } catch { /* the count is a guard; the write below still checks everything else */ }
  const r = await proposeFromAgent({ agent: String(b.agent || ''), text: String(b.text || ''), why: b.why == null ? null : String(b.why), specialist: b.specialist == null ? null : String(b.specialist), scope: b.scope == null ? null : String(b.scope), by: via })
  if (!r.ok) return g.refuse(NextResponse.json({ error: r.error || 'not filed' }, { status: 400 }))
  return g.send({ id: r.id || null, status: 'pending', deduped: !!r.deduped, approver: r.approver || null }, { note: 'Waiting for a person on /learning. Not live until approved.' })
}
