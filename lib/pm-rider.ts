// WHICH DAY DOES A DUE JOB GO ON, IN A UNIT THAT TAKES GUESTS?
//
// Jon, 2026-12-31, on the lock batteries at Capri and Lucerne: the job is made and assigned once the
// unit reaches its three-month mark, not before. From that day on this picks the day:
//
//   checkout   somebody leaves within 14 days: that day, after they are gone. A same-day turn counts.
//   empty      nobody sleeps there tonight: today.
//   occupied   a long stay with no checkout in sight: today, and the task says to agree a time with the
//              guest first. A lock whose batteries die mid-stay locks that guest out, so the job is not
//              left to wait for a checkout months away.
//
// Pure, no imports: lib/__tests__/battery-rounds.test.mjs runs this very file.

export type RiderStay = { checkIn: string; checkOut: string }
export type RiderDay = { date: string; why: 'checkout' | 'empty' | 'occupied'; until: string | null }
export const RIDER_WINDOW_DAYS = 14

const plus = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

export function riderDay(today: string, stays: RiderStay[]): RiderDay {
  const live = stays.filter(s => s.checkIn && s.checkOut && s.checkOut >= today)
  if (live.some(s => s.checkOut === today)) return { date: today, why: 'checkout', until: null }
  // Who sleeps there tonight (a guest arriving today does).
  const tonight = live.filter(s => s.checkIn <= today && s.checkOut > today).sort((a, b) => b.checkOut.localeCompare(a.checkOut))[0]
  if (!tonight) return { date: today, why: 'empty', until: null }
  if (tonight.checkOut <= plus(today, RIDER_WINDOW_DAYS)) return { date: tonight.checkOut, why: 'checkout', until: null }
  return { date: today, why: 'occupied', until: tonight.checkOut }
}
