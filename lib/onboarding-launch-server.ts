// THE LAUNCH CHECKLIST, KEPT (lib/onboarding-launch.ts has the rules). Server only.
// Every owner in onboarding (not archived, not finished) gets the seven rows in owner_todos, one per item, made once: a row
// someone deleted is not made again. Items Guesty can show are ticked from the listing (and unticked if it stops showing them); once a person
// ticks or unticks a row, only the short Guesty line under it still updates.
// THE DAILY SCAN: the owner-onboarding-reminders cron runs this every morning (9 and 10 AM Eastern), so an item done in
// Guesty ticks itself within a day. It also runs when the to-dos list loads (at most every two minutes) and before the
// Monday email.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { listRecords, readRecord } from './owner-onboard-server'
import { recordListings } from './onboarding-reports'
import { readRow, isComplete, type NextRow } from './owner-onboard-next'
import { LAUNCH_ITEMS, LAUNCH_AUTO_BY, detectLaunch, type LaunchListing } from './onboarding-launch'
import { checkInNotes, CF } from './unit-facts-rules'
import { readFaqSheet } from './faq-sheet'
import type { FaqHome } from './faq-sheet-rules'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
let _last = 0

export async function ensureLaunch(opts: { force?: boolean } = {}): Promise<{ added: number; ticked: number; reopened: number; faq?: string }> {
  const out: { added: number; ticked: number; reopened: number; faq?: string } = { added: 0, ticked: 0, reopened: 0 }
  if (!opts.force && Date.now() - _last < 120_000) return out
  _last = Date.now()
  const db = supabaseAdmin()
  const now = Date.now(), today = todayET()
  const rows = (await listRecords()).filter(r => r && !r.archived && r.ownerName && !isComplete(readRow(r as unknown as NextRow, today, now)))
  if (!rows.length) return out
  // the home's Guesty listings, one per unit
  const listingsOf = new Map<string, string[]>()
  await Promise.all(rows.map(async r => { const rec = await readRecord(r.code).catch(() => null); listingsOf.set(r.code, rec ? recordListings(rec) : (r.listingId ? [r.listingId] : [])) }))
  const ids = Array.from(new Set(Array.from(listingsOf.values()).flat()))
  const byId = new Map<string, LaunchListing>()
  if (ids.length) {
    const { data, error } = await db.from('guesty_listings').select('id,cii:raw->checkInInstructions,parking:raw->>parkingInstructions,trash:raw->>trashCollectedOn,integrations:raw->integrations,cf:raw->customFields').in('id', ids)
    if (error) throw new Error(error.message)
    // which guidebook each listing links to (/g/<id> in a custom field), and which listings have a live book of their own
    const links = new Map<string, string>()
    for (const l of (data || []) as any[]) {
      for (const c of Array.isArray(l.cf) ? l.cf : []) { const m = /\/g\/([0-9a-f-]{36})/i.exec(String(c?.value || '')); if (m) { links.set(String(l.id), m[1].toLowerCase()); break } }
    }
    const gIds = Array.from(new Set(links.values()))
    const books = new Map<string, any>()
    if (gIds.length) { const { data: gb } = await db.from('guidebooks').select('id,listing_id,listing_name,status').in('id', gIds); for (const b of (gb || []) as any[]) books.set(String(b.id).toLowerCase(), b) }
    const { data: own } = await db.from('guidebooks').select('listing_id').in('listing_id', ids).eq('status', 'live')
    const ownLive = new Set(((own || []) as any[]).map(b => String(b.listing_id)))
    for (const l of (data || []) as any[]) {
      const id = String(l.id)
      const cf = Array.isArray(l.cf) ? l.cf : []
      const gid = links.get(id), b = gid ? books.get(gid) : null
      byId.set(id, {
        id, checkInNotes: checkInNotes(l.cii), entry: String(cf.find((c: any) => c?.fieldId === CF.entry)?.value || ''),
        parking: l.parking, trash: l.trash, integrations: l.integrations,
        portal: !gid ? null : !b ? { state: 'missing' } : String(b.listing_id) !== id ? { state: 'other', name: String(b.listing_name || '').slice(0, 60) } : b.status === 'live' ? { state: 'live' } : { state: 'draft' },
        portalUnlinked: !gid && ownLive.has(id),
      })
    }
  }
  // the team's FAQ sheet, read only: which lines each home's building tab has (yes or no, nothing kept)
  if (byId.size) {
    const { data: uf } = await db.from('unit_faq').select('listing_id,building,unit,nickname').in('listing_id', Array.from(byId.keys()))
    const homes = new Map<string, FaqHome>()
    for (const u of (uf || []) as any[]) homes.set(String(u.listing_id), { building: String(u.building || ''), nickname: String(u.nickname || ''), unit: u.unit ? String(u.unit) : null })
    const faq = await readFaqSheet(homes, { fresh: opts.force }).catch(() => ({ read: false, byHome: new Map() } as any))
    for (const [id, l] of Array.from(byId.entries())) { l.faqRead = !!faq.read; l.faq = faq.byHome.get(id) || null }
    out.faq = faq.read ? 'read' : (faq.why || 'not read')
  }
  const { data: have, error: e2 } = await db.from('owner_todos').select('id,oo_code,checklist_key,status,done_by,detail,deleted_at,status_by_hand').in('oo_code', rows.map(r => r.code)).not('checklist_key', 'is', null)
  if (e2) throw new Error(e2.message)
  const key = (c: string, k: string) => c + ':' + k
  const existing = new Map<string, any>(((have || []) as any[]).map(x => [key(x.oo_code, x.checklist_key), x]))
  const inserts: any[] = []
  const stamp = new Date().toISOString()
  for (const r of rows) {
    const listings = (listingsOf.get(r.code) || []).map(id => byId.get(id)).filter(Boolean) as LaunchListing[]
    for (const item of LAUNCH_ITEMS) {
      const seen = detectLaunch(item.key, listings)
      const row = existing.get(key(r.code, item.key))
      if (!row) {
        inserts.push({ owner_name: r.ownerName, oo_code: r.code, property: [r.property, r.unitLabel].filter(Boolean).join(' ') || null, title: item.title, checklist_key: item.key,
          status: seen?.done ? 'done' : 'open', detail: seen?.detail || null, done_at: seen?.done ? stamp : null, done_by: seen?.done ? LAUNCH_AUTO_BY : null,
          source: 'lighthouse', created_by: 'Onboarding checklist' })
        continue
      }
      if (row.deleted_at || !seen) continue
      const p: Record<string, any> = {}
      if (row.status_by_hand) { /* a person's tick or untick stands */ }
      else if (seen.done && row.status === 'open') { p.status = 'done'; p.done_at = stamp; p.done_by = LAUNCH_AUTO_BY; out.ticked++ }
      else if (!seen.done && seen.sure && row.status === 'done' && row.done_by === LAUNCH_AUTO_BY) { p.status = 'open'; p.done_at = null; p.done_by = null; out.reopened++ }
      if ((seen.detail || null) !== (row.detail || null)) p.detail = seen.detail || null
      if (Object.keys(p).length) { p.updated_at = stamp; const { error } = await db.from('owner_todos').update(p).eq('id', row.id); if (error) throw new Error(error.message) }
    }
  }
  if (inserts.length) {
    const { error } = await db.from('owner_todos').upsert(inserts, { onConflict: 'oo_code,checklist_key', ignoreDuplicates: true })
    if (error) throw new Error(error.message)
    out.added = inserts.length
  }
  return out
}
