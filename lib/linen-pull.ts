// LINEN PULL LIST, SERVER SIDE (rules: lib/linen-pull-rules). Reads the day's Breezeway departure cleans, each unit's
// beds and bathrooms from Guesty, and the next booking's guest count, then builds the per-cleaner list with the live
// linen standard. Same query as Ivy's pull_list_query.sql: Departure Clean tasks scheduled that day, not deleted,
// Botanica / Garden left out (the hotel has its own laundry). One clean per unit: a unit listed twice counts once.
//
// THE SWITCH: app_settings linen_pull { on, time, channels: { Miami: "C…", Broward: "C…", "Palm Beach": "C…" } }.
// Ships OFF. While off the cron does nothing; the list itself is always readable (admin) at /api/linen-pull.
// When on, the morning pass saves the day's list (app_settings linen_pull_last) and queues one slack_post per hub
// that has a channel set (totals + top 5 cleaners, EN then ES). No channel set = saved, not posted.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { normLinenStandard, LINEN_STANDARD_KEY } from './linens'
import { marketOf } from './segments'
import { withLabel } from './slack-label'
import { bedsFromRooms, pullList, qtyFromStandard, hubSlackText, type PullList, type PullUnit } from './linen-pull-rules'

export const LINEN_PULL_KEY = 'linen_pull'
export const LINEN_PULL_LAST_KEY = 'linen_pull_last'
const AGENT = 'Ivy, inventory'
const TZ = 'America/New_York'
const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
const s = (v: any) => (v == null ? '' : String(v))
const HUB_OF: Record<string, string> = { Miami: 'Miami', Broward: 'Broward', North: 'Palm Beach' }

export type LinenPullSettings = { on: boolean; time: string; channels: Record<string, string> }
export function mergeLinenPullSettings(v: any): LinenPullSettings {
  const o = v && typeof v === 'object' ? v : {}
  const m = /^(\d{1,2}):(\d{2})$/.exec(s(o.time).trim())
  const min = m ? Number(m[1]) * 60 + Number(m[2]) : null
  const channels: Record<string, string> = {}
  const c = o.channels && typeof o.channels === 'object' ? o.channels : {}
  for (const hub of ['Miami', 'Broward', 'Palm Beach']) { const id = s(c[hub]).trim(); if (/^[CG][A-Z0-9]{8,12}$/.test(id)) channels[hub] = id }
  return { on: o.on === true, time: min != null && min >= 5 * 60 && min <= 9 * 60 ? `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}` : '06:30', channels }
}

export async function loadPullList(day: string): Promise<PullList> {
  const db = supabaseAdmin()
  const { data: tasks, error } = await db.from('breezeway_tasks_sync')
    .select('id, name, status, assignee_name, reference_property_id, home_id, scheduled_date')
    .eq('scheduled_date', day).ilike('name', 'Departure Clean%').neq('status', 'deleted').limit(2000)
  if (error) throw new Error('breezeway tasks: ' + error.message)
  const T = ((tasks || []) as any[])
  const lids = Array.from(new Set(T.map(t => s(t.reference_property_id)).filter(Boolean)))
  const homes = Array.from(new Set(T.map(t => s(t.home_id)).filter(Boolean)))
  const [lRes, pRes, rRes, std] = await Promise.all([
    lids.length ? db.from('guesty_listings').select('id, nickname, building, address_city, bathrooms, raw').in('id', lids) : Promise.resolve({ data: [] as any[] }),
    homes.length ? db.from('breezeway_properties').select('home_id, name').in('home_id', homes) : Promise.resolve({ data: [] as any[] }),
    lids.length ? db.from('guesty_reservations').select('listing_id, check_in, status, raw').in('listing_id', lids).eq('status', 'confirmed').gte('check_in', day).order('check_in', { ascending: true }).limit(5000) : Promise.resolve({ data: [] as any[] }),
    getSetting<any>(LINEN_STANDARD_KEY, null).catch(() => null),
  ])
  const L = new Map<string, any>(((lRes as any).data || []).map((l: any) => [s(l.id), l]))
  const P = new Map<string, string>(((pRes as any).data || []).map((p: any) => [s(p.home_id), s(p.name)]))
  const next = new Map<string, { d: string; g: number | null }>()
  for (const r of ((rRes as any).data || []) as any[]) {
    const lid = s(r.listing_id)
    if (next.has(lid)) continue
    const g = Number(r?.raw?.guestsCount)
    next.set(lid, { d: s(r.check_in).slice(0, 10), g: Number.isFinite(g) && g > 0 ? g : null })
  }
  const seen = new Set<string>()
  const units: PullUnit[] = []
  for (const t of T) {
    const lid = s(t.reference_property_id)
    const l = L.get(lid)
    const unit = s(l?.raw?.nickname || l?.nickname || P.get(s(t.home_id)) || 'Unit')
    if (/(botanica|garden)/i.test(unit)) continue
    const key = lid || ('home:' + s(t.home_id))
    if (seen.has(key)) continue
    seen.add(key)
    const market = marketOf(l?.building, l?.address_city, unit)
    const nx = next.get(lid)
    units.push({
      cleaner: s(t.assignee_name) || 'Unassigned', unit, hub: HUB_OF[market] || 'Miami',
      baths: Number(l?.raw?.bathrooms ?? l?.bathrooms) || null, beds: bedsFromRooms(l?.raw?.listingRooms),
      nextGuests: nx?.g ?? null, nextArrival: nx?.d ?? null,
    })
  }
  return pullList(day, units, qtyFromStandard(std ? normLinenStandard(std) : null))
}

function etMinutes(d = new Date()): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  return Number(p.find(x => x.type === 'hour')?.value || 0) * 60 + Number(p.find(x => x.type === 'minute')?.value || 0)
}

/** The morning pass. dry: build and return the texts, save and queue nothing. */
export async function linenPullPass(opts: { dry?: boolean; day?: string } = {}): Promise<{ ok: boolean; why: string; day: string; cleans?: number; posts?: { hub: string; channel: string | null; text: string | null; queued?: boolean }[] }> {
  const st = mergeLinenPullSettings(await getSetting<any>(LINEN_PULL_KEY, null).catch(() => null))
  const today = ymdET(new Date())
  const day = opts.day && /^\d{4}-\d{2}-\d{2}$/.test(opts.day) ? opts.day : today
  if (!opts.dry) {
    if (!st.on) return { ok: true, why: 'switched off', day }
    const last = await getSettingFresh<any>(LINEN_PULL_LAST_KEY, null).catch(() => null)
    if (last && last.day === today) return { ok: true, why: 'already ran today', day }
    const [h, m] = st.time.split(':').map(Number)
    const now = etMinutes(), at = h * 60 + m
    if (now < at) return { ok: true, why: `not yet (runs at ${st.time} ET)`, day }
    if (now >= at + 180) return { ok: true, why: 'missed (more than 3 hours past the run time)', day }
  }
  const list = await loadPullList(day)
  const posts: { hub: string; channel: string | null; text: string | null; queued?: boolean }[] = []
  for (const hub of Object.keys(list.hubs)) {
    const raw = hubSlackText(list, hub, null)
    const text = raw ? withLabel(raw, AGENT) : null
    const channel = st.channels[hub] || null
    const p: { hub: string; channel: string | null; text: string | null; queued?: boolean } = { hub, channel, text }
    if (!opts.dry && text && channel) {
      const { error } = await supabaseAdmin().from('agent_ops').insert({ op: 'slack_post', dry: false, requested_by: 'linen-pull', args: { channel, text, refs: [] } })
      p.queued = !error
    }
    posts.push(p)
  }
  if (!opts.dry) await setSetting(LINEN_PULL_LAST_KEY, { day: today, at: new Date().toISOString(), list }, 'linen-pull')
  return { ok: true, why: opts.dry ? 'dry run' : 'saved', day, cleans: list.cleans, posts }
}
