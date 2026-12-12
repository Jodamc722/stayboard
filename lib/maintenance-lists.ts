// MAINTENANCE PROCESS LISTS (Jon, 2026-12-11 2:25 PM ET: "Yes, all of it" — Gus's task-process audit). What the
// /maintenance page and the Field Run read:
//   escalations   reactive tasks the trip sweep stopped moving (moved twice, or past their type's deadline): an owner
//                 and a date are needed, decided before the huddle
//   deleted       PM, deep clean, guest-reported and inspection tasks deleted in the last 7 days (Breezeway cannot
//                 block a delete; this makes it visible)
//   closeOut      finished reactive tasks missing a photo, logged time or a cost line, by person and market, and the
//                 close-out rate per person over 7 days (Breezeway cannot block completion; the gate runs after)
//   stale         reactive tasks open 30+ days with no update, by market. Ops managers decide; nothing is auto-closed.
// Read-only. Unit names and task names only: no guest data.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { marketOf, type Market } from './segments'
import { typeOf, shouldEscalate, closeOutOf, stampedType, TYPE_RANK, type TaskType } from './task-types'

const str = (v: any) => (v == null ? '' : String(v))
const ymdET = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const DONE = /complet|finish|close|approv|done/i
const GONE = /delete|cancel/i

export type MaintRow = { id: string; listingId: string; unit: string; market: Market; name: string; type: TaskType | null; assignees: string[]; scheduled: string | null; updated: string | null; reportUrl: string | null }
export type Escalation = MaintRow & { why: string }
export type CloseOutRow = MaintRow & { finished: string; missing: string[] }
export type PersonRate = { person: string; market: Market | 'Mixed'; finished: number; closed: number; rate: number }
export type Lists = { escalations: Escalation[]; deleted: (MaintRow & { deletedAt: string | null; by: string | null })[]; closeOut: CloseOutRow[]; rates: PersonRate[]; stale: (MaintRow & { days: number })[] }

async function listings(): Promise<Map<string, { unit: string; market: Market }>> {
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,title,building,address_city').limit(1000) // one row per listing, ~290
  const m = new Map<string, { unit: string; market: Market }>()
  for (const l of (data || []) as any[]) m.set(str(l.id), { unit: str(l.nickname || l.title), market: marketOf(l.building, l.address_city, l.nickname) })
  return m
}
const names = (a: any): string[] => (Array.isArray(a) ? a.map((p: any) => str(p && typeof p === 'object' ? p.name : p).trim()).filter(Boolean) : [])

/** All four lists at once (one read of the last 90 days of maintenance tasks). */
export async function maintenanceLists(opts: { today?: string } = {}): Promise<Lists> {
  const db = supabaseAdmin()
  const today = opts.today || ymdET(Date.now())
  const since90 = ymdET(Date.now() - 90 * 86400_000)
  const [L, r, g] = await Promise.all([
    listings(),
    pageRows<any>((a, b) => db.from('breezeway_tasks_sync')
      .select('id,reference_property_id,name,status,scheduled_date,assignees,assignee_name,finished_at,total_minutes,report_url,type_department,raw')
      .ilike('type_department', '%maint%').or(`scheduled_date.gte.${since90},finished_at.gte.${since90}T00:00:00,scheduled_date.is.null`)
      .order('id').range(a, b)),
    // Guest requests in other departments (Gus + Hazel 12-12): only the ones Lighthouse typed "guest", for escalation.
    pageRows<any>((a, b) => db.from('breezeway_tasks_sync')
      .select('id,reference_property_id,name,status,scheduled_date,assignees,assignee_name,finished_at,total_minutes,report_url,type_department,raw')
      .not('type_department', 'ilike', '%maint%').ilike('raw->>description', '%Type: Guest · due%').is('finished_at', null)
      .or(`scheduled_date.gte.${since90},scheduled_date.is.null`)
      .order('id').range(a, b)),
  ])
  if (r.truncated) console.error('[maintenance-lists] read stopped early — lists may be missing rows')
  const out: Lists = { escalations: [], deleted: [], closeOut: [], rates: [], stale: [] }
  const since7 = ymdET(Date.now() - 7 * 86400_000)
  const per: Record<string, { finished: number; closed: number; markets: Set<Market> }> = {}
  for (const t of r.rows.concat(g.rows.map((x: any) => ({ ...x, _guestOnly: true })))) {
    const raw = t.raw && typeof t.raw === 'object' ? t.raw : {}
    const lid = str(t.reference_property_id)
    const l = L.get(lid)
    const desc = str(raw.description)
    const task = { name: t.name, description: desc, type_department: t.type_department }
    const type = stampedType(desc) || typeOf(task)
    const st = str(t.status).toLowerCase()
    const row: MaintRow = { id: str(t.id), listingId: lid, unit: l?.unit || 'Unknown unit', market: l?.market || 'North', name: str(t.name).replace(/^\s*\[Moved to [^\]]+\]\s*/i, ''), type, assignees: names(t.assignees).length ? names(t.assignees) : (t.assignee_name ? [str(t.assignee_name)] : []), scheduled: t.scheduled_date ? str(t.scheduled_date).slice(0, 10) : null, updated: raw.updated_at ? str(raw.updated_at) : null, reportUrl: t.report_url ? str(t.report_url) : null }
    const updatedDay = row.updated ? ymdET(Date.parse(row.updated)) : null
    if (t._guestOnly) {                                     // escalations only; close-out and stale stay maintenance's
      if (GONE.test(st) || DONE.test(st) || t.finished_at || !type) continue
      const esc = shouldEscalate({ ...task, created_at: raw.created_at }, today)
      if (esc.escalate) out.escalations.push({ ...row, why: esc.why })
      continue
    }
    if (GONE.test(st)) {
      // DELETED WORK: the kinds that should be cancelled with a reason, never deleted
      const kind = /\b(pm|preventa?tive|filter|deep[ -]?clean|inspections?|walk[- ]?through)\b/i.test(row.name) || /^\s*guest[- ]reported/i.test(row.name)
      if (kind && updatedDay && updatedDay >= since7) out.deleted.push({ ...row, deletedAt: row.updated, by: str(raw.updated_by?.name || raw.deleted_by?.name || '') || null })
      continue
    }
    if (!type) continue                                     // planned work keeps its cadence
    if (DONE.test(st) || t.finished_at) {
      const fin = t.finished_at ? ymdET(Date.parse(str(t.finished_at))) : null
      if (!fin || fin < since7) continue
      const co = closeOutOf(raw, t.total_minutes)
      const who = str(raw.finished_by?.name || t.assignee_name || row.assignees[0] || 'Unknown')
      const p = per[who] = per[who] || { finished: 0, closed: 0, markets: new Set<Market>() }
      p.finished++; if (co.ok) p.closed++; p.markets.add(row.market)
      if (!co.ok) out.closeOut.push({ ...row, assignees: [who], finished: fin, missing: co.missing })
      continue
    }
    // open reactive work
    const esc = shouldEscalate({ ...task, created_at: raw.created_at }, today)
    if (esc.escalate) out.escalations.push({ ...row, why: esc.why })
    if (updatedDay) { const days = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(updatedDay + 'T12:00:00Z')) / 86400_000); if (days >= 30) out.stale.push({ ...row, days }) }
  }
  const rank = (x: MaintRow) => (x.type ? TYPE_RANK[x.type] : 9)
  out.escalations.sort((a, b) => rank(a) - rank(b) || str(a.scheduled).localeCompare(str(b.scheduled)))
  out.closeOut.sort((a, b) => a.market.localeCompare(b.market) || str(a.assignees[0]).localeCompare(str(b.assignees[0])))
  out.stale.sort((a, b) => a.market.localeCompare(b.market) || b.days - a.days)
  out.deleted.sort((a, b) => str(b.deletedAt).localeCompare(str(a.deletedAt)))
  out.rates = Object.entries(per).map(([person, p]) => ({ person, market: p.markets.size === 1 ? Array.from(p.markets)[0] : 'Mixed' as const, finished: p.finished, closed: p.closed, rate: p.finished ? Math.round((p.closed / p.finished) * 100) : 0 }))
    .sort((a, b) => a.rate - b.rate || b.finished - a.finished)
  return out
}
