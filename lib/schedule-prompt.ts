// ASK THE SCHEDULER — the server half (Jon, 2026-12-16: "a prompt feature in the scheduler … It thinks and
// works, then asks: 'Would you like to assign 17 West 403, 407, 408, 409 to Guillermo?' and you say yes").
//
//   1. READ the sentence: the app's own Anthropic helper (lib/anthropic-call, model from lib/ai-models task
//      'schedule-prompt', budget-checked like every other call), no tools, JSON only. If the key is missing,
//      the budget is spent or the answer is unusable, lib/schedule-prompt-rules' keyword reader does it and
//      the proposal says so.
//   2. PLAN with plain code (lib/schedule-prompt-rules): units from the calendar's live listings, one day per
//      unit from the calendar's own stays and blocks (lib/multical-data — the loader /schedule?view=calendar
//      uses), people from the Breezeway roster (never-assign people left out), dedupe against open tasks.
//   3. RETURN a proposal. NOTHING is written here: no Breezeway call, no database write. The tasks are made
//      only when a person presses Yes, through /api/ops-today/add-task — the Add task sheet's own path and
//      its own permission check.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { parseJson } from './json-repair'
import { loadMultiCal, liveListings, ymdET } from './multical-data'
import { listBreezewayPeople } from './breezeway'
import type { PlanTab, TabTemplate } from './task-tabs-rules'
import { buildProposal, intentPrompt, keywordParse, pickIntent, resolveUnits, windowFor, taskTypeOf, type Intent, type OpenTask, type Proposal } from './schedule-prompt-rules'

export const PROMPT_TASK = 'schedule-prompt'

/** The sentence → an Intent. Says which reader did it. */
export async function readIntent(prompt: string, today: string, buildings: string[]): Promise<{ intent: Intent; reader: 'model' | 'keywords'; model?: string; note?: string }> {
  const key = process.env.ANTHROPIC_API_KEY
  let note = ''
  if (key) {
    let blocked: string | null = null
    try { const { budgetBlock } = await import('./ai-budget'); blocked = await budgetBlock(PROMPT_TASK) } catch { blocked = null }
    if (!blocked) {
      try {
        const { model, fallback } = await modelPairFor(PROMPT_TASK)
        const r = await anthropicMessages(key, { model, max_tokens: 400, system: intentPrompt(today, buildings), messages: [{ role: 'user', content: prompt.slice(0, 600) }] }, fallback, PROMPT_TASK)
        if (r.ok) {
          const got = pickIntent(parseJson(String(textOf(r.data) || '')), prompt, today)
          if (got.reader === 'model') return { ...got, model: r.model }
          note = 'The AI reply could not be used, so the request was read by keywords.'
        } else note = 'The AI was unavailable (' + r.status + '), so the request was read by keywords.'
      } catch { note = 'The AI was unavailable, so the request was read by keywords.' }
    } else note = 'The AI budget for this is spent, so the request was read by keywords.'
  } else note = 'No AI key is set, so the request was read by keywords.'
  return { intent: keywordParse(prompt, today), reader: 'keywords', note }
}

export type PlanResult = (Proposal | { ok: false; error: string; notes: string[] }) & { reader: 'model' | 'keywords'; model?: string; intent: Intent }

/** Plan from a sentence. Read-only. `roster` may be passed in (tests, dry runs); else Breezeway's live list. */
export async function planFromPrompt(prompt: string, opts: { today?: string; roster?: { id: number; name: string; departments?: string[] }[]; intent?: Intent; tab?: PlanTab | null; template?: TabTemplate | null; day?: string | null } = {}): Promise<PlanResult> {
  const today = opts.today || ymdET(new Date())
  const units = await liveListings()
  const buildings = Array.from(new Set(units.map(u => u.building))).sort()
  const read = opts.intent ? { intent: opts.intent, reader: 'model' as const, model: undefined, note: undefined } : await readIntent(prompt, today, buildings)
  const intent = read.intent
  const notes: string[] = read.note ? [read.note] : []
  const res = resolveUnits(units, intent.building, intent.units)
  const window = opts.day ? [opts.day] : windowFor(intent.when, today)
  const tt = taskTypeOf(intent.taskType)
  const department = opts.template ? opts.template.department : tt ? tt.department : 'maintenance'
  const ids = res.matched.map(u => u.listingId)
  let stays: any[] = [], blocks: any[] = [], openTasks: OpenTask[] = []
  if (ids.length && window.length) {
    // The calendar's loader, for exactly these units and these days (+1 so a checkout on the last day is seen).
    const mc = await loadMultiCal({ start: window[0], days: window.length + 1, listingIds: ids, maxDays: 63 })
    stays = mc.stays; blocks = mc.blocks
    notes.push(...mc.unsure.map(u => 'Calendar: ' + u + '.'))
    const { data, error } = await supabaseAdmin().from('breezeway_tasks_sync')
      .select('id,name,status,scheduled_date,reference_property_id,type_department,finished_at')
      .in('reference_property_id', ids).eq('type_department', department)
      .gte('scheduled_date', window[0]).lte('scheduled_date', window[window.length - 1]).limit(1000)
    if (error) notes.push('Open tasks could not be read, so duplicates were not checked.')
    openTasks = (data || []) as OpenTask[]
  }
  let roster = opts.roster
  if (!roster) {
    try { roster = await listBreezewayPeople() } catch { roster = [] }
    try { const { neverAssignGuard } = await import('./never-assign'); roster = (await neverAssignGuard()).keepPeople(roster as any) as any } catch { /* the create path refuses them anyway */ }
    if (!roster!.length && intent.assignee) notes.push('The Breezeway roster could not be read.')
  }
  const p = buildProposal({ intent, today, units, stays, blocks, openTasks, roster: roster || [], notes, tab: opts.tab || null, template: opts.template || null, day: opts.day || null })
  return { ...(p as any), reader: read.reader, model: read.model, intent }
}
