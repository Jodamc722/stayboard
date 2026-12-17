// THE DAY PICTURE, server side (Jon 2026-12-17: "the agent is looking at the day"). Built ONCE per request for one
// market and one day: each unit's arrivals/departures/in-house and owner blocks (the calendar's own loader), the
// tasks already on it that day (Breezeway mirror), and who is on shift with their load (the capacity picture,
// Homebase shifts + KPI minutes). Ask AI gets it as context in ONE Haiku call; the task guard still decides.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { loadMultiCal, liveListings } from './multical-data'
import { buildDayPicture } from './capacity-day'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { parseJson } from './json-repair'
import { intentPrompt, keywordParse, pickIntent, type Intent } from './schedule-prompt-rules'
import { PROMPT_TASK } from './schedule-prompt'
import { cleanText } from './api-v1-text'
import { noCodes } from './briefs/field-recap'
import { unitDay, contextText, CONTEXT_RULES, type DayContext, type CtxUnit, type CtxPerson } from './day-context-rules'

export async function dayContext(market: string, date: string): Promise<DayContext> {
  const all = await liveListings()
  const units = all.filter(u => market === 'All' || u.market === market)
  const ids = units.map(u => u.listingId)
  const [cal, tasksQ, pic] = await Promise.all([
    ids.length ? loadMultiCal({ start: date, days: 2, listingIds: ids, maxDays: 3 }) : Promise.resolve({ stays: [], blocks: [] } as any),
    ids.length ? supabaseAdmin().from('breezeway_tasks_sync').select('reference_property_id,name').in('reference_property_id', ids).eq('scheduled_date', date).limit(3000) : Promise.resolve({ data: [] } as any),
    buildDayPicture(date, market === 'All' ? undefined : market).catch(() => null),
  ])
  const tasksOf: Record<string, string[]> = {}
  // Task names are typed by staff and can hold door codes or guest names (PR 275): clean and mask them before they
  // reach the model or the page (Vic 2026-12-17).
  for (const t of ((tasksQ as any).data || []) as any[]) (tasksOf[String(t.reference_property_id)] = tasksOf[String(t.reference_property_id)] || []).push(noCodes(cleanText(String(t.name || '')) || '').slice(0, 60) || 'task')
  const stays = ((cal as any).stays || []).map((s: any) => ({ listingId: String(s.listingId), ci: s.ci, co: s.co }))
  const blocks = ((cal as any).blocks || []).map((b: any) => ({ listingId: String(b.listingId), from: b.from, to: b.to, kind: b.kind }))
  const outUnits: CtxUnit[] = units.map(u => ({ id: u.listingId, unit: u.unit, building: u.building, ...unitDay(u.listingId, date, stays, blocks), tasks: tasksOf[u.listingId] || [] }))
    .sort((a, b) => a.building.localeCompare(b.building) || a.unit.localeCompare(b.unit, undefined, { numeric: true }))
  const people: CtxPerson[] = (pic?.people || []).map(p => ({ name: p.person, onShift: p.shiftStartMin != null || !!p.clock, loadPct: Math.round(p.utilisationPct || 0), freeMin: Math.max(0, (p.capacityMinutes || 0) - (p.loadMinutes || 0)), cleans: p.cleans || 0 }))
    .sort((a, b) => Number(b.onShift) - Number(a.onShift) || b.freeMin - a.freeMin)
  return { date, market, units: outUnits, people }
}

/** ONE model call: the request + the day. Falls back to keywords (no units picked) when the AI is off or capped. */
export async function askDay(prompt: string, ctx: DayContext, today: string): Promise<{ intent: Intent; raw: any; reader: 'model' | 'keywords'; note?: string }> {
  const key = process.env.ANTHROPIC_API_KEY
  let note = ''
  if (key) {
    let blocked: string | null = null
    try { const { budgetBlock } = await import('./ai-budget'); blocked = await budgetBlock(PROMPT_TASK) } catch { blocked = null }
    if (!blocked) {
      try {
        const { model, fallback } = await modelPairFor(PROMPT_TASK)
        const buildings = Array.from(new Set(ctx.units.map(u => u.building))).sort()
        const system = [intentPrompt(today, buildings), CONTEXT_RULES, contextText(ctx)].join('\n\n')
        const r = await anthropicMessages(key, { model, max_tokens: 700, system, messages: [{ role: 'user', content: prompt.slice(0, 600) }] }, fallback, PROMPT_TASK)
        if (r.ok) {
          const raw = parseJson(String(textOf(r.data) || ''))
          const got = pickIntent(raw, prompt, today)
          if (got.reader === 'model') return { intent: got.intent, raw: raw || {}, reader: 'model' }
          note = 'The AI reply could not be used, so the request was read by keywords.'
        } else note = 'The AI was unavailable (' + r.status + '), so the request was read by keywords.'
      } catch { note = 'The AI was unavailable, so the request was read by keywords.' }
    } else note = 'The AI budget for this is spent, so the request was read by keywords.'
  } else note = 'No AI key is set, so the request was read by keywords.'
  return { intent: keywordParse(prompt, today), raw: {}, reader: 'keywords', note }
}
