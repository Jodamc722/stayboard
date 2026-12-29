// GM DESK — LOOK IT UP FIRST, ON ITS OWN (Jon 2026-12-29: "if there's urgent things, it should auto do a search to get some
// of the information without waiting for me to prompt it"). The rules are in lib/gm-desk-rules.ts (isUrgent, unitsIn,
// lookupLine, foundOf).
//
// READ-ONLY. For the units an item names (at most 2) it reads: the stay in the unit tonight (no guest name), Breezeway
// work around today, open guest issues, and the last three days of the ops channels the Eve bot is in. Nothing is
// written anywhere but the item's own receipt, nothing is posted, and no model is called, so it costs nothing to run on
// every urgent item. Codes are masked on the way in (lookupLine). Private items are never looked up.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { LOOKUP_BY, LOOKUP_MAX, isUrgent, lookedUp, lookupLine, unitsIn, itemFromRow, etDay, type Item } from './gm-desk-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const day = (v: unknown) => str(v).slice(0, 10)
const md = (d: string) => (d ? new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '')
const hm = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const DONE_TASK = /^(finished|completed?|closed|done|approved|deleted|cancel)/i

export type Found = { where: string; what: string }
export type LookupResult = { found: Found[]; units: { id: string; name: string }[]; openTasks: string[] }

let listingCache: { at: number; rows: { id: string; name: string }[] } | null = null
async function listingNames(): Promise<{ id: string; name: string }[]> {
  if (listingCache && Date.now() - listingCache.at < 10 * 60_000) return listingCache.rows
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,title').limit(2000)
  const rows = ((data || []) as any[]).map(r => ({ id: str(r.id), name: str(r.nickname) || str(r.title) })).filter(r => r.id && r.name)
  listingCache = { at: Date.now(), rows }
  return rows
}

/** Look up what Lighthouse and Slack already know about the work a text names. Never throws: a failed read is left out. */
export async function lookUp(text: string, opts: { slack?: boolean } = {}): Promise<LookupResult> {
  const sb = supabaseAdmin()
  const today = etDay()
  const found: Found[] = []
  const openTasks: string[] = []
  const units = unitsIn(text, await listingNames().catch(() => []))
  for (const u of units) {
    const from = new Date(Date.parse(today + 'T12:00:00Z') - 14 * 86400_000).toISOString().slice(0, 10)
    const [stay, work, issues] = await Promise.all([
      sb.from('guesty_reservations').select('check_in,check_out,status,source').eq('listing_id', u.id).lte('check_in', today).gt('check_out', today).limit(3).then(r => r, () => ({ data: [] } as any)),
      sb.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,finished_at,assignee_name,type_department').eq('reference_property_id', u.id).gte('scheduled_date', from).order('scheduled_date', { ascending: false }).limit(30).then(r => r, () => ({ data: [] } as any)),
      sb.from('glitches').select('overview,status,due_date,created_at').eq('listing_id', u.id).order('created_at', { ascending: false }).limit(10).then(r => r, () => ({ data: [] } as any)),
    ])
    const s = ((stay.data || []) as any[]).find(r => /confirm/i.test(str(r.status)))
    found.push({ where: 'Reservation', what: s ? `${u.name}: a guest is in the unit until ${md(day(s.check_out))}${s.source ? ', booked via ' + str(s.source) : ''}.` : `${u.name}: no guest in the unit tonight.` })
    const tasks = ((work.data || []) as any[]).filter(t => str(t.type_department) !== 'housekeeping' || !t.finished_at)
    const open = tasks.filter(t => !t.finished_at && !DONE_TASK.test(str(t.status)))
    for (const t of open.slice(0, 2)) {
      openTasks.push(str(t.id))
      found.push({ where: 'Breezeway', what: `${u.name}: "${str(t.name)}" is open, scheduled ${md(day(t.scheduled_date))}, ${str(t.assignee_name) ? 'given to ' + str(t.assignee_name) : 'nobody on it'}.` })
    }
    const doneRecent = tasks.filter(t => t.finished_at && Date.now() - Date.parse(str(t.finished_at)) < 3 * 86400_000)
    for (const t of doneRecent.slice(0, 1)) found.push({ where: 'Breezeway', what: `${u.name}: "${str(t.name)}" was finished ${hm(str(t.finished_at))}${str(t.assignee_name) ? ' by ' + str(t.assignee_name) : ''}.` })
    const gl = ((issues.data || []) as any[]).filter(g => !/^(done|resolved|closed)/i.test(str(g.status)))
    for (const g of gl.slice(0, 1)) found.push({ where: 'Guest issues', what: `${u.name}: "${str(g.overview).slice(0, 120)}", ${str(g.status) || 'open'}${g.due_date ? ', due ' + md(day(g.due_date)) : ''}.` })
    if (opts.slack !== false) {
      try {
        const { searchChannels } = await import('./eve/slack-read')
        const r: any = await searchChannels(u.name, { days: 3, maxChannels: 8, perChannel: 80 })
        for (const m of (Array.isArray(r?.matches) ? r.matches : []).slice(0, 2)) {
          found.push({ where: `Slack · ${str(m.channel)} · ${hm(str(m.at))}`, what: `${str(m.who)}: ${str(m.text).replace(/\s+/g, ' ').slice(0, 160)}` })
        }
        if (r && !r.error && !(r.matches || []).length) found.push({ where: 'Slack', what: `Nothing about ${u.name} in the ops channels in the last 3 days.` })
      } catch { /* Slack is a help, not a gate */ }
    }
  }
  return { found: found.slice(0, LOOKUP_MAX), units, openTasks }
}

/** Write a look-up onto an item's receipt, one line each, all with the same time. Returns the saved item. */
export async function saveLookup(it: Item, res: LookupResult): Promise<Item | null> {
  const at = new Date().toISOString()
  const lines = res.found.length ? res.found.map(f => ({ at, by: LOOKUP_BY, what: lookupLine(f.where, f.what) }))
    : [{ at, by: LOOKUP_BY, what: lookupLine('Look-up', 'No unit named here that Lighthouse knows, so nothing was looked up.') }]
  const receipt = [...it.receipt, ...lines].slice(-50)
  const { data } = await supabaseAdmin().from('gm_desk_items').update({ receipt, updated_at: at }).eq('id', it.id).eq('updated_at', it.updated_at).select('*')
  const row = ((data || []) as any[])[0]
  return row ? itemFromRow(row) : null
}

/** The scheduled pass after each mail run: urgent open items not looked up yet, newest first, a few a run. */
export async function lookUrgent(limit = 5): Promise<{ looked: number }> {
  const today = etDay()
  const { data } = await supabaseAdmin().from('gm_desk_items').select('*').eq('status', 'open').eq('bucket', 'needs_you').eq('private', false)
    .order('last_msg_at', { ascending: false, nullsFirst: false }).limit(60)
  const todo = ((data || []) as any[]).map(itemFromRow).filter(it => isUrgent(it, today) && !lookedUp(it)).slice(0, limit)
  let looked = 0
  for (const it of todo) {
    const res = await lookUp([it.title, it.what, it.todo, it.sender].join('\n')).catch(() => null)
    if (res && (await saveLookup(it, res).catch(() => null))) looked++
  }
  return { looked }
}
