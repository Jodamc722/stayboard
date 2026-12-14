// JON'S QUIET PLAN (Jon 2026-12-14, noise audit: "Approve all 6 changes"). Pure, no imports:
// lib/__tests__/jon-digest.test.mjs. Server side: lib/jon-digest.ts. Cron: /api/cron/jon-digest.
//
//  1. SLACK DMs: two digests a day. The housekeeping KPI check-ins and the inactivity pings that went to Jon one by one
//     roll into one DM at 1 PM and one at 5 PM ET, worst first, at most 5 lines. Only "a guest arrives within 3 h and
//     the clean hasn't started" goes at once (nowUrgent).
//  2. EMAIL: one morning, one evening. The GM morning, Ops morning, Projects today (only when the list changed) and the
//     Monday recommendations go to Jon as ONE morning email; the EOD recap and the staff day report as ONE evening email.
//     Everyone else on those lists still gets their own email, as before. The booking audit no longer goes to Jon.
//  3. EVE'S NUDGES run by urgency (nudgeDue): Now = 30 min, then the supervisor; Today = one nudge at 2 PM; This week =
//     nothing before the due day.

// ── 1. Slack DM digest ─────────────────────────────────────────────────────────────────────────────────────────────

/** The two DM slots, ET minutes since midnight: 1 PM and 5 PM. */
export const DM_SLOTS = [13 * 60, 17 * 60]
/** At most this many lines in one digest; the rest is one "and N more" line pointing at the board. */
export const DIGEST_MAX_LINES = 5

/** Which slot a line stashed at `etMin` goes out in: the next one, or the last one of the day when both have passed
 *  (it then goes out on the next flush as a short follow-up instead of waiting for tomorrow). */
export function dmSlotFor(etMin: number): number {
  for (const s of DM_SLOTS) if (etMin < s) return s
  return DM_SLOTS[DM_SLOTS.length - 1]
}

/** A same-day turn that must go NOW: not started, and the guest's check-in is within 3 hours (or already passed).
 *  arrivalMin is the guest's check-in in ET minutes; null (unknown) is not urgent enough to break the digest. */
export function nowUrgent(o: { trigger: string; started: boolean; arrivalMin: number | null; nowMin: number }, withinMin = 180): boolean {
  if (o.trigger !== 'turn' || o.started) return false
  if (o.arrivalMin == null || !Number.isFinite(o.arrivalMin)) return false
  return o.arrivalMin - o.nowMin <= withinMin
}

export type DigestLine = { key: string; source: string; rank: number; line: string; at?: string }

/** One line per key (the worst rank wins, then the latest), worst first (lowest rank), at most `max` lines. */
export function pickLines(rows: DigestLine[], max = DIGEST_MAX_LINES): { lines: DigestLine[]; more: number } {
  const best = new Map<string, DigestLine>()
  for (const r of rows) {
    const k = r.source + '|' + r.key
    const b = best.get(k)
    if (!b || r.rank < b.rank || (r.rank === b.rank && String(r.at || '') > String(b.at || ''))) best.set(k, r)
  }
  const all = Array.from(best.values()).sort((a, b) => a.rank - b.rank || String(a.at || '').localeCompare(String(b.at || '')))
  return { lines: all.slice(0, max), more: Math.max(0, all.length - max) }
}

/** The DM text. The "Jon's AI assistant (…)" opener is added by lib/slack-label; English only (Jon reads it alone). */
export function digestText(o: { slotMin: number; lines: DigestLine[]; more: number; boardUrl?: string }): string {
  const h = Math.floor(o.slotMin / 60), label = (h % 12 || 12) + (h < 12 ? ' AM' : ' PM')
  const head = `*${label} check-in · ${o.lines.length + o.more} item${o.lines.length + o.more === 1 ? '' : 's'}, worst first*`
  const body = o.lines.map(l => '• ' + l.line.replace(/\s*\n\s*/g, ' ').slice(0, 220))
  const tail = o.more ? [`_+${o.more} more on the board${o.boardUrl ? ': ' + o.boardUrl : ''}_`] : []
  return [head, ...body, ...tail].join('\n')
}

// ── 2. Email bundle ────────────────────────────────────────────────────────────────────────────────────────────────

export type MailSlot = 'morning' | 'evening'
/** The sources folded into Jon's two emails, and when each bundle goes (ET minutes): 7:20 AM, after the 7:01 briefs,
 *  7:05 Monday recommendations and 7:13 projects; 8:20 PM, after the 6:55 PM staff report and the 8:15 PM EOD recap. */
export const MAIL_SOURCES: Readonly<Record<string, MailSlot>> = {
  'ops-brief': 'morning',
  'eve-weekly-recs': 'morning',
  'projects-today': 'morning',
  'eod-recap': 'evening',
  'staff-day-report': 'evening',
}
export const MAIL_DUE: Readonly<Record<MailSlot, number>> = { morning: 7 * 60 + 20, evening: 20 * 60 + 20 }
/** Sources Jon is taken off entirely (the booking audit stays with its other recipients). */
export const MAIL_DROP_JON: readonly string[] = ['booking-audit']

export type BundleSettings = { on: boolean; jon: string; sources: Record<string, MailSlot>; dropJon: string[] }
export function bundleSettingsFrom(raw: any, jonDefault: string): BundleSettings {
  const r = raw && typeof raw === 'object' ? raw : {}
  const jon = typeof r.jon === 'string' && /@/.test(r.jon) ? r.jon.trim().toLowerCase() : jonDefault
  return {
    on: r.on !== false,
    jon,
    sources: { ...MAIL_SOURCES },
    dropJon: r.dropJon === false ? [] : MAIL_DROP_JON.slice(),
  }
}

/** What sendGmail does with one email: send it as it is, or split Jon off into the bundle (or off the list). A warning
 *  ("⚠️ … did not send") and a [TEST] always go straight through. */
export function mailRoute(o: { source?: string | null; subject: string; to: string[]; cc: string[]; s: BundleSettings }):
  { kind: 'send' } | { kind: 'split'; slot: MailSlot | null; to: string[]; cc: string[] } {
  const src = String(o.source || '')
  if (!o.s.on || !src) return { kind: 'send' }
  if (/^\s*(\u26a0|\[TEST\])/.test(o.subject)) return { kind: 'send' }
  const slot = o.s.sources[src] || null
  const drop = o.s.dropJon.includes(src)
  if (!slot && !drop) return { kind: 'send' }
  const isJon = (x: string) => String(x || '').trim().toLowerCase() === o.s.jon
  if (!o.to.some(isJon) && !o.cc.some(isJon)) return { kind: 'send' }
  return { kind: 'split', slot: drop ? null : slot, to: o.to.filter(x => !isJon(x)), cc: o.cc.filter(x => !isJon(x)) }
}

/** The body of an email's html (inside <body>), for stacking several into one. */
export function bodyOf(html: string): string {
  const m = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(String(html || ''))
  return (m ? m[1] : String(html || '')).trim()
}

const escHtml = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** One email from the stashed parts, in a fixed order, each under its own subject line. */
export function bundleMail(o: { slot: MailSlot; dayLabel: string; parts: { source: string; subject: string; html: string }[] }): { subject: string; html: string } {
  const order = ['ops-brief', 'projects-today', 'eve-weekly-recs', 'staff-day-report', 'eod-recap']
  const rk = (x: string) => { const i = order.indexOf(x); return i < 0 ? 99 : i }
  const parts = o.parts.slice().sort((a, b) => rk(a.source) - rk(b.source))
  const title = o.slot === 'morning' ? 'Morning' : 'Evening'
  const subject = `${title} · ${o.dayLabel} · ` + parts.map(p => p.subject.split('·')[0].replace(/:.*$/, '').trim()).filter(Boolean).join(' + ')
  const FONT = 'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif'
  const toc = parts.map(p => `<li style="margin:2px 0">${escHtml(p.subject)}</li>`).join('')
  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f4;${FONT};color:#0b1220">` +
    `<div style="max-width:720px;margin:0 auto;padding:18px 18px 0"><div style="background:#0A175F;border-radius:12px;padding:14px 18px">` +
    `<p style="margin:0;color:#c9c3b6;font-size:11px;letter-spacing:.16em">S T A Y &nbsp; H O S P I T A L I T Y</p>` +
    `<p style="margin:4px 0 0;color:#fff;font-size:17px;font-weight:800">${title} email · ${escHtml(o.dayLabel)}</p>` +
    `<ul style="margin:8px 0 0;padding-left:18px;color:#e5e7eb;font-size:12.5px">${toc}</ul></div></div>` +
    parts.map(p => `<div style="border-top:3px solid #e7e2d8;margin-top:18px">${bodyOf(p.html)}</div>`).join('') +
    `<p style="max-width:720px;margin:12px auto 18px;font-size:11px;color:#9ca3af;text-align:center">One ${o.slot} email instead of ${parts.length} (Jon's quiet plan, Dec 14). Alerts and event emails still come on their own.</p>` +
    `</body></html>`
  return { subject: subject.slice(0, 180), html }
}

/** The Projects-today signature: the same open items as yesterday means no email today. */
export function projectsSig(items: { project_id: string; task_id: string | null; type: string; title: string }[]): string {
  const s = items.map(i => [i.project_id, i.task_id || '', i.type, i.title].join('|')).sort().join('\n')
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16)
}

// ── 3. Nudge cadence ───────────────────────────────────────────────────────────────────────────────────────────────

export type Tier = 'now' | 'today' | 'week'
/** Now = it affects a guest today (lockout, leak, guest arriving and the clean not started: the watcher's "urgent").
 *  Today = due today (or no due date but first raised today and a guest ask). Week = everything else. */
export function tierOf(o: { urgent: boolean; dueDay: string | null; today: string; kind: string; firstSeenDay: string }): Tier {
  if (o.urgent) return 'now'
  if (o.dueDay && o.dueDay <= o.today) return 'today'
  if (!o.dueDay && o.kind === 'guest_ask' && o.firstSeenDay === o.today) return 'today'
  return 'week'
}

export const NOW_NUDGE_MIN = 30
export const TODAY_NUDGE_MIN = 14 * 60

/** Is a nudge due now, and to whom? Now: the owner at 30 min, then (still open 30 min later) the supervisor, then stop.
 *  Today: once, at 2 PM ET, and only for an item raised before 2 PM. Week: never (it goes on Friday's list); on its
 *  due day it is a Today item. */
export function nudgeDue(o: { tier: Tier; nudgeCount: number; firstSeenMs: number; lastNudgeMs: number | null; nowMs: number; nowEtMin: number; firstSeenEtMin: number; firstSeenToday: boolean }):
  { due: false } | { due: true; to: 'owner' | 'supervisor' } {
  if (o.tier === 'now') {
    if (o.nudgeCount === 0 && o.nowMs - o.firstSeenMs >= NOW_NUDGE_MIN * 60000) return { due: true, to: 'owner' }
    if (o.nudgeCount === 1 && o.lastNudgeMs != null && o.nowMs - o.lastNudgeMs >= NOW_NUDGE_MIN * 60000) return { due: true, to: 'supervisor' }
    return { due: false }
  }
  if (o.tier === 'today') {
    if (o.nudgeCount > 0) return { due: false }
    if (o.nowEtMin < TODAY_NUDGE_MIN) return { due: false }
    if (o.firstSeenToday && o.firstSeenEtMin >= TODAY_NUDGE_MIN) return { due: false }
    return { due: true, to: 'owner' }
  }
  return { due: false }
}
