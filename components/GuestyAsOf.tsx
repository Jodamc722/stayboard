// WHEN THIS COPY WAS LAST RE-READ FROM GUESTY (Jon, 2026-12-30: "Refresh it more often"). The listings pull runs every ten
// minutes; amber means it is running late, so check Guesty itself before telling anyone a listing is off a site.
import { isLate, refreshedLabel } from '@/lib/listing-refresh-rules'

export function GuestyAsOf({ at, className = 'text-[12px]' }: { at: string | null | undefined; className?: string }) {
  const label = refreshedLabel(at)
  if (!label) return null
  const late = isLate(at)
  return (
    <span className={`${className} ${late ? 'text-amber-700 font-semibold' : 'text-muted'}`}
      title={late ? 'This copy is late. It normally refreshes every 10 minutes, so check Guesty itself before relying on it.' : 'When Lighthouse last re-read this from Guesty. It refreshes every 10 minutes.'}>
      Guesty as of {label}
    </span>
  )
}
