// BUILDING LICENSES: pure rules (lib/__tests__/building-licenses.test.mjs). Migration 203.
export type License = {
  id?: string; building: string; /** the one home it is for; empty = the whole building (267) */ home?: string | null; license_type: string; issuer: string | null; license_number: string | null; licensee: string | null
  units_covered: number | null; issued_on: string | null; expires_on: string | null; last_inspection_on: string | null
  last_inspection_result: string | null; source_link: string | null; notes: string | null; remind_days: number; active: boolean
  reminded_at?: string | null; reminded_for?: string | null
}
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
  if (!l.active) return false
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
  const rd = b?.remind_days == null || b?.remind_days === '' ? 60 : int(b.remind_days)
  if (rd == null || rd > 365) return { ok: false, error: 'Reminder days is 0 to 365.' }
  return { ok: true, row: {
    building, home: clip(b?.home, 80), license_type, issuer: clip(b?.issuer, 120), license_number: clip(b?.license_number, 60), licensee: clip(b?.licensee, 120),
    units_covered: b?.units_covered === '' || b?.units_covered == null ? null : int(b.units_covered),
    issued_on: toDate(b?.issued_on), expires_on: toDate(b?.expires_on), last_inspection_on: toDate(b?.last_inspection_on),
    last_inspection_result: clip(b?.last_inspection_result, 200), source_link: url(b?.source_link), notes: clip(b?.notes, 500),
    remind_days: rd, active: b?.active !== false,
  } }
}
/** The desk reminder title (no licensee, no address). */
export const reminderTitle = (l: License) => `Renew ${l.home || l.building} ${l.license_type}${/licen[sc]e|certificate|receipt|\bCOI\b/i.test(l.license_type) ? '' : ' license'}${l.license_number ? ' ' + l.license_number : ''} before ${l.expires_on}`
