// BUILDING LICENSES: pure rules (lib/__tests__/building-licenses.test.mjs). Migration 203.
export type License = {
  id?: string; building: string; license_type: string; issuer: string | null; license_number: string | null; licensee: string | null
  units_covered: number | null; issued_on: string | null; expires_on: string | null; last_inspection_on: string | null
  last_inspection_result: string | null; source_link: string | null; notes: string | null; remind_days: number; active: boolean
  reminded_at?: string | null; reminded_for?: string | null
} & Partial<LicenseExtra>
/** The columns migration 243 added for the Licenses page (Jon, 2026-12-16). All optional, so rows read before 243 still type. */
export type LicenseExtra = {
  address: string | null; market: string | null; licensed_units: string | null; count_by: CountBy; scope_address: string | null
  last_inspection_type: string | null; open_violations: string | null; correction_due: string | null; followup_inspection_on: string | null
  balcony_cert_due: string | null; license_doc_url: string | null; inspection_report_url: string | null; dbpr_url: string | null
  responsible_name: string | null; responsible_email: string | null; status_as_of: string | null; status_source: string | null
  verified_on: string | null; force_unverified: boolean; reminders_on: boolean; nagged_at: string | null
}
export type CountBy = 'building' | 'address' | 'guesty_number'
const DAY = 86400000
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'))
/** M/D/YYYY or YYYY-MM-DD → YYYY-MM-DD; anything else → null. */
export function toDate(v: unknown): string | null {
  const s = String(v ?? '').trim()
  if (isDate(s)) return s
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (!m) return null
  const out = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  return isDate(out) ? out : null
}
/** The day the renewal reminder is due (expires_on minus remind_days). */
export function remindOn(l: Pick<License, 'expires_on' | 'remind_days'>): string | null {
  if (!l.expires_on || !isDate(l.expires_on)) return null
  return new Date(Date.parse(l.expires_on + 'T00:00:00Z') - (l.remind_days || 60) * DAY).toISOString().slice(0, 10)
}
export type Status = 'ok' | 'renew' | 'expired' | 'no-expiry'
/** ok / renew (inside the reminder window) / expired, on the Eastern date `today` (YYYY-MM-DD). */
export function status(l: Pick<License, 'expires_on' | 'remind_days'>, today: string): { status: Status; days: number | null } {
  if (!l.expires_on || !isDate(l.expires_on)) return { status: 'no-expiry', days: null }
  const days = Math.round((Date.parse(l.expires_on + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / DAY)
  if (days < 0) return { status: 'expired', days }
  return { status: days <= (l.remind_days || 60) ? 'renew' : 'ok', days }
}
/** Should the desk get a renewal reminder now? Once per expiry date. */
export function needsReminder(l: License, today: string): boolean {
  if (!l.active || l.reminders_on === false) return false
  const r = remindOn(l)
  if (!r || today < r) return false
  return l.reminded_for !== l.expires_on
}
const clip = (v: unknown, n: number) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n); return s || null }
const int = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n < 100000 ? n : null }
const url = (v: unknown) => { const s = String(v ?? '').trim(); return /^https:\/\/[^\s]+$/i.test(s) ? s.slice(0, 500) : null }
/** A license from the page, checked. */
export function cleanLicense(b: any): { ok: true; row: License } | { ok: false; error: string } {
  const building = clip(b?.building, 120), license_type = clip(b?.license_type, 80)
  if (!building) return { ok: false, error: 'Pick the building.' }
  if (!license_type) return { ok: false, error: 'Say what kind of license it is.' }
  for (const k of ['issued_on', 'expires_on', 'last_inspection_on']) if (b?.[k] && !toDate(b[k])) return { ok: false, error: `${k.replace(/_/g, ' ')} is not a date.` }
  const extra = cleanExtra(b)
  if (!extra.ok) return extra
  const rd = b?.remind_days == null || b?.remind_days === '' ? 60 : int(b.remind_days)
  if (rd == null || rd > 365) return { ok: false, error: 'Reminder days is 0 to 365.' }
  return { ok: true, row: {
    building, license_type, issuer: clip(b?.issuer, 120), license_number: clip(b?.license_number, 60), licensee: clip(b?.licensee, 120),
    units_covered: b?.units_covered === '' || b?.units_covered == null ? null : int(b.units_covered),
    issued_on: toDate(b?.issued_on), expires_on: toDate(b?.expires_on), last_inspection_on: toDate(b?.last_inspection_on),
    last_inspection_result: clip(b?.last_inspection_result, 200), source_link: url(b?.source_link), notes: clip(b?.notes, 500),
    remind_days: rd, active: b?.active !== false,
    ...extra.row,
  } }
}
/** The desk reminder title (no licensee, no address). */
export const reminderTitle = (l: License) => `Renew ${l.building} ${l.license_type} license${l.license_number ? ' ' + l.license_number : ''} before ${l.expires_on}`

// ── THE LICENSES PAGE (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in Lighthouse that's
// easily accessible."). Status badge, units we operate against units licensed, what is due next, the reminder that would
// go out, and the edit checks for the columns migration 243 added. Pure, so lib/__tests__/building-licenses.test.mjs runs it.

/** Only the keys the caller sent: the Property FAQ form does not send these, and must not blank them on save. */
function cleanExtra(b: any): { ok: true; row: Partial<LicenseExtra> } | { ok: false; error: string } {
  const row: Partial<LicenseExtra> = {}
  const has = (k: string) => b != null && typeof b === 'object' && Object.prototype.hasOwnProperty.call(b, k)
  const texts: [keyof LicenseExtra, number][] = [['address', 200], ['market', 40], ['licensed_units', 300], ['scope_address', 120], ['last_inspection_type', 60],
    ['open_violations', 1000], ['responsible_name', 120], ['status_source', 200]]
  for (const [k, n] of texts) if (has(k)) (row as any)[k] = clip(b[k], n)
  for (const k of ['correction_due', 'followup_inspection_on', 'balcony_cert_due', 'status_as_of', 'verified_on'] as const) {
    if (!has(k)) continue
    if (b[k] && !toDate(b[k])) return { ok: false, error: `${k.replace(/_/g, ' ')} is not a date.` }
    row[k] = toDate(b[k])
  }
  for (const k of ['license_doc_url', 'inspection_report_url', 'dbpr_url'] as const) {
    if (!has(k)) continue
    if (b[k] && !url(b[k])) return { ok: false, error: `${k.replace(/_/g, ' ')} must be an https link.` }
    row[k] = url(b[k])
  }
  if (has('responsible_email')) {
    const e = String(b.responsible_email ?? '').trim().toLowerCase()
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { ok: false, error: 'Responsible email is not an email.' }
    row.responsible_email = e ? e.slice(0, 200) : null
  }
  if (has('count_by')) {
    const c = String(b.count_by || 'building')
    if (c !== 'building' && c !== 'address' && c !== 'guesty_number') return { ok: false, error: 'Count units by building, address or Guesty license number.' }
    row.count_by = c as CountBy
  }
  if (row.count_by === 'address' && has('scope_address') && !row.scope_address) return { ok: false, error: 'Say which address to count by (e.g. 3204).' }
  if (has('force_unverified')) row.force_unverified = b.force_unverified === true || b.force_unverified === 'true'
  if (has('reminders_on')) row.reminders_on = b.reminders_on === true || b.reminders_on === 'true'
  return { ok: true, row }
}

/** The badge on the Licenses page. */
export type Badge = 'expired' | 'expiring' | 'unverified' | 'current'
export const EXPIRING_DAYS = 90
export const BADGE_LABEL: Record<Badge, string> = { expired: 'Expired', expiring: 'Expiring', unverified: 'Unverified', current: 'Current' }
/**
 * From the expiration date and today's Eastern date (YYYY-MM-DD): Expired (past), Expiring (0 to 90 days left), Current
 * (more). No expiration date, or a row marked unverified, is Unverified whatever the dates say. The day it expires is
 * still Expiring (0 days left); the day after is Expired.
 */
export function licenseBadge(l: Pick<License, 'expires_on' | 'force_unverified'>, today: string): { badge: Badge; days: number | null } {
  const days = l.expires_on && isDate(l.expires_on) && isDate(today) ? Math.round((Date.parse(l.expires_on + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / DAY) : null
  if (l.force_unverified || days == null) return { badge: 'unverified', days }
  if (days < 0) return { badge: 'expired', days }
  return { badge: days <= EXPIRING_DAYS ? 'expiring' : 'current', days }
}
const BADGE_ORDER: Record<Badge, number> = { expired: 0, expiring: 1, unverified: 2, current: 3 }
/** Expired first, then Expiring, Unverified, Current; inside each, the soonest (or longest past) expiration first. */
export function sortLicenses<T extends Pick<License, 'expires_on' | 'building' | 'force_unverified'>>(rows: T[], today: string): T[] {
  return rows.slice().sort((a, b) => {
    const x = BADGE_ORDER[licenseBadge(a, today).badge] - BADGE_ORDER[licenseBadge(b, today).badge]
    if (x) return x
    const ea = a.expires_on || '9999-12-31', eb = b.expires_on || '9999-12-31'
    return ea < eb ? -1 : ea > eb ? 1 : String(a.building).localeCompare(String(b.building))
  })
}

/** A Guesty listing as the page counts it (building already canonical, lib/segments buildingOf). */
export type ListingLite = { building: string | null; unit: string | null; nickname: string | null; address: string | null; license_number: string | null; status: string | null }
const low = (v: unknown) => String(v ?? '').trim().toLowerCase()
/** The ACTIVE listings a license covers: its building's, one address's in that building, or the ones showing its number on Guesty. */
export function coveredListings(l: Pick<License, 'building' | 'license_number' | 'count_by' | 'scope_address'>, listings: ListingLite[]): ListingLite[] {
  const active = listings.filter(x => low(x.status) === 'active')
  if (l.count_by === 'guesty_number') { const n = low(l.license_number); return n ? active.filter(x => low(x.license_number) === n) : [] }
  const inBuilding = active.filter(x => low(x.building) === low(l.building))
  if (l.count_by === 'address') { const a = low(l.scope_address); return a ? inBuilding.filter(x => low(x.address).includes(a)) : inBuilding }
  return inBuilding
}
/** A listing's unit as written on a license: the Guesty unit field, else the number in the nickname ("906/7 - Studio" → 7). */
export function unitOf(x: Pick<ListingLite, 'unit' | 'nickname'>): string | null {
  const u = String(x.unit ?? '').trim()
  if (u) return u.replace(/^0+(?=\d)/, '').toUpperCase()
  const m = String(x.nickname ?? '').match(/(?:^|[\s/#-])(\d{1,4}[A-Za-z]?)(?=\s|$|-)/)
  return m ? m[1].replace(/^0+(?=\d)/, '').toUpperCase() : null
}
/** '1, 2, 3-6, 8' → ['1','2','3','4','5','6','8']. Ranges only for plain numbers, at most 500 units. */
export function parseUnitList(s: string | null | undefined): string[] {
  const out: string[] = []
  for (const raw of String(s ?? '').split(/[,;\s]+/)) {
    const t = raw.trim().toUpperCase()
    if (!t) continue
    const r = t.match(/^(\d+)-(\d+)$/)
    if (r) { const a = +r[1], b = +r[2]; if (b >= a && b - a < 500) for (let i = a; i <= b; i++) out.push(String(i)); continue }
    out.push(t.replace(/^0+(?=\d)/, ''))
  }
  return Array.from(new Set(out)).slice(0, 500)
}
export type UnitCheck = { operated: number; licensed: number | null; state: 'match' | 'over' | 'under' | 'unknown'; mismatch: boolean; notOnLicense: string[] }
/**
 * Units we operate against units licensed. More listings than licensed units, or a listing whose unit is not on the
 * license's unit list, is a mismatch (we sell a room the license does not cover). Fewer is fine. No licensed count is unknown.
 */
export function unitCheck(l: Pick<License, 'units_covered' | 'licensed_units'>, covered: Pick<ListingLite, 'unit' | 'nickname'>[]): UnitCheck {
  const operated = covered.length
  const list = parseUnitList(l.licensed_units)
  const notOnLicense = list.length ? covered.map(unitOf).filter((u): u is string => !!u && !list.includes(u)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : []
  const licensed = l.units_covered ?? (list.length || null)
  if (licensed == null) return { operated, licensed: null, state: 'unknown', mismatch: notOnLicense.length > 0, notOnLicense }
  const state = operated > licensed || notOnLicense.length ? 'over' : operated < licensed ? 'under' : 'match'
  return { operated, licensed, state, mismatch: state === 'over', notOnLicense }
}

/** What is due next on a license, soonest first: correction deadline, follow-up inspection, balcony re-cert, renewal. */
export function nextDue(l: Partial<License>, today: string): { what: string; on: string; days: number }[] {
  const items: [string, string | null | undefined][] = [['Correct violations by', l.correction_due], ['Follow-up inspection on or after', l.followup_inspection_on],
    ['Balcony re-certification', l.balcony_cert_due], ['License renewal', l.expires_on]]
  return items.filter(([, d]) => d && isDate(d)).map(([what, d]) => ({ what, on: d as string, days: Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / DAY) }))
    .sort((a, b) => a.on < b.on ? -1 : a.on > b.on ? 1 : 0)
}

/** DBPR's "Verify a Licensee" search (it is a form, so it cannot be opened on one license by URL); a saved license page wins. */
export const DBPR_VERIFY_URL = 'https://www.myfloridalicense.com/wl11.asp?mode=0&SID='
export const dbprLink = (l: Pick<License, 'dbpr_url'>) => l.dbpr_url || DBPR_VERIFY_URL

// ── RENEWAL REMINDERS (Jon, 2026-12-16). 60 days before the expiration (remind_days), once per expiration date, and every
// week while a license stays expired. To the responsible person (Slack DM through the approvals outbox) and Jon (the
// agent desk, Properties lane). A row with reminders_on false sends nothing; the page shows what would be sent.
export const NAG_DAYS = 7
export type ReminderStep = 'renew' | 'expired'
export function reminderStep(l: License, today: string, nowMs: number): ReminderStep | null {
  if (!l.active || l.reminders_on === false) return null
  const s = status(l, today)
  if (s.status === 'no-expiry') return null
  if (s.status === 'expired') {
    const last = l.nagged_at ? Date.parse(l.nagged_at) : NaN
    // An hour of slack so a weekly cron that runs a little early still nags on the same weekday.
    return isNaN(last) || nowMs - last >= NAG_DAYS * DAY - 3600000 ? 'expired' : null
  }
  return needsReminder(l, today) ? 'renew' : null
}
/** The reminder as it would read, and who gets it. No licensee or address: it goes to Slack and the desk. */
export function reminderText(l: License, step: ReminderStep, today: string, link: string): { to: string[]; title: string; text: string } {
  const days = status(l, today).days ?? 0
  const name = `${l.building} ${l.license_type} license${l.license_number ? ' ' + l.license_number : ''}`
  const title = step === 'expired' ? `${name} expired ${-days} day${days === -1 ? '' : 's'} ago (${l.expires_on})` : reminderTitle(l)
  const text = step === 'expired'
    ? `${title}. It is still expired in Lighthouse. Renew it on DBPR, or update the row if it was renewed. ${link}`
    : `${name} expires ${l.expires_on} (${days} days). Renew it on DBPR and update the row. ${link}`
  const to = [l.responsible_name || l.responsible_email || 'no responsible person set', 'Jon (agent desk)']
  return { to, title: title.slice(0, 200), text }
}
