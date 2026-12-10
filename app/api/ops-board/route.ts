// THE OPS BOARD (Jon, 2026-12-10).
//   GET                                    → today's runs, the matrix, coming up, the reminder switch
//   POST { op:'tick', runId, done, note? } → tick or untick (edit on the Ops board); records who and when
//   POST { op:'save', id?, ...duty }       → add or change a duty (Jon and admins only)
//   POST { op:'retire', id }               → take a duty off (Jon and admins only)
//   POST { op:'reminders', on?, dryRun?, channel? } → the reminder switch (owner only)
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, requireAdmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { board, tick, remindersState, setReminders } from '@/lib/ops-board'
import { cleanDuty } from '@/lib/ops-board-rules'
import { cleanText } from '@/lib/api-v1-text'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireLevel('ops-board', 'view'); if (!g.ok) return g.res
  const [b, rem] = await Promise.all([board(), remindersState()])
  return NextResponse.json({ ok: true, ...b, reminders: { on: rem.on, dryRun: rem.dryRun, channel: rem.channel, lastRun: rem.lastRun, log: rem.log.slice(0, 40) } })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({} as any))
  const bad = (m: string, status = 400) => NextResponse.json({ ok: false, error: m }, { status })
  if (b.op === 'tick') {
    const g = await requireLevel('ops-board', 'edit'); if (!g.ok) return g.res
    if (!/^[0-9a-f-]{36}$/i.test(String(b.runId || ''))) return bad('Which item?')
    return NextResponse.json(await tick(String(b.runId), b.done !== false, String(g.access.email || 'team'), b.note))
  }
  if (b.op === 'save' || b.op === 'retire') {
    const g = await requireAdmin('admin'); if (!g.ok) return g.res
    const db = supabaseAdmin().from('ops_duties')
    if (b.op === 'retire') {
      if (!/^[0-9a-f-]{36}$/i.test(String(b.id || ''))) return bad('Which duty?')
      const { error } = await db.update({ active: false, updated_at: new Date().toISOString() }).eq('id', b.id)
      return NextResponse.json({ ok: !error, error: error?.message })
    }
    const c = cleanDuty(b, cleanText)
    if (!c.ok) return bad(c.error)
    const row = { ...c.row, updated_at: new Date().toISOString() }
    const r = b.id ? await db.update(row).eq('id', String(b.id)).select('id').single() : await db.insert({ ...row, created_by: String(g.access.email || '') }).select('id').single()
    return NextResponse.json({ ok: !r.error, id: (r.data as any)?.id, error: r.error?.message })
  }
  if (b.op === 'reminders') {
    const g = await requireAdmin('owner'); if (!g.ok) return g.res
    const patch: any = {}
    if (typeof b.on === 'boolean') patch.on = b.on
    if (typeof b.dryRun === 'boolean') patch.dryRun = b.dryRun
    if (b.channel === null || (typeof b.channel === 'string' && /^[CG][A-Z0-9]{6,}$/.test(b.channel))) patch.channel = b.channel
    const s = await setReminders(patch, String(g.access.email || 'owner'))
    return NextResponse.json({ ok: true, on: s.on, dryRun: s.dryRun, channel: s.channel })
  }
  return bad('Nothing to do.')
}
