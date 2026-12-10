// BULLETIN LIVE MODE (Jon, 2026-12-09 9:09/9:12/9:16 PM ET): a second-screen ops dashboard for the day,
// leaders only, at /bulletin/live. "Live bulletin mode should show incoming calls, answer time, message
// response time etc" and "where people are, what they are doing". Pure rules here; the route reads.
// Rules: no $ amounts, no door codes, guest first name only, a caller's number shown by its last 4 digits,
// people status worded neutrally ("available", never "idle"), never on /bulletin/tv.

export type CallEvent = { type?: string | null; createdAt?: string | null; description?: string | null }
export type CallRow = {
  id: string
  direction: string | null
  result: string | null
  call_at: string
  external_number?: string | null
  caller_name?: string | null
  reservation_id?: string | null
  events?: CallEvent[] | null
}

/** Seconds from "Incoming call" to the first "Call answered by"; null when the events don't say. */
export function answerSeconds(events: CallEvent[] | null | undefined): number | null {
  const ev = Array.isArray(events) ? events : []
  const start = ev.find(e => String(e?.type) === 'talkroute_number' && e?.createdAt)
  const ans = ev.find(e => /answered by/i.test(String(e?.description || '')) && e?.createdAt)
  if (!start || !ans) return null
  const s = (Date.parse(String(ans.createdAt)) - Date.parse(String(start.createdAt))) / 1000
  return Number.isFinite(s) && s >= 0 && s < 3600 ? Math.round(s) : null
}

export function median(xs: number[]): number | null {
  const a = xs.filter(x => Number.isFinite(x)).sort((x, y) => x - y)
  if (!a.length) return null
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2)
}

const inbound = (c: CallRow) => String(c.direction || '').toLowerCase() === 'inbound'
const outbound = (c: CallRow) => String(c.direction || '').toLowerCase() === 'outbound'
const digits = (s: any) => String(s || '').replace(/\D/g, '')
/** The last 10 digits, so +1 (305) 555-1234 and 3055551234 are the same caller. */
export const numberKey = (s: any) => digits(s).slice(-10)
export const last4 = (s: any) => { const d = digits(s); return d.length >= 4 ? '…' + d.slice(-4) : 'unknown' }

/** Hour of the day in New York, 0-23. */
export function hourET(iso: string): number {
  try { return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date(iso))) } catch { return 0 }
}

export type CallStats = {
  inbound: number; answered: number; missed: number; hangup: number; outbound: number
  medianAnswerSec: number | null; longestAnswerSec: number | null
  byHour: number[]          // inbound calls per ET hour today
  lastHour: number          // inbound calls in the last 60 minutes
}
export function callStats(calls: CallRow[], nowMs = Date.now()): CallStats {
  const s: CallStats = { inbound: 0, answered: 0, missed: 0, hangup: 0, outbound: 0, medianAnswerSec: null, longestAnswerSec: null, byHour: new Array(24).fill(0), lastHour: 0 }
  const waits: number[] = []
  for (const c of calls) {
    if (outbound(c)) { s.outbound++; continue }
    if (!inbound(c)) continue
    s.inbound++
    const r = String(c.result || '').toLowerCase()
    if (r === 'answered') s.answered++
    else if (r === 'missed') s.missed++
    else if (r === 'hangup') s.hangup++
    s.byHour[hourET(c.call_at)]++
    if (nowMs - Date.parse(c.call_at) <= 3600_000) s.lastHour++
    if (r === 'answered') { const w = answerSeconds(c.events); if (w != null) waits.push(w) }
  }
  s.medianAnswerSec = median(waits)
  s.longestAnswerSec = waits.length ? Math.max(...waits) : null
  return s
}

/** Inbound missed / hung-up calls with no outbound call to the same number afterwards. Newest first. */
export function notCalledBack(calls: CallRow[], guestFirst: Record<string, string> = {}, nowMs = Date.now()): { id: string; who: string; number: string; ageMin: number; result: string }[] {
  const outs: Record<string, number> = {}
  for (const c of calls) if (outbound(c)) { const k = numberKey(c.external_number); if (k) outs[k] = Math.max(outs[k] || 0, Date.parse(c.call_at)) }
  const seen = new Set<string>()
  const out: { id: string; who: string; number: string; ageMin: number; result: string }[] = []
  for (const c of calls.slice().sort((a, b) => Date.parse(b.call_at) - Date.parse(a.call_at))) {
    if (!inbound(c)) continue
    const r = String(c.result || '').toLowerCase()
    if (r !== 'missed' && r !== 'hangup') continue
    const k = numberKey(c.external_number)
    if (!k || seen.has(k)) continue
    seen.add(k)
    if ((outs[k] || 0) > Date.parse(c.call_at)) continue
    // a later inbound call from the same number that was answered also closes it
    if (calls.some(x => inbound(x) && numberKey(x.external_number) === k && String(x.result || '').toLowerCase() === 'answered' && Date.parse(x.call_at) > Date.parse(c.call_at))) continue
    out.push({ id: c.id, who: (c.reservation_id && guestFirst[c.reservation_id]) || 'Unknown caller', number: last4(c.external_number), ageMin: Math.max(0, Math.round((nowMs - Date.parse(c.call_at)) / 60000)), result: r })
  }
  return out
}

/** Who picked up today, by count (leaders only). */
export function answeredBy(calls: CallRow[]): { who: string; n: number }[] {
  const m: Record<string, number> = {}
  for (const c of calls) if (inbound(c) && String(c.result || '').toLowerCase() === 'answered') { const w = String(c.caller_name || '').trim() || 'Not named'; m[w] = (m[w] || 0) + 1 }
  return Object.entries(m).map(([who, n]) => ({ who, n })).sort((a, b) => b.n - a.n || a.who.localeCompare(b.who))
}

// ── MESSAGES ────────────────────────────────────────────────────────────────────────────────────
export type ConvRow = { last_guest_at?: string | null; last_host_at?: string | null; human_first_ms?: number | null; sla_due_at?: string | null; awaiting?: boolean | null }
/** Today's threads (guest wrote today): median first human reply, and the share replied before the SLA was due. */
export function messageStats(rows: ConvRow[], dayStartMs: number, nowMs = Date.now()): { medianFirstMin: number | null; withinSla: number | null; slaCount: number } {
  const today = rows.filter(r => Date.parse(String(r.last_guest_at || '')) >= dayStartMs)
  const firsts = today.map(r => Number(r.human_first_ms)).filter(x => Number.isFinite(x) && x >= 0)
  const med = median(firsts)
  let ok = 0, n = 0
  for (const r of today) {
    const due = Date.parse(String(r.sla_due_at || ''))
    if (!Number.isFinite(due)) continue
    const g = Date.parse(String(r.last_guest_at || '')), h = Date.parse(String(r.last_host_at || ''))
    const replied = Number.isFinite(h) && h >= g && !r.awaiting
    if (replied) { n++; if (h <= due) ok++ }
    else if (nowMs > due) n++            // past due and still waiting counts against
  }
  return { medianFirstMin: med == null ? null : Math.round(med / 6000) / 10, withinSla: n ? Math.round(100 * ok / n) : null, slaCount: n }
}

// ── PEOPLE (leaders only, never on the TV) ──────────────────────────────────────────────────────
export type PersonStatus = 'working' | 'available' | 'not_in' | 'done'
export type PersonRow = { name: string; status: PersonStatus; detail: string; minutes?: number }
export type OpenTask = { assignee: string; name: string; unit: string; started_at: string }
export type Punch = { name: string; open: boolean; clockIn?: string | null; clockOut?: string | null }
export type ShiftRow = { name: string; startAt?: string | null; endAt?: string | null }

const defaultSame = (a: string, b: string) => {
  const t = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter(Boolean)
  const x = t(a), y = t(b)
  if (!x.length || !y.length) return false
  return x[0] === y[0] && (x.length === 1 || y.length === 1 || x[x.length - 1] === y[y.length - 1])
}

/**
 * Each person on today. Working = a Breezeway task started and not finished (task + unit + minutes).
 * Available = clocked in with no started task. Not in yet = a shift that has started with no punch.
 * Done for the day = punched out (or shift over) with nothing open.
 */
export function peopleNow(input: { tasks: OpenTask[]; punches: Punch[]; shifts: ShiftRow[] }, nowMs = Date.now(), same: (a: string, b: string) => boolean = defaultSame): PersonRow[] {
  const names: string[] = []
  const add = (n: string) => { if (n && !names.some(x => same(x, n))) names.push(n) }
  for (const t of input.tasks) add(t.assignee)
  for (const p of input.punches) add(p.name)
  for (const s of input.shifts) add(s.name)
  const out: PersonRow[] = []
  for (const n of names) {
    const task = input.tasks.filter(t => same(t.assignee, n)).sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0]
    const punches = input.punches.filter(p => same(p.name, n))
    const shift = input.shifts.find(s => same(s.name, n))
    if (task) { const m = Math.max(0, Math.round((nowMs - Date.parse(task.started_at)) / 60000)); out.push({ name: n, status: 'working', detail: task.name + ' · ' + task.unit, minutes: m }); continue }
    if (punches.some(p => p.open)) { out.push({ name: n, status: 'available', detail: 'On the clock, no open task' }); continue }
    if (punches.length) { out.push({ name: n, status: 'done', detail: 'Done for the day' }); continue }
    if (shift && shift.startAt && Date.parse(shift.startAt) <= nowMs && !(shift.endAt && Date.parse(shift.endAt) < nowMs)) { out.push({ name: n, status: 'not_in', detail: 'Shift started, not clocked in yet' }); continue }
    if (shift && shift.endAt && Date.parse(shift.endAt) < nowMs) { out.push({ name: n, status: 'done', detail: 'Shift over' }); continue }
    // a shift later today: not listed yet
  }
  const order: Record<PersonStatus, number> = { working: 0, available: 1, not_in: 2, done: 3 }
  return out.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name))
}

/** The live dot: green while every source is under 15 minutes old, amber otherwise. */
export function liveTone(sources: { source: string; at: string | null }[], nowMs = Date.now()): { tone: 'green' | 'amber'; old: string[] } {
  const old = sources.filter(s => !s.at || !Number.isFinite(Date.parse(s.at)) || nowMs - Date.parse(s.at) > 15 * 60_000).map(s => s.source)
  return { tone: old.length ? 'amber' : 'green', old }
}
