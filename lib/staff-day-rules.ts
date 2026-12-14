// DAILY STAFF REPORT — the rules (Jon 2026-12-13: "that report that we get on [two techs]… why don't we just create a
// full email report that gives me a breakdown each day so that I can review and then also Slack alerts on people that
// are running over or close to running over on their KPI hours or overtime"). Pure and import-free so
// lib/__tests__/staff-day.test.mjs runs it; the loader and the send are in lib/staff-day.ts.
//
// One email to Jon at 6:55 PM ET from his own Gmail, every staff member, both markets:
//   1. Housekeeping: hours vs KPI, worst first (🔴 > 1 h, 🟠 0.5–1 h); the 🟢 rest collapsed into one line.
//   2. Clocked with no tasks: the most time on the clock with no Breezeway task running.
//   3. Maintenance, supervision and other staff: hours, tasks, task minutes (maintenance by task type).
//   4. Overtime watch: projected week ≥ 40 h, or Homebase's overtime risk.
//   5. Task checks (Rosa's per-person report logic): closed by someone else, closes of 2 min or less, batch closes,
//      self-created tasks, guest items open more than a day, timers over 12 h, timers left running (Hazel 12-14: open
//      4 h+, from an earlier day, or another task started since) and a clock-in 1 h+ before cleans could start (11 AM).
// Recipients come from app_settings only (never code); never HR. First names only; no codes, no notes, no titles.

export type HygTask = { id: string; unit: string; title: string; dept: string; status: string; scheduledDate: string; startedAt: number | null; finishedAt: number | null; minutes: number | null; assignee: string; finishedBy: string; createdBy: string; kind?: string }
export type HygFlag = { kind: 'closedByOthers' | 'quickClose' | 'batch' | 'selfCreated' | 'guestOpen' | 'longTimer' | 'timerLeft' | 'earlyIn'; n: number; en: string }
/** Hazel 12-14: departure cleans can't start before 11 AM ET; a timer open this long counts as left running. */
export const CLEAN_START_H = 11
export const TIMER_LEFT_MIN = 240

const esc = (s: string): string => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const h1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1)
const units = (ts: HygTask[], max = 3) => { const u = Array.from(new Set(ts.map(t => t.unit))); return esc(u.slice(0, max).join(', ')) + (u.length > max ? ` +${u.length - max}` : '') }
const DONE = /finish|complete|closed|done|approved/i

/** Rosa's task checks for one person on one day. `same(a, b)` is the fuzzy name match (lib/homebase nameMatches). */
export function hygiene(name: string, tasks: HygTask[], day: string, nowMs: number, same: (a: string, b: string) => boolean, o: { clockInMs?: number | null; dayStartMs?: number | null } = {}): HygFlag[] {
  const mine = tasks.filter(t => t.assignee && same(t.assignee, name))
  const out: HygFlag[] = []
  const add = (kind: HygFlag['kind'], ts: HygTask[], label: string) => { if (ts.length) out.push({ kind, n: ts.length, en: `${label} ${ts.length} (${units(ts)})` }) }
  const finishedToday = (t: HygTask) => t.finishedAt != null && etDayOf(t.finishedAt) === day
  add('closedByOthers', mine.filter(t => finishedToday(t) && t.finishedBy && !same(t.finishedBy, name)), 'closed by someone else:')
  // A drop-off really takes a minute (a pillow delivery): not a quick close.
  add('quickClose', mine.filter(t => finishedToday(t) && t.minutes != null && t.minutes <= 2 && !/deliver|drop ?off|pick ?up/i.test(t.title)), 'closed in 2 min or less:')
  // Batch: 3 or more of their closes inside one 15-minute window.
  const closes = mine.filter(finishedToday).sort((a, b) => (a.finishedAt as number) - (b.finishedAt as number))
  let best: HygTask[] = []
  for (let i = 0; i < closes.length; i++) {
    const win = closes.filter(t => (t.finishedAt as number) >= (closes[i].finishedAt as number) && (t.finishedAt as number) - (closes[i].finishedAt as number) <= 15 * 60000)
    if (win.length > best.length) best = win
  }
  if (best.length >= 3) out.push({ kind: 'batch', n: best.length, en: `${best.length} tasks closed within 15 min (${units(best)})` })
  add('selfCreated', mine.filter(t => (finishedToday(t) || t.scheduledDate === day) && t.createdBy && same(t.createdBy, name)), 'self-created:')
  add('guestOpen', mine.filter(t => /guest/i.test(t.title + ' ' + t.dept) && !DONE.test(t.status) && t.finishedAt == null && t.scheduledDate && t.scheduledDate < day), 'guest items open more than a day:')
  add('longTimer', mine.filter(t => t.minutes != null && t.minutes > 720 && finishedToday(t)), 'timer over 12 h:')
  // TIMER LEFT RUNNING (Hazel 12-14): still open and started 4 h+ ago, on an earlier day, or before another task of theirs started.
  const open = (t: HygTask) => t.startedAt != null && t.finishedAt == null && !DONE.test(t.status)
  add('timerLeft', mine.filter(t => open(t) && (nowMs - (t.startedAt as number) >= TIMER_LEFT_MIN * 60000 || (o.dayStartMs != null && (t.startedAt as number) < o.dayStartMs)
    || mine.some(x => x.id !== t.id && x.startedAt != null && x.startedAt > (t.startedAt as number)))), 'timer left running:')
  // EARLY CLOCK-IN (Hazel 12-14): a cleans-only day clocked in an hour or more before cleans could start (11 AM ET).
  const todays = mine.filter(t => t.scheduledDate === day)
  if (o.clockInMs != null && o.dayStartMs != null && todays.length && todays.every(t => t.kind === 'clean')) {
    const early = (o.dayStartMs + CLEAN_START_H * 3600000 - o.clockInMs) / 3600000
    if (early >= 1) {
      const starts = todays.map(t => t.startedAt).filter((x): x is number => x != null).sort((a, b) => a - b)
      out.push({ kind: 'earlyIn', n: 1, en: `clocked in ${h1(early)} h before the first clean could start (11 AM)` + (starts.length ? `, first task started ${clockET(starts[0])}` : '') })
    }
  }
  return out
}
function clockET(ms: number): string { try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(ms)) } catch { return '' } }
function etDayOf(ms: number): string { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms)) }

export type OtRow = { name: string; weekToDateHours: number; projectedWeekHours: number; overtimeRisk: boolean }
/** Overtime watch for the email: projected ≥ the limit (40) or Homebase's own risk flag, highest first. */
export function overtimeWatch(rows: OtRow[], limit = 40): OtRow[] {
  return rows.filter(r => r.projectedWeekHours >= limit || r.overtimeRisk).sort((a, b) => b.projectedWeekHours - a.projectedWeekHours)
}

/** FNV-1a, so the Slack log keys never hold a name. */
export function key36(s: string): string { let h = 0x811c9dc5; for (const c of String(s).trim().toLowerCase()) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0 } return h.toString(36) }

/** Slack (11 AM, 1 PM, 3 PM): people whose projected week is at or past the "close" line (38 h). Once per person per day. */
export function overtimeClose(day: string, rows: (OtRow & { first: string })[], close = 38, limit = 40) {
  return rows.filter(r => r.projectedWeekHours >= close).sort((a, b) => b.projectedWeekHours - a.projectedWeekHours).map(r => ({
    key: `pp:ot:${key36(r.name)}:${day}`, trigger: 'pace' as const, level: 1, urgent: false,
    en: `${r.projectedWeekHours >= limit ? '🔴' : '🟠'} ${esc(r.first)}: overtime watch, ${h1(r.weekToDateHours)} h so far this week, projected ${h1(r.projectedWeekHours)} h (limit ${limit})`,
    es: `horas extra: ${h1(r.weekToDateHours)} h esta semana, proyectado ${h1(r.projectedWeekHours)} h (límite ${limit})`,
    log: `${r.projectedWeekHours >= limit ? '🔴' : '🟠'} overtime watch, projected ${h1(r.projectedWeekHours)} h`,
  }))
}

export type EmailInput = {
  day: string                          // YYYY-MM-DD (ET)
  markets: { market: string; cleaners: string[]; staff: string[] }[]   // lines from lib/hk-kpi-people (already escaped)
  noTask: { first: string; market: string; dept: string; minutes: number; clockedH: number }[]
  overtime: (OtRow & { first: string })[]
  checks: { first: string; flags: HygFlag[] }[]
  unplaced?: { first: string; dept: string; clockedH: number; tasks: number }[]
  notes?: string[]
}

/** Slack-style line → email HTML: *bold* and _italic_ only. */
const mdToHtml = (s: string) => s.replace(/\*([^*]+)\*/g, '<b>$1</b>').replace(/(^|\s)_([^_]+)_/g, '$1<i>$2</i>')

/** The email: subject, HTML and plain text. The 🟢 cleaners collapse into one line per market. */
export function staffEmail(x: EmailInput): { subject: string; html: string; text: string } {
  const date = new Date(x.day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
  const subject = `Staff day report · ${date}`
  const parts: { h: string; lines: string[] }[] = []
  for (const m of x.markets) {
    const flagged = m.cleaners.filter(l => !l.startsWith('🟢'))
    const green = m.cleaners.filter(l => l.startsWith('🟢')).map(l => l.slice(2).split(':')[0].trim())
    const lines = [...flagged, ...(green.length ? [`🟢 ${green.length} on or under KPI: ${green.join(', ')}`] : [])]
    parts.push({ h: `Housekeeping · ${esc(m.market)}`, lines: lines.length ? lines : ['No housekeeping hours recorded today.'] })
  }
  const nt = x.noTask.filter(n => n.clockedH > 0).sort((a, b) => b.clockedH - a.clockedH)
  parts.push({ h: 'Clocked with no tasks', lines: nt.length ? nt.slice(0, 25).map(n => `${esc(n.first)} (${esc(n.dept)}, ${esc(n.market)}): ${h1(n.clockedH)} h clocked, no Breezeway tasks`) : ['Nobody clocked without a task.'] })
  for (const m of x.markets) {
    const staff = m.staff.filter(l => !/^\*Other staff/.test(l))
    if (staff.length) parts.push({ h: `Maintenance, supervision and other · ${esc(m.market)}`, lines: staff })
  }
  if (x.unplaced && x.unplaced.length) parts.push({ h: 'Market not set', lines: x.unplaced.map(u => `${esc(u.first)} (${esc(u.dept)}): ${h1(u.clockedH)} h clocked · ${u.tasks} task${u.tasks === 1 ? '' : 's'}`) })
  parts.push({ h: 'Overtime watch', lines: x.overtime.length ? x.overtime.map(r => `${r.projectedWeekHours >= 40 ? '🔴' : '🟠'} ${esc(r.first)}: ${h1(r.weekToDateHours)} h so far this week, projected ${h1(r.projectedWeekHours)} h`) : ['Nobody projected at 40 h or more.'] })
  const ck = x.checks.filter(c => c.flags.length)
  parts.push({ h: 'Task checks', lines: ck.length ? ck.map(c => `${esc(c.first)}: ${c.flags.map(f => f.en).join(' · ')}`) : ['Nothing to flag.'] })
  if (x.notes && x.notes.length) parts.push({ h: 'Notes', lines: x.notes.map(esc) })
  const html = `<div style="font-family:Montserrat,Arial,sans-serif;color:#0A175F;max-width:760px">`
    + `<h2 style="font-family:'Julius Sans One',Arial,sans-serif;font-weight:400;margin:0 0 4px">Staff day report</h2><div style="color:#6D7480;margin-bottom:16px">${esc(date)} · Homebase hours, Breezeway tasks, KPI = P&amp;L labor KPI on departure cleans</div>`
    + parts.map(p => `<h3 style="margin:18px 0 6px;border-bottom:1px solid #F3EADB;padding-bottom:4px">${p.h}</h3><ul style="margin:0;padding-left:18px">${p.lines.map(l => `<li style="margin:3px 0">${mdToHtml(l)}</li>`).join('')}</ul>`).join('')
    + `<p style="color:#6D7480;font-size:12px;margin-top:20px">First names only. Breezeway data can run up to 30 min behind. Jon's AI assistant (Hazel, housekeeping).</p></div>`
  const text = [`Staff day report · ${date}`, ...parts.flatMap(p => ['', p.h.replace(/&amp;/g, '&'), ...p.lines.map(l => '- ' + l.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))])].join('\n')
  return { subject, html, text }
}

/** Is now (ET minutes) the email's slot? 6:55 PM, 25 minutes wide so one of the two UTC cron runs lands in it. */
export const inEmailSlot = (nowMin: number, at = 1135) => nowMin >= at && nowMin < at + 25
