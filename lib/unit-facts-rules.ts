// PROPERTY FAQ — the pure rules (no imports, tested in lib/__tests__/unit-facts.test.mjs).
//
//   extractUnit       what a Guesty listing already tells us: address, layout, parking, check-in, Wi-Fi,
//                     codes (kept apart as secrets), last inspection and A/C filter dates.
//   CORE / OPTIONAL   the ten core questions (4 per building, 6 per unit) and the optional extras.
//   openCore          what is still open for a unit: never what Guesty or an earlier answer already has.
//   planBatch         the day's batch: 5 per responder, rotated, supervisors first for their buildings.
//   shouldEscalate    "don't know" or two unanswered batches → the Breezeway check (pickEscalations caps it).
//   checkDescription  the Breezeway "Unit facts check" task text: numbered questions, answer by number.
//   parseAnswers      a team member's reply ("1: Stay-Guest / sunny22 …") back to question keys.
//   accessType        smart lock / Salto / lockbox / front desk, read from the instructions.
//   codeShareAllowed  the allowlist rule every agent applies before giving anyone a code.

/** Guesty custom field ids (Ops App guesty_custom_fields, 2026-12-09). */
export const CF = {
  doorCode: '695af1454ebbdc00137c3f41',
  programCode: '695af4f442aca0001587cff8',
  oldCode: '693b3b8ebadec30012bda328',
  backupCode: '69766a9177cdc80015f00ebf',      // "17W Back Up code"
  buildingCode: '69ceb75316f6be0013867853',
  entry: '692e182446f942001381ab7b',           // "Entry Instructions"
  lastInspection: '69ad81b6e01f0e001ba0e946',  // "Date of Last Inspection"
  lastAcFilter: '6a36f4c6c04f7b00130381f1',    // "Date of last AC filter change"
  unitNumber: '692f0722cfda2200132555e7',
}

export type SecretKind = 'wifi_password' | 'door_code' | 'program_code' | 'building_code' | 'backup_code'
export const SECRET_LABEL: Record<SecretKind, string> = {
  wifi_password: 'Wi-Fi password', door_code: 'Door code', program_code: 'Programming code', building_code: 'Building code', backup_code: 'Backup code',
}
export type UnitFacts = {
  listingId: string; building: string; unit: string; nickname: string
  bedrooms: number | null; bathrooms: number | null; maxGuests: number | null
  address: string; parking: string; checkInSteps: string; checkInMethod?: string; houseManual: string
  wifiName: string
  secrets: Partial<Record<SecretKind, string>>
  oldDoorCode: string
  lastInspection: string | null; lastAcFilter: string | null
  sources: Record<string, string>
}

const str = (v: any) => (v == null ? '' : String(v)).trim()
const num = (v: any) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
/** A date in any of the shapes people type into Guesty ("2026-11-03", "11/3/2026", "Nov 3, 2026") → YYYY-MM-DD. */
export function toDay(v: any): string | null {
  const s = str(v)
  if (!s) return null
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` }
  const t = Date.parse(s)
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null
}

/** Guesty's checkInInstructions is an object { primaryCheckIn: 'DOOR_CODE' | 'RECEPTION' | 'OTHER' | null,
 *  alternativeCheckIn, notes, pictureUrls }, not text. String() on it gave "[object Object]" on most units and blocked the
 *  fallbacks (Hank 12-11). The words are in `notes`; a plain string is kept for older rows. */
export function checkInNotes(v: any): string {
  if (v == null) return ''
  if (typeof v === 'string') return str(v)
  if (typeof v !== 'object') return ''
  const t = (x: any) => (typeof x === 'string' ? str(x) : x && typeof x === 'object' ? str(x.text ?? x.instructions ?? x.notes ?? '') : '')
  return str(v.notes) || t(v.primaryCheckIn && typeof v.primaryCheckIn === 'object' ? v.primaryCheckIn : null) || t(v.alternativeCheckIn && typeof v.alternativeCheckIn === 'object' ? v.alternativeCheckIn : null)
}
/** The check-in method Guesty names (DOOR_CODE → "Check-in by door code"), used only when no words exist anywhere. */
export function checkInMethod(v: any): string {
  const m = v && typeof v === 'object' && typeof v.primaryCheckIn === 'string' ? v.primaryCheckIn.trim().toUpperCase() : ''
  if (!m || m === 'OTHER') return ''
  return 'Check-in by ' + m.toLowerCase().replace(/_/g, ' ')
}

/** What the listing tells us. `scrub` strips codes out of free text (lib/eve/redact scrubStoredText on the server). */
export function extractUnit(row: { id: any; building?: any; unit?: any; nickname?: any; title?: any; address_full?: any; bedrooms?: any; bathrooms?: any; max_occupancy?: any; raw?: any }, scrub: (s: string) => string = s => s): UnitFacts {
  const raw = row.raw && typeof row.raw === 'object' ? row.raw : {}
  const cf: Record<string, string> = {}
  for (const c of Array.isArray(raw.customFields) ? raw.customFields : []) { const id = str(c?.fieldId); if (id) cf[id] = str(c?.value) }
  const sources: Record<string, string> = {}
  const pick = (key: string, ...cands: [string, any][]) => { for (const [src, v] of cands) { const s = str(v); if (s) { sources[key] = src; return s } } return '' }
  const addr = raw.address
  const address = pick('address', ['guesty', row.address_full], ['guesty', typeof addr === 'string' ? addr : addr?.full])
  const parking = pick('parking', ['guesty', raw.parkingInstructions])
  const checkIn = pick('check_in_steps', ['guesty', checkInNotes(raw.checkInInstructions)], ['guesty:custom', cf[CF.entry]], ['guesty', raw.publicDescription?.access], ['guesty:method', checkInMethod(raw.checkInInstructions)])
  const manual = pick('house_manual', ['guesty', raw.houseManual])
  const wifiName = pick('wifi_name', ['guesty', raw.wifiName])
  const secrets: Partial<Record<SecretKind, string>> = {}
  const sec = (k: SecretKind, ...cands: [string, any][]) => { const v = pick(k, ...cands); if (v) secrets[k] = v }
  sec('wifi_password', ['guesty', raw.wifiPassword])
  sec('door_code', ['guesty:custom', cf[CF.doorCode]], ['guesty', raw.doorCode], ['guesty', raw.lockCode])
  sec('program_code', ['guesty:custom', cf[CF.programCode]])
  sec('building_code', ['guesty:custom', cf[CF.buildingCode]])
  sec('backup_code', ['guesty:custom', cf[CF.backupCode]])
  const lastInspection = toDay(cf[CF.lastInspection])
  if (lastInspection) sources.last_inspection_at = 'guesty:custom'
  const lastAcFilter = toDay(cf[CF.lastAcFilter])
  if (lastAcFilter) sources.last_ac_filter_at = 'guesty:custom'
  return {
    listingId: str(row.id), building: str(row.building), unit: str(row.unit) || cf[CF.unitNumber] || '', nickname: str(row.nickname) || str(row.title),
    bedrooms: num(row.bedrooms ?? raw.bedrooms), bathrooms: num(row.bathrooms ?? raw.bathrooms), maxGuests: num(row.max_occupancy ?? raw.accommodates),
    address, parking: scrub(parking), checkInSteps: scrub(checkIn), checkInMethod: checkInMethod(raw.checkInInstructions), houseManual: scrub(manual).slice(0, 4000), wifiName,
    secrets, oldDoorCode: str(cf[CF.oldCode]), lastInspection, lastAcFilter, sources,
  }
}

// ── WHAT WE ASK (Jon, 2026-12-09: "Think things we can do to help with guest issues, like breaker box, water
// shutoff, quirks" · "Should not ask 100s of questions, should be manageable"). Ten CORE questions are asked;
// the rest (OPTIONAL) only fill when somebody offers them. Building facts are asked once per building.
export type Level = 'building' | 'unit'
export type Question = { key: string; question: string; photo?: boolean; level?: Level; group?: string; core?: boolean; topics?: string[]; slack?: string }
const Q = (key: string, level: Level, group: string, question: string, extra: Partial<Question> = {}): Question => ({ key, level, group, question, ...extra })
export const CORE: Question[] = [
  Q('b_entry', 'building', 'Access', 'How do guests get into the building and the unit (smart lock, Salto, keypad, lockbox, front desk)? What is the backup way in if the lock fails?', { core: true, topics: ['access'] }),
  Q('b_water_main', 'building', 'Water', 'Where is the building main water shutoff, and who is the building manager or HOA contact (name and phone)?', { core: true, photo: true, topics: ['plumbing'] }),
  Q('b_ac', 'building', 'A/C', 'What kind of A/C do the units have (central, mini-split, PTAC, window), and who changes the filters (us, a vendor, the building)?', { core: true, topics: ['hvac'] }),
  Q('b_parking', 'building', 'Parking', 'Parking rules for guests (where, how to get in, permits) and the towing company name and phone.', { core: true, topics: ['parking'] }),
  Q('u_breaker', 'unit', 'Electrical', 'Where is the breaker panel? Add a photo of the labels.', { core: true, photo: true, topics: ['electrical', 'hvac'] }),
  Q('u_water_shutoff', 'unit', 'Water', 'Where is the unit water shutoff? Add a photo.', { core: true, photo: true, topics: ['plumbing'] }),
  Q('u_water_heater', 'unit', 'Water', 'Where is the water heater, and any hot-water quirks (how long it takes, a valve or switch to turn)?', { core: true, photo: true, topics: ['plumbing', 'hot_water'] }),
  Q('u_ac_filter', 'unit', 'A/C', 'A/C filter size (L x W x D) and where the filter goes.', { core: true, photo: true, topics: ['hvac'] }),
  Q('u_wifi', 'unit', 'Wi-Fi', 'Wi-Fi network name and password, and where the router is (photo of its label).', { core: true, photo: true, topics: ['wifi'],
    // In Slack only the name and the router: a password never goes in a Slack message (Security, 2026-12-09).
    slack: 'Wi-Fi network name and where the router is. Put the password in Lighthouse (link below), never here.' }),
  Q('u_trips', 'unit', 'Quirks', 'Anything a guest or cleaner trips on here (a sticky door, a tricky appliance, a noisy fridge)?', { core: true, photo: true, topics: [] }),
]
export const OPTIONAL: Question[] = [
  Q('o_thermostat', 'unit', 'A/C', 'Thermostat brand and model.'),
  Q('o_air_handler', 'unit', 'A/C', 'Where is the air handler, and the condensate drain / float switch (is there a wet switch that shuts the A/C off)?', { photo: true }),
  Q('o_gfci', 'unit', 'Electrical', 'Which outlets are the GFCI resets (bathroom, kitchen, balcony)?'),
  Q('o_lock', 'unit', 'Access', 'Lock brand and model on this door.'),
  Q('o_router_reboot', 'unit', 'Wi-Fi', 'How to reboot the router.'),
  Q('o_laundry', 'unit', 'Appliances', 'Washer/dryer in the unit or shared? Any dishwasher, oven or induction quirks?'),
  Q('o_tv', 'unit', 'Appliances', 'TV and streaming setup (which remote, which input).'),
  Q('o_safety', 'unit', 'Safety', 'Fire extinguisher location, number of smoke/CO detectors, first aid kit.'),
  Q('o_spot', 'unit', 'Parking', 'Assigned parking spot number and level.'),
  Q('o_mail', 'building', 'Access', 'Building fob process, mailroom and package location.'),
  Q('o_trash', 'building', 'Trash', 'Trash chute or room, recycling, bulk pickup days.'),
  Q('o_amenities', 'building', 'Safety', 'Pool and gym hours and access.'),
  Q('o_front_desk', 'building', 'Contacts', 'Front desk phone and the emergency maintenance vendor.'),
]
export const ALL_QUESTIONS: Question[] = CORE.concat(OPTIONAL)
export const QUESTION: Record<string, Question> = Object.fromEntries(ALL_QUESTIONS.map(q => [q.key, q]))

/** The FAQ target of an answer: a listing id, or "b:<building>" for a building fact. */
export const buildingTarget = (b: string) => 'b:' + str(b)
export const targetOf = (q: Question, listingId: string, building: string) => q.level === 'building' ? buildingTarget(building) : str(listingId)

/** "same as 1204", "Same as unit 1204", "same as #1204" → "1204". */
export function sameAs(answer: string): string | null {
  const m = str(answer).match(/^\s*same\s+as\s+(?:unit\s*|apt\.?\s*|#\s*)?([\w-]+)\s*\.?\s*$/i)
  return m ? m[1] : null
}
export const isDontKnow = (s: string) => /^\s*(don'?t know|do not know|dk|idk|not sure|no idea|unknown|\?+)\s*\.?\s*$/i.test(str(s).replace(/[’`]/g, "'"))

/** The core questions still open for a unit, given what Guesty has and what was answered (answered keys per target). */
export function openCore(u: { listingId: string; building: string; wifiName: string; hasWifiPassword: boolean; parking?: string }, answered: Set<string>, buildingParking = ''): Question[] {
  const out: Question[] = []
  for (const q of CORE) {
    const t = targetOf(q, u.listingId, u.building)
    if (q.level === 'building' && !str(u.building)) continue
    if (answered.has(t + '|' + q.key)) continue
    if (q.key === 'u_wifi' && u.wifiName && u.hasWifiPassword) continue                   // Guesty has it
    if (q.key === 'b_parking' && /tow/i.test(buildingParking)) continue                   // Guesty already names the tow company
    out.push(q)
  }
  return out
}

// ── WHO, HOW MANY, IN WHAT ORDER (spec section 9) ─────────────────────────────────────────────
export type OpenItem = { target: string; key: string; building: string; listingId: string | null; unit: string | null; score: number; why: string }
export type Signals = { issues: Record<string, string[]>; arrivals: Set<string>; revenue: Record<string, number> }
/** Guest-issue category → the topics a fact would have helped with. */
export function issueTopics(category: string, headline = ''): string[] {
  const c = (str(category) + ' ' + str(headline)).toLowerCase()
  const t: string[] = []
  if (/hvac|a\/c|\bac\b|air ?cond|temperature|thermostat/.test(c)) t.push('hvac')
  if (/plumb|leak|water|toilet|drain/.test(c)) t.push('plumbing')
  if (/water heater|hot water/.test(c)) t.push('hot_water')
  if (/electric|breaker|power|outlet/.test(c)) t.push('electrical')
  if (/wi-?fi|internet/.test(c)) t.push('wifi')
  if (/parking|vehicle|tow/.test(c)) t.push('parking')
  if (/lock|lockout|door code|access|key|entry|security/.test(c)) t.push('access')
  return t
}
/** Priority: a guest issue in the last 30 days the fact would have helped (1000), an arrival within 7 days (100),
 *  then the building's revenue share (0-99). Building items take the best of their units. */
export function scoreItem(q: Question, listingIds: string[], building: string, sig: Signals, maxRevenue: number): { score: number; why: string } {
  const topics = q.topics || []
  const hit = listingIds.some(id => (sig.issues[id] || []).some(t => topics.includes(t)))
  const soon = listingIds.some(id => sig.arrivals.has(id))
  const rev = maxRevenue > 0 ? Math.round(99 * (sig.revenue[building] || 0) / maxRevenue) : 0
  return { score: (hit ? 1000 : 0) + (soon ? 100 : 0) + rev, why: hit ? 'recent guest issue' : soon ? 'arrival this week' : rev ? 'revenue' : 'backlog' }
}

export type Responder = { id: string; name: string; slackId?: string | null; emails: string[]; buildings: string[] | 'all'; pool?: boolean }
export type Assignment = { responder: Responder; items: OpenItem[] }
/** One batch: at most `perDay` per responder, never the same item to two people, supervisors first for their own
 *  buildings, otherwise whoever has the fewest so far (rotating the tie by `day` so nobody is always first). */
export function planBatch(items: OpenItem[], responders: Responder[], busy: Set<string>, opts: { perDay?: number; day?: number } = {}): Assignment[] {
  const per = opts.perDay ?? 5
  const n = responders.length
  if (!n) return []
  const rot = ((opts.day ?? 0) % n + n) % n
  const order = responders.slice(rot).concat(responders.slice(0, rot))
  const got = new Map<string, OpenItem[]>(order.map(r => [r.id, []]))
  const sorted = items.slice().sort((a, b) => b.score - a.score || a.building.localeCompare(b.building) || str(a.unit).localeCompare(str(b.unit)) || a.key.localeCompare(b.key))
  for (const it of sorted) {
    const id = it.target + '|' + it.key
    if (busy.has(id)) continue
    const covers = (r: Responder) => r.buildings === 'all' || r.buildings.some(b => b.toLowerCase() === it.building.toLowerCase())
    const free = (r: Responder) => (got.get(r.id) || []).length < per
    const own = order.filter(r => r.buildings !== 'all' && covers(r) && free(r))
    const pool = own.length ? own : order.filter(r => covers(r) && free(r))
    if (!pool.length) continue
    const pick = pool.reduce((a, b) => ((got.get(b.id) || []).length < (got.get(a.id) || []).length ? b : a))
    got.get(pick.id)!.push(it)
    busy.add(id)
  }
  return order.map(r => ({ responder: r, items: got.get(r.id) || [] })).filter(a => a.items.length)
}

/** The batch message: numbered, answer by replying in the thread or in Lighthouse. */
export function askText(name: string, items: OpenItem[], link: string): string {
  const lines = items.map((it, i) => `${i + 1}. ${it.building}${it.unit ? ' ' + it.unit : ' (whole building)'}: ${QUESTION[it.key]?.slack || QUESTION[it.key]?.question || it.key}`)
  return [
    `Hi ${name}, ${items.length === 1 ? 'one quick question' : items.length + ' quick questions'} for the Property FAQ, so we can fix guest issues faster.`,
    ...lines,
    `Reply in this thread with the number, e.g. "2: under the kitchen sink". "Same as 1204" works for a unit with the same layout. "Don't know" is fine. Photos and answers in Lighthouse: ${link}`,
    'Never post a door code or Wi-Fi password here. Put those in the Lighthouse form.',
  ].join('\n')
}

/** Escalate to Breezeway after a "don't know" or two unanswered batches. */
export function shouldEscalate(asks: { status: string }[]): boolean {
  return asks.some(a => a.status === 'dont_know') || asks.filter(a => a.status === 'expired').length >= 2
}
/** Which units get a Breezeway "Unit facts check" this run: one open task per unit, at most `weekly` a week. */
export function pickEscalations(units: { listingId: string; score: number }[], openTaskUnits: Set<string>, createdThisWeek: number, weekly = 10): string[] {
  const room = Math.max(0, weekly - createdThisWeek)
  return units.filter(u => !openTaskUnits.has(u.listingId)).sort((a, b) => b.score - a.score).slice(0, room).map(u => u.listingId)
}

export const CHECK_NAME = 'Unit facts check'
/** The task description: numbered questions and how to answer them. */
export function checkDescription(questions: Question[], link?: string): string {
  return [
    link ? `Lighthouse needs a few facts about this unit for the Property FAQ. Fill them in here (photos too): ${link}` : 'Lighthouse needs a few facts about this unit for the Property FAQ.',
    'Or answer in a comment on this task, one line per number, e.g. "1: under the kitchen sink". Never post a door code or Wi-Fi password in a comment: use the link.',
    '',
    ...questions.map((q, i) => `${i + 1}. ${q.question}`),
  ].join('\n')
}
/** A reply back to question keys. Accepts "1: …", "1) …", "1. …", "1 - …"; lines without a number join the one before. */
export function parseAnswers(text: string, questions: Question[]): Record<string, string> {
  const out: Record<string, string> = {}
  let cur: string | null = null
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*(\d{1,2})\s*[:).\-–]\s*(.*)$/)
    if (m) {
      const q = questions[Number(m[1]) - 1]
      cur = q ? q.key : null
      if (cur) out[cur] = (out[cur] ? out[cur] + '\n' : '') + m[2].trim()
    } else if (cur && line.trim()) out[cur] += '\n' + line.trim()
  }
  for (const k of Object.keys(out)) { out[k] = out[k].trim(); if (!out[k]) delete out[k] }
  return out
}
/** "StayGuest / sunny22", "Network: StayGuest  Password: sunny22" → name and password. */
export function splitWifi(answer: string): { name: string; password: string } {
  const s = str(answer)
  const n = s.match(/(?:network|name|ssid)\s*[:=]\s*([^\n,;]+?)(?=\s+(?:pass(?:word)?|pw|pwd)\b|[\n,;]|$)/i)
  const p = s.match(/(?:pass(?:word)?|pw|pwd)\s*[:=]\s*(\S+)/i)
  if (n || p) return { name: str(n?.[1]), password: str(p?.[1]) }
  const parts = s.split(/\s*[/|]\s*|\s*\n\s*/).filter(Boolean)
  return { name: str(parts[0]), password: str(parts[1]) }
}
export const isNone = (s: string) => /^\s*(none|n\/?a|no|nothing|-)\s*\.?\s*$/i.test(s)

export function accessType(text: string): string | null {
  const t = String(text || '').toLowerCase()
  if (/salto/.test(t)) return 'Salto'
  if (/lock ?box|key ?box/.test(t)) return 'Lockbox'
  if (/front desk|concierge|reception/.test(t)) return 'Front desk'
  if (/keypad|smart ?lock|door code|code to (the|enter)|schlage|yale|august/.test(t)) return 'Smart lock'
  return null
}

/** Is an inspection date stale: missing, or more than `days` old on `today`. */
export function inspectionStale(day: string | null, today: string, days = 90): boolean {
  if (!day) return true
  return (Date.parse(today + 'T12:00:00Z') - Date.parse(day + 'T12:00:00Z')) / 86400000 > days
}

// ── who may be given a code (Jon, 2026-12-09: "Door codes can be seen by agents but are only permitted to be shared with particular users only")
export type AllowRow = { email?: string | null; phone?: string | null; slack_id?: string | null; access_role?: string | null; scope?: string | null; building?: string | null; revoked_at?: string | null }
export type Asker = { email?: string | null; phone?: string | null; slackId?: string | null; accessRole?: string | null }
const digits = (s: any) => str(s).replace(/\D/g, '').slice(-10)
/** True when an active allowlist row matches the person (email, phone, Slack id or Lighthouse role) and covers the building. */
export function codeShareAllowed(rows: AllowRow[], who: Asker, building: string | null): boolean {
  const email = str(who.email).toLowerCase(), phone = digits(who.phone), slack = str(who.slackId), role = str(who.accessRole).toLowerCase()
  return rows.some(r => {
    if (r.revoked_at) return false
    const hit = (email && str(r.email).toLowerCase() === email) || (phone.length === 10 && digits(r.phone) === phone) || (slack && str(r.slack_id) === slack) || (role && str(r.access_role).toLowerCase() === role)
    if (!hit) return false
    return r.scope !== 'building' || (!!building && str(r.building).toLowerCase() === str(building).toLowerCase())
  })
}
