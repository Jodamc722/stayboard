'use client'
// /plan (the "Ops board" in the nav): the command center is the home tab (Jon, 2026-12-17: "That should live in the
// ops board as the home page with the different tabs broken out", then "dont see it in ops board"). The board that
// was here is one tap away as "Board" (?view=board), with its audit and labor footers unchanged.
import { useEffect, useState, type ReactNode } from 'react'
import { CommandCenter } from '@/components/CommandCenter'

export function PlanHome({ board }: { board: ReactNode }) {
  const [view, setView] = useState<'center' | 'board'>('center')
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get('view') === 'board') setView('board') } catch { /* center */ } }, [])
  const pick = (v: 'center' | 'board') => {
    setView(v)
    try { const u = new URL(window.location.href); if (v === 'board') u.searchParams.set('view', 'board'); else u.searchParams.delete('view'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ }
  }
  const tab = (v: 'center' | 'board', label: string) => (
    <button onClick={() => pick(v)} aria-pressed={view === v} className={'px-3 py-1.5 text-[12.5px] font-semibold border-l border-line first:border-l-0 ' + (view === v ? 'bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink')}>{label}</button>
  )
  return (
    <div className="flex flex-col gap-3">
      <div className="inline-flex self-start rounded-xl border border-line overflow-hidden">{tab('center', 'Command center')}{tab('board', 'Board')}</div>
      {view === 'center' ? <CommandCenter /> : board}
    </div>
  )
}
