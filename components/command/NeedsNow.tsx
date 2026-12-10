'use client'
// NEEDS YOU NOW (Lighthouse revamp PR 2). The one list under the six Today tiles: rules in
// lib/today-needs.ts decide the rows and their order; this draws them. Eight rows, then "Show N more".
// Each row: a badge (NOW / TODAY / SOON), what is wrong, "Next step: … · who", one button. An
// unassigned clean is assigned right here; everything else opens its desk.
// FOLDED (Jon, 2026-12-10, Today restore): on Today it sits under the 15 tiles as one line, "N items need
// someone", and opens on a tap.
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronUp, UserPlus } from 'lucide-react'
import { rankNeeds, type Need, type Desk, type Badge } from '@/lib/today-needs'
import { InlineAssign, type Roster } from '@/components/CommandCockpit'
import { useAccess } from '@/lib/useAccess'

const BADGE: Record<Badge, string> = {
  NOW: 'bg-rose-700 text-white',
  TODAY: 'bg-amber-100 text-amber-900',
  SOON: 'bg-sky-100 text-sky-900',
}
const DESK_HOME: Record<Desk, string> = {
  schedule: '/schedule', glitches: '/glitches', claims: '/claims', reservations: '/reservations/unpaid', 'welcome-calls': '/welcome-calls',
  'reservation-emails': '/reservation-emails', reviews: '/reviews', 'lost-found': '/lost-found', blocked: '/blocked', channels: '/channels', plan: '/plan', maintenance: '/maintenance',
}
const BTN = 'inline-flex items-center gap-1 rounded-lg px-3 min-h-[34px] text-[12.5px] font-semibold whitespace-nowrap'

export function NeedsNow({ needs, roster, canAssign, onChanged, loading, folded }: { needs: Need[]; roster: Roster[]; canAssign: boolean; onChanged: () => void; loading?: boolean; folded?: boolean }) {
  const acc = useAccess()
  const [all, setAll] = useState(false)
  const [shut, setShut] = useState(!!folded)
  const [assign, setAssign] = useState<string | null>(null)
  const { rows, more } = useMemo(() => rankNeeds(needs, d => acc.atLeast(d, 'view'), 8), [needs, acc])
  const shown = all ? rows.concat(more) : rows
  const total = rows.length + more.length
  if (shut) return (
    <button id="needs-now" onClick={() => setShut(false)} aria-expanded={false}
      className="mt-3 w-full text-left rounded-2xl border border-line bg-white shadow-soft px-4 py-2.5 text-[13px] font-semibold text-ink hover:border-ink/40 inline-flex items-center gap-2">
      <ChevronDown size={14} className="text-muted" />
      {total ? `${total} item${total === 1 ? '' : 's'} need${total === 1 ? 's' : ''} someone` : (loading ? 'Reading the day…' : 'Nothing needs someone right now')}
    </button>
  )
  return (
    <section id="needs-now" className="mt-3 scroll-mt-4 rounded-2xl border border-line bg-white shadow-soft">
      <div className="px-4 py-3 border-b border-line flex items-center gap-2 flex-wrap">
        {folded && <button onClick={() => setShut(true)} aria-label="Fold" className="text-muted hover:text-ink"><ChevronUp size={14} /></button>}
        <h2 className="text-[14px] font-bold text-ink">Needs you now</h2>
        {rows.length + more.length > 0 && <span className="text-[12px] font-bold tabular-nums text-muted">{rows.length + more.length}</span>}
        <span className="ml-auto text-[11.5px] text-muted">Guest in the unit or arriving first, then past due, then time left</span>
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-3 text-[12.5px] text-muted">{loading ? 'Reading the day…' : 'Nothing due right now. The tiles above have the full lists.'}</p>
      ) : (
        <ul className="divide-y divide-line/70">
          {shown.map(n => {
            const home = DESK_HOME[n.desk]
            const inPlace = !!n.assignTaskId && canAssign
            return (
              <li key={n.key} className="px-4 py-2.5">
                <div className="flex items-start gap-3">
                  <span className={'shrink-0 mt-0.5 rounded px-1.5 py-0.5 text-[10.5px] font-bold tracking-wide ' + BADGE[n.badge]}>{n.badge}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-semibold text-ink leading-snug">{n.what}</div>
                    <div className="text-[12.5px] text-muted leading-snug">Next step: {n.next}. {n.who}.</div>
                  </div>
                  <div className="shrink-0 flex items-center gap-2">
                    {inPlace
                      ? <button onClick={() => setAssign(a => a === n.key ? null : n.key)} aria-expanded={assign === n.key} className={BTN + ' bg-ink text-white'}><UserPlus size={13} /> {n.label}</button>
                      : <Link href={n.href} prefetch={false} className={BTN + (n.badge === 'NOW' ? ' bg-ink text-white' : ' border border-line bg-white text-ink hover:border-ink/40')}>{n.label}</Link>}
                    {home && home !== n.href && <Link href={home} prefetch={false} className="text-[11.5px] font-semibold text-brand-700 hover:underline">More</Link>}
                  </div>
                </div>
                {inPlace && assign === n.key && <InlineAssign taskId={n.assignTaskId as string} dept="housekeeping" roster={roster} onDone={() => { setAssign(null); onChanged() }} />}
              </li>
            )
          })}
        </ul>
      )}
      {more.length > 0 && (
        <button onClick={() => setAll(a => !a)} className="w-full text-left px-4 py-2 border-t border-line text-[12px] font-semibold text-brand-700 hover:bg-app inline-flex items-center gap-1">
          {all ? <><ChevronUp size={13} /> Show fewer</> : <><ChevronDown size={13} /> Show {more.length} more</>}
        </button>
      )}
    </section>
  )
}
