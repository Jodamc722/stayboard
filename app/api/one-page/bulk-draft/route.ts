// ONE-PAGE DESK BULK BAR: "Ask AI". One sentence ("strip these units Friday, Guillermo") → a DRAFT task
// (name, department, date, person). Uses the Scheduler's reader (lib/schedule-prompt readIntent, Haiku by
// default, inside the automatic AI cap; keywords when the AI is off or capped). Creates nothing.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { readIntent } from '@/lib/schedule-prompt'
import { taskTypeOf, windowFor } from '@/lib/schedule-prompt-rules'
import { ymdET } from '@/lib/multical-data'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const gate = await requireLevel('plan', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const prompt = String(body?.prompt || '').trim().slice(0, 400)
  if (!prompt) return NextResponse.json({ ok: false, error: 'Type what you want done.' }, { status: 400 })
  try {
    const today = ymdET(new Date())
    const r = await readIntent(prompt, today, [])
    const tt = taskTypeOf(r.intent.taskType)
    const strip = /\bstrip/i.test(prompt)
    const name = (r.intent.title || (strip ? 'Strip unit' : tt ? tt.title : '') || prompt).slice(0, 120)
    const department = strip ? 'housekeeping' : tt ? tt.department : 'maintenance'
    const date = windowFor(r.intent.when, today)[0] || today
    return NextResponse.json({ ok: true, draft: { name, department, date, person: r.intent.assignee || null }, reader: r.reader, note: r.note || null })
  } catch (e: any) {
    console.error('one-page bulk-draft', e)
    return NextResponse.json({ ok: false, error: 'Could not read that. Try a preset.' }, { status: 500 })
  }
}
