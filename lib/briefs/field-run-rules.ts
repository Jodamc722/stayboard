// FIELD RUN RULES (Field Run review 2026-12-11, sections 2 and 3). Pure, so they are tested
// (lib/__tests__/field-run-rules.test.mjs); lib/briefs/field-run.ts loads the rows and renders.

export type StayRow = { listing_id: string; check_in: string; check_out: string; status?: string | null }
export type MsgRow = { reservation_id: string; sender?: string | null; body?: string | null; sent_at?: string | null; is_automated?: boolean | null }

const live = (s: any) => /^(confirmed|checked_in|checked in)$/i.test(String(s || 'confirmed').trim())

/**
 * GUEST STILL IN HOUSE (Arya 1012/2, 12-11: an unassigned clean on a unit whose guest stays to Dec 20). The
 * last night of a live stay that began before today and ends after it, per listing: { lid: 'YYYY-MM-DD' }.
 * A clean there is not a turnover to push; the coordinator confirms before assigning.
 */
export function inHouseUntil(stays: StayRow[], today: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const r of stays || []) {
    if (!r || !live(r.status)) continue
    const ci = String(r.check_in || '').slice(0, 10), co = String(r.check_out || '').slice(0, 10)
    if (!(ci < today && co > today)) continue
    const lid = String(r.listing_id)
    if (!out[lid] || co > out[lid]) out[lid] = co
  }
  return out
}

/** A guest's own words asking to stay longer. Late checkout is a different ask and not counted. */
export const EXTEND_RE = /\b(extend|extending|extension|stay longer|stay (?:an?|one) (?:more|extra) (?:night|day)|another (?:night|day|week)|extra (?:night|day)|one more (?:night|day)|more nights|quedarme (?:m[aá]s|otra)|extender|otra noche)\b/i

/**
 * EXTENSION? (Rustic 14 and 17W 401, 12-11: both guests asked to stay on and the brief listed a normal clean).
 * The reservation ids, among `departing`, whose guest wrote an extension ask in a non-automated message since
 * `since` (ISO). A question mark, not a fact: the ask may have been declined or not booked yet. `updatedAt`
 * (reservation id → Guesty lastUpdatedAt) drops asks the reservation was changed after.
 */
export function extensionAsks(departing: string[], msgs: MsgRow[], since: string, updatedAt: Record<string, string> = {}): Set<string> {
  const want = new Set((departing || []).map(String))
  const out = new Set<string>()
  const last: Record<string, string> = {}
  for (const m of msgs || []) {
    if (!m || !want.has(String(m.reservation_id))) continue
    if (m.is_automated) continue
    if (!/guest/i.test(String(m.sender || ''))) continue
    if (since && String(m.sent_at || '') < since) continue
    if (EXTEND_RE.test(String(m.body || ''))) { const id = String(m.reservation_id), at = String(m.sent_at || ''); out.add(id); if (at > (last[id] || '')) last[id] = at }
  }
  // HANDLED ASKS DROP OUT (Bree 12-12, 17W 401): when the reservation changed AFTER the guest's latest ask, the ask
  // was dealt with (extended, so today's clean is the real checkout, or declined). Only an ask newer than the
  // reservation's last update is still an open question.
  for (const id of Array.from(out)) { const u = String(updatedAt[id] || ''); if (u && last[id] && u > last[id]) out.delete(id) }
  return out
}

/** The day `n` days before an ET date. */
export function daysBefore(day: string, n: number): string {
  const t = new Date(day + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - n)
  return t.toISOString().slice(0, 10)
}

/**
 * BAD-REVIEW WALKS, RECENT ONLY (12-11: a review from 10-08 was padding the list). Keeps the ones whose review
 * landed (created_at) in the last `days` days, newest first, at most `cap`.
 */
export function recentReviewWalks<T extends { created_at?: string | null }>(rows: T[], today: string, days = 14, cap = 5): T[] {
  const from = daysBefore(today, days)
  return (rows || []).filter(r => String(r?.created_at || '').slice(0, 10) >= from)
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, cap)
}

/** The default check-in (4 PM) is said once in the header; a row shows a time only when it differs. */
export const isDefaultCheckIn = (t: any) => { const s = String(t || '').trim(); return !s || /^4(?::00)?\s*(?:pm|p\.m\.)$/i.test(s) || s === '16:00' }

/** "Dec 20" from a YYYY-MM-DD. */
export function shortDay(ymd: string): string {
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || ''))
  return m ? `${M[Number(m[2]) - 1]} ${Number(m[3])}` : String(ymd || '')
}

/**
 * ACCESS DETAILS STAY ON THE BOARD (Mia, PR 253): a crew note sentence about where a key is, a lockbox, a gate
 * or a code is dropped from the email, the same way codes are.
 */
export const ACCESS_RE = /\b(keys?\s+(?:is|are|will be|was|left)?\s*(?:inside|under|in|behind|at|on)\b|lock\s*box|lockbox|gate|codes?|c[oó]digos?|clave|keypad|pin\b|combo)/i
export function stripAccess(note: string): string {
  const parts = String(note || '').match(/[^.;!?]+[.;!?]*/g) || []
  return parts.filter(p => !ACCESS_RE.test(p)).join('').replace(/\s+/g, ' ').trim()
}

/**
 * ONE ROW PER UNIT (Bree 12-13: 17W 401 had two live departure cleans in Breezeway, so the Miami run listed it under
 * two people and counted 30 cleans / 12 same-day instead of 29 / 11). Cleans on the same listing merge into one: the
 * first one's lead keeps it, the other people ride along in `assignee` (the row says "· with X"), same-day if any is,
 * in progress if any is, done only when all are. A clean with no listing id is left alone.
 */
export function mergeCleansByUnit<C extends { lid: string; assignee: string; lead: string; state: string; sameDayArrival: boolean }>(cleans: C[]): C[] {
  const out: C[] = []
  const at: Record<string, number> = {}
  const names = (a: string) => String(a || '').split(',').map(x => x.trim()).filter(x => x && !/UNASSIGNED/.test(x))
  for (const c of cleans) {
    const lid = String(c.lid || '')
    if (!lid || at[lid] == null) { if (lid) at[lid] = out.length; out.push({ ...c }); continue }
    const m = out[at[lid]]
    const people = Array.from(new Set([...names(m.assignee), ...names(c.assignee)]))
    m.assignee = people.length ? people.join(', ') : m.assignee
    if (!names(m.lead).length) m.lead = c.lead || m.lead
    m.sameDayArrival = m.sameDayArrival || c.sameDayArrival
    m.state = m.state === 'running' || c.state === 'running' ? 'running' : m.state === 'done' && c.state === 'done' ? 'done' : m.state === 'done' ? c.state : m.state
  }
  return out
}

/** "Guest Alpha Bravo called…" → "Guest Alpha called…": crew notes name guests by first name only, like the rest. */
export function firstNamesOnly(text: string): string {
  return String(text || '').replace(/\b(Guest|guest|Huésped|huésped)\s+([A-ZÁÉÍÓÚÑ][A-Za-zÀ-ÿ'’-]+)\s+(?:[A-ZÁÉÍÓÚÑ][A-Za-zÀ-ÿ'’-]+\s+)*[A-ZÁÉÍÓÚÑ][A-Za-zÀ-ÿ'’-]+(?=[\s,.;:!?)]|$)/g, '$1 $2')
}

/** Day-sheet exception lines start with the guest's FULL name ("Ana M. Ruiz checks out and books straight back in").
 *  Staff lines carry first names only (Bree 12-23, Eden 2102), so every known guest name of two or more words becomes
 *  its first word. Case-insensitive (Guesty may store "ANA RUIZ"). Longest names first, so "Ana M. Ruiz" is not half-replaced by "Ana Ruiz". */
export function guestFirstOnly(text: string, names: string[]): string {
  let out = String(text || '')
  const full = Array.from(new Set(names.map(n => String(n || '').trim().replace(/\s+/g, ' ')).filter(n => n.split(' ').length > 1))).sort((a, b) => b.length - a.length)
  for (const n of full) {
    const re = new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'), 'gi')
    out = out.replace(re, n.split(' ')[0])
  }
  return out
}

/** People a brief never names on a line (app_settings brief_hide_people = { names: [...] }). Matches first + last. */
export function visibleNames(list: string[], hidden: string[]): string[] {
  const norm = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean)
  const hid = hidden.map(norm).filter(h => h.length)
  // A full match (every part of the hidden name), or a short form of it (Bree 12-14: auto-inspection rows store first
  // names only; Breezeway may print "First L."): the same first name, and every other word an initial or
  // a part of the hidden name. Another person with the same first name alone is hidden too: the safe direction.
  const short = (t: string[], h: string[]) => t.length > 0 && t[0] === h[0] && t.slice(1).every(w => h.slice(1).some(p => p === w || (w.length === 1 && p.startsWith(w))))
  return list.filter(n => { const t = norm(n); return !hid.some(h => h.every(p => t.includes(p)) || short(t, h)) })
}

/**
 * The same, once at the source for task rows (Vic 12-13): every assignee and lead a brief prints comes from here. A row
 * only hidden people hold keeps a placeholder (`office`) so it never reads as unassigned; UNASSIGNED stays as it is.
 */
export function hideInRows<R extends { assignee: string; lead: string }>(rows: R[], hidden: string[], office: string): R[] {
  if (!hidden.length) return rows
  return rows.map(r => {
    if (/UNASSIGNED/.test(String(r.assignee || ''))) return r
    const all = String(r.assignee || '').split(',').map(x => x.trim()).filter(Boolean)
    const vis = visibleNames(all, hidden)
    const assignee = vis.length ? vis.join(', ') : all.length ? office : r.assignee
    const lead = r.lead && !visibleNames([r.lead], hidden).length ? (vis[0] || office) : r.lead
    return { ...r, assignee, lead }
  })
}
