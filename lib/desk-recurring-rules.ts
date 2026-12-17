// RECURRING TO-DOS ON JON'S BOARD (pure; lib/__tests__/desk-recurring-rules.test.mjs). Jon 12-14 asked for two
// recurring checks on his Lighthouse board; a Claude scheduled task inserted them each morning. Restart plan (Jon
// 12-17): plain inserts move into Lighthouse with no AI. Each item is one agent_desk_tasks row a day (or on its
// weekdays), skipped when a row with the exact title already exists. Older unchecked ones stay open on purpose:
// a missed check stays visible.
// THE SWITCH: app_settings desk_recurring { on, items? }. Ships OFF. Missing items = the two Jon asked for.
//   title / detail placeholders: {yesterday} "Dec 16", {lastMonday} "Dec 8" (the Monday of last week), {today} "Dec 17"

export type RecurringItem = { key: string; title: string; detail: string; days: number[]; agent: string; area: string; priority: 'now' | 'week' | 'later' }
export type RecurringSettings = { on: boolean; items: RecurringItem[] }

export const DESK_RECURRING_KEY = 'desk_recurring'
export const DEFAULT_ITEMS: RecurringItem[] = [
  { key: 'payroll', title: "Check yesterday's W-2 payroll in Paylocity ({yesterday})",
    detail: "Ask: Check yesterday's W-2 payroll hours in Paylocity and mark done | Why: Your daily payroll check | Facts: recurring daily | Yes: Checked",
    days: [0, 1, 2, 3, 4, 5, 6], agent: 'eve', area: 'team', priority: 'now' },
  { key: 'mileage', title: "Confirm last week's mileage in Ramp (week of {lastMonday})",
    detail: "Ask: Confirm last week's mileage in Ramp and mark done | Why: Your weekly mileage check | Facts: recurring Mondays | Yes: Confirmed",
    days: [1], agent: 'eve', area: 'team', priority: 'now' },
]

const s = (v: any) => (v == null ? '' : String(v))
const AREAS = new Set(['statements', 'billables', 'email', 'slack', 'onboarding', 'guests', 'ops', 'revenue', 'marketing', 'team', 'app', 'other'])

export function mergeRecurring(v: any, agentKeys: Set<string>): RecurringSettings {
  const o = v && typeof v === 'object' ? v : {}
  const raw = Array.isArray(o.items) ? o.items : null
  const items: RecurringItem[] = []
  for (const it of (raw || DEFAULT_ITEMS).slice(0, 20)) {
    const title = s(it?.title).replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!title || /[<>]/.test(title)) continue
    const days = (Array.isArray(it?.days) ? it.days : [0, 1, 2, 3, 4, 5, 6]).map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)
    if (!days.length) continue
    const agent = agentKeys.has(s(it?.agent)) ? s(it.agent) : 'eve'
    items.push({
      key: s(it?.key).replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || title.slice(0, 30),
      title, detail: s(it?.detail).slice(0, 1000), days: Array.from(new Set(days)) as number[], agent,
      area: AREAS.has(s(it?.area)) ? s(it.area) : 'other',
      priority: it?.priority === 'week' || it?.priority === 'later' ? it.priority : 'now',
    })
  }
  return { on: o.on === true, items }
}

const md = (ymd: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(ymd + 'T12:00:00Z'))
const shift = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
export const dowOf = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay()

export function fill(t: string, today: string): string {
  const dow = dowOf(today)
  const thisMon = shift(today, -((dow + 6) % 7))
  return t.replace(/\{yesterday\}/g, md(shift(today, -1))).replace(/\{today\}/g, md(today)).replace(/\{lastMonday\}/g, md(shift(thisMon, -7)))
}

/** The rows due today, minus any whose exact title already exists. */
export function dueRows(st: RecurringSettings, today: string, existingTitles: Set<string>) {
  const dow = dowOf(today)
  return st.items.filter(i => i.days.includes(dow)).map(i => ({
    title: fill(i.title, today), detail: fill(i.detail, today) || null, agent: i.agent, state: 'needs', area: i.area,
    priority: i.priority, due: today, source: 'eve',
  })).filter(r => !existingTitles.has(r.title))
}
