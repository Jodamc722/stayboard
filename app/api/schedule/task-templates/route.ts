// THE TEMPLATE EACH SCHEDULER TASK TAB CREATES FROM (Jon, 2026-12-16: "creates the inspections in the format we want").
//   GET  → { templates: { inspections, strips, maintenance, other }, overridden: [...] }       (schedule: view)
//   POST { tab, template: { title, department, priority, templateId } | null }                (schedule: full)
//        → saves (or clears, with null) that tab's entry in app_settings 'schedule_task_templates'.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { getSetting, setSetting } from '@/lib/app-settings'
import { getTabTemplates, TASK_TEMPLATES_KEY } from '@/lib/task-templates'
import { PLAN_TABS, cleanTemplate } from '@/lib/task-tabs-rules'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await requireLevel('schedule', 'view')
  if (!gate.ok) return gate.res
  return NextResponse.json({ ok: true, ...(await getTabTemplates()) })
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('schedule', 'full')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const tab = String(body?.tab || '')
  if (PLAN_TABS.indexOf(tab as any) < 0) return NextResponse.json({ ok: false, error: 'Which tab?' }, { status: 400 })
  const t = body?.template == null ? null : cleanTemplate(body.template)
  if (body?.template != null && !t) return NextResponse.json({ ok: false, error: 'A template needs a name and a department.' }, { status: 400 })
  const cur = (await getSetting<any>(TASK_TEMPLATES_KEY, null).catch(() => null)) || {}
  const next = { ...cur }
  if (t) next[tab] = t; else delete next[tab]
  const r = await setSetting(TASK_TEMPLATES_KEY, next, gate.access?.email || null)
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error || 'Could not save' }, { status: 500 })
  return NextResponse.json({ ok: true, ...(await getTabTemplates()) })
}
