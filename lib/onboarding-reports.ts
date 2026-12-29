// ONE PROCESS: ONBOARDING → REPORT → APPROVAL → THE OWNER'S PORTAL (Jon, 2026-12-29). Server only; the rules are
// lib/onboarding-progress.ts.
//
//   the onboarding record (app_settings 'oo:<code>')  →  the report's "Where your onboarding stands" slide
//   the report (owner_reports, kind 'onboarding', oo_code)  →  waiting → approved by Jon, or sent back with a note
//   the approved copy (owner_reports.approved_content)  →  the Reports tab of that one owner's portal, /join/<code>
//
// NOTHING BUT THE APPROVED COPY EVER LEAVES FOR AN OWNER. Every read an owner can reach goes through approvedReports /
// approvedReport below, which select on the owner's own code AND an approval, and return approved_content, never content.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { readRecord, listRecords, itemsFor, ownerItems, validCode } from './owner-onboard-server'
import { unitsOf, unitName, stockOf, type OORecord } from './owner-onboard'
import { unitListing } from './owner-onboard-listings'
import { isProtected } from './owner-onboard-auth'
import { buildProgress, applyProgress, progressChanged, ownerCopy, reportState, type Facts, type ProgressSection } from './onboarding-progress'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const dayET = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t)) : '' }

/** The Guesty listings on an onboarding, one per unit that has one. */
export function recordListings(r: OORecord): string[] {
  const units = unitsOf(r)
  const ids = units.length ? units.map((h, i) => unitListing(r.attach.listingId, h, i)) : [unitListing(r.attach.listingId, null, 0)]
  return Array.from(new Set(ids.filter(Boolean)))
}

/** The walkthrough and the onboarding clean, from the team's jobs. Plain labels only: a job's own name, notes, people
 *  and cost stay with the team. */
async function onboardingWork(r: OORecord): Promise<Facts['work']> {
  const units = unitsOf(r)
  const nameOf = new Map<string, string>()
  if (units.length) units.forEach((h, i) => { const id = unitListing(r.attach.listingId, h, i); if (id) nameOf.set(id, units.length > 1 ? unitName(h, i) : '') })
  else for (const id of recordListings(r)) nameOf.set(id, '')
  const ids = Array.from(nameOf.keys())
  if (!ids.length) return []
  const { data, error } = await supabaseAdmin().from('breezeway_tasks_sync').select('reference_property_id,type_department,name,status,scheduled_date').in('reference_property_id', ids).ilike('name', '%onboarding%').limit(300)
  if (error) throw new Error(error.message)
  const out: Facts['work'] = [], seen = new Set<string>()
  for (const t of (data || []) as any[]) {
    const n = String(t.name || ''), st = String(t.status || ''), date = String(t.scheduled_date || '').slice(0, 10)
    if (/delet|cancel|void/i.test(st) || !date || /post[\s\-_]*onboarding|ready check/i.test(n)) continue
    const dept = String(t.type_department || '').toLowerCase()
    const what = dept === 'inspection' ? 'Walkthrough of the home' : /clean|limpieza/i.test(n) ? 'Onboarding clean' : /walk|inspect|inventory/i.test(n) ? 'Walkthrough of the home' : dept === 'maintenance' ? 'Maintenance visit' : ''
    if (!what) continue
    const unit = nameOf.get(String(t.reference_property_id)) || '', done = /^(finished|closed|approved)$/i.test(st)
    const key = [what, unit, date, done].join('|')
    if (seen.has(key)) continue
    seen.add(key); out.push({ what, unit, date, done })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** The short list of plain facts a report may carry (lib/onboarding-progress Facts). Built field by field on purpose:
 *  a new field on the record stays out of reports until somebody adds it here. */
export async function factsOf(r: OORecord): Promise<Facts> {
  const units = unitsOf(r)
  let supplies: Facts['supplies'] = null
  if (r.custom.askSupplies !== false && r.home) {
    try {
      const st = ownerItems(await itemsFor(r)).map(i => stockOf(r, i)).filter(s => s.decision !== 'no-buy')
      const known = st.filter(s => s.onHand != null)
      const have = known.filter(s => (s.onHand || 0) >= s.need).length
      supplies = { total: st.length, have, toGet: known.length - have, toCheck: st.length - known.length, answered: known.length > 0 }
    } catch { supplies = null }
  }
  const o = r.order && r.order.status !== 'draft' ? r.order : null
  return {
    today: todayET(),
    paperworkOnly: !!r.custom.paperworkOnly,
    notAsked: [...(r.custom.askSupplies === false ? ['supplies'] : []), ...(r.custom.askPayout === false ? ['paperwork'] : [])],
    steps: r.steps.map(s => ({ key: s.key, status: s.status, date: s.date })),
    units: units.map((h, i) => ({ label: unitName(h, i), bedrooms: h.bedrooms, bathrooms: h.bathrooms, guests: h.guests, beds: { ...h.beds }, sofaBed: !!h.sleeper, washer: !!h.washer })),
    liveDate: r.deal?.liveDate || '',
    callAt: r.call?.at || '',
    supplies,
    order: !o ? '' : o.status === 'approved' ? (o.review?.self ? 'self' : 'approved') : o.status === 'changes' ? 'changes' : 'sent',
    walkedOn: r.walk?.doneAt ? dayET(r.walk.doneAt) : '',
    work: await onboardingWork(r).catch(() => []),
  }
}
export const progressOf = async (r: OORecord): Promise<ProgressSection> => buildProgress(await factsOf(r))

/** The onboarding a set of listings belongs to: exactly one active record that has every one of them, else null. */
export async function recordForListings(ids: string[]): Promise<OORecord | null> {
  const want = Array.from(new Set(ids.map(String).filter(Boolean)))
  if (!want.length) return null
  const rows = (await listRecords()).filter(x => !x.archived).slice(0, 200)
  const recs = (await Promise.all(rows.map(x => readRecord(x.code).catch(() => null)))).filter((r): r is OORecord => !!r)
  const hits = recs.filter(r => { const have = new Set(recordListings(r)); return want.every(id => have.has(id)) })
  return hits.length === 1 ? hits[0] : null
}

const COLS = 'id, code, title, scope_label, listing_ids, theme, created_by, created_at, updated_at, oo_code, approval, approval_note, approval_by, approval_at, approved_by, approved_at'
/** Before migration 260 the columns are not there: the pages say so instead of failing. */
export const notMigrated = (msg: string) => /oo_code|approv|schema cache/i.test(msg) && /does not exist|could not find|schema cache/i.test(msg)

export type TeamReport = {
  id: string; code: string; title: string; updatedAt: string; createdAt: string; createdBy: string
  state: ReturnType<typeof reportState>['state']; inPortal: boolean; edited: boolean
  note: string; by: string; at: string; approvedAt: string; approvedBy: string
  /** the onboarding has moved since the report last read it */ behind: boolean; hasProgress: boolean
}
const idsOf = (row: any): string[] => (Array.isArray(row?.listing_ids) ? row.listing_ids.map(String).filter(Boolean) : [])
export const isOnboardingReport = (row: any) => String(row?.content?.meta?.kind || '') === 'onboarding'

export const teamRow = (row: any, now: ProgressSection | null): TeamReport => ({
  id: row.id, code: row.code, title: row.title, updatedAt: row.updated_at, createdAt: row.created_at, createdBy: row.created_by || '',
  ...reportState(row), note: row.approval_note || '', by: row.approval_by || '', at: row.approval_at || '', approvedAt: row.approved_at || '', approvedBy: row.approved_by || '',
  hasProgress: !!row.content?.progress, behind: !!now && progressChanged(row.content?.progress || null, now),
})

/** The team's list for one onboarding: its reports, and reports about the same units that are not connected yet. */
export async function teamReports(r: OORecord): Promise<{ reports: TeamReport[]; loose: { id: string; code: string; title: string; createdAt: string }[]; ready: boolean }> {
  const db = supabaseAdmin()
  const mine = await db.from('owner_reports').select(COLS + ', content').eq('oo_code', r.code).order('created_at', { ascending: false }).limit(30)
  if (mine.error) { if (notMigrated(mine.error.message)) return { reports: [], loose: [], ready: false }; throw new Error(mine.error.message) }
  const now = await progressOf(r).catch(() => null)
  const have = recordListings(r)
  let loose: { id: string; code: string; title: string; createdAt: string }[] = []
  if (have.length) {
    const { data } = await db.from('owner_reports').select('id, code, title, listing_ids, created_at, kind:content->meta->>kind').is('oo_code', null).eq('content->meta->>kind', 'onboarding').order('created_at', { ascending: false }).limit(100)
    loose = ((data || []) as any[]).filter(x => { const ids = idsOf(x); return ids.length > 0 && ids.every(id => have.includes(id)) }).slice(0, 5).map(x => ({ id: x.id, code: x.code, title: x.title, createdAt: x.created_at }))
  }
  return { reports: ((mine.data || []) as any[]).map(x => teamRow(x, now)), loose, ready: true }
}

export async function reportRow(id: string): Promise<any | null> {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return null
  const { data, error } = await supabaseAdmin().from('owner_reports').select(COLS + ', content').eq('id', id).limit(1)
  if (error) throw new Error(error.message)
  return ((data || []) as any[])[0] || null
}

/** A report may only sit on an onboarding that holds every unit it is about. '' = fine. */
export function wrongUnits(row: any, r: OORecord): string {
  const have = new Set(recordListings(r)), ids = idsOf(row)
  return ids.every(id => have.has(id)) ? '' : 'This report covers a unit that is not on this owner’s onboarding. Attach the unit to the onboarding first, or make a new report from it.'
}
/** Why this owner’s portal cannot take a report yet. '' = it can. */
export function portalBlocked(r: OORecord): string {
  if (r.archived) return 'This onboarding is archived, so its portal is closed. Restore it first.'
  // with no email there is no sign-in: the link itself opens the page, for whoever holds it
  if (!isProtected(r)) return 'This owner has no email on file, so their portal has no sign-in. Add their email first.'
  return ''
}

const now = () => new Date().toISOString()
/** Writes only if nobody has saved the report since `seen`: what was looked at is what is changed. */
async function writeIfSame(id: string, seen: string, patch: Record<string, any>): Promise<{ ok: boolean; changed?: boolean; error?: string }> {
  const { data, error } = await supabaseAdmin().from('owner_reports').update(patch).eq('id', id).eq('updated_at', seen).select('id')
  if (error) return { ok: false, error: error.message }
  return (data || []).length ? { ok: true } : { ok: false, changed: true, error: 'The report was changed a moment ago. Look at it again, then try once more.' }
}

/** Put the latest progress into a report (also what connecting one does). */
export async function putProgress(row: any, r: OORecord, connect = false) {
  const content = applyProgress(row.content || {}, await progressOf(r))
  if (connect && content.hero && !String(content.hero.preparedFor || '').replace(/^Prepared for the owners of.*$/i, '').trim() && r.custom.ownerName) content.hero.preparedFor = 'Prepared for ' + r.custom.ownerName
  return writeIfSame(row.id, row.updated_at, { content, updated_at: now(), ...(connect ? { oo_code: r.code, approval: null, approval_note: null, approval_by: null, approval_at: null, approved_content: null, approved_by: null, approved_at: null } : {}) })
}
export async function approveReport(row: any, by: string) {
  const at = now()
  // the title and look are part of what was approved, so a later rename or theme change waits for the next approval too
  const approved = { ...ownerCopy(row.content || {}), portal: { title: row.title, theme: row.theme, scopeLabel: row.scope_label } }
  return writeIfSame(row.id, row.updated_at, { approved_content: approved, approved_by: by, approved_at: at, updated_at: at, approval: null, approval_note: null, approval_by: by, approval_at: at })
}
export async function setApproval(row: any, approval: 'waiting' | 'changes' | null, by: string, note = '') {
  const { error } = await supabaseAdmin().from('owner_reports').update({ approval, approval_note: note || null, approval_by: by, approval_at: now() }).eq('id', row.id)
  return error ? { ok: false, error: error.message } : { ok: true }
}
export async function takeDown(row: any, by: string) {
  const { error } = await supabaseAdmin().from('owner_reports').update({ approved_content: null, approved_by: null, approved_at: null, approval: null, approval_note: null, approval_by: by, approval_at: now() }).eq('id', row.id)
  return error ? { ok: false, error: error.message } : { ok: true }
}

// ── WHAT AN OWNER CAN REACH ─────────────────────────────────────────────────
export type OwnerReport = { id: string; title: string; approvedAt: string; progress: { done: number; total: number } | null }
const portalTitle = (p: any, fallback: string) => String(p?.title || fallback || 'Your onboarding report')

/** The approved reports on one owner's portal, newest first. */
export async function approvedReports(code: string): Promise<OwnerReport[]> {
  if (!validCode(code)) return []
  const { data, error } = await supabaseAdmin().from('owner_reports').select('id, approved_at, approved_content').eq('oo_code', code).not('approved_at', 'is', null).not('approved_content', 'is', null).order('approved_at', { ascending: false }).limit(20)
  if (error) { if (notMigrated(error.message)) return []; throw new Error(error.message) }
  return ((data || []) as any[]).map(x => ({ id: x.id, title: portalTitle(x.approved_content?.portal, ''), approvedAt: x.approved_at, progress: x.approved_content?.progress ? { done: Number(x.approved_content.progress.done) || 0, total: Number(x.approved_content.progress.total) || 0 } : null }))
}
/** One approved report, as the report page reads it. The approved copy stands in for the content; the live content is
 *  not even selected. */
export async function approvedReport(code: string, id: string): Promise<any | null> {
  if (!validCode(code) || !/^[0-9a-f-]{36}$/i.test(String(id || ''))) return null
  const { data, error } = await supabaseAdmin().from('owner_reports').select('id, code, listing_ids, period_start, period_end, as_of, approved_at, approved_content').eq('oo_code', code).eq('id', id).not('approved_at', 'is', null).not('approved_content', 'is', null).limit(1)
  if (error) return null
  const x = ((data || []) as any[])[0]
  if (!x) return null
  const { portal, ...content } = x.approved_content
  const { approved_content: _a, ...rest } = x
  void _a
  return { ...rest, content, title: portalTitle(portal, ''), theme: portal?.theme || 'capri', scope_label: portal?.scopeLabel || '', status: 'draft' }
}
