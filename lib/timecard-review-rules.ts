// DAILY TIME CARD REVIEW — the rules (Jon 2026-12-14: "a time punch audit every single day that gets sent to each of the
// operations managers ... approve each day's time cards by each person. If they don't approve it, it shows up on the next
// email"; 5:44 PM: "Homebase but let's figure out a way to make the punches viewable and easy ... clear insight into
// KPI's hours worked and then flags, overages or weirdness so that [the team] can review it in homebase and adjust").
//
// Homebase stays the clock and the payroll record. Lighthouse is the review layer: one row per person per day with the
// punches, hours, schedule, KPI hours and flags; the manager fixes the card in Homebase, then marks the row reviewed here.
// Pure and import-free so lib/__tests__/timecard-review.test.mjs runs it; the loader and the sends are lib/timecard-review.ts.
// No names, emails or ids in code: recipients, managers and channels live in app_settings timecard_review only.

export const TC_MARKETS = ['Broward', 'Miami'] as const
export type TcMarket = (typeof TC_MARKETS)[number]
/** Where a person's day is listed: a market, or "Market not set" (no staff record and no task that says where). */
export type TcPlace = TcMarket | 'Unplaced'

export type TcFlag = 'no_clock_in' | 'missed_out' | 'long_day' | 'over_schedule' | 'under_schedule' | 'over_kpi' | 'no_tasks' | 'tasks_no_card'
export const FLAG_LABEL: Record<TcFlag, string> = {
  no_clock_in: 'Scheduled, no clock-in',
  missed_out: 'Missed clock-out',
  long_day: 'Long day (10 h or more)',
  over_schedule: '30 min or more over schedule',
  under_schedule: '1.5 h or more under schedule',
  over_kpi: '30 min or more over KPI hours',
  no_tasks: 'Clocked in, no Breezeway tasks',
  tasks_no_card: 'Breezeway work, no time card',
}

/** One person's day, as read from Homebase (cards + schedule) and the per-cleaner KPI engine (lib/hk-kpi). */
export type TcFacts = {
  name: string
  place: TcPlace
  firstIn: string | null     // ISO
  lastOut: string | null     // ISO; null with firstIn = still open / never clocked out
  open: boolean              // a card with no clock-out
  cards: number              // Homebase cards that day
  hours: number              // Homebase hours
  scheduledH: number         // Homebase schedule (0 = not scheduled)
  kpiH: number | null        // KPI hours of their cleans (cleaners only); null = not a cleaner
  cleans: number
  tasks: number              // Breezeway tasks credited to them that day
  /** works mostly outside Breezeway (hk_kpi_alerts.outsideBreezeway): no "no tasks" flag */
  outsideBz?: boolean
  /** salaried (staff.salaried): never punches, so no "Breezeway work, no time card" flag (Jon 12-15 audit) */
  salaried?: boolean
  /** the Homebase "shift" is the punch itself (made from the clock-in, not a real schedule): no schedule flags */
  schedFromPunch?: boolean
  /** Homebase's own approved flag on every card that day (the timesheet is approved/locked there) */
  hbApproved?: boolean
  /** the Homebase employee id, for the per-person link (string; never shown) */
  hbUserId?: string | null
}

/** What the morning email first showed, kept when a later read from Homebase differs (Jon 12-15: edit from the page). */
export type TcWas = { firstIn: string | null; lastOut: string | null; hours: number; open: boolean }
/** A same-day alert from the KPI check-ins, stamped on the person's row (Jon 12-15: flag early starts and long days). */
export type TcAlert = { kind: 'early_in' | 'shift_long'; at: string; line: string }

export const TC_LIMITS = { longDayH: 10, overScheduleH: 0.5, underScheduleH: 1.5, overKpiH: 0.5 }
const r2 = (n: number) => Math.round(n * 100) / 100

/** What looks off on one person's day. Empty = a clean row (approvable in one tap with "Approve all clean"). */
export function flagsFor(f: TcFacts): TcFlag[] {
  const out: TcFlag[] = []
  const hasCard = f.cards > 0
  if (!hasCard && f.scheduledH > 0) out.push('no_clock_in')
  if (hasCard && f.open) out.push('missed_out')
  if (f.hours >= TC_LIMITS.longDayH) out.push('long_day')
  const realSched = f.scheduledH > 0 && !f.schedFromPunch
  if (hasCard && realSched && r2(f.hours - f.scheduledH) >= TC_LIMITS.overScheduleH) out.push('over_schedule')
  if (hasCard && realSched && f.hours > 0 && r2(f.scheduledH - f.hours) >= TC_LIMITS.underScheduleH) out.push('under_schedule')
  if (f.kpiH != null && f.kpiH > 0 && r2(f.hours - f.kpiH) >= TC_LIMITS.overKpiH) out.push('over_kpi')
  if (hasCard && f.hours > 0 && f.tasks === 0 && !f.outsideBz) out.push('no_tasks')
  if (!hasCard && f.tasks > 0 && !f.salaried) out.push('tasks_no_card')
  return out
}

/** A stable key for a person on a day's list (lower-case name, spaces squeezed). */
export const personKey = (name: string) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ')

export type TcStatus = 'open' | 'approved'
export type TcRow = TcFacts & { day: string; key: string; flags: TcFlag[]; status: TcStatus; reviewedBy?: string | null; reviewedAt?: string | null; note?: string | null
  was?: TcWas | null; editedAt?: string | null; alerts?: TcAlert[] }

/** A SHIFT MADE FROM THE PUNCH (Jon 12-15 audit: a cleaner showed scheduled 1h 43m = actual 1h 43m). Homebase keeps a
 *  "shift" for an unscheduled clock-in that starts and ends on the punch itself. A real schedule is set in round minutes;
 *  so a shift whose start AND end sit within 90 s of the day's first in / last out, with either end off a 5-minute mark,
 *  is the punch, not a schedule. */
export function shiftFromPunch(shift: { startAt: string | null; endAt: string | null }, card: { firstIn: string | null; lastOut: string | null }): boolean {
  const s = Date.parse(String(shift.startAt)), e = Date.parse(String(shift.endAt)), i = Date.parse(String(card.firstIn)), o = Date.parse(String(card.lastOut))
  if (![s, e, i, o].every(Number.isFinite)) return false
  const near = Math.abs(s - i) <= 90000 && Math.abs(e - o) <= 90000
  const offGrid = (ms: number) => ms % 300000 !== 0
  return near && (offGrid(s) || offGrid(e))
}

/** Did Homebase change since the email? Minutes and hours to the minute; an open card that closed counts. */
export function editedSince(was: TcWas, now: TcWas): boolean {
  const min = (x: string | null) => (x ? Math.round(Date.parse(x) / 60000) : null)
  return min(was.firstIn) !== min(now.firstIn) || min(was.lastOut) !== min(now.lastOut) || Math.round(was.hours * 60) !== Math.round(now.hours * 60) || was.open !== now.open
}

/** "Edited in Homebase: was 9h 45m (9:02 AM–6:47 PM)" — what the email showed before the fix. */
export function wasLine(was: TcWas): string {
  const span = was.firstIn ? ` (${timeET(was.firstIn)}–${was.open || !was.lastOut ? 'no clock-out' : timeET(was.lastOut)})` : ' (no card)'
  return `Edited in Homebase: was ${hm(was.hours)}${span}`
}

/** "Flagged 9:33 AM: clocked in 9:02, 40 min before shift" */
export const alertText = (a: TcAlert) => `Flagged ${timeET(a.at)}: ${a.line}`

/** The per-person Homebase link (Jon 12-15: open THAT person's day). The URL pattern is a setting (timecard_review.homebaseLink,
 *  with {date} and {userId}), since Homebase publishes none; unset, or no id, → the timesheets page. Only https on joinhomebase.com. */
export function homebaseLink(template: string | null | undefined, day: string, userId: string | null | undefined): string {
  const base = 'https://app.joinhomebase.com/timesheets'
  const t = String(template || '')
  if (!t || (t.includes('{userId}') && !userId)) return base
  const url = t.replace(/\{date\}/g, encodeURIComponent(day)).replace(/\{userId\}/g, encodeURIComponent(String(userId || '')))
  try { const u = new URL(url); return u.protocol === 'https:' && /(^|\.)joinhomebase\.com$/.test(u.hostname) ? u.toString() : base } catch { return base }
}

export type TcManager = { name: string; email: string }
/** Is this row the manager's own card? Their own day is approved by Jon (an admin) only. */
export function isOwnCard(row: { name: string }, mgr: TcManager | null | undefined, sameName: (a: string, b: string) => boolean): boolean {
  return !!mgr?.name && sameName(row.name, mgr.name)
}

/** Who may approve a row: an admin any row; a market's manager the rows of their market except their own card. */
export function mayApprove(row: { name: string; place: TcPlace }, who: { admin: boolean; market: TcMarket | null }, mgr: TcManager | null | undefined, sameName: (a: string, b: string) => boolean): string | null {
  if (who.admin) return null
  if (!who.market || row.place !== who.market) return 'This day is not in your market.'
  // FAIL CLOSED (Vic 12-14): with no manager name on file, their own card can't be told apart, so nothing is approved.
  if (!String(mgr?.name || '').trim()) return 'Set your name in the review setting first.'
  if (isOwnCard(row, mgr, sameName)) return 'Your own time card is approved by Jon.'
  return null
}

/** WHAT A MANAGER SEES (Jon 12-13: per-cleaner KPI goes to Jon only until he says). Unless the setting shows KPI to
 *  managers, a non-admin view drops the KPI hours, the clean count and the over-KPI flag. */
export function forViewer<T extends { kpiH: number | null; cleans: number; flags: TcFlag[] }>(row: T, showKpi: boolean): T {
  return showKpi ? row : { ...row, kpiH: null, cleans: 0, flags: row.flags.filter(f => f !== 'over_kpi') }
}

/** Approving a flagged row needs a short note (what was fixed in Homebase, or why it is right). */
export function approveRefusal(row: { flags: TcFlag[] }, note: string | null | undefined): string | null {
  if (row.flags.length && !String(note || '').trim()) return 'Add a short note: what you fixed in Homebase, or why the card is right.'
  return null
}

/** The open days for one market, oldest first, capped (older open days stay on the page; the email names the count). */
export function openDays(rows: Pick<TcRow, 'day' | 'status' | 'place'>[], market: TcPlace, cap = 14): { days: string[]; more: number } {
  const days = Array.from(new Set(rows.filter(r => r.place === market && r.status === 'open').map(r => r.day))).sort()
  return { days: days.slice(0, cap), more: Math.max(0, days.length - cap) }
}

/** A day is done for a market when every row of that market on that day is approved. */
export function dayDone(rows: Pick<TcRow, 'day' | 'status' | 'place'>[], market: TcPlace, day: string): boolean {
  const mine = rows.filter(r => r.place === market && r.day === day)
  return mine.length > 0 && mine.every(r => r.status === 'approved')
}

// ── the morning email ───────────────────────────────────────────────────────────────────────────────────────
const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const TZ = 'America/New_York'
export const timeET = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ }) : '')
export const dayLabel = (day: string) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
/** Hours as Homebase shows them: "9h 30m" (the managers compare against Homebase). */
export const hm = (n: number | null) => { if (n == null) return '–'; const m = Math.round(Math.abs(n) * 60); return (n < 0 ? '−' : '') + Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') + 'm' : '') }
const h = hm

export type TcEmail = { subject: string; html: string; text: string }
/** One market's morning email: every open day (oldest first), one line per person, flags spelled out, link to the page.
 *  First names are not shortened here: this goes to the market's manager and the copy list only (never staff, never HR). */
export function morningEmail(market: TcPlace, rows: TcRow[], link: string, opts: { test?: boolean; more?: number; reviewedSince?: number } = {}): TcEmail {
  const days = Array.from(new Set(rows.map(r => r.day))).sort()
  const open = rows.filter(r => r.status === 'open')
  const flagged = open.filter(r => r.flags.length).length
  const where = market === 'Unplaced' ? 'Market not set' : market
  const subject = (opts.test ? '[TEST] ' : '') + `Time cards to review, ${where}: ${open.length} open` + (days.length > 1 ? ` across ${days.length} days` : '')
  const parts: string[] = []
  parts.push(`<p style="margin:0 0 12px">${open.length} time card${open.length === 1 ? '' : 's'} to review${flagged ? `, ${flagged} flagged` : ''}. Fix any card in Homebase, then mark it reviewed on the page.</p>`)
  const rs = opts.reviewedSince || 0
  if (rs > 0) parts.push(`<p style="margin:0 0 12px;color:#2e7d32">&#10003; ${rs} time card${rs === 1 ? '' : 's'} reviewed since yesterday's email.</p>`)
  parts.push(`<p style="margin:0 0 16px"><a href="${esc(link)}" style="display:inline-block;background:#0A175F;color:#fff;text-decoration:none;padding:10px 16px;border-radius:10px;font-weight:600">Open the review page</a></p>`)
  for (const d of days) {
    const list = open.filter(r => r.day === d).sort((a, b) => b.flags.length - a.flags.length || a.name.localeCompare(b.name))
    if (!list.length) continue
    parts.push(`<h3 style="margin:18px 0 6px;font-size:15px">${esc(dayLabel(d))} <span style="color:#6b6b6b;font-weight:400">· ${list.length} open</span></h3>`)
    parts.push('<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px">')
    parts.push('<tr style="color:#6b6b6b;text-align:left"><th style="padding:4px 8px 4px 0">Person</th><th style="padding:4px 8px">In</th><th style="padding:4px 8px">Out</th><th style="padding:4px 8px">Hours</th><th style="padding:4px 8px">Sched.</th><th style="padding:4px 8px">KPI</th><th style="padding:4px 0 4px 8px">Flags</th></tr>')
    for (const r of list) {
      const out = r.open ? '<span style="color:#b42318">missing</span>' : esc(timeET(r.lastOut))
      parts.push(`<tr style="border-top:1px solid #e7e5e0"><td style="padding:6px 8px 6px 0;font-weight:600">${esc(r.name)}</td><td style="padding:6px 8px">${esc(timeET(r.firstIn)) || '–'}</td><td style="padding:6px 8px">${out || '–'}</td><td style="padding:6px 8px">${h(r.hours)}</td><td style="padding:6px 8px">${r.scheduledH ? h(r.scheduledH) : '–'}</td><td style="padding:6px 8px">${h(r.kpiH)}</td><td style="padding:6px 0 6px 8px;color:${r.flags.length ? '#b42318' : '#2e7d32'}">${r.flags.length ? esc(r.flags.map(f => FLAG_LABEL[f]).join('; ')) : 'Looks right'}${(r.alerts || []).map(a => `<div style="color:#9a3412">${esc(alertText(a))}</div>`).join('')}${r.was ? `<div style="color:#6b6b6b">${esc(wasLine(r.was))}</div>` : ''}</td></tr>`)
    }
    parts.push('</table>')
  }
  if (opts.more) parts.push(`<p style="margin:14px 0 0;color:#6b6b6b">${opts.more} older open day${opts.more === 1 ? '' : 's'} are on the page.</p>`)
  parts.push('<p style="margin:18px 0 0;color:#6b6b6b;font-size:12px">Homebase is the time clock and payroll record; this page is the daily review. Lighthouse</p>')
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1a1a1a;max-width:720px">${parts.join('')}</div>`
  const text = [subject, '', ...(rs > 0 ? [`Reviewed since yesterday's email: ${rs}`, ''] : []), `Review: ${link}`, '', ...days.flatMap(d => {
    const list = open.filter(r => r.day === d)
    return list.length ? [dayLabel(d) + ':', ...list.map(r => `- ${r.name}: ${h(r.hours)}${r.flags.length ? ' · ' + r.flags.map(f => FLAG_LABEL[f]).join('; ') : ''}`), ''] : []
  })].join('\n')
  return { subject, html, text }
}

/** The Slack reminder for one market (English then Spanish, one owner tag, no names of staff, no numbers of money). */
export function slackReminder(agent: string, market: TcMarket, days: string[], managerSlackId: string | null, link: string): string {
  const who = managerSlackId && /^[UW][A-Z0-9]{6,12}$/.test(managerSlackId) ? `<@${managerSlackId}> ` : ''
  const n = days.length
  const list = days.slice(0, 5).map(dayLabel).join(', ')
  return `Jon's AI assistant (${agent}):\n${who}${n} day${n === 1 ? '' : 's'} of ${market} time cards still need review: ${list}. Fix cards in Homebase, then mark them reviewed: ${link}\n\n`
    + `${who}${n} día${n === 1 ? '' : 's'} de tarjetas de tiempo de ${market} aún necesitan revisión: ${list}. Corrija las tarjetas en Homebase y luego márquelas como revisadas: ${link}`
}

/** Is it time? The morning send at 7:15 AM ET (the cron runs at two UTC hours so daylight saving never skips it). */
export const inMorningSlot = (etMin: number) => etMin >= 7 * 60 + 10 && etMin < 7 * 60 + 40
