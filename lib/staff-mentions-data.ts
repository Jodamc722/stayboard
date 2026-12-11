// GUEST REVIEWS THAT NAME A TEAM MEMBER: the loader (Jon 12-11 via Reviews). Runs inside the review sync. Reads the
// roster (staff, garden_staff) and the host senders on guest messages, matches recent reviews with lib/staff-mentions,
// and inserts new rows into staff_review_mentions as status 'new' (never overwrites one the Reviews agent has read).
// The first run (empty table) looks back 365 days; after that, 21 days (Airbnb reviews can arrive 14 days late).
// Quietly does nothing until migration 213 is applied.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { cleanText } from './api-v1-text'
import { noCodes } from './briefs/field-recap'
import { buildIndex, findMentions, mentionRow, type Person } from './staff-mentions'

const str = (v: any) => (v == null ? '' : String(v))
/** Stored quotes are scrubbed (Vic 12-11). */
export const scrubQuote = (q: string) => noCodes(cleanText(q) || '')

export async function recordStaffMentions(opts: { budgetMs?: number } = {}): Promise<{ ok: boolean; scanned: number; found: number; inserted: number; skipped?: string; error?: string }> {
  const db = supabaseAdmin()
  const started = Date.now(), budget = opts.budgetMs ?? 30_000
  const head = await db.from('staff_review_mentions').select('id', { count: 'exact', head: true })
  if (head.error) return { ok: true, scanned: 0, found: 0, inserted: 0, skipped: 'table not ready: ' + head.error.message.slice(0, 80) }
  const days = (head.count || 0) === 0 ? 365 : 21

  const people: Person[] = []
  const [st, gs, snd] = await Promise.all([
    db.from('staff').select('name').eq('active', true),
    db.from('garden_staff').select('name').eq('active', true),
    db.from('guesty_messages').select('sender_name').eq('sender', 'host').gte('sent_at', new Date(Date.now() - 180 * 86400000).toISOString()).not('sender_name', 'is', null).limit(5000),
  ])
  for (const r of (st.data || []) as any[]) if (r.name) people.push({ name: str(r.name), table: 'staff' })
  for (const r of (gs.data || []) as any[]) if (r.name) people.push({ name: str(r.name), table: 'garden_staff' })
  for (const n of Array.from(new Set(((snd.data || []) as any[]).map(r => str(r.sender_name).trim()).filter(Boolean)))) people.push({ name: n, table: 'guest_msgs' })
  const idx = buildIndex(people)
  if (!idx.size) return { ok: true, scanned: 0, found: 0, inserted: 0, skipped: 'no roster names' }

  const since = new Date(Date.now() - days * 86400000).toISOString()
  const got = await pageRows((a, b) => db.from('guesty_reviews')
    .select('id,listing_id,rating,content,channel,guest_name,created_at,received:raw->>createdAtGuesty,priv:raw->rawReview->>private_feedback')
    .gte('created_at', since).is('removed_at', null).order('id').range(a, b), 10)

  const rows: any[] = []
  for (const r of got.rows as any[]) {
    if (Date.now() - started > budget) break
    for (const m of findMentions(r.content, r.priv, idx, r.guest_name)) {
      rows.push({ ...mentionRow(str(r.id), r.rating, m, scrubQuote), listing_id: str(r.listing_id), channel: str(r.channel) || null, review_date: str(r.created_at).slice(0, 10) || null, received_at: r.received || null })
    }
  }
  if (!rows.length) return { ok: true, scanned: got.rows.length, found: 0, inserted: 0 }

  const names = new Map<string, { nickname: string; building: string }>()
  const ids = Array.from(new Set(rows.map(r => r.listing_id).filter(Boolean)))
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await db.from('guesty_listings').select('id,nickname,building').in('id', ids.slice(i, i + 100))
    for (const l of (data || []) as any[]) names.set(str(l.id), { nickname: str(l.nickname), building: str(l.building) })
  }
  const out = rows.map(({ listing_id, ...r }) => ({ ...r, unit: names.get(listing_id)?.nickname || null, building: names.get(listing_id)?.building || null }))
  let inserted = 0
  for (let i = 0; i < out.length; i += 200) {
    const { data, error } = await db.from('staff_review_mentions').upsert(out.slice(i, i + 200), { onConflict: 'review_id,staff_name', ignoreDuplicates: true }).select('id')
    if (error) return { ok: false, scanned: got.rows.length, found: out.length, inserted, error: error.message.slice(0, 160) }
    inserted += (data || []).length
  }
  return { ok: true, scanned: got.rows.length, found: out.length, inserted }
}
