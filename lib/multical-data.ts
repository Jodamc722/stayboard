// THE MULTI-CALENDAR'S DATA — one loader, shared by the calendar and every task date picker.
//
// Jon, 2026-12-16: "when we click to assign a date to a task, it shows the checkouts (from /calendar)
// so we know when we can book the next activity. This needs to be accurate and exact."
//
// This is the body that used to live inside GET /api/schedule/multical, moved here unchanged so the
// calendar (components/ScheduleMultiCal), the add-task date picker (components/StayDatePicker via
// /api/schedule/occupancy) and the scheduler prompt planner (lib/schedule-prompt) all read the SAME
// stays and the SAME blocks with the SAME rules:
//   · live listings only (inactive/archived and the "FULL" combo listings left out), internal names
//   · reservations from the guesty_reservations mirror, isLiveStay (cancelled, declined, expired,
//     inquiries and closed never hold a unit)
//   · Guesty's own blocks from the live multi-calendar (isOpsBlock), collapsed into runs of nights
//   · dates are the reservation's own check_in / check_out dates; "today" is America/New_York
// What a day IS (checkout, turn, arrival, stay, vacant, blocked) is lib/multical-rules' dayState —
// the picker never decides that on its own.
//
// ADDED 2026-12-16: each stay carries its check-in and checkout CLOCK time (ciTime / coTime, "HH:mm"
// Eastern), read from the reservation's own Guesty timestamps (raw.checkIn / raw.checkOut, UTC) or a
// planned arrival/departure when Guesty has one. The calendar ignores them ("arrival we know is
// always 4pm"); the picker shows them, so "checkout 11am" is the reservation's, not a guess.
import 'server-only'
import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { getMultiCalendar, isOpsBlock } from '@/lib/guesty'
import { rollupBuilding } from '@/lib/optimize-score'
import { isLiveStay } from '@/lib/stay-status'
import { marketOf, type Market } from '@/lib/segments'
import { etClock } from '@/lib/occupancy-rules'

const str = (v: any) => String(v ?? '').trim()
export const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
export const isYmd = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)
export const plusDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

export type McUnit = { listingId: string; unit: string; building: string; market: Market; beds: number | null }
export type McStay = {
  id: string; listingId: string; guest: string; ci: string; co: string; nights: number; source: string | null; owner: boolean; note: string | null; isNew: boolean
  /** Check-in / checkout clock time, "HH:mm" in America/New_York; null when Guesty gave none. */
  ciTime: string | null; coTime: string | null
}
export type McBlock = { listingId: string; from: string; to: string; kind: 'owner' | 'hold'; label: string; note: string | null }
export type MultiCalCore = { today: string; start: string; days: string[]; units: McUnit[]; stays: McStay[]; blocks: McBlock[]; unsure: string[] }

/** A new booking = made in the last 36 hours, the same window the Board uses. */
const NEW_MS = 36 * 3600_000

/** Every live VR listing, with its market — the same exclusions the owner reports use. */
// Shared 5 minutes across instances (ops speed S1: one /ops load read it 5-8 times). Plain strings and numbers only,
// so the JSON round trip in unstable_cache returns the same shape. A short (failed page) or empty read is never
// shared: it goes to this caller only and the next one reads again.
export async function liveListings(): Promise<McUnit[]> {
  try { return await cachedLiveListings() }
  catch (e: any) { if (e && e.uncached) return e.uncached as McUnit[]; throw e }
}
const cachedLiveListings = unstable_cache(async (): Promise<McUnit[]> => {
  const { units, truncated } = await readLiveListings()
  if (truncated || !units.length) { const e: any = new Error('live listings not cached: short read'); e.uncached = units; throw e }
  return units
}, ['live-listings-v1'], { revalidate: 300, tags: ['listings'] })

async function readLiveListings(): Promise<{ units: McUnit[]; truncated: boolean }> {
  const db = supabaseAdmin()
  const r = await pageRows<any>((a, b) => db.from('guesty_listings').select('id,nickname,title,building,unit,bedrooms,status,address_city').order('id').range(a, b), 3)
  const units = (r.rows as any[]).filter(l => {
    const st = str(l.status).toLowerCase()
    if (['inactive', 'disabled', 'archived', 'deleted'].indexOf(st) >= 0) return false
    return !/\bfull\b/i.test(str(l.nickname || l.title))
  }).map(l => ({
    listingId: str(l.id),
    // THE INTERNAL NAME (Jon, 2026-12-07, on the calendar: "Please use internal names"). The row is named by
    // the listing's internal name in Guesty (its nickname), the name the team uses everywhere else — not
    // the bare unit field, which reads "1", "King" or "2 Bedroom" and means nothing on its own.
    unit: str(l.nickname) || str(l.title) || str(l.unit),
    building: rollupBuilding(str(l.building), str(l.nickname || l.title)) || 'Other',
    market: marketOf(l.building, l.address_city, l.nickname || l.title),
    beds: l.bedrooms == null ? null : Number(l.bedrooms),
  }))
  return { units, truncated: !!r.truncated }
}

/** Guesty notes come as a string or as { guest, other, … }; one readable line either way. */
// The team's notes live in Guesty's "Reservation Notes" custom field (lib/claim-note) — that is
// where call notes, claim lines and anything typed here land — so it is read first.
const RES_NOTES_FIELD = '695f16830cb54c001400b3ff'
function cfNotes(cf: any): string {
  const arr = Array.isArray(cf) ? cf : []
  const f = arr.find((c: any) => String(c?.fieldId?._id || (typeof c?.fieldId === 'string' ? c.fieldId : '') || c?._id || '') === RES_NOTES_FIELD || /reservation[_ ]?notes/i.test(String(c?.fieldName || '')))
  return f && typeof f.value === 'string' ? f.value.trim() : ''
}
function noteText(col: any, raw: any, cf?: any): string | null {
  const parts: string[] = []
  const team = cfNotes(cf)
  if (team) parts.push(team)
  if (typeof col === 'string' && col.trim()) parts.push(col.trim())
  if (raw && typeof raw === 'object') {
    for (const v of Object.values(raw)) { if (typeof v === 'string' && v.trim() && parts.indexOf(v.trim()) < 0) parts.push(v.trim()) }
  } else if (typeof raw === 'string' && raw.trim() && parts.indexOf(raw.trim()) < 0) parts.push(raw.trim())
  const t = parts.join('\n').trim()
  return t ? t.slice(0, 1500) : null
}

/** A planned arrival/departure Guesty may carry ("13:00"); null when absent or unreadable. */
function hhmm(v: any): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(str(v))
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2])
  return h < 24 && mi < 60 ? String(h).padStart(2, '0') + ':' + m[2] : null
}

/**
 * The calendar's stays and blocks for `days` days from `start`. With `listingIds`, only those units
 * (still only live ones — a unit the calendar does not show is reported in `unsure`, and its stays
 * are still read so a picker on it is never blank-and-wrong).
 */
export async function loadMultiCal(opts: { start: string; days: number; listingIds?: string[]; maxDays?: number }): Promise<MultiCalCore> {
  const today = ymdET(new Date())
  const start = isYmd(opts.start) ? opts.start : plusDays(today, -2)
  const n = Math.min(opts.maxDays || 42, Math.max(1, Math.floor(opts.days) || 21))
  const days = Array.from({ length: n }, (_, i) => plusDays(start, i))
  const last = days[days.length - 1]
  const unsure: string[] = []
  let units = (await liveListings())
    .sort((a, b) => a.market.localeCompare(b.market) || a.building.localeCompare(b.building) || a.unit.localeCompare(b.unit, 'en', { numeric: true }))
  let ids = units.map(u => u.listingId)
  if (opts.listingIds && opts.listingIds.length) {
    const want = Array.from(new Set(opts.listingIds.map(str).filter(Boolean)))
    units = units.filter(u => want.indexOf(u.listingId) >= 0)
    const missing = want.filter(id => !units.some(u => u.listingId === id))
    if (missing.length) unsure.push(missing.length + ' unit(s) are not on the calendar (inactive or not a live listing)')
    ids = want
  }
  const db = supabaseAdmin()
  const [res, cal] = await Promise.all([
    pageRows<any>((a, b) => db.from('guesty_reservations')
      .select('id,listing_id,check_in,check_out,status,guest_name,source,nights,created_at,notes,raw_notes:raw->notes,custom_fields,ci_at:raw->>checkIn,co_at:raw->>checkOut,planned_in:raw->>plannedArrival,planned_out:raw->>plannedDeparture')
      .in('listing_id', ids).gte('check_out', start).lte('check_in', last).order('id').range(a, b), 10),
    getMultiCalendar(ids, start, last).catch(() => null),
  ])
  if (res.truncated) unsure.push('some reservations could not be read')
  if (!cal) unsure.push('Guesty blocks could not be read — owner stays and holds may be missing')
  const now = Date.now()
  const stays: McStay[] = []
  for (const r of (res.rows as any[])) {
    if (!isLiveStay(r.status)) continue
    const ci = str(r.check_in).slice(0, 10), co = str(r.check_out).slice(0, 10)
    if (!ci || !co) continue
    const t = Date.parse(str(r.created_at))
    stays.push({
      id: str(r.id), listingId: str(r.listing_id), guest: str(r.guest_name) || 'Guest', ci, co,
      nights: Number(r.nights) || Math.max(1, Math.round((Date.parse(co) - Date.parse(ci)) / 86400000)),
      source: r.source ? str(r.source) : null, owner: /^owner/i.test(str(r.source)),
      note: noteText(r.notes, r.raw_notes, r.custom_fields),
      isNew: Number.isFinite(t) && now - t <= NEW_MS,
      ciTime: hhmm(r.planned_in) || etClock(r.ci_at, ci),
      coTime: hhmm(r.planned_out) || etClock(r.co_at, co),
    })
  }
  // Guesty blocks (not reservations), collapsed into runs of nights with their label and note.
  const byL: Record<string, { d: string; label: string; note: string | null; occupied: boolean; ref: string }[]> = {}
  for (const d of (cal || [])) {
    if (!isOpsBlock(d)) continue
    const ref = d.refs?.[0]
    const label = (ref?.reason || 'Blocked').slice(0, 40)
    const note = (ref?.note || d.note || null)
    const keys = Object.keys(d.blocks || {}).filter(k => (d.blocks as any)[k]).map(k => k.toLowerCase())
    const occupied = keys.includes('o') || String(ref?.type || '').toLowerCase() === 'o' || /owner|stay|guest|family|friend|tenant|personal use/i.test(label + ' ' + (note || ''))
    ;(byL[d.listingId] = byL[d.listingId] || []).push({ d: d.date, label, note: note ? String(note).slice(0, 300) : null, occupied, ref: ref?.id || label + (note || '') })
  }
  const blocks: McBlock[] = []
  for (const lid of Object.keys(byL)) {
    const list = byL[lid].sort((x, y) => x.d.localeCompare(y.d))
    let cur: McBlock | null = null, curRef = ''
    for (const x of list) {
      if (cur && curRef === x.ref && plusDays(cur.to, 1) === x.d) { cur.to = x.d; continue }
      cur = { listingId: lid, from: x.d, to: x.d, kind: x.occupied ? 'owner' : 'hold', label: x.label, note: x.note }
      curRef = x.ref
      blocks.push(cur)
    }
  }
  return { today, start, days, units, stays, blocks, unsure }
}
