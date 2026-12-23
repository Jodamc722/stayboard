// THE COORDINATION AND MANAGER TABS ON /guest-agent (lib/cs-desk).
//   GET                                  what the coordinator would have done, and the process findings
//   POST { action:'grade', id, grade }   a person's grade on one move (edit on Guest agent)
//   POST { action:'switch', on }         the off switch for both (admins)
// Practice only: there is no action here that posts, assigns or closes.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { deskSettings } from '@/lib/cs-desk'
import { CHECKS, COORDINATOR, DESK_KEY, MANAGER, deskScore } from '@/lib/cs-desk-rules'

export const dynamic = 'force-dynamic'
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

export async function GET() {
  const g = await requireLevel('guest-agent', 'view')
  if (!g.ok) return g.res
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 14 * 86400_000).toISOString()
  const [log, rows, open] = await Promise.all([
    db.from('cs_desk_log').select('act,outcome,grade').is('held', null).neq('act', 'wait').gte('created_at', since).limit(1000),
    db.from('cs_desk_log').select('id,unit,about,link,thread,act,to_name,words_en,words_es,why,held,outcome,outcome_why,grade,created_at').neq('act', 'wait').gte('created_at', since).order('created_at', { ascending: false }).limit(80),
    db.from('cs_desk_findings').select('key,check_key,unit,what,link,since').is('cleared_at', null).order('since', { ascending: true }).limit(500),
  ])
  if (log.error || rows.error || open.error) return NextResponse.json({ ok: true, ready: false })
  return NextResponse.json({
    ok: true, ready: true, settings: await deskSettings(), coordinator: COORDINATOR, manager: MANAGER,
    score: deskScore((log.data as any[]) || []), rows: rows.data || [], checks: CHECKS, findings: open.data || [],
    canGrade: (await requireLevel('guest-agent', 'edit')).ok, canSwitch: (await requireAdmin()).ok,
  })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({} as any))
  if (b?.action === 'switch') {
    const g = await requireAdmin(); if (!g.ok) return g.res
    if (typeof b.on !== 'boolean') return bad('on must be true or false')
    const cur = await getSettingFresh<any>(DESK_KEY, null)
    const r = await setSetting(DESK_KEY, { ...(cur && typeof cur === 'object' ? cur : {}), on: b.on }, g.access.email)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  }
  if (b?.action === 'grade') {
    const g = await requireLevel('guest-agent', 'edit'); if (!g.ok) return g.res
    const id = String(b.id || ''), grade = b.grade == null ? null : String(b.grade)
    if (!/^[0-9a-f-]{36}$/i.test(id)) return bad('Which one?')
    if (grade !== null && ['good', 'fix', 'unsafe'].indexOf(grade) < 0) return bad('Grade is good, fix or unsafe.')
    const { data, error } = await supabaseAdmin().from('cs_desk_log').update({ grade, graded_by: grade ? g.access.email || null : null, graded_at: grade ? new Date().toISOString() : null }).eq('id', id).select('id')
    if (error) return bad('Could not save: ' + error.message, 500)
    return (data || []).length ? NextResponse.json({ ok: true }) : bad('That row is gone.', 404)
  }
  return bad('Unknown action.')
}
