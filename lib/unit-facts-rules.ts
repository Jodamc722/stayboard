// PROPERTY FAQ — the pure rules (no imports, tested in lib/__tests__/unit-facts.test.mjs).
//
//   extractUnit       what a Guesty listing already tells us: address, layout, parking, check-in, Wi-Fi,
//                     codes (kept apart as secrets), last inspection and A/C filter dates.
//   missingQuestions  what the team still has to tell us — only the questions this unit is missing.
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
  address: string; parking: string; checkInSteps: string; houseManual: string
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
  const checkIn = pick('check_in_steps', ['guesty', raw.checkInInstructions], ['guesty:custom', cf[CF.entry]], ['guesty', raw.publicDescription?.access])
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
    address, parking: scrub(parking), checkInSteps: scrub(checkIn), houseManual: scrub(manual).slice(0, 4000), wifiName,
    secrets, oldDoorCode: str(cf[CF.oldCode]), lastInspection, lastAcFilter, sources,
  }
}

export type Question = { key: string; question: string; photo?: boolean }
export const QUESTIONS: Record<string, Question> = {
  wifi: { key: 'wifi', question: 'Wi-Fi network name and password (add a photo of the router label).', photo: true },
  entry: { key: 'entry', question: 'How does a guest get in, step by step? What kind of lock is it (smart lock, Salto, lockbox, front desk)?' },
  program: { key: 'program', question: 'If the lock has a programming or master code, what is it? (Write "none" if it has none.)' },
  parking: { key: 'parking', question: 'Parking: which spot or garage, and how does a guest get in? (Write "none" if there is no parking.)' },
  quirks: { key: 'quirks', question: 'Quirks a guest or cleaner should know: hot water, breaker, A/C, trash, any tricky appliance. Add photos.', photo: true },
  other: { key: 'other', question: 'Anything else a guest or cleaner should know about this unit?' },
}
/** Only what this unit is missing. "Anything else" rides along whenever anything is asked. */
export function missingQuestions(u: Pick<UnitFacts, 'wifiName' | 'secrets' | 'checkInSteps' | 'parking'>, quirksKnown: number): Question[] {
  const q: Question[] = []
  if (!u.wifiName || !u.secrets.wifi_password) q.push(QUESTIONS.wifi)
  if (!u.checkInSteps) q.push(QUESTIONS.entry)
  if (!u.secrets.program_code) q.push(QUESTIONS.program)
  if (!u.parking) q.push(QUESTIONS.parking)
  if (!quirksKnown) q.push(QUESTIONS.quirks)
  if (q.length) q.push(QUESTIONS.other)
  return q
}

export const CHECK_NAME = 'Unit facts check'
/** The task description: numbered questions and how to answer them. */
export function checkDescription(questions: Question[]): string {
  return [
    'Lighthouse needs a few facts about this unit for the Property FAQ. Answer in a comment on this task, one line per number, e.g. "1: StayGuest / sunny22".',
    'Never post a door or programming code anywhere but this task.',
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
