// THE SUMMARY ON TOP OF THE GLITCHES BOARD (Lighthouse revamp PR 1, Jon approved 2026-12-10). Replaces the
// "possible issues" strip and the "refunds to approve" strip with 2-3 sentences: guests in house with an
// open issue, cards likely ready to close, issues Eve heard that aren't on the board, refunds waiting.
// Facts and the plain line: lib/glitch-next.ts (summaryFacts / plainSummary / summaryOk).
// Cached 10 minutes and rebuilt after any glitch write (the newest updated_at is part of the key). The
// board never waits on it, and it never sends anything to a guest. A failure falls back to the plain line.
import { NextRequest, NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { anthropicMessages } from '@/lib/anthropic-call'
import { modelFor } from '@/lib/ai-models'
import { logLearning } from '@/lib/learning/log'
import { GLITCH_DONE_IN } from '@/lib/glitch-count'
import { summaryFacts, plainSummary, summaryOk, heardLine, type SumFacts } from '@/lib/glitch-next'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

async function phrase(f: SumFacts, plain: string): Promise<{ text: string; ai: boolean }> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return { text: plain, ai: false }
  try {
    const r = await anthropicMessages(key, {
      model: await modelFor('glitch-summary'),
      max_tokens: 220,
      temperature: 0.2,
      system: 'You write the 2-3 sentence summary at the top of a vacation-rental guest-issues board for the guest team. Plain, calm, specific. Use ONLY the numbers and unit names given. Lead with guests in house, then what can be closed, then refunds waiting. No blame, no people named, no exclamation marks, no markdown.',
      messages: [{ role: 'user', content: 'Facts (JSON): ' + JSON.stringify(f) + '\nPlain version: ' + plain + '\nWrite the summary.' }],
    }, undefined, 'glitch-summary')
    const out = r.ok ? (r.data?.content || []).filter((c: any) => c?.type === 'text').map((c: any) => String(c.text || '')).join('').trim() : ''
    return summaryOk(out, f) ? { text: out, ai: true } : { text: plain, ai: false }
  } catch { return { text: plain, ai: false } }
}

// Security (12-10): `heard` is NOT in the cache key, so a new count never forces a model call. The model
// phrases the board facts only; the heard sentence is added after, from the plain wording.
const build = unstable_cache(async (_stamp: string, today: string) => {
  const db: any = supabaseAdmin()
  const { data } = await db.from('glitches').select('id,status,unit,breezeway_task_id,check_in,check_out,due_date,assignee,vendor_name,refund_recommended,refund_approved,refund_needs_approval,created_at')
    .or('status.not.in.' + GLITCH_DONE_IN + ',refund_needs_approval.eq.true').limit(1000)
  // the task's live state, as the board reads it
  const rows = (data || []) as any[]
  const ids = rows.map(g => g.breezeway_task_id).filter(Boolean).map(String)
  const state: Record<string, string> = {}
  if (ids.length) {
    const { data: ts } = await db.from('breezeway_tasks_sync').select('id,status').in('id', ids.slice(0, 900))
    for (const t of (ts || []) as any[]) state[String(t.id)] = String(t.status || '')
  }
  const cards = rows.map(g => ({ ...g, task_status: g.breezeway_task_id ? (/^(finished|closed)$/.test(state[String(g.breezeway_task_id)] || '') ? 'completed' : state[String(g.breezeway_task_id)] || null) : null }))
  const f = summaryFacts(cards, today, 0)
  const plain = plainSummary(f)
  const p = await phrase(f, plain)
  // Logged once per build (not per view) into the Trainer's ledger.
  logLearning({ agent: 'eve', feature: 'glitch-summary', action: 'outcome', outcome: p.ai ? 'summary_ai' : 'summary_plain', proposed: p.text.slice(0, 600), meta: { facts: f } })
  return { facts: f, text: p.text, ai: p.ai, plain, at: new Date().toISOString() }
}, ['glitch-summary-v2'], { revalidate: 600 })

export async function GET(req: NextRequest) {
  const gate = await requireLevel('glitches', 'view')
  if (!gate.ok) return gate.res
  const heard = Math.max(0, Math.min(999, Math.floor(Number(req.nextUrl.searchParams.get('heard')) || 0)))
  try {
    const db: any = supabaseAdmin()
    const { data: last } = await db.from('glitches').select('updated_at').order('updated_at', { ascending: false, nullsFirst: false }).limit(1)
    const stamp = String((last || [])[0]?.updated_at || '')
    const out = await build(stamp, todayET())
    const tail = heard ? ' ' + heardLine(heard) : ''
    return NextResponse.json({ ok: true, ...out, facts: { ...out.facts, heard }, text: out.text + tail, plain: out.plain + tail })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

// "Add the N" was tapped: one row in the Trainer's ledger.
export async function POST(req: NextRequest) {
  const gate = await requireLevel('glitches', 'view')
  if (!gate.ok) return gate.res
  const b = await req.json().catch(() => ({} as any))
  if (b?.event === 'add_tapped') logLearning({ agent: 'eve', feature: 'glitch-summary', action: 'approved', outcome: 'add_tapped', by: String(gate.access.email || ''), meta: { heard: Math.floor(Number(b.heard) || 0) } })
  return NextResponse.json({ ok: true })
}
