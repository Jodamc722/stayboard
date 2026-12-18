'use client'
// ONE-PAGE DESK, PIECE 5: the GM split. On "All markets" → Today, a List | Markets switch; Markets puts Miami and North
// (Broward + Palm Beach) side by side: brief KPIs, the top three needing attention, PM / deep-clean draft tiles, and a
// button into that desk. Read-only; every number comes from the briefs and Upkeep the desks already read.
import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { gmPane, gmUpkeep, type GmPane, type BriefPlanLite } from '@/lib/one-page-gm-rules'
import { upkeepTiles } from '@/lib/one-page-upkeep-rules'

const NAVY = '#0A175F', SLATE = '#6D7480', RED = '#B42318'
const get = (u: string) => fetch(u, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)
const plan = (k: string) => get('/api/briefs?plan=' + k).then(j => (j && j.ok ? (j.plan as BriefPlanLite) : null))
const upk = (m: string) => get('/api/upkeep?market=' + m).then(j => (j && j.ok ? upkeepTiles(j.programs || []) : []))

type PaneData = { pane: GmPane; upkeep: ReturnType<typeof gmUpkeep> }

function Pane({ title, sub, d, onOpen }: { title: string; sub: string; d: PaneData | null; onOpen: () => void }) {
  return (
    <section className="flex-1 rounded-2xl border border-line bg-white p-4">
      <div className="flex items-baseline justify-between gap-2">
        <div><h2 className="text-[17px] font-bold" style={{ color: NAVY }}>{title}</h2><div className="text-[12px]" style={{ color: SLATE }}>{sub}</div></div>
        <button onClick={onOpen} className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>Open desk <ArrowRight size={13} /></button>
      </div>
      {!d ? <p className="mt-3 text-[13px] text-slate-600">Loading…</p> : <>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {d.pane.tiles.map(t => (
            <div key={t.label} className="rounded-xl px-3 py-2" style={{ background: '#FBF7F4' }}>
              <div className="text-[22px] font-bold leading-tight" style={{ color: t.now ? RED : NAVY }}>{t.value}</div>
              <div className="text-[12px] font-semibold" style={{ color: SLATE }}>{t.label}</div>
            </div>))}
        </div>
        {d.pane.missing ? <p className="mt-1 text-[12px]" style={{ color: SLATE }}>Part of this market's brief didn't load.</p> : null}
        <div className="mt-3 text-[12px] font-semibold uppercase tracking-wide" style={{ color: SLATE }}>Needs attention</div>
        {d.pane.attention.length ? (
          <ul className="mt-1 divide-y divide-line">
            {d.pane.attention.map(a => (
              <li key={a.id} className="flex items-baseline gap-2 py-1.5 text-[13px]">
                <span aria-hidden className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: a.now ? RED : NAVY }} />
                <span className="min-w-0 flex-1 truncate font-semibold text-ink">{a.title}</span>
                <span className="shrink-0 truncate text-[12px]" style={{ color: SLATE }}>{a.meta}</span>
              </li>))}
          </ul>) : <p className="mt-1 text-[13px] text-slate-600">Nothing flagged in the brief.</p>}
        <div className="mt-3 flex gap-2">
          {d.upkeep.map(u => (
            <div key={u.key} className="flex-1 rounded-xl border border-line px-3 py-2">
              <div className="text-[12px] font-semibold" style={{ color: SLATE }}>{u.label} <span className="font-normal">· draft</span></div>
              <div className="text-[18px] font-bold" style={{ color: NAVY }}>{u.pct === null ? '—' : u.pct + '%'}{u.pct !== null && u.late ? <span className="ml-1 text-[12px] font-semibold" style={{ color: SLATE }}>{u.late} overdue</span> : null}</div>
            </div>))}
        </div>
      </>}
    </section>
  )
}

export function DeskGm({ onOpen }: { onOpen: (m: 'Miami' | 'North') => void }) {
  const [miami, setMiami] = useState<PaneData | null>(null)
  const [north, setNorth] = useState<PaneData | null>(null)
  useEffect(() => {
    Promise.all([plan('miami'), upk('Miami')]).then(([p, u]) => setMiami({ pane: gmPane([p]), upkeep: gmUpkeep([u]) }))
    Promise.all([plan('broward'), plan('north'), upk('Broward'), upk('North')]).then(([b, n, ub, un]) => setNorth({ pane: gmPane([b, n], ['Broward', 'Palm Beach']), upkeep: gmUpkeep([ub, un]) }))
  }, [])
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
      <Pane title="Miami" sub="Miami only" d={miami} onOpen={() => onOpen('Miami')} />
      <Pane title="North" sub="Broward + Palm Beach" d={north} onOpen={() => onOpen('North')} />
    </div>
  )
}
