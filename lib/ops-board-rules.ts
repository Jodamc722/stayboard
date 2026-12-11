// THE OPS BOARD, phase 1 (Jon, 2026-12-10): who owns each recurring ops duty, today's checklist generated from it,
// and reminders that climb: the owner at the due time (weekly duties also the day before), the backup 2 hours
// later, the approvals room 4 hours later. Scope: /mnt/project-files/ops-board/phase1-scope.md (project files).
// Pure rules, no server imports, so lib/__tests__/ops-board.test.mjs loads them with plain node.

export type Cadence = 'daily' | 'weekly' | 'as_needed'
export type Duty = {
  id: string; task: string; cadence: Cadence; weekday: number | null; due_time: string | null
  owner_email: string | null; owner_name: string | null; backup_email: string | null; backup_name: string | null
  tool: string | null; done_when: string | null; notes: string | null; active: boolean; sort: number
}
export type Run = {
  id: string; duty_id: string; day: string; due_at: string | null; done_at: string | null; done_by: string | null
  prewarned_at: string | null; reminded_at: string | null; escalated_backup_at: string | null; escalated_channel_at: string | null
}
export const BACKUP_AFTER_MIN = 120
export const CHANNEL_AFTER_MIN = 240
export const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The weekday (0 = Sunday) of a YYYY-MM-DD date. */
export const weekdayOf = (day: string): number => new Date(day + 'T12:00:00Z').getUTCDay()
export const addDays = (day: string, n: number): string => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** Is this duty due on that day? Daily every day, weekly on its weekday, as-needed never generated. */
export function dueOn(d: Pick<Duty, 'cadence' | 'weekday' | 'active'>, day: string): boolean {
  if (!d.active) return false
  if (d.cadence === 'daily') return true
  if (d.cadence === 'weekly') return d.weekday != null && weekdayOf(day) === d.weekday
  return false
}

/** UTC offset of New York on that day, in minutes (-300 or -240). */
export function nyOffsetMin(day: string): number {
  const at = new Date(day + 'T12:00:00Z')
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).formatToParts(at)
  const h = Number(parts.find(p => p.type === 'hour')?.value || 7) % 24
  return (h - 12) * 60
}
/** "10:00" Eastern on that day, as an ISO instant. Null when the duty has no time. */
export function dueAt(day: string, time: string | null): string | null {
  const m = String(time || '').match(/^(\d{1,2}):(\d{2})/)
  if (!m) return null
  const mins = Number(m[1]) * 60 + Number(m[2]) - nyOffsetMin(day)
  const d = new Date(day + 'T00:00:00Z'); d.setUTCMinutes(mins)
  return d.toISOString()
}

/** The runs to create for a day: each duty due that day. Weekly duties are created a day early so the pre-warning can go. */
export function runsFor(duties: Duty[], day: string): { duty_id: string; day: string; due_at: string | null }[] {
  const out: { duty_id: string; day: string; due_at: string | null }[] = []
  for (const d of duties) {
    if (dueOn(d, day)) out.push({ duty_id: d.id, day, due_at: dueAt(day, d.due_time) })
    const tomorrow = addDays(day, 1)
    if (d.cadence === 'weekly' && dueOn(d, tomorrow)) out.push({ duty_id: d.id, day: tomorrow, due_at: dueAt(tomorrow, d.due_time) })
  }
  return out
}

export type Step = 'prewarn' | 'remind' | 'backup' | 'channel' | null
/** The next reminder step a run needs now, or null. Each step happens once (its stamp). Done runs need nothing. */
export function nextStep(run: Run, duty: Pick<Duty, 'cadence' | 'backup_email'>, nowMs: number, today: string): Step {
  if (run.done_at || !run.due_at) return null
  const due = Date.parse(run.due_at)
  if (!Number.isFinite(due)) return null
  if (run.day > today) {
    // The day before a weekly duty: one pre-warning, any time in the working day.
    return duty.cadence === 'weekly' && run.day === addDays(today, 1) && !run.prewarned_at ? 'prewarn' : null
  }
  if (nowMs < due) return null
  const late = (nowMs - due) / 60000
  if (!run.reminded_at) return 'remind'
  if (late >= CHANNEL_AFTER_MIN && !run.escalated_channel_at) return 'channel'
  if (late >= BACKUP_AFTER_MIN && !run.escalated_backup_at && duty.backup_email) return 'backup'
  return null
}

/** Late: past its due time, still open, on or before today. */
export const isLate = (run: Pick<Run, 'done_at' | 'due_at'>, nowMs: number): boolean => !run.done_at && !!run.due_at && Date.parse(run.due_at) < nowMs

/** Slack mrkdwn escape (Security, PR 226): duty text can't carry <!channel>, <!here> or a fake <url|label> link. */
export const slackEscape = (s: string): string => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The Slack text for a step. First names only, a link to the board. Duty text is escaped here; the caller
 *  (lib/ops-board.ts remindersPass) scrubs codes first with cleanText, since node tests can't load it. */
export function stepText(step: Exclude<Step, null>, raw: Pick<Duty, 'task' | 'done_when' | 'owner_name' | 'due_time'>, link: string): string {
  const duty = { ...raw, task: slackEscape(raw.task), done_when: raw.done_when ? slackEscape(raw.done_when) : null, owner_name: raw.owner_name ? slackEscape(raw.owner_name) : null }
  const first = (n: string | null) => String(n || '').trim().split(/\s+/)[0] || 'the owner'
  const when = duty.done_when ? ` Done when: ${duty.done_when}.` : ''
  const t = duty.due_time ? String(duty.due_time).slice(0, 5) : ''
  if (step === 'prewarn') return `Tomorrow${t ? ' by ' + t : ''}: ${duty.task}.${when} ${link}`
  if (step === 'remind') return `Due now: ${duty.task}.${when} Tick it on the Ops board when done: ${link}`
  if (step === 'backup') return `Still open 2 hours after it was due: ${duty.task} (owner ${first(duty.owner_name)}). You're the backup: please check in or cover. ${link}`
  return `Still open 4 hours after it was due: ${duty.task} (owner ${first(duty.owner_name)}). ${link}`
}

const clip = (v: unknown, n: number) => { const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); return s || null }
/** Admin free text is shown to staff and goes to Slack, so door codes are scrubbed on save (Security, PR 226).
 *  The scrubber is passed in (cleanText from lib/api-v1-text) so these rules stay loadable in plain node. */
type Scrub = (s: string) => string | null
const email = (v: unknown) => { const s = String(v || '').trim().toLowerCase(); return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(s) ? s : null }
/** A matrix row from the page, checked. Returns an error string or the clean fields. */
export function cleanDuty(b: any, scrub: Scrub = s => s): { ok: true; row: Omit<Duty, 'id'> } | { ok: false; error: string } {
  const clean = (v: unknown, n: number) => { const s = clip(v, n); return s ? (scrub(s) || null) : null }
  const task = clean(b?.task, 200)
  if (!task) return { ok: false, error: 'A duty needs a task.' }
  const cadence: Cadence = b?.cadence === 'weekly' || b?.cadence === 'as_needed' ? b.cadence : 'daily'
  const wd = Number(b?.weekday)
  if (cadence === 'weekly' && !(Number.isInteger(wd) && wd >= 0 && wd <= 6)) return { ok: false, error: 'A weekly duty needs its weekday.' }
  const tm = String(b?.due_time || '').match(/^(\d{1,2}):(\d{2})$/)
  if (b?.due_time && (!tm || Number(tm[1]) > 23 || Number(tm[2]) > 59)) return { ok: false, error: 'Due time is HH:MM.' }
  return { ok: true, row: {
    task, cadence, weekday: cadence === 'weekly' ? wd : null, due_time: tm ? tm[1].padStart(2, '0') + ':' + tm[2] : null,
    owner_email: email(b?.owner_email), owner_name: clip(b?.owner_name, 80), backup_email: email(b?.backup_email), backup_name: clip(b?.backup_name, 80),
    tool: clean(b?.tool, 120), done_when: clean(b?.done_when, 300), notes: clean(b?.notes, 500), active: b?.active !== false, sort: Number(b?.sort) || 0,
  } }
}
