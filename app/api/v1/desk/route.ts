// THE AGENT DESK FOR JON'S OTHER CLAUDE ACCOUNT (Jon, 2026-12-17). A key with 'desk' named on it, owned by Jon, reads the
// desk and the feed and writes tasks + notes the agents here pick up. Spec: second-account/bridge-spec.md.
//   GET                → { tasks: open desk tasks, events: last 200 feed events } (text through the code masks)
//   POST { action: 'add', agent?, title, detail?, area?, priority?, due?, link? }   → a desk task, source 'claude-2'
//   POST { action: 'note', kind: did|found|ask, title, detail?, task_id?, area?, link? } → a feed event by 'claude-2'
// The desk is Jon's: only a key whose owner is the owner gets in. Nothing here sends, pays, deletes or approves; a task
// it adds starts in 'next' for the agent, and any approval still needs Jon in the app.
import { NextRequest, NextResponse } from 'next/server'
import { v1Gate } from '@/lib/api-v1'
import { isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanDeskAdd, cleanDeskNote } from '@/lib/desk-v1-rules'

export const dynamic = 'force-dynamic'

const COLS = 'id,title,detail,agent,state,area,priority,reviewer,review_state,review_note,due,link,source,created_at,updated_at,done_at'
const EVENT_COLS = 'id,at,agent,kind,area,title,detail,link,task_id'
const safe = (v: any) => (v == null ? v : noCodes(String(cleanText(String(v)) ?? '')))

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'desk'); if (!g.ok) return g.res
  if (!isSuperadmin(g.access.email)) return g.refuse(NextResponse.json({ error: 'forbidden', message: 'The agent desk is the owner\'s.' }, { status: 403 }))
  const db = supabaseAdmin()
  const [t, e] = await Promise.all([
    db.from('agent_desk_tasks').select(COLS).neq('state', 'done').order('sort', { ascending: true }).order('created_at', { ascending: false }).limit(500),
    db.from('agent_desk_events').select(EVENT_COLS).order('at', { ascending: false }).limit(200),
  ])
  if (t.error || e.error) return g.refuse(NextResponse.json({ error: 'not_ready', message: 'The agent desk could not be read.' }, { status: 503 }))
  const tasks = (t.data || []).map((r: any) => ({ ...r, title: safe(r.title), detail: safe(r.detail), review_note: safe(r.review_note) }))
  const events = (e.data || []).map((r: any) => ({ ...r, title: safe(r.title), detail: safe(r.detail) }))
  return g.send({ tasks, events }, { count: tasks.length + events.length })
}

export async function POST(req: NextRequest) {
  const g = await v1Gate(req, 'desk'); if (!g.ok) return g.res
  if (!isSuperadmin(g.access.email)) return g.refuse(NextResponse.json({ error: 'forbidden', message: 'The agent desk is the owner\'s.' }, { status: 403 }))
  const b = await req.json().catch(() => ({} as any))
  const bad = (message: string, status = 400) => g.refuse(NextResponse.json({ error: 'bad_request', message }, { status }))
  const db = supabaseAdmin()
  if (b?.action === 'add') {
    const c = cleanDeskAdd(b); if (!c.ok) return bad(c.error)
    const { data, error } = await db.from('agent_desk_tasks').insert(c.row).select('id,agent,state').single()
    if (error) return bad('Could not add the task.', 500)
    return g.send({ id: data.id, agent: data.agent, state: data.state })
  }
  if (b?.action === 'note') {
    const c = cleanDeskNote(b); if (!c.ok) return bad(c.error)
    if (c.row.task_id) {
      const { data: t } = await db.from('agent_desk_tasks').select('id').eq('id', c.row.task_id).maybeSingle()
      if (!t) return bad('No such desk task.', 404)
    }
    const { data, error } = await db.from('agent_desk_events').insert(c.row).select('id,at').single()
    if (error) return bad('Could not add the note.', 500)
    return g.send({ id: data.id, at: data.at })
  }
  return bad('action is add or note.')
}
