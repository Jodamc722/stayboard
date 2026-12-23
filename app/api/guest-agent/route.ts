// THE GUEST AGENT PAGE'S DATA (lib/guest-agent).
//   GET                                        the score, the settings and the latest rows
//   POST { action:'grade', id, grade, note? }  a person's grade on one draft (edit on Guest agent)
//   POST { action:'switch', on }               the off switch (admins)
// There is no send action: this version of the agent cannot message a guest.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { scrubStoredText } from '@/lib/eve/redact'
import { agentSettings } from '@/lib/guest-agent'
import { AGENT_KEY, BAR, TOPICS, agentScore, meetsBar } from '@/lib/guest-agent-rules'

export const dynamic = 'force-dynamic'
const COLS = 'id,conversation_id,unit,building,guest_at,asked,topics,status,reason,draft,check_why,team_reply,team_reply_by,team_reply_at,team_outcome,team_why,grade,grade_note,graded_by'
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

export async function GET() {
  const g = await requireLevel('guest-agent', 'view')
  if (!g.ok) return g.res
  const db = supabaseAdmin()
  const settings = await agentSettings()
  const since = new Date(Date.now() - 30 * 86400_000).toISOString()
  const all: any[] = []
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await db.from('guest_agent_log').select('status,reason,team_outcome,grade').gte('guest_at', since).order('guest_at', { ascending: false }).order('id').range(from, from + 999)
    if (error) return NextResponse.json({ ok: true, ready: false })
    all.push(...((data as any[]) || []))
    if (((data as any[]) || []).length < 1000) break
  }
  const latest = (status: string) => db.from('guest_agent_log').select(COLS).eq('status', status).order('guest_at', { ascending: false }).limit(60)
  const [ready, person] = await Promise.all([latest('ready'), latest('person')])
  const score = agentScore(all)
  return NextResponse.json({
    ok: true, ready: true, settings, score, bar: BAR, meetsBar: meetsBar(score),
    topics: TOPICS.map(t => ({ key: t.key, label: t.label, on: settings.topics.indexOf(t.key) >= 0 })),
    canGrade: (await requireLevel('guest-agent', 'edit')).ok, canSwitch: (await requireAdmin()).ok,
    rows: ((ready.data as any[]) || []).concat((person.data as any[]) || []),
  })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({} as any))
  if (b?.action === 'switch') {
    const g = await requireAdmin(); if (!g.ok) return g.res
    if (typeof b.on !== 'boolean') return bad('on must be true or false')
    const cur = await getSettingFresh<any>(AGENT_KEY, null)
    const r = await setSetting(AGENT_KEY, { ...(cur && typeof cur === 'object' ? cur : {}), on: b.on }, g.access.email)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  }
  if (b?.action === 'grade') {
    const g = await requireLevel('guest-agent', 'edit'); if (!g.ok) return g.res
    const id = String(b.id || ''), grade = b.grade == null ? null : String(b.grade)
    if (!/^[0-9a-f-]{36}$/i.test(id)) return bad('Which draft?')
    if (grade !== null && ['good', 'fix', 'unsafe'].indexOf(grade) < 0) return bad('Grade is good, fix or unsafe.')
    const note = scrubStoredText(String(b.note || '')).replace(/\s+/g, ' ').trim().slice(0, 500)
    const { data, error } = await supabaseAdmin().from('guest_agent_log').update({
      grade, grade_note: grade ? note || null : null, graded_by: grade ? g.access.email || null : null, graded_at: grade ? new Date().toISOString() : null,
    }).eq('id', id).select('id')
    if (error) return bad('Could not save: ' + error.message, 500)
    return (data || []).length ? NextResponse.json({ ok: true }) : bad('That draft is gone.', 404)
  }
  return bad('Unknown action.')
}
