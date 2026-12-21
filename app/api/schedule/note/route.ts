// Append a NOTE onto a Breezeway task from the schedule board - housekeeping sees it in the task
// description (e.g. why a clean was moved, special instructions). Stamps who wrote it and when.
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { breezewayConfigured, retrieveBreezewayTask, updateBreezewayTask } from '@/lib/breezeway'
import { requireLevel } from '@/lib/access'
import { noCodes } from '@/lib/briefs/field-recap'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'schedule' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('schedule', 'edit')
  if (!__gate.ok) return __gate.res
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!breezewayConfigured()) return NextResponse.json({ error: 'Breezeway not configured.' }, { status: 503 })
  const body = await req.json().catch(() => ({} as any))
  const taskId = String(body?.taskId || '').trim()
  const note = String(body?.note || '').trim().slice(0, 500)
  if (!taskId || !note) return NextResponse.json({ error: 'taskId and note required' }, { status: 400 })
  // Vic (PR 572): crew and vendors read task descriptions in Breezeway, so no codes in task text (same rule as bulk-create).
  if (noCodes(note) !== note) return NextResponse.json({ error: 'The note looks like it holds a code. Take it out and try again.' }, { status: 400 })
  const cur = await retrieveBreezewayTask(taskId)
  if (!cur.ok || !cur.data) { console.warn('[schedule-note] read', cur.status); return NextResponse.json({ error: 'Could not reach Breezeway. Try again.' }, { status: 502 }) }
  const t: any = cur.data.task || cur.data
  const stamp = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date())
  const who = String(user.email || 'team').split('@')[0]
  const existing = String(t.description || '')
  // Keep the existing description whole (Vic nit): the old slice cut its tail. The note itself is capped at 500 above.
  const description = 'NOTE (' + who + ', ' + stamp + '): ' + note + (existing ? '\n' + existing : '')
  const r = await updateBreezewayTask(taskId, { name: t.name || 'Clean', description })
  if (!r.ok) { console.warn('[schedule-note] write', r.status); return NextResponse.json({ error: 'Could not reach Breezeway. Try again.' }, { status: 502 }) }
  return NextResponse.json({ ok: true })
}
