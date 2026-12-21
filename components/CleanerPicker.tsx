'use client'
// components/CleanerPicker.tsx — ONE cleaner picker, used by the day board and the GE Log.
//
// It lived inside ScheduleBoard until the GE Log needed the same control; two copies of a search
// panel is two places for "why does this one not show Yoslenis" to be answered differently.
//
// WHO IS ON TODAY (Jon, 2026-10-21: "It should allow us to select any cleaner but should show who
// is scheduled for the day too"). The list is still EVERY cleaner — the day reassigns itself all
// morning and a picker that hid people would be the first thing anyone fought. The week's roster
// is passed in as `scheduled`, and the people on it sort to the top under a heading with a green
// dot. Nothing is removed; the ones actually here are simply the ones you reach first.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search, User } from 'lucide-react'

export type Person = { id: number; name: string; region: string | null }

/** "Vilma" matches "Vilma Perez"; "Dayrene M." matches "Dayrene Mayari". Same shape as the roster
 *  matcher on the server — the first name must agree, the last initial only when both carry one. */
export function rosterNameParts(x: string): string[] {
  const s = String(x || '').toLowerCase()
  let out = ''
  for (let i = 0; i < s.length; i++) { const ch = s[i]; if ((ch >= 'a' && ch <= 'z') || ch === ' ') out += ch }
  return out.split(' ').filter(Boolean)
}
export function sameRosterPerson(a: string, b: string): boolean {
  const x = rosterNameParts(a), y = rosterNameParts(b)
  if (!x.length || !y.length || x[0] !== y[0]) return false
  const xl = x[1] || '', yl = y[1] || ''
  return !xl || !yl || xl[0] === yl[0]
}

// THE SAME PERSON, SPELT TWO WAYS (2026-11-16 audit). Homebase has "Elianys C.", "Yunisleydi P." and "Shaany C.";
// Breezeway has "Elyanis C.", "Yunisleidi p." and "shaany e." (the other surname). The strict test above called all
// three "not scheduled today" on every clean they held while they were clocked in. So: the strict match first; failing
// that, a near first name (one or two letters apart on a long name, same first letter) or the same first name with a
// different surname initial — but ONLY when exactly one person on the list fits, so two Marias are never merged.
function nameGap(a: string, b: string): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > 2) return 9
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0]; prev[0] = i
    for (let j = 1; j <= b.length; j++) { const keep = prev[j]; prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1)); last = keep }
  }
  return prev[b.length]
}
export function rosterMatch<T extends { name: string }>(list: T[], name: string): T | undefined {
  const strict = list.find(p => sameRosterPerson(p.name, name))
  if (strict) return strict
  const y = rosterNameParts(name)
  if (!y.length) return undefined
  const loose = list.filter(p => {
    const x = rosterNameParts(p.name)
    if (!x.length || x[0][0] !== y[0][0]) return false
    if (x[0] === y[0]) return true                                   // same first name, another surname
    const allow = Math.min(x[0].length, y[0].length) >= 6 ? 2 : Math.min(x[0].length, y[0].length) >= 5 ? 1 : 0
    if (!allow || nameGap(x[0], y[0]) > allow) return false
    const xl = x[1] || '', yl = y[1] || ''
    return !xl || !yl || xl[0] === yl[0]                               // a near first name needs the surname to agree
  })
  return loose.length === 1 ? loose[0] : undefined
}

// CLEAN-UP (Jon, 2026-11-20: "some data is noisy and unclean"): Breezeway carries accounts typed as "Opal Works Opal
// Works" and "Gehron  Regis". On screen only — a name that is one phrase said twice is shown once, and runs of
// spaces are one space. Nothing that is matched, staged or pushed reads this.
export function tidyName(n: string): string {
  const w = String(n || '').trim().split(/\s+/).filter(Boolean)
  const h = w.length / 2
  if (w.length >= 2 && w.length % 2 === 0 && w.slice(0, h).join(' ').toLowerCase() === w.slice(h).join(' ').toLowerCase()) return w.slice(0, h).join(' ')
  return w.join(' ')
}

// `hint` (optional) replaces the region on the right of each row, e.g. hours already on that day
// (the week view's Assign, Jon 2026-12-17). `onLabel` renames the "Scheduled today" heading.
export default function CleanerPicker({ people, value, existing, onChange, disabled, placeholder, scheduled, hint, onLabel }: { people: Person[]; value: Person | null; existing?: string; onChange: (p: Person | null) => void; disabled?: boolean; placeholder?: string; scheduled?: Set<string>; hint?: (p: Person) => string | null; onLabel?: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  function place() { const b = btnRef.current; if (!b) return; const r = b.getBoundingClientRect(); const PH = 260; const top = (r.bottom + PH > window.innerHeight && r.top > PH) ? Math.max(4, r.top - PH - 4) : r.bottom + 4; const left = Math.max(4, Math.min(r.left, window.innerWidth - 232)); setPos({ top, left }) }
  useEffect(() => { if (!open) return; let raf = 0; const h = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; place() }) }; window.addEventListener('scroll', h, true); window.addEventListener('resize', h); return () => { if (raf) cancelAnimationFrame(raf); window.removeEventListener('scroll', h, true); window.removeEventListener('resize', h) } }, [open])
  useEffect(() => {
    function onDoc(e: MouseEvent) { const t = e.target as Node; if ((ref.current && ref.current.contains(t)) || (panelRef.current && panelRef.current.contains(t))) return; setOpen(false) }
    // Only while open: a hundred-row board used to hold a hundred document listeners.
    if (!open) return
    document.addEventListener('mousedown', onDoc); return () => document.removeEventListener('mousedown', onDoc)
  }, [open])
  // On today's roster first, everyone else under them. Both lists stay complete.
  const [onToday, others] = useMemo(() => {
    const s = q.trim().toLowerCase()
    const base = s ? people.filter(p => p.name.toLowerCase().includes(s) || String(p.region || '').toLowerCase().includes(s)) : people
    if (!scheduled || scheduled.size === 0) return [[] as Person[], base.slice(0, 60)]
    const on: Person[] = [], off: Person[] = []
    const names = Array.from(scheduled)
    for (const p of base) (names.some(n => sameRosterPerson(n, p.name)) ? on : off).push(p)
    return [on, off.slice(0, 60)]
  }, [people, q, scheduled])
  // Disabled means there is nothing of ours to assign — a vendor building, or a row with no
  // Breezeway task behind it. In a wide form "Assign in Breezeway" is useful guidance; in a
  // 118px grid cell it is two wrapped lines of noise where a dash would do, so a caller that
  // passes a placeholder gets the placeholder.
  if (disabled) return <div className="text-[10px] text-muted italic truncate" title={existing || 'Nothing of ours to assign on this one'}>{existing || placeholder || 'Assign in Breezeway'}</div>
  const label = value ? value.name : (existing || '')
  const _lp = label ? label.split(', ').map(tidyName) : []
  const _sn = (n: string) => { const p = (n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : (p[0] || '') }
  const shortLabel = _lp.length > 1 ? _sn(_lp[0]) + ' +' + (_lp.length - 1) : _sn(_lp[0] || '')
  const shownAsExisting = !value && !!existing
  return (
    <div className="relative max-w-[240px]" ref={ref}>
      <button title={_lp.join(', ')} ref={btnRef} onClick={() => { if (!open) place(); setOpen(o => !o) }} className={`w-full inline-flex items-center gap-1 text-[11px] rounded-md border px-1.5 py-1 ${value ? 'border-brand-300 bg-brand-50 text-brand-800 font-semibold' : (shownAsExisting ? 'border-emerald-200 bg-emerald-50 text-emerald-800 font-medium' : 'border-line bg-app text-muted hover:text-ink')}`}>
        <User size={11} className="shrink-0" />
        <span className="truncate flex-1 text-left min-w-0">{shortLabel || (placeholder || 'Assign cleaner…')}</span>
        {value ? <span onClick={e => { e.stopPropagation(); onChange(null) }} className="text-muted hover:text-rose-600 px-0.5">&times;</span> : null}
      </button>
      {open && pos && createPortal((
        <div ref={panelRef} className="fixed z-50 w-56 max-w-[80vw] rounded-lg border border-line bg-white shadow-lg p-1" style={{ top: pos.top, left: pos.left }}>
          <div className="flex items-center gap-1 px-1.5 py-1 border-b border-line">
            <Search size={12} className="text-muted" />
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search cleaners…" className="w-full text-[12px] outline-none bg-transparent" />
          </div>
          <div className="max-h-52 overflow-auto py-1">
            {onToday.length === 0 && others.length === 0 ? <div className="text-[11px] text-muted px-2 py-2">No matches.</div> : null}
            {onToday.length > 0 && (
              <p className="flex items-center gap-1 text-[9.5px] uppercase tracking-wide font-bold text-emerald-700 px-2 pt-1 pb-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />{onLabel || 'Scheduled today'}
              </p>
            )}
            {onToday.map(p => (
              <button key={'on' + p.id} onClick={() => { onChange(p); setOpen(false); setQ('') }} className="w-full text-left text-[12px] px-2.5 py-1.5 rounded hover:bg-app flex items-center justify-between gap-2">
                <span className="text-ink truncate font-medium">{tidyName(p.name)}</span>{(() => { const h = hint ? hint(p) : p.region; return h ? <span className="text-[10px] text-muted shrink-0">{h}</span> : null })()}
              </button>
            ))}
            {onToday.length > 0 && others.length > 0 && (
              <p className="text-[9.5px] uppercase tracking-wide font-bold text-muted px-2 pt-1.5 pb-0.5 border-t border-line mt-1">Everyone else</p>
            )}
            {others.map(p => (
              <button key={p.id} onClick={() => { onChange(p); setOpen(false); setQ('') }} className="w-full text-left text-[12px] px-2.5 py-1.5 rounded hover:bg-app flex items-center justify-between gap-2">
                <span className="text-ink truncate">{tidyName(p.name)}</span>{(() => { const h = hint ? hint(p) : p.region; return h ? <span className="text-[10px] text-muted shrink-0">{h}</span> : null })()}
              </button>
            ))}
          </div>
        </div>
      ), document.body)}
    </div>
  )
}

