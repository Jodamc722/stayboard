// PARKING, READ AS WORK (Lighthouse revamp PR 6, 2026-12-10). Rules only, pure, tested in lib/__tests__/parking-next.test.mjs.
// The lot check leads when it is stale, a plate that looks like junk gets a warning (never a block), and the header says
// who is staying tonight and who is leaving today, so it agrees with the list under it.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const short = (ymd: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd); return m ? MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) : ymd }
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)

/** The first-row "Next:" when the last lot check is older than a day (or there never was one). Null when it is fresh. */
export function lotCheckNext(lastSweepDate: string | null | undefined, today: string, anyCars: boolean): string | null {
  const d = String(lastSweepDate || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return anyCars ? 'Check the lot: it has never been checked from the staff link' : null
  const n = daysBetween(d, today)
  if (n <= 1) return null
  return 'Check the lot: the last lot check was ' + short(d) + ' (' + n + ' days ago)'
}

/**
 * A warning for a plate that is probably junk. Warns, never blocks: a real plate can look odd.
 *  - the same character four or more times in a row ("1111", "OOOO")
 *  - more than 8 characters once spaces are counted ("1111 VVV OOOO PPP")
 *  - only one character repeated ("AAAA")
 */
export function plateWarning(plate: string | null | undefined): string | null {
  const raw = String(plate || '').toUpperCase().replace(/\s+/g, ' ').trim()
  if (!raw) return null
  const bare = raw.replace(/[\s-]/g, '')
  if (bare.length >= 2 && new Set(bare.split('')).size === 1) return 'This plate is one character repeated. Check it before saving.'
  if (/(.)\1{3,}/.test(bare)) return 'This plate has the same character four times in a row. Check it before saving.'
  if (raw.length > 8 && /\s/.test(raw) && bare.length > 8) return 'This plate is longer than a real plate (' + bare.length + ' characters). Check it before saving.'
  return null
}

/** Tonight's header: guests staying tonight vs. leaving today, out of the guest spots. */
export function tonightLine(staying: number, leavingToday: number, spots: number): string {
  const head = spots > 0 && staying >= spots ? 'Full tonight' : staying + ' of ' + spots + ' staying tonight'
  return leavingToday > 0 ? head + ' · ' + leavingToday + ' leaving today' : head
}
