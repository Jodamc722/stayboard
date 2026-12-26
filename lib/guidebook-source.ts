// WHAT A GUIDEBOOK WAS WRITTEN FROM (Jon, 2026-12-18: "Guidebooks should auto be generated and stay
// updating based on changes").
//
// A fingerprint of every listing fact the guidebook writer reads (lib/guidebook-build): the Guesty
// listing's name, building, rooms, address, amenities, check-in/out times, Wi-Fi, photos, public
// description, and the guest-facing custom fields lib/guidebook-guesty sorts into the book (parking,
// trash, entry…). Reviews are left out on purpose: a new review every day would rebuild every book
// every day.
//
// The fingerprint of the facts each listing's book was last written from is kept in app_settings
// under 'guidebook_sources' as { [listingId]: { hash, bookId, at } } (no migration needed). The
// refresh job (app/api/cron/guidebook-refresh) compares it with today's to decide what to rebuild.
import 'server-only'
import { createHash } from 'crypto'
import { guideFactsFor } from '@/lib/guidebook-guesty'

export const SOURCE_KEY = 'guidebook_sources'
export type SourceEntry = { hash: string; bookId?: string; at: string }
export type SourceMap = Record<string, SourceEntry>

const LISTING_COLS = "id, title, nickname, building, unit, bedrooms, bathrooms, max_occupancy, address_full, address_city, pictures, amenities, pub:raw->publicDescription, wifiName:raw->>wifiName, wifiPassword:raw->>wifiPassword, ci:raw->>defaultCheckInTime, co:raw->>defaultCheckOutTime"

/** Same input, same order → same string, whatever order Postgres returned object keys in. */
export function stableJson(v: any): string {
  if (Array.isArray(v)) return '[' + v.map(stableJson).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stableJson(v[k])).join(',') + '}'
  return JSON.stringify(v ?? null)
}

export function fingerprint(listing: any, facts: Record<string, any> | undefined): string {
  const l = listing || {}
  const pub = l.pub || {}
  const src = {
    title: l.title, nickname: l.nickname, building: l.building, unit: l.unit,
    bedrooms: l.bedrooms, bathrooms: l.bathrooms, max_occupancy: l.max_occupancy,
    address_full: l.address_full, address_city: l.address_city,
    amenities: Array.isArray(l.amenities) ? l.amenities.map(String).sort() : [],
    pictures: Array.isArray(l.pictures) ? l.pictures.filter((u: any) => typeof u === 'string') : [],
    pub: { summary: pub.summary, space: pub.space, neighborhood: pub.neighborhood, access: pub.access, transit: pub.transit, houseRules: pub.houseRules },
    wifiName: l.wifiName, wifiPassword: l.wifiPassword, ci: l.ci, co: l.co,
    facts: facts || {},
  }
  return createHash('sha256').update(stableJson(src)).digest('hex').slice(0, 32)
}

/** Today's fingerprint for each listing id (unknown listings are left out). */
export async function sourceHashes(db: any, listingIds: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (let i = 0; i < listingIds.length; i += 200) {
    const ids = listingIds.slice(i, i + 200)
    const [{ data: rows }, facts] = await Promise.all([
      db.from('guesty_listings').select(LISTING_COLS).in('id', ids),
      guideFactsFor(db, ids).catch(() => ({} as Record<string, any>)),
    ])
    for (const r of (rows || []) as any[]) out[String(r.id)] = fingerprint(r, (facts as any)[String(r.id)]?.facts)
  }
  return out
}

export async function sourceHashFor(db: any, listingId: string): Promise<string> {
  return (await sourceHashes(db, [listingId]))[listingId] || ''
}

export async function readSourceMap(db: any): Promise<SourceMap> {
  try {
    const { data } = await db.from('app_settings').select('value').eq('key', SOURCE_KEY).limit(1)
    const v = (data || [])[0]?.value
    const o = typeof v === 'string' ? JSON.parse(v) : v
    return o && typeof o === 'object' ? o : {}
  } catch { return {} }
}

export async function writeSourceMap(db: any, map: SourceMap, by: string): Promise<void> {
  await db.from('app_settings').upsert({ key: SOURCE_KEY, value: JSON.stringify(map), updated_by: by, updated_at: new Date().toISOString() }, { onConflict: 'key' })
}

/** After a book is written: remember the facts it was written from. */
export async function recordSourceHash(db: any, listingId: string, hash: string, bookId: string): Promise<void> {
  if (!hash) return
  const map = await readSourceMap(db)
  map[listingId] = { hash, bookId, at: new Date().toISOString() }
  await writeSourceMap(db, map, 'guidebook-build')
}
