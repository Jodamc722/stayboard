// THE "STAY" GUEST GUIDE: what it shows and what it hides (Mia's design spec + Lucy's content audit, 12-11).
// Pure, so the rules are tested (lib/__tests__/guide-stay.test.mjs). components/GuideStay renders these.
//
//   · One navy "Stay" look for every book. The stored theme is ignored.
//   · The hero name is sections.guestName. It never falls back to the Guesty nickname, listing_name or title
//     (those are internal: "17WEST Spacious 3BR with Balcony - 502"); without it, the building name.
//   · No staff placeholders ("[ASK]", "Confirm nearest beach", "Ask which neighborhood", "[HIDE until CCS]"):
//     a row, step or section holding one is hidden.
//   · House rules are the short rows (sections.rulesShort), never the long Airbnb paragraph.
//   · "Good to know" short rows (sections.goodToKnow) replace the long amenity grids.

export const str = (v: any): string => (typeof v === 'string' ? v.trim() : (v && typeof v === 'object' && typeof v.body === 'string') ? v.body.trim() : '')

/** Text written for staff, not guests. Anything matching is never shown. */
export const PLACEHOLDER = /\[(?:ask|hide|ccs|tbd|hank|todo|confirm)[^\]]*\]|\bconfirm (?:with|nearest|the|which)\b|\bask (?:which|the team|ccs)\b|\bTBD\b|\bto be confirmed\b|\bhank (?:adds|to)\b|\blorem ipsum\b|\bplaceholder\b/i
export const isPlaceholder = (s: any) => PLACEHOLDER.test(String(s || ''))
/** The text, or '' when it is empty or a placeholder. */
/** Only https links may reach an href (Vic, PR 293): blocks javascript:, data:, etc. */
export function safeHttps(u: unknown): string {
  const v = typeof u === 'string' ? u.trim() : ''
  // Vic 12-11: these land in href and in CSS url("…"), so no quote, paren, backslash or whitespace either.
  return /^https:\/\/[^\s"'()\\<>]+$/i.test(v) ? v : ''
}

export const clean = (v: any): string => { const t = str(v); return t && !isPlaceholder(t) ? t : '' }

/** "4:00 PM" → "4 PM", "16:00" → "4 PM", "10:30 am" → "10:30 AM". Anything else is returned trimmed. */
export function normTime(v: any): string {
  const t = str(v)
  if (!t) return ''
  let m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?$/i)
  if (m) { const h = Number(m[1]), mm = m[2] && m[2] !== '00' ? ':' + m[2] : ''; return `${h}${mm} ${m[3].toUpperCase()}M` }
  m = t.match(/^(\d{1,2}):(\d{2})$/)
  if (m) { let h = Number(m[1]); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}${m[2] !== '00' ? ':' + m[2] : ''} ${ap}` }
  return t
}

/** The name on the hero. sections.guestName, else the building, else "Your stay". Never the nickname or title. */
export function guestName(gb: any): string {
  const s = gb?.sections || {}
  return clean(s.guestName) || clean(gb?._building) || 'Your stay'
}
/** "Studio for 2 · Fort Lauderdale" (sections.guestSubtitle). Empty when not set. */
/** The hero's second line: sections.guestSubtitle, else the book's cover subtitle in title case (Mia 12-11: never empty when we have one). */
export function guestSubtitle(gb: any, fallback?: string): string {
  const own = clean(gb?.sections?.guestSubtitle)
  if (own) return own
  const f = clean(fallback)
  return f ? f.toLowerCase().replace(/(^|[\s·/-])([a-z])/g, (_m, a, b) => a + b.toUpperCase()) : ''
}

// ── Hero heading (Mia 12-11): the building's display name, never a street number or a lower-cased slug ──
const TYPE_WORD = /^(stu|studio|suite|loft|ph|penthouse|\d*b(r|d)?|\d+br)$/i
const hasLetter = (x: string) => /[A-Za-z]/.test(x)
/** "17WEST", "Lucerne" (from "101/2 Lucerne - STU" when Guesty's building is just "101"), "Arya" ("Arya 1002"). */
export function stayBuilding(gb: any): string {
  const b = clean(gb?._building), nick = clean(gb?._nickname)
  if (hasLetter(b)) return b.split(/\s+/).filter(w => !/^\d+[A-Za-z]?$/.test(w)).join(' ') || b
  const words = nick.replace(/\s+-\s+/g, ' ').split(/\s+/).filter(w => /^[A-Za-z][A-Za-z'&.]{2,}$/.test(w) && !TYPE_WORD.test(w))
  return words.join(' ') || b
}
/** "502", "2" (Lucerne "101/2"), "1418/1", "" (Oasis). Guesty's unit field first, else the number in the nickname. */
export function stayUnit(gb: any): string {
  const b = clean(gb?._building), nick = clean(gb?._nickname).replace(/\s+-\s+.*$/, '')
  if (b && !hasLetter(b)) { const m = nick.match(new RegExp('^' + b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[/-]\\s*(\\w+)')); if (m) return m[1] }
  const m = nick.match(/(?:^|\s)(\d{1,5}[A-Za-z]?(?:[/-]\d{1,3})?)(?:\s|$)/)
  if (m) return m[1]
  const u = clean(gb?._unitField).split(/\s+/)[0] || ''
  return /^\d{1,5}[A-Za-z]?$/.test(u) ? u : ''
}
/** The hero: "Welcome to <name>" and "Unit 2 · Lake Worth Beach". The book's own guestName/guestSubtitle win. */
export function stayHeading(gb: any, fallbackSub?: string): { name: string; sub: string } {
  const s = gb?.sections || {}
  const name = clean(s.guestName) || stayBuilding(gb) || 'Your stay'
  const own = clean(s.guestSubtitle)
  if (own) return { name, sub: own }
  const unit = stayUnit(gb), city = clean(gb?._city)
  const sub = [unit ? 'Unit ' + unit : '', city].filter(Boolean).join(' · ')
  return { name, sub: sub || guestSubtitle(gb, fallbackSub) }
}

// ── Photos (Jon 12-11: "show the unit's photos"; Lucy + Mia rules) ──
export type PhotoMeta = { url: string; category?: string; coverWorthy?: boolean; hasText?: boolean; overlayText?: boolean; sceneText?: boolean; showsLock?: boolean; collage?: boolean; quality?: number }
/**
 * PHOTO TEXT TAGS (Lucy + Lola 12-11: the old hasText tag fired on wall art and signs, so Oasis lost most of its photos).
 * overlayText = text laid OVER the photo (captions, watermarks, banners, badges, screenshots): blocks it.
 * sceneText = text that is part of the room (wall art, a sign, a book spine): allowed.
 * showsLock = a keypad, lockbox, key safe or any visible code: ALWAYS blocks (Vic).
 * collage always blocks. Books tagged before the split have only hasText, which still blocks until they are re-tagged.
 */
export function blocksPhoto(p: any): boolean {
  if (!p || typeof p !== 'object') return true
  if (p.collage === true || p.showsLock === true) return true
  if (typeof p.overlayText === 'boolean') return p.overlayText
  return p.hasText === true
}
/**
 * ONE PHOTO RULE FOR EVERY VERSION (Jon, 2026-12-18: "Should have photos and best photos, never use photos with
 * tags or collages"). The digital guide, the magazine, the 1-pager and the classic guide all place photos
 * through this:
 *   · clean(u): never a photo blocksPhoto refuses (text over it, a collage, a lock or code), never a map, logo
 *     or appliance close-up on a page, never one rated 1–2. A photo the tagger never saw is refused too
 *     whenever the book has tags at all.
 *   · ranked: every clean photo, best first (room and view shots, then cover-worthy, then the tagger's rating).
 *   · cover(assigned): the saved cover only when it is clean AND cover-worthy (or nothing cover-worthy exists);
 *     otherwise the best cover-worthy clean photo, else the best clean one.
 *   · slot(u, used): the saved photo when clean, else the best clean photo not used yet.
 */
const SCENE_CATS = ['bedroom', 'living', 'kitchen', 'dining', 'bathroom', 'pool', 'beach', 'view', 'exterior', 'amenity']
const NOT_ON_A_PAGE = ['map', 'logo', 'appliance']
export function photoRules(s: any): { clean: (u: unknown) => boolean; ranked: string[]; cover: (assigned?: unknown) => string | null; slot: (u: unknown, used: string[]) => string | null } {
  const metaArr: any[] = Array.isArray(s?._photoMeta) ? s._photoMeta : []
  const byUrl: Record<string, any> = {}
  for (const m of metaArr) if (m && typeof m.url === 'string') byUrl[m.url] = m
  const tagged = metaArr.length > 0
  const clean = (u: unknown): boolean => {
    const v = safeHttps(u)
    if (!v) return false
    const m = byUrl[v] || byUrl[String(u)]
    if (!m) return !tagged
    if (blocksPhoto(m) || m.dead === true) return false
    if (NOT_ON_A_PAGE.indexOf(String(m.category || '')) >= 0) return false
    return Number(m.quality ?? 3) > 2
  }
  const score = (m: any) => (SCENE_CATS.indexOf(String(m.category || '')) >= 0 ? 100 : 0) + (m.coverWorthy ? 10 : 0) + Number(m.quality ?? 3)
  const cleanMeta = metaArr.filter(m => m && clean(m.url)).sort((a, b) => score(b) - score(a))
  const ranked = cleanMeta.map(m => String(m.url))
  if (!tagged) for (const p of (Array.isArray(s?._photos) ? s._photos : [])) { const v = safeHttps(typeof p === 'string' ? p : p?.url || p?.original); if (v && ranked.indexOf(v) < 0) ranked.push(v) }
  const worthy = cleanMeta.filter(m => m.coverWorthy).map(m => String(m.url))
  const cover = (assigned?: unknown): string | null => {
    const a = safeHttps(assigned)
    if (a && clean(a) && (!tagged || byUrl[a]?.coverWorthy || !worthy.length)) return a
    return worthy[0] || ranked[0] || null
  }
  const slot = (u: unknown, used: string[]): string | null => {
    const v = safeHttps(u)
    if (v && clean(v)) return v
    return ranked.find(x => used.indexOf(x) < 0) || null
  }
  return { clean, ranked, cover, slot }
}

const okPhoto = (p: any): p is PhotoMeta => !!p && typeof p.url === 'string' && !!safeHttps(p.url) && !blocksPhoto(p)
/** Row key → photo categories that may illustrate it. */
export const ROW_PHOTO: Record<string, string[]> = { pool: ['pool'], beach: ['beach'], laundry: ['laundry', 'appliance', 'kitchen'], parking: ['exterior'] }
/**
 * cover: the assigned cover unless it has text or is a collage, else the best cover-worthy photo.
 * strip: up to 6 more cover-worthy photos (best first, one per category before repeats); empty if fewer than 3.
 * rows: one thumbnail per Good-to-know row whose category matches. entry: an exterior photo for Getting in step 1.
 * Never a photo that blocksPhoto refuses (overlay text, a lock or code, a collage).
 */
export function photoSet(s: any): { cover: string | null; strip: string[]; rows: Record<string, string>; entry: string | null; allow: (u: unknown) => string | null } {
  const rules = photoRules(s)
  const meta: PhotoMeta[] = (Array.isArray(s?._photoMeta) ? s._photoMeta : []).filter(okPhoto).filter((p: PhotoMeta) => rules.clean(p.url))
  const bad = new Set((Array.isArray(s?._photoMeta) ? s._photoMeta : []).filter((p: any) => p && typeof p.url === 'string' && blocksPhoto(p)).map((p: any) => p.url))
  const best = (xs: PhotoMeta[]) => xs.slice().sort((a, b) => (b.quality || 0) - (a.quality || 0))
  const worthy = best(meta.filter(p => p.coverWorthy))
  const cover = rules.cover(s?._photoAssign?.cover)
  const rest = worthy.filter(p => p.url !== cover)
  const seen = new Set<string>(), first: PhotoMeta[] = [], again: PhotoMeta[] = []
  for (const p of rest) { const c = p.category || 'other'; if (seen.has(c)) again.push(p); else { seen.add(c); first.push(p) } }
  let strip = first.concat(again).slice(0, 7).map(p => p.url)
  // Mia 12-11: never a plain navy hero above a strip of photos. With no cover, the first strip photo becomes it.
  let hero = cover
  if (!hero && strip.length) { hero = strip[0]; strip = strip.slice(1) }
  strip = strip.slice(0, 6)
  if (strip.length < 3) strip = []
  const rows: Record<string, string> = {}
  for (const [key, cats] of Object.entries(ROW_PHOTO)) {
    for (const c of cats) { const hit = best(meta.filter(p => p.category === c))[0]; if (hit) { rows[key] = hit.url; break } }
  }
  const ext = best(meta.filter(p => p.category === 'exterior'))
  const entry = (ext.find(p => p.url !== hero) || ext[0] || null)?.url || null
  // Any other photo a section names (Getting in steps): https, CSS-safe, and not one the tags block (Vic 12-11).
  const allow = (u: unknown): string | null => { const v = safeHttps(u); return v && !bad.has(v) && !bad.has(String(u)) ? v : null }
  return { cover: hero, strip, rows, entry, allow }
}

export type Row = { key: string; label: string; text: string; map?: string }
export const GOOD_KEYS: [string, string][] = [
  ['parking', 'Parking'], ['pool', 'Pool'], ['trash', 'Trash'], ['laundry', 'Laundry'],
  ['ac', 'A/C'], ['hotWater', 'Hot water'], ['beach', 'Beach'], ['grocery', 'Grocery'],
  ['smokeAlarm', 'Smoke alarm'], ['team', 'Our team'],
]
/** sections.goodToKnow {parking:'…', pool:{text,map}, …} → rows in a fixed order; empty and placeholder rows hidden. */
export function goodToKnow(s: any): Row[] {
  const g = s?.goodToKnow
  if (!g || typeof g !== 'object') return []
  const out: Row[] = []
  for (const [key, label] of GOOD_KEYS) {
    const v = g[key]
    const text = clean(typeof v === 'object' && v ? v.text : v)
    if (!text) continue
    const map = typeof v === 'object' && v && typeof v.map === 'string' && /^https?:\/\//.test(v.map) ? v.map : undefined
    out.push({ key, label: clean(typeof v === 'object' && v ? v.label : '') || label, text, ...(map ? { map } : {}) })
  }
  return out
}

/** House rules: only sections.rulesShort ([{label,value}] or {label: value}), at most 6 rows of at most 120 characters.
 *  The long guidelines text is never rendered here. */
export function rulesShort(s: any): { label: string; value: string }[] {
  const r = s?.rulesShort
  const pairs: [any, any][] = Array.isArray(r) ? r.map((x: any) => [x?.label, x?.value]) : r && typeof r === 'object' ? Object.entries(r) : []
  return pairs.map(([l, v]) => ({ label: clean(l), value: clean(v) }))
    .filter(x => x.label && x.value && x.value.length <= 120).slice(0, 6)
}

export type Step = { title: string; body: string; photo?: string }
/** Getting in: sections.gettingIn.steps [{title, body, photo}], else the entry text split into short steps. */
export function gettingIn(s: any): { steps: Step[]; notes: string[] } {
  const gi = s?.gettingIn || {}
  let steps: Step[] = (Array.isArray(gi.steps) ? gi.steps : []).map((x: any) => ({ title: clean(x?.title), body: clean(x?.body), photo: typeof x?.photo === 'string' && /^https?:\/\//.test(x.photo) ? x.photo : undefined }))
    .filter((x: Step) => x.title || x.body)
  if (!steps.length) {
    const entry = clean(s?.arrival?.entry)
    if (entry) {
      const numbered = splitNumbered(entry)
      const parts = numbered.length >= 2 ? numbered : entry.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(p => p.trim()).filter(Boolean)
      steps = parts.filter(p => !isPlaceholder(p)).slice(0, 5).map(p => ({ title: '', body: p }))
    }
  }
  const notes = (Array.isArray(gi.notes) ? gi.notes : []).map(clean).filter(Boolean)
  return { steps: steps.slice(0, 6), notes }
}

/**
 * THE HELP NOTE UNDER "GETTING IN" (2026-12-18 audit): "Code not working?" only when the steps use a code, keypad
 * or lock. A front-desk or keycard building (Arya, the Elser) gets a plain "Trouble getting in?" instead of a
 * note about a code the guest never had.
 */
export function entryHelp(steps: { title?: string; body?: string }[]): { title: string; body: string } {
  const text = steps.map(x => (x.title || '') + ' ' + (x.body || '')).join(' ')
  if (/\b(code|keypad|key ?pad|pin|passcode|lockbox|lock ?box|smart ?lock|door lock)\b/i.test(text)) return { title: 'Code not working?', body: 'Try it once more, slowly. Still locked? Message us in your booking app right away. We answer 24/7, and we\u2019ll get you in fast.' }
  return { title: 'Trouble getting in?', body: 'Message us in your booking app right away. We answer 24/7, and we\u2019ll get you in fast.' }
}

/** "1. A 2. B 3. C" → [A, B, C]. Markers must count up from 1, so "the elevator to 5." is not a step. */
export function splitNumbered(t: string): string[] {
  const out: string[] = []
  let rest = t, k = 1
  const at = (n: number, from: number) => { const re = new RegExp('(^|\\s)' + n + '[.)]\\s+', 'g'); re.lastIndex = from; const m = re.exec(rest); return m ? { i: m.index + m[1].length, len: m[0].length - m[1].length } : null }
  let cur = at(1, 0)
  if (!cur || rest.slice(0, cur.i).trim()) return []
  while (cur) {
    const next = at(k + 1, cur.i + cur.len)
    out.push(rest.slice(cur.i + cur.len, next ? next.i : rest.length).trim())
    cur = next; k++
  }
  return out.filter(Boolean)
}

export const DEFAULT_BEFORE: { title: string; body: string }[] = [
  { title: 'Verify your ID', body: 'Send a photo of a valid ID that matches the name on the booking. Your arrival details follow.' },
  { title: 'Watch for your codes', body: "Your codes arrive by message once your ID is checked. For your security, they're never on this page." },
]
/** Before you arrive: sections.beforeArrive.items [{title, body}], else the two default lines. */
export function beforeArrive(s: any): { title: string; body: string }[] {
  const items = (Array.isArray(s?.beforeArrive?.items) ? s.beforeArrive.items : []).map((x: any) => ({ title: clean(x?.title), body: clean(x?.body) })).filter((x: any) => x.title && x.body)
  return items.length ? items.slice(0, 5) : DEFAULT_BEFORE
}

/** Icon kind for a Before-you-arrive line, by its title (Mia: only codes get the key). */
export function beforeIcon(title: string): 'id' | 'card' | 'car' | 'key' | 'info' {
  const t = (title || '').toLowerCase()
  if (/\bid\b|verify|identity/.test(t)) return 'id'
  if (/hold|deposit|charge|card|payment/.test(t)) return 'card'
  if (/driv|park|car\b|garage/.test(t)) return 'car'
  if (/code|key|door|lock/.test(t)) return 'key'
  return 'info'
}

/** Checkout tick list: up to 5 short lines, placeholders dropped. */
export function checkoutList(s: any): string[] {
  return (Array.isArray(s?.beforeYouGo?.items) ? s.beforeYouGo.items : []).map(clean).filter((x: string) => x && x.length <= 160).slice(0, 5)
}

/** Nearby places with a name; placeholder names or notes hidden. */
export function nearby(s: any): { name: string; why: string; dist: string; map: string }[] {
  // Things to do (Lucy v3, Jon 12-12): local places and restaurants, taken in turn, 6 at most, each with a Map.
  const a = Array.isArray(s?.localPlaces?.items) ? s.localPlaces.items : []
  const b = Array.isArray(s?.restaurants?.items) ? s.restaurants.items : []
  const mixed: any[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) { if (a[i]) mixed.push(a[i]); if (b[i]) mixed.push(b[i]) }
  const seen = new Set<string>()
  return mixed.map((x: any) => ({
    name: clean(x?.name), why: clean(x?.note || x?.why || x?.description),
    dist: clean(x?.distance || x?.dist || x?.time), map: safeHttps(x?.mapUrl) ? safeHttps(x?.mapUrl) : (clean(x?.address) ? 'https://maps.google.com/?q=' + encodeURIComponent(clean(x.name) + ' ' + clean(x.address)) : ''),
    raw: str(x?.note || x?.why || x?.description),
  })).filter((x: any) => { const k = x.name.toLowerCase(); if (!x.name || isPlaceholder(x.raw) || seen.has(k)) return false; seen.add(k); return true })
    .map(({ raw, ...x }: any) => x).slice(0, 6)
}

/** About this home (Lucy v3): the book's about text, cut to whole sentences, 3 at most and about 340 characters. */
export function aboutText(s: any): string {
  const body = clean(s?.about?.body)
  if (!body || isPlaceholder(body)) return ''
  const parts = body.match(/[^.!?]+[.!?]+(\s|$)/g) || [body]
  let out = ''
  for (const p of parts.slice(0, 3)) { if (out && (out + p).length > 340) break; out += p }
  return out.trim() || body.slice(0, 340).replace(/\s+\S*$/, '') + '…'
}

// ── Contact goes through the booking app (Jon 12-12: "messaging should be in the OTA and remove the call button…
// We want to limit how people contact us"). No call button anywhere; the number is plain text in the footer only.
export const OTAS = [
  { key: 'airbnb', label: 'Airbnb', url: 'https://www.airbnb.com/trips' },
  { key: 'booking', label: 'Booking.com', url: 'https://secure.booking.com/mytrips.html' },
  { key: 'vrbo', label: 'Vrbo', url: 'https://www.vrbo.com/trips' },
] as const
/** The booking apps to offer: just the one named in ?via= (airbnb, booking, vrbo, homeaway), else all three. */
export function otaChoices(via: unknown): { key: string; label: string; url: string }[] {
  const v = String(via || '').toLowerCase().replace(/[^a-z.]/g, '')
  const k = /airbnb/.test(v) ? 'airbnb' : /booking/.test(v) ? 'booking' : /vrbo|homeaway/.test(v) ? 'vrbo' : ''
  const one = OTAS.filter(o => o.key === k)
  return (one.length ? one : OTAS).map(o => ({ ...o }))
}
