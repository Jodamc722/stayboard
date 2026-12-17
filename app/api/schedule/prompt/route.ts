// ASK THE SCHEDULER (Jon, 2026-12-16: "please assign an inspection for every unit at 17 West and assign it to
// a person … then asks: 'Would you like to assign 17 West 403, 407, 408, 409 to Guillermo?' and you say yes").
//
//   POST /api/schedule/prompt { prompt } → a PROPOSAL (lib/schedule-prompt). Read-only: nothing is created
//   here. The page shows the proposal; on Yes it creates each task through /api/ops-today/add-task, the Add
//   task sheet's own path with its own permission check, and that route records who approved.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { planFromPrompt } from '@/lib/schedule-prompt'
import { getTabTemplates } from '@/lib/task-templates'
import { PLAN_TABS, type PlanTab } from '@/lib/task-tabs-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** A few requests a minute per person is plenty for a sentence box. */
const RECENT = new Map<string, number[]>()

export async function POST(req: NextRequest) {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const prompt = String(body?.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 600)
  if (prompt.length < 4) return NextResponse.json({ ok: false, error: 'Type what to schedule, e.g. "an inspection for every unit at 17 West to Guillermo next week".' }, { status: 400 })
  const who = String(gate.access?.email || 'anon').toLowerCase()
  const now = Date.now()
  const hits = (RECENT.get(who) || []).filter(t => now - t < 60_000)
  if (hits.length >= 12) return NextResponse.json({ ok: false, error: 'Too many requests in a minute — wait a moment.' }, { status: 429 })
  hits.push(now); RECENT.set(who, hits)
  try {
    // On a scheduler task tab (Inspections, Strips, Maintenance, Other) the tab's template is the format.
    const tab = PLAN_TABS.indexOf(body?.tab) >= 0 ? body.tab as PlanTab : null
    const template = tab ? (await getTabTemplates()).templates[tab] : null
    // The Ops board's prompt: always the board's day (Jon, 2026-12-17). The scheduler's own box still plans a window.
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.day || '')) ? String(body.day) : null
    const plan = await planFromPrompt(prompt, { tab, template, day })
    return NextResponse.json(plan, { status: plan.ok ? 200 : 422 })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
