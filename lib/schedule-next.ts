// THE "NEXT:" LINE ON AN UNASSIGNED CLEAN (Lighthouse revamp PR 3, 2026-12-10). Glitches cards say what happens
// next; the Schedule's red "Unassigned" chip said only what was missing. This gives the chip the same one line,
// from fields the board already has. Rules only, no model call. Pure: no imports, so the test runs in node.

export type NextClean = {
  date: string
  sameDayTurn?: boolean
  nextArrival?: string | null
  checkInTime?: string | null
  walkInRisk?: boolean
  missing?: boolean
  guestyOnly?: boolean
  breezewayTaskId?: string | null
  bzOnly?: boolean
}

/** "16:00" or "4:00 PM" → "4 PM"; "15:30" → "3:30 PM". Anything else → ''. */
export function clockLabel(t: string | null | undefined): string {
  const s = String(t || '').trim()
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i)
  if (!m) return ''
  let h = Number(m[1]); const mi = Number(m[2]); const ap = m[3] ? m[3].toLowerCase() : ''
  if (!Number.isFinite(h) || h > 23 || mi > 59) return ''
  if (ap === 'pm' && h < 12) h += 12
  if (ap === 'am' && h === 12) h = 0
  const suf = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return h12 + (mi ? ':' + String(mi).padStart(2, '0') : '') + ' ' + suf
}

const plusDay = (ymd: string) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }

/**
 * The next step for a clean with nobody on it, or null when there is none to say.
 * `isPast` = the day is over (nothing to plan). The caller decides the clean is unassigned.
 */
export function nextForUnassigned(c: NextClean, opts: { isPast?: boolean } = {}): string | null {
  if (opts.isPast) return null
  // Safety first: a guest still in the unit is the one thing that changes what "next" means.
  if (c.walkInRisk) return 'Confirm the guest has left before anyone goes in.'
  // Wording from Hospitality (12-10): reason first, Push named once (it is the button beside the row).
  if (c.sameDayTurn || (c.nextArrival && c.nextArrival === c.date)) {
    const at = clockLabel(c.checkInTime)
    return 'Pick a cleaner first. Next guest arrives today' + (at ? ' at ' + at : '') + '.'
  }
  if (c.nextArrival && c.nextArrival === plusDay(c.date)) return 'Pick a cleaner. Next guest arrives tomorrow.'
  const noTask = !c.breezewayTaskId && !c.guestyOnly
  return noTask ? 'Pick a cleaner. Push creates the Breezeway task.' : 'Pick a cleaner, then Push.'
}
