'use client'
// /plan (the "Ops board" in the nav): the classic unit board is the home view again (Jon, 2026-12-17 PM: "It should
// just be the classic view that it was before"). The command center stays one tap away as a second tab (?view=center).
import { useEffect, useState, type ReactNode } from 'react'
import { CommandCenter } from '@/components/CommandCenter'

export function PlanHome({ board }: { board: ReactNode }) {
  const [view, setView] = useState<'center' | 'board'>('board')
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get('view') === 'center') setView('center') } catch { /* board */ } }, [])
  const pick = (v: 'center' | 'board') => {
    setView(v)
    try { const u = new URL(window.location.href); if (v === 'center') u.searchParams.set('view', 'center'); else u.searchParams.delete('view'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ }
  }
  const tab = (v: 'center' | 'board', label: string) => (
    <button onClick={() => pick(v)} aria-pressed={view === v} className={'px-3 py-1.5 text-[12.5px] font-semibold border-l border-line first:border-l-0 ' + (view === v ? 'bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink')}>{label}</button>
  )
  return (
    <div className="flex flex-col gap-3">
      <div className="inline-flex self-start rounded-xl border border-line overflow-hidden">{tab('board', 'Board')}{tab('center', 'Command center')}</div>
      {view === 'center' ? <CommandCenter /> : board}
    </div>
  )
}
