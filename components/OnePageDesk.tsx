'use client'
// THE ONE-PAGE OPS DESK, SKELETON (Jon, 2026-12-17: "market desk replaces ops board, keep all tabs" and "get the
// interface skeleton built"). Behind market_dash_v2 (or /plan?v2=1). One market switch (All | Miami | North, North =
// Broward + Palm Beach), the tabs, and on Today the classic list with a right rail. Board is the market's dispatch
// board. Tabs not built yet say so and link to the page that does the job today. Rules: lib/one-page-rules.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { CommandDayList } from '@/components/CommandDayList'
import { CommandCenter } from '@/components/CommandCenter'
import { MarketTeam } from '@/components/MarketTeam'
import { OP_MARKETS, OP_SUBS, OP_TABS, OP_TAB_LABEL, boardMarket, briefPlan, readOpQuery, type OpMarket, type OpSub, type OpTab } from '@/lib/one-page-rules'

const NAVY = '#0A175F', SAND = '#F3EADB'
const getJson = (u: string) => fetch(u, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)

/** Where each tab's work is done today, until its panel is built here. */
const LATER: Partial<Record<OpTab, { href: string; label: string }>> = {
  schedule: { href: '/schedule', label: 'Open the scheduler' },
  openclose: { href: '/checklist', label: 'Open the checklist' },
  upkeep: { href: '/upkeep', label: 'Open Upkeep' },
  inventory: { href: '/inventory', label: 'Open Inventory' },
}

export function OnePageDesk({ defaultMarket = 'All' }: { defaultMarket?: OpMarket }) {
  const [m, setM] = useState<OpMarket>(defaultMarket)
  const [sub, setSub] = useState<OpSub>('Broward')
  const [tab, setTab] = useState<OpTab>('today')
  const [brief, setBrief] = useState<{ key: string; lines: string[] } | null | false>(null)

  useEffect(() => {
    try { const sp = new URLSearchParams(window.location.search); const q = readOpQuery({ m: sp.get('m'), sub: sp.get('sub'), tab: sp.get('tab') }, defaultMarket); setM(q.m); setSub(q.sub); setTab(q.tab) } catch { /* defaults */ }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      const u = new URL(window.location.href)
      u.searchParams.set('m', m); if (m === 'North') u.searchParams.set('sub', sub); else u.searchParams.delete('sub')
      if (tab === 'today') u.searchParams.delete('tab'); else u.searchParams.set('tab', tab)
      window.history.replaceState(null, '', u.toString())
    } catch { /* fine */ }
  }, [m, sub, tab])
  const plan = briefPlan(m, sub), bm = boardMarket(m, sub)
  useEffect(() => {
    if (!plan) { setBrief(null); return }
    setBrief(null)
    getJson('/api/briefs?plan=' + plan).then(j => {
      if (!j || !j.ok) { setBrief(false); return }
      const p = j.plan || {}, lines: string[] = []
      for (const x of (p.tiles || []).slice(0, 3)) lines.push(`${x.value} ${x.label}`)
      for (const s of (p.sections || [])) for (const r of (s.rows || []).filter((r: any) => !r.hidden).slice(0, 1)) if (lines.length < 5) lines.push(r.title + (r.meta ? ' · ' + r.meta : ''))
      setBrief({ key: plan, lines })
    })
  }, [plan])

  const pill = (on: boolean) => 'h-8 rounded-full px-3 text-[12.5px] font-semibold border ' + (on ? 'border-transparent text-[#0A175F]' : 'border-white/30 text-white/85 hover:text-white')
  const briefBox = (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h3 className="text-[14px] font-bold text-ink">This morning&apos;s brief</h3>
      {!plan ? <p className="mt-1 text-[12.5px] text-slate-600">Pick Miami or North to see its brief.</p>
        : brief === false ? <p className="mt-1 text-[12.5px] text-slate-600">Not connected yet</p>
        : !brief || brief.key !== plan ? <p className="mt-1 text-[12.5px] text-slate-400">Loading…</p>
        : <ul className="mt-1 flex flex-col gap-1">{brief.lines.map((l, i) => <li key={i} className="text-[12.5px] text-slate-700 truncate">{l}</li>)}</ul>}
      {plan ? <button onClick={() => setTab('brief')} className="mt-2 text-[12px] font-semibold hover:underline" style={{ color: NAVY }}>Full brief</button> : null}
    </section>)
  const rail = (
    <aside className="flex flex-col gap-3 w-full lg:w-[300px] shrink-0">
      <section className="rounded-2xl p-4 text-white" style={{ background: NAVY }}>
        <h3 className="text-[14px] font-bold">VIP, big and owner stays</h3>
        <p className="mt-1 text-[12.5px] text-white/80">Coming in the next update: today&apos;s VIP, large-group and owner stays for this market.</p>
      </section>
      {briefBox}
    </aside>)

  return (
    <div className="flex flex-col gap-4">
      <header className="rounded-2xl px-5 py-4 text-white flex flex-wrap items-center gap-3" style={{ background: NAVY }}>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.2em] text-white/70">Ops desk · preview</div>
          <h1 className="text-[20px] font-bold leading-tight">{m === 'All' ? 'All markets' : m === 'Miami' ? 'Miami' : `North · ${sub}`}</h1>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2" role="group" aria-label="Market">
          {OP_MARKETS.map(x => <button key={x} onClick={() => setM(x)} aria-pressed={m === x} className={pill(m === x)} style={m === x ? { background: SAND } : undefined}>{x === 'All' ? 'All markets' : x}</button>)}
          {m === 'North' ? <span className="inline-flex overflow-hidden rounded-full border border-white/30" role="group" aria-label="North area">
            {OP_SUBS.map(s => <button key={s} onClick={() => setSub(s)} aria-pressed={sub === s} className={'h-8 px-3 text-[12px] font-semibold ' + (sub === s ? 'bg-white text-[#0A175F]' : 'text-white/85')}>{s}</button>)}
          </span> : null}
        </div>
      </header>

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-white p-1 self-start max-w-full" aria-label="Desk tabs">
        {OP_TABS.map(k => <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={'shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-semibold ' + (tab === k ? 'text-white' : 'text-slate-600 hover:text-ink')} style={tab === k ? { background: NAVY } : undefined}>{OP_TAB_LABEL[k]}</button>)}
      </nav>

      {tab === 'today' && (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            {m !== 'All' ? <p className="mb-2 text-[12px] text-slate-600">Showing every market&apos;s list for now. The {m === 'North' ? sub : m} filter on this list comes in the next update.</p> : null}
            <CommandDayList />
          </div>
          {rail}
        </div>)}
      {tab === 'board' && <CommandCenter key={bm} initialMarket={bm === 'All' ? undefined : bm} embedded />}
      {tab === 'team' && (bm === 'All' ? <p className="text-[13px] text-slate-600">Pick Miami or North to see that team.</p> : <MarketTeam market={bm} markets={[bm]} lang="en" />)}
      {tab === 'brief' && <div className="max-w-2xl">{briefBox}<Link href="/briefs" className="mt-2 inline-block text-[12.5px] font-semibold hover:underline" style={{ color: NAVY }}>All briefs</Link></div>}
      {LATER[tab] ? (
        <section className="rounded-2xl border border-line bg-white p-5 max-w-xl">
          <h2 className="text-[15px] font-bold text-ink">{OP_TAB_LABEL[tab]}</h2>
          <p className="mt-1 text-[13px] text-slate-600">This tab is being built into the desk. Until then it opens the page that does the job today.</p>
          <Link href={LATER[tab]!.href} className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>{LATER[tab]!.label} <ArrowRight size={14} /></Link>
        </section>) : null}
    </div>
  )
}
