// Pure, no imports (tests run it under node --experimental-strip-types).
// GUESTY SKELETON MARK (Jon, 2026-12-17: "Anytime Lighthouse creates the listing in Guesty as a skeleton, it should mark it
// in the onboarding process so that we're aware of it"). Pure: the caller saves the record. Idempotent per listing id.
export type OOSkeleton = { listingId: string; nickname: string; at: string; via: 'intake' | 'agent-op'; unit?: string
  /** Read-time only (never stored): from the listing mirror, for the second step "Listing optimized". */
  optimizedAt?: string | null; photos?: number }
export function markGuestySkeleton(r: { steps: { key: string; status: string; date: string }[]; guestySkeletons?: OOSkeleton[] }, s: OOSkeleton): boolean {
  const list = Array.isArray(r.guestySkeletons) ? r.guestySkeletons : []
  if (list.some(x => x.listingId === s.listingId)) return false
  r.guestySkeletons = [...list, s]
  // The team's step moves to In progress. No note is written on the step: the mark stays team-only (ownerView drops it).
  const step = r.steps.find(x => x.key === 'guesty')
  if (step && step.status === 'todo') { step.status = 'doing'; if (!step.date) step.date = s.at.slice(0, 10) }
  return true
}
/** One line for the list and the daily check: "Dec 17: The Crosby 912" (newest; "+N more" when there are several). */
export function skeletonLabel(list: OOSkeleton[]): string {
  if (!list.length) return ''
  const s = [...list].sort((a, b) => b.at.localeCompare(a.at))[0]
  const d = new Date(s.at)
  const day = isNaN(+d) ? s.at.slice(0, 10) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })
  return day + ': ' + (s.nickname || s.listingId) + (list.length > 1 ? ' +' + (list.length - 1) + ' more' : '')
}

// TWO STEPS (Jon, 2026-12-17: "call it listing is created in Guesty and then you have a listing optimized, which means
// photos are added and it's gone through the optimization process"). Optimized = the mirror's last_optimized is stamped
// (copy, hero or photo order pushed by the optimizer) AND the listing has at least OPT_MIN_PHOTOS photos.
export const OPT_MIN_PHOTOS = 5
export function listingOptimized(lastOptimized: string | null | undefined, photos: number): string | null {
  return lastOptimized && photos >= OPT_MIN_PHOTOS ? lastOptimized : null
}
