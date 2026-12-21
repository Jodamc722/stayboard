// THE OWNER'S CALENDAR AND UPCOMING WORK, THE READS (lib/owner-portal-calendar-rules has the rules). Server-only.
// Shared by Jon's preview (/api/owner-portal/calendar) and the owner's overview (/api/join/<code>/overview), so both
// show exactly the same thing. Every function here returns only what an owner may see.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getMultiCalendar } from './guesty'
import { isLiveStay } from './stay-status'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { portalUnits, channelName, blockKind, buildRows, nextDay, daysFrom, workLabel, isOpenJob, type OwnerStay, type OwnerBlock, type UnitRow } from './owner-portal-calendar-rules'
import type { OORecord } from './owner-onboard'

/** THE SWITCH (Jon, 2026-12-20: "Don't make the multi calendar active … only me for now"). Off until Jon turns it on. */
const CAL_KEY = 'oo_portal_calendar'
export async function calendarOpenToOwners(fresh = false): Promise<boolean> {
  const v = await (fresh ? getSettingFresh : getSetting)<{ owners?: boolean }>(CAL_KEY, { owners: false })
  return v?.owners === true
}
export async function setCalendarOpenToOwners(on: boolean, by: string | null) { return setSetting(CAL_KEY, { owners: on, at: new Date().toISOString() }, by) }

/** THE OVERVIEW'S OWN SWITCH (Jon, 2026-12-20: "Don't show them. Keep it off but built"). Off until Jon turns it on;
 *  while off, live owners' portals stay as they were and only a superadmin sees the Overview, marked as a preview. */
const OV_KEY = 'oo_portal_overview'
export async function overviewOpenToOwners(fresh = false): Promise<boolean> {
  const v = await (fresh ? getSettingFresh : getSetting)<{ owners?: boolean }>(OV_KEY, { owners: false })
  return v?.owners === true
}
export async function setOverviewOpenToOwners(on: boolean, by: string | null) { return setSetting(OV_KEY, { owners: on, at: new Date().toISOString() }, by) }

export const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

/** The owner's units with their listing nicknames as labels. */
export async function labeledUnits(r: OORecord) {
  const units = portalUnits(r as any)
  const ids = units.map(u => u.listingId).filter(Boolean)
  const { data } = ids.length ? await supabaseAdmin().from('guesty_listings').select('id,nickname').in('id', ids) : { data: [] as any[] }
  const nick = new Map(((data || []) as any[]).map(l => [String(l.id), String(l.nickname || '')]))
  return units.map(u => ({ ...u, label: (u.listingId && nick.get(u.listingId)) || u.label }))
}

/** Night by night, for the owner's own units. Bookings from the mirror; owner stays and blocks live from Guesty. */
export async function ownerCalendar(r: OORecord, start: string, n: number): Promise<{ start: string; days: string[]; rows: UnitRow[]; blocksOk: boolean }> {
  const days = daysFrom(start, n), end = nextDay(days[days.length - 1])
  const units = await labeledUnits(r)
  const ids = units.map(u => u.listingId).filter(Boolean)
  let stays: OwnerStay[] = []
  if (ids.length) {
    const { data, error } = await supabaseAdmin().from('guesty_reservations').select('listing_id,check_in,check_out,status,source').in('listing_id', ids).lt('check_in', end).gt('check_out', start).limit(2000)
    if (error) throw new Error(error.message)
    stays = ((data || []) as any[]).filter(s => isLiveStay(s.status) && s.check_in && s.check_out).map(s => {
      const ci = String(s.check_in).slice(0, 10), co = String(s.check_out).slice(0, 10)
      return { listingId: String(s.listing_id), checkIn: ci, checkOut: co, nights: Math.max(0, Math.round((Date.parse(co) - Date.parse(ci)) / 86_400_000)), channel: /owner/i.test(String(s.source || '')) ? 'Owner' : channelName(s.source) }
    })
  }
  // only the kind of block leaves here, never its note
  const blocks: OwnerBlock[] = []
  let blocksOk = true
  if (ids.length) {
    try {
      for (const d of await getMultiCalendar(ids, start, days[days.length - 1])) {
        if (d.reservationId) continue
        if (!(d.status === 'unavailable' || d.status === 'blocked' || d.status === 'booked')) continue
        const flags = Object.keys(d.blocks || {}).filter(k => { const v = (d.blocks as any)[k]; return v === true || (v && typeof v === 'object') })
        const kind = blockKind(d.refs.map(x => x.reason), flags)
        if (kind) blocks.push({ listingId: d.listingId, date: d.date, kind })
      }
    } catch { blocksOk = false }
  }
  return { start, days, rows: buildRows(units, stays, blocks, start, n), blocksOk }
}

export type OwnerJob = { date: string; unit: string; what: string; status: 'scheduled' | 'done' }
/** Work at the owner's units: what is booked for the next 60 days, and what was finished in the last 30. Plain labels
 *  only (lib/owner-portal-calendar-rules workLabel), never the team's task names, notes, people or costs. */
export async function ownerWork(r: OORecord): Promise<{ upcoming: OwnerJob[]; recent: OwnerJob[] }> {
  const units = await labeledUnits(r)
  const ids = units.map(u => u.listingId).filter(Boolean)
  if (!ids.length) return { upcoming: [], recent: [] }
  const today = todayET()
  const shift = (n: number) => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
  const { data, error } = await supabaseAdmin().from('breezeway_tasks_sync').select('reference_property_id,type_department,name,status,scheduled_date').in('reference_property_id', ids).gte('scheduled_date', shift(-30)).lte('scheduled_date', shift(60)).limit(1000)
  if (error) throw new Error(error.message)
  const unitOf = new Map(units.map(u => [u.listingId, u.label]))
  const upcoming: OwnerJob[] = [], recent: OwnerJob[] = []
  const seen = new Set<string>()
  for (const t of (data || []) as any[]) {
    const what = workLabel(t.type_department, t.name)
    const date = String(t.scheduled_date || '').slice(0, 10)
    if (!what || !date) continue
    const unit = unitOf.get(String(t.reference_property_id)) || ''
    const key = [date, unit, what].join('|')
    if (seen.has(key)) continue
    if (date >= today && isOpenJob(t.status)) { seen.add(key); upcoming.push({ date, unit, what, status: 'scheduled' }) }
    else if (date <= today && /^finished$/i.test(String(t.status || ''))) { seen.add(key); recent.push({ date, unit, what, status: 'done' }) }
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date) || a.unit.localeCompare(b.unit))
  recent.sort((a, b) => b.date.localeCompare(a.date) || a.unit.localeCompare(b.unit))
  return { upcoming: upcoming.slice(0, 40), recent: recent.slice(0, 20) }
}
