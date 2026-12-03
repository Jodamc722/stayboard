// THE VENDOR LIST — finding who to call (Jon, 2026-12-02: "create a vendor list in Lighthouse and have
// Eve learn. Make sure everyone gets access"). Pure, so plain node can test it
// (lib/__tests__/vendor-find.test.mjs). The Vendors page searches with it and so does Eve
// (vendor_directory in lib/eve/reach.ts), so the page and Eve can never answer differently.
//
// A person asks for a vendor the way they would say it out loud: "plumber", "the roofer", "a/c in
// Fort Lauderdale", "who does pest at Salato". So a word matches a vendor when it is in the vendor's
// name, contact, trade, area or notes, or when it is an everyday word for the vendor's trade.

import { marketLabel, tagRank } from './vendor-tags-rules'

export type VendorLite = {
  key: string; label: string; contact_name?: string | null; phone?: string | null; email?: string | null
  trade?: string | null; address?: string | null; notes?: string | null; regular?: boolean; active?: boolean
  /** The tags (lib/vendor-tags-rules): ours or new, and the markets they work in. */
  use?: string | null; markets?: string[]
}

/** Everyday words for each trade. The trade itself always matches too. */
export const TRADE_WORDS: Record<string, string[]> = {
  plumbing: ['plumber', 'plumbers', 'plumb', 'leak', 'leaks', 'pipe', 'pipes', 'drain', 'clog', 'toilet', 'water heater'],
  hvac: ['ac', 'a/c', 'a.c', 'air', 'aircon', 'cooling', 'heat', 'heating', 'conditioning', 'conditioner', 'thermostat'],
  electrical: ['electric', 'electrician', 'electricity', 'breaker', 'outlet', 'wiring'],
  appliance: ['appliances', 'washer', 'dryer', 'fridge', 'refrigerator', 'dishwasher', 'oven', 'stove', 'microwave'],
  pest: ['pests', 'bug', 'bugs', 'roach', 'roaches', 'exterminator', 'termite', 'termites', 'rodent', 'ants'],
  roofing: ['roof', 'roofs', 'roofer', 'roofers'],
  locks: ['lock', 'locksmith', 'keys'],
  cleaning: ['cleaner', 'cleaners', 'clean', 'janitorial'],
  landscaping: ['landscape', 'landscaper', 'lawn', 'garden', 'gardener', 'trees'],
  pool: ['pools', 'spa', 'jacuzzi'],
  paint: ['painter', 'painting', 'painters'],
  flooring: ['floor', 'floors', 'carpet', 'tile'],
  furniture: ['furnishing', 'furnishings', 'sofa', 'mattress'],
  general: ['handyman', 'handy', 'contractor', 'repairs'],
  staffing: ['staff', 'agency', 'temp', 'temps', 'housekeepers', 'labor'],
  linen: ['linens', 'sheets', 'towels', 'laundry', 'textiles'],
  supplies: ['supply', 'consumables', 'amenities', 'toiletries', 'soap', 'paper'],
  'fire safety': ['fire', 'extinguisher', 'extinguishers', 'alarm', 'sprinkler'],
  trash: ['bulk', 'junk', 'haul', 'hauling', 'dumpster', 'garbage', 'removal'],
  building: ['management', 'manager', 'hoa', 'association', 'front desk', 'landlord'],
}

/** The trades offered when a vendor is saved, in the order a person looks for them. */
export const TRADE_LIST = ['general', 'plumbing', 'hvac', 'electrical', 'appliance', 'pest', 'roofing', 'locks', 'cleaning', 'staffing', 'linen', 'supplies', 'fire safety', 'trash', 'building', 'landscaping', 'pool', 'paint', 'flooring', 'furniture', 'other'] as const
export const TRADE_LABEL: Record<string, string> = { hvac: 'A/C', general: 'Handyman', 'fire safety': 'Fire safety', building: 'Building' }
export const tradeLabel = (t?: string | null): string => { const k = String(t || '').trim().toLowerCase(); return !k ? '' : TRADE_LABEL[k] || k.charAt(0).toUpperCase() + k.slice(1) }

const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ​-‏‪-‮]/g, '').toLowerCase()
const STOP = new Set(['a', 'an', 'the', 'our', 'my', 'we', 'us', 'is', 'are', 'do', 'does', 'did', 'who', 'whom', 'whos', 'what', 'whats', 'which', 'for', 'in', 'at', 'on', 'of', 'to', 'with', 'and', 'or', 'call', 'use', 'number', 'phone', 'email', 'contact', 'vendor', 'vendors', 'guy', 'company', 'person', 'people', 'need', 'have', 'get', 'me', 'i', 'can', 'you', 'please', 's', 'unit', 'building', 'near'])

/** The trade an everyday word points at, or ''. "plumber" → plumbing, "a/c" → hvac. */
export function tradeOfWord(word: string): string {
  const w = fold(word).replace(/[^a-z0-9/. ]/g, '').trim()
  if (!w) return ''
  for (const t of Object.keys(TRADE_WORDS)) if (t === w || TRADE_WORDS[t].indexOf(w) >= 0) return t
  return ''
}

function words(text: string): string[] {
  // "a/c" and "a.c." are one word; everything else splits on what is not a letter or a digit.
  const t = fold(text).replace(/\ba\s*[/.]\s*c\b\.?/g, ' ac ')
  return t.split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w))
}
// The tags are searchable too: "broward plumber" finds the plumber whose area says Fort Lauderdale,
// "new locksmith" the ones never used, "favorite roofer" the one we call first.
const tagWords = (v: VendorLite) => [(v.markets || []).map(marketLabel).join(' '), v.use === 'ours' ? 'ours' : v.use === 'new' ? 'new never used' : '', v.regular ? 'favorite favourite' : ''].join(' ')
const hay = (v: VendorLite) => ' ' + fold([v.label, v.contact_name, v.trade, tradeLabel(v.trade), v.address, v.notes, tagWords(v)].filter(Boolean).join(' ')).replace(/[^a-z0-9]+/g, ' ') + ' '
function hits(v: VendorLite, w: string, h: string): boolean {
  // The start of any word in the record; a one- or two-letter word must be the whole word ("ac" is
  // not "Ace").
  if (h.indexOf(' ' + w + (w.length <= 2 ? ' ' : '')) >= 0) return true
  const t = tradeOfWord(w)
  return !!t && fold(v.trade) === t
}

/**
 * The vendors that fit what was asked, best first. Every word must fit; if nothing fits every word,
 * the vendors that fit the most words are returned instead (so "plumber in Boca" still names the
 * plumbers), and `loose` says so. No words means the whole list.
 */
export function findVendors<T extends VendorLite>(list: T[], text: string): { vendors: T[]; loose: boolean } {
  // Favorites first, then the vendors we use, then the ones nobody has tagged, then the never-used.
  const order = (a: T, b: T) => tagRank(a) - tagRank(b) || a.label.localeCompare(b.label, undefined, { numeric: true })
  const ws = words(text)
  if (!ws.length) return { vendors: list.slice().sort(order), loose: false }
  const scored = list.map(v => { const h = hay(v); return { v, n: ws.filter(w => hits(v, w, h)).length } })
  const all = scored.filter(s => s.n === ws.length).map(s => s.v)
  if (all.length) return { vendors: all.sort(order), loose: false }
  const best = Math.max(0, ...scored.map(s => s.n))
  if (!best) return { vendors: [], loose: false }
  return { vendors: scored.filter(s => s.n === best).map(s => s.v).sort(order), loose: true }
}

/** The first number in a phone field, as digits for a tel: link. "954.429.8845; 954.860.8756" → 9544298845. */
export function dialable(phone?: string | null): string {
  const first = String(phone || '').split(/[;,/]|\bor\b/i)[0] || ''
  const d = first.replace(/\D/g, '')
  return d.length === 10 ? d : d.length === 11 && d[0] === '1' ? d.slice(1) : ''
}
