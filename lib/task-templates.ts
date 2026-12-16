// THE TEMPLATE EACH SCHEDULER TASK TAB CREATES FROM (Jon, 2026-12-16: "it auto-assigns and creates the inspections
// in the format we want"). The setting 'schedule_task_templates' ({ inspections|strips|maintenance|other:
// { title, department, priority, templateId } }) wins; otherwise the team's most-used task of that kind over the
// last 120 days in the Breezeway mirror (lib/task-tabs-rules pickDefaultTemplate), with its Breezeway template id
// so the checklist travels with the task; otherwise the fixed defaults read on 2026-12-16.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting } from './app-settings'
import { pageRows } from './db-page'
import { PLAN_TABS, pickDefaultTemplate, templatesFor, type NameCount, type PlanTab, type TabTemplate } from './task-tabs-rules'

export const TASK_TEMPLATES_KEY = 'schedule_task_templates'

export async function mirrorDefaults(): Promise<Partial<Record<PlanTab, TabTemplate | null>>> {
  const since = new Date(Date.now() - 120 * 86400_000).toISOString().slice(0, 10)
  const db = supabaseAdmin()
  const r = await pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('name,type_department,status,tid:raw->>template_id,prio:raw->>type_priority')
    .gte('scheduled_date', since).neq('status', 'deleted').order('id').range(a, b), 20)
  const agg: Record<string, NameCount> = {}
  for (const t of (r.rows as any[])) {
    const k = [t.name, t.type_department, t.tid, t.prio].join('|')
    ;(agg[k] = agg[k] || { name: String(t.name || ''), type_department: t.type_department || null, template_id: t.tid || null, priority: t.prio || null, n: 0 }).n++
  }
  const rows = Object.values(agg)
  const out: Partial<Record<PlanTab, TabTemplate | null>> = {}
  for (const t of PLAN_TABS) out[t] = pickDefaultTemplate(rows, t)
  return out
}

let cache: { at: number; v: Partial<Record<PlanTab, TabTemplate | null>> } | null = null
export async function getTabTemplates(): Promise<{ templates: Record<PlanTab, TabTemplate | null>; overridden: PlanTab[] }> {
  if (!cache || Date.now() - cache.at > 10 * 60_000) {
    try { cache = { at: Date.now(), v: await mirrorDefaults() } } catch { cache = { at: Date.now(), v: {} } }
  }
  const setting = await getSetting<any>(TASK_TEMPLATES_KEY, null).catch(() => null)
  const templates = templatesFor(setting, cache.v)
  const overridden = PLAN_TABS.filter(t => setting && setting[t] && templates[t] && setting[t].title === templates[t]!.title)
  return { templates, overridden }
}
