// SHARED INBOX: the owner book behind the navy owner rows ("Owners in navy", inbox like Spark, Jon 2026-12-30).
// Exact addresses only, from three sources: guesty_owners (with their first listing's nickname as the unit), owners
// (the owner portal) and the owner-onboarding records (main owner and co-owners, with the home's unit). Our own domain
// never counts. Read with the service role; only names, addresses and a unit label are taken (no payout, no auth).
// Kept for 10 minutes per server instance.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { ownerBook, onboardPeople, type OwnerBook } from './mail-assist-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
let cache: { at: number; book: OwnerBook } | null = null
const TTL = 10 * 60_000

export async function getOwnerBook(): Promise<OwnerBook> {
  if (cache && Date.now() - cache.at < TTL) return cache.book
  const sb = supabaseAdmin()
  const rows: { email: unknown; name: unknown; unit?: unknown }[] = []
  try {
    const [go, po, oo] = await Promise.all([
      sb.from('guesty_owners').select('full_name,email,listing_ids').not('email', 'is', null).limit(1000),
      sb.from('owners').select('full_name,email').not('email', 'is', null).limit(1000),
      // The record is text: it is parsed here and only names, addresses and the unit are kept (never auth or payout).
      sb.from('app_settings').select('value').like('key', 'oo:%').limit(500),
    ])
    const firstIds = Array.from(new Set(((go.data || []) as any[]).map(o => (Array.isArray(o.listing_ids) ? str(o.listing_ids[0]) : '')).filter(Boolean)))
    const nick = new Map<string, string>()
    if (firstIds.length) {
      const { data } = await sb.from('guesty_listings').select('id,nickname').in('id', firstIds.slice(0, 1000))
      for (const l of (data || []) as any[]) nick.set(str(l.id), str(l.nickname).replace(/\s*-\s*\d+\s*BR.*$/i, '').trim())
    }
    for (const o of (go.data || []) as any[]) rows.push({ email: o.email, name: o.full_name, unit: nick.get(Array.isArray(o.listing_ids) ? str(o.listing_ids[0]) : '') || '' })
    for (const o of (po.data || []) as any[]) rows.push({ email: o.email, name: o.full_name })
    for (const r of (oo.data || []) as any[]) for (const p of onboardPeople(r.value)) rows.push(p)
  } catch { /* a failed read shows no owner color, never a wrong one */ }
  const book = ownerBook(rows)
  cache = { at: Date.now(), book }
  return book
}
