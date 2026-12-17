'use client'
// /command: the command center is the home page (Jon, 2026-12-17: "That should live in the ops board as the home page
// with the different tabs broken out"). The board that was here stays one tap away as "Classic board" (?view=classic).
import { useEffect, useState } from 'react'
import { CommandCenter } from '@/components/CommandCenter'
import { CommandDayList } from '@/components/CommandDayList'

export function CommandHome() {
  const [view, setView] = useState<'center' | 'classic'>('center')
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get('view') === 'classic') setView('classic') } catch { /* center */ } }, [])
  const pick = (v: 'center' | 'classic') => {
    setView(v)
    try { const u = new URL(window.location.href); if (v === 'classic') u.searchParams.set('view', 'classic'); else u.searchParams.delete('view'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ }
  }
  const tab = (v: 'center' | 'classic', label: string) => (
    <button onClick={() => pick(v)} aria-pressed={view === v} className={'px-3 py-1.5 text-[12.5px] font-semibold border-l border-line first:border-l-0 ' + (view === v ? 'bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink')}>{label}</button>
  )
  return (
    <div className="flex flex-col gap-3">
      <div className="inline-flex self-start rounded-xl border border-line overflow-hidden">{tab('center', 'Command center')}{tab('classic', 'Classic board')}</div>
      {view === 'center' ? <CommandCenter /> : <CommandDayList />}
    </div>
  )
}
