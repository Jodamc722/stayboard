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
export function messageStats(rows: ConvRow[], dayStartMs: number, nowMs = Date.now(), todayGapsMs?: number[] | null): { medianFirstMin: number | null; withinSla: number | null; slaCount: number } {
  const today = rows.filter(r => Date.parse(String(r.last_guest_at || '')) >= dayStartMs)
  // TODAY'S REPLIES (Bulletin audit, 2026-12-10): human_first_ms is a thread's first-EVER reply, so a thread
  // that started days ago carried an old number. When today's gaps are given (replyGapsToday), they win.
  const firsts = todayGapsMs ? todayGapsMs : today.map(r => Number(r.human_first_ms)).filter(x => Number.isFinite(x) && x >= 0)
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

export type Msg = { conversation_id: string; sender: string; is_automated?: boolean | null; sent_at: string }
/**
 * Today's reply gaps, in ms: for each guest message sent today that opens a wait (no earlier unanswered
 * guest message in the thread), the time to the next human host reply. Unanswered waits are left out.
 */
export function replyGapsToday(msgs: Msg[], dayStartMs: number): number[] {
  const by: Record<string, Msg[]> = {}
  for (const m of msgs) { const k = String(m.conversation_id || ''); if (k) (by[k] = by[k] || []).push(m) }
  const out: number[] = []
  for (const k of Object.keys(by)) {
    const list = by[k].slice().sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at))
    let waitFrom: number | null = null
    for (const m of list) {
      const t = Date.parse(m.sent_at)
      if (!Number.isFinite(t)) continue
      const who = String(m.sender || '').toLowerCase()
      if (who === 'guest') { if (waitFrom == null) waitFrom = t }
      else if (who === 'host' && !m.is_automated && waitFrom != null) { if (waitFrom >= dayStartMs) out.push(t - waitFrom); waitFrom = null }
    }
  }
  return out
}

// ── PEOPLE (leaders only, never on the TV) ──────────────────────────────────────────────────────
export type PersonStatus = 'working' | 'available' | 'break' | 'not_in' | 'done'
export type PersonRow = {
  name: string; status: PersonStatus; detail: string; minutes?: number; done?: number; total?: number; team?: boolean
  // For the screensaver's person cards (mockup scene 3, Jon 2026-12-10). All optional; detail stays the one-line form.
  role?: string | null
  /** The task in progress, "Departure clean · Eden 1206". */
  task?: string
  startedAt?: string | null
  /** The next tasks not started yet, in time order (scheduled time first, untimed last), at most 2. */
  next?: { label: string; at: string | null }[]
  /** Homebase shift start, for "Shift started 9:00". */
  shiftStart?: string | null
  /** All of today's tasks for the person panel (screensaver PR 5). url = Breezeway report, https breezeway.io only. */
  tasks?: { at: string | null; name: string; unit: string; state: 'done' | 'running' | 'open'; url: string | null }[]
}
/** One of today's Breezeway tasks for one assignee (deleted tasks are dropped by the caller and here). */
export type DayTask = { assigneeId?: string | null; assignee: string; name: string; unit: string; status?: string | null; started_at: string | null; finished_at?: string | null; at?: string | null; dept?: string | null; url?: string | null }
/** Kept for callers that only know the open task. */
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
 * Each person on today (Bulletin audit, 2026-12-10).
 * - Breezeway people are one person per assignee id (names only when there is no id); Homebase punches and
 *   shifts join them by name until training_people.breezeway_id exists.
 * - Every task they hold today counts, not only the open one: "2 of 5 done", and the next unit in line.
 * - Working = a task started and not finished. Available = clocked in, nothing started. On break = punched
 *   out while their shift is still on. Not in yet = a shift that started (or tasks waiting) with no punch.
 *   Done = punched out after the shift, or every task finished.
 * - Agency crews (staff.agency) share accounts, so they show as one "<Agency> team" card with counts.
 */
export function peopleNow(input: { tasks: (DayTask | OpenTask)[]; punches: Punch[]; shifts: ShiftRow[]; agencyOf?: (name: string) => string | null; roleOf?: (name: string) => string | null }, nowMs = Date.now(), same: (a: string, b: string) => boolean = defaultSame): PersonRow[] {
  type P = { key: string; name: string; tasks: DayTask[] }
  const people: P[] = []
  const tasks: DayTask[] = (input.tasks as any[]).filter(t => !/^deleted$/i.test(String(t.status || '').trim()))
  for (const t of tasks) {
    const id = t.assigneeId ? 'bz:' + t.assigneeId : null
    let p = id ? people.find(x => x.key === id) : people.find(x => same(x.name, t.assignee))
    if (!p) { p = { key: id || 'n:' + t.assignee, name: t.assignee, tasks: [] }; people.push(p) }
    p.tasks.push(t)
  }
  const add = (n: string) => { if (n && !people.some(x => same(x.name, n))) people.push({ key: 'n:' + n, name: n, tasks: [] }) }
  for (const p of input.punches) add(p.name)
  for (const s of input.shifts) add(s.name)

  const rows: PersonRow[] = []
  for (const p of people) {
    const total = p.tasks.length, done = p.tasks.filter(t => !!t.finished_at).length
    const running = p.tasks.filter(t => t.started_at && !t.finished_at).sort((a, b) => Date.parse(String(b.started_at)) - Date.parse(String(a.started_at)))[0]
    const waiting = p.tasks.filter(t => !t.started_at && !t.finished_at).slice().sort((a, b) => (a.at ? 0 : 1) - (b.at ? 0 : 1) || String(a.at || '').localeCompare(String(b.at || '')))
    const next = waiting[0]
    const punches = input.punches.filter(x => same(x.name, p.name))
    const shift = input.shifts.find(x => same(x.name, p.name))
    const shiftOn = !!shift && !!shift.startAt && Date.parse(shift.startAt) <= nowMs && !(shift.endAt && Date.parse(shift.endAt) <= nowMs)
    const shiftOver = !!shift && !!shift.endAt && Date.parse(shift.endAt) <= nowMs
    const tally = total ? done + ' of ' + total + ' done' : ''
    const dept = p.tasks.map(t => t.dept).find(Boolean)
    const base = {
      name: p.name, done: total ? done : undefined, total: total || undefined,
      role: (input.roleOf ? input.roleOf(p.name) : null) || (dept ? deptLabel(dept) : null),
      task: running ? running.name + ' · ' + running.unit : undefined, startedAt: running ? running.started_at : undefined,
      next: waiting.slice(0, 2).map(t => ({ label: t.name + ' · ' + t.unit, at: t.at || null })),
      shiftStart: shift?.startAt || null,
      // Every task of theirs today, for the screensaver's person panel (PR 5): time, unit, state, Breezeway report.
      tasks: p.tasks.slice().sort((a, b) => String(a.at || a.started_at || '').localeCompare(String(b.at || b.started_at || ''))).slice(0, 30)
        .map(t => ({ at: t.at || t.started_at || null, name: t.name, unit: t.unit, state: (t.finished_at ? 'done' : t.started_at ? 'running' : 'open') as 'done' | 'running' | 'open', url: t.url || null })),
    }
    if (running) {
      rows.push({ ...base, status: 'working', detail: [running.name + ' · ' + running.unit, tally].filter(Boolean).join(' · '), minutes: Math.max(0, Math.round((nowMs - Date.parse(String(running.started_at))) / 60000)) })
    } else if (punches.some(x => x.open)) {
      rows.push({ ...base, status: 'available', detail: [next ? 'Next: ' + next.unit : 'On the clock, nothing waiting', tally].filter(Boolean).join(' · ') })
    } else if (punches.length) {
      rows.push(shiftOn ? { ...base, status: 'break', detail: ['On break', tally].filter(Boolean).join(' · ') } : { ...base, status: 'done', detail: ['Done for the day', tally].filter(Boolean).join(' · ') })
    } else if (total && done === total) {
      rows.push({ ...base, status: 'done', detail: 'All ' + total + ' done' })
    } else if (shiftOn || (total && !shiftOver && (!shift || Date.parse(String(shift.startAt)) <= nowMs))) {
      rows.push({ ...base, status: 'not_in', detail: total ? (total - done) + ' to do, not started' : 'Shift started, not clocked in yet' })
    } else if (shiftOver) {
      rows.push({ ...base, status: 'done', detail: 'Shift over' })
    }
    // a shift later today with nothing else: not listed yet
  }

  // Agency crews: one card per agency.
  const out: PersonRow[] = []
  const crews: Record<string, PersonRow[]> = {}
  for (const r of rows) { const a = input.agencyOf ? input.agencyOf(r.name) : null; if (a) (crews[a] = crews[a] || []).push(r); else out.push({ ...r, name: r.name }) }
  for (const a of Object.keys(crews)) {
    const list = crews[a]
    const c = (s: PersonStatus) => list.filter(r => r.status === s).length
    const total = list.reduce((x, r) => x + (r.total || 0), 0), done = list.reduce((x, r) => x + (r.done || 0), 0)
    const status: PersonStatus = c('working') ? 'working' : c('available') ? 'available' : c('break') ? 'break' : c('not_in') ? 'not_in' : 'done'
    out.push({ name: a + ' team', team: true, status, total: total || undefined, done: total ? done : undefined,
      detail: [c('working') ? c('working') + ' working' : '', c('available') ? c('available') + ' available' : '', c('not_in') ? c('not_in') + ' not in yet' : '', total ? done + ' of ' + total + ' done' : ''].filter(Boolean).join(' · ') || 'Done for the day' })
  }
  const order: Record<PersonStatus, number> = { working: 0, available: 1, break: 2, not_in: 3, done: 4 }
  return out.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name))
}

/** Breezeway's department words, as a card's role line. */
export function deptLabel(d: string): string {
  const k = String(d || '').toLowerCase()
  if (k.includes('housekeep') || k.includes('clean')) return 'Housekeeping'
  if (k.includes('maint')) return 'Maintenance'
  if (k.includes('inspect')) return 'Inspector'
  return k ? k.charAt(0).toUpperCase() + k.slice(1) : ''
}

/** "16:00:00" (Breezeway scheduled_time) → "4:00". Empty when there's no time. */
export function taskTime(at: string | null | undefined): string {
  const m = String(at || '').match(/^(\d{1,2}):(\d{2})/)
  if (!m) return ''
  const h = Number(m[1]) % 12 || 12
  return h + ':' + m[2]
}

/** The live dot: green while every source is under 15 minutes old, amber otherwise. */
export function liveTone(sources: { source: string; at: string | null }[], nowMs = Date.now()): { tone: 'green' | 'amber'; old: string[] } {
  const old = sources.filter(s => !s.at || !Number.isFinite(Date.parse(s.at)) || nowMs - Date.parse(s.at) > 15 * 60_000).map(s => s.source)
  return { tone: old.length ? 'amber' : 'green', old }
}
