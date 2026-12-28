'use client'
// OPS ONLY (Jon 12-18): a market desk shows field tabs only (RETHINK 12-18 20:42Z: Dashboard, Today, Schedule,
// Inspections, Inventory, Team, More = Upkeep, New properties, Open/close; Day board folded into Today); guest messages, claims and Eve stay on the classic
// Today list under All markets.
// THE ONE-PAGE OPS DESK, SKELETON (Jon, 2026-12-17: "market desk replaces ops board, keep all tabs" and "get the
// interface skeleton built"). Behind market_dash_v2 (or /plan?v2=1). One market switch (All | Miami | North, North =
// Broward + Palm Beach), the tabs, and on Today the classic list with a right rail. Board is the market's dispatch
// board. Tabs not built yet say so and link to the page that does the job today. Rules: lib/one-page-rules.
import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { CommandDayList } from '@/components/CommandDayList'
import { ScheduleMultiCal } from '@/components/ScheduleMultiCal'
import { OnePageByProperty } from '@/components/OnePageByProperty'
import { OnePageScheduleList } from '@/components/OnePageScheduleList'
import { OnePageSchedule } from '@/components/OnePageSchedule'
import { SECTIONS, sectionTypes, type Section } from '@/lib/one-page-byprop-rules'
import { ScheduleBoard } from '@/components/ScheduleBoard'
import { DeskPushBar } from '@/components/DeskPushBar'
import { OnePageDash } from '@/components/OnePageDash'
import { LaborPerClean } from '@/components/LaborPerClean'
import { MarketTeam } from '@/components/MarketTeam'
import { DeskUpkeep, DeskInventory } from '@/components/OnePageUpkeep'
import { DeskInspections, DeskNewProps } from '@/components/OnePageTabs'
import { DeskGm } from '@/components/OnePageGm'
import { OnePageToday } from '@/components/OnePageToday'
import { OP_MARKETS, OP_SUBS, OP_TAB_LABEL, OP_MORE, tabsFor, deskTab, boardMarket, boardMarkets, boardLabel, briefPlans, opMarketLabel, opSubLabel, opTitle, readOpQuery, type RailStay, type OpMarket, type OpSub, type OpTab } from '@/lib/one-page-rules'

const NAVY = '#0A175F', SAND = '#F3EADB'
const getJson = (u: string) => fetch(u, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)

/** Where each tab's work is done today, until its panel is built here. */
const LATER: Partial<Record<OpTab, { href: string; label: string }>> = {
  openclose: { href: '/checklist', label: 'Open the checklist' },
}

export function OnePageDesk({ defaultMarket = 'All', defaultTab = 'dashboard' }: { defaultMarket?: OpMarket; defaultTab?: OpTab }) {
  const [m, setM] = useState<OpMarket>(defaultMarket)
  const [sub, setSub] = useState<OpSub>('Both')
  const [tab, setTab] = useState<OpTab>(defaultTab)
  const [more, setMore] = useState(false)
  const [section, setSection] = useState<Section>('departures')
  const [schedView, setSchedView] = useState<'day' | 'week' | 'list' | 'property' | 'calendar'>('list')
  // On All → Today: the classic list, or the GM split (Miami | Broward side by side). Jon 12-17 20:24Z.
  const [view, setView] = useState<'list' | 'markets'>('list')
  const [brief, setBrief] = useState<{ key: string; lines: string[] } | null | false>(null)

  useEffect(() => {
    try { const sp = new URLSearchParams(window.location.search); const q = readOpQuery({ m: sp.get('m'), sub: sp.get('sub'), tab: sp.get('tab') }, defaultMarket); setM(q.m); setSub(q.sub); setTab(sp.get('tab') ? q.tab : defaultTab); if (sp.get('view') === 'markets') setView('markets') } catch { /* defaults */ }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      const u = new URL(window.location.href)
      u.searchParams.set('m', m); if (m === 'North') u.searchParams.set('sub', sub); else u.searchParams.delete('sub')
      if (tab === defaultTab) u.searchParams.delete('tab'); else u.searchParams.set('tab', tab)
      if (m === 'All' && tab === 'today' && view === 'markets') u.searchParams.set('view', 'markets'); else u.searchParams.delete('view')
      window.history.replaceState(null, '', u.toString())
    } catch { /* fine */ }
  }, [m, sub, tab, view])
  const plans = briefPlans(m, sub), plan = plans.join('+') || null, bm = boardMarket(m, sub), bms = boardMarkets(bm)
  useEffect(() => {
    if (!plan) { setBrief(null); return }
    setBrief(null)
    // Broward + Palm Beach: both briefs, a few lines each, under their area name.
    Promise.all(plans.map(p => getJson('/api/briefs?plan=' + p))).then(js => {
      if (js.every(j => !j || !j.ok)) { setBrief(false); return }
      const lines: string[] = [], per = plans.length > 1 ? 3 : 5
      js.forEach((j, i) => {
        if (!j || !j.ok) return
        const p = j.plan || {}, mine: string[] = []
        for (const x of (p.tiles || []).slice(0, 3)) mine.push(`${x.value} ${x.label}`)
        for (const s of (p.sections || [])) for (const r of (s.rows || []).filter((r: any) => !r.hidden).slice(0, 1)) if (mine.length < 5) mine.push(r.title + (r.meta ? ' · ' + r.meta : ''))
        lines.push(...mine.slice(0, per).map(l => plans.length > 1 ? `${plans[i] === 'north' ? 'Palm Beach' : 'Broward'}: ${l}` : l))
      })
      setBrief({ key: plan, lines })
    })
  }, [plan]) // eslint-disable-line react-hooks/exhaustive-deps
  /** NorthAll: the single-market panels stack Broward, then Palm Beach, each under its name. */
  const each = (f: (x: 'All' | 'Miami' | 'Broward' | 'North') => ReactNode) => bms.length === 1 ? f(bms[0]) : (
    <div className="flex flex-col gap-6">{bms.map(x => <section key={x} className="flex flex-col gap-2"><h2 className="text-[15px] font-bold text-ink">{boardLabel(x)}</h2>{f(x)}</section>)}</div>)

  const [stays, setStays] = useState<{ key: string; rows: RailStay[] } | null | false>(null)
  useEffect(() => {
    setStays(null)
    getJson('/api/one-page/stays?market=' + bm).then(j => setStays(j && j.ok ? { key: bm, rows: j.stays || [] } : false))
  }, [bm])
  const todayYmd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

  const pill = (on: boolean) => 'h-8 rounded-full px-3 text-[12.5px] font-semibold border ' + (on ? 'border-transparent text-[#0A175F]' : 'border-white/30 text-white/85 hover:text-white')
  const briefBox = (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h3 className="text-[14px] font-bold text-ink">This morning&apos;s brief</h3>
      {!plan ? <p className="mt-1 text-[12.5px] text-slate-600">Pick Miami or Broward to see its brief.</p>
        : brief === false ? <p className="mt-1 text-[12.5px] text-slate-600">Not connected yet</p>
        : !brief || brief.key !== plan ? <p className="mt-1 text-[12.5px] text-slate-400">Loading…</p>
        : <ul className="mt-1 flex flex-col gap-1">{brief.lines.map((l, i) => <li key={i} className="text-[12.5px] text-slate-700 truncate">{l}</li>)}</ul>}
      {plan ? <Link href="/briefs" className="mt-2 inline-block text-[12px] font-semibold hover:underline" style={{ color: NAVY }}>Full brief</Link> : null}
    </section>)
  const staysBox = (
    <>
      {/* Solid navy once real stays fill it (Mia); quiet white when there are none or it can't be read. */}
      {stays && stays.key === bm && stays.rows.length ? (
        <section className="rounded-2xl p-4 text-white" style={{ background: NAVY }}>
          <h3 className="text-[14px] font-bold">VIP, big and owner stays</h3>
          <ul className="mt-2 flex flex-col gap-1.5">
            {stays.rows.slice(0, 8).map(r => (
              <li key={r.id} className="flex items-start gap-2 text-[12.5px]">
                <span className="mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: SAND, color: NAVY }}>{r.kind}</span>
                {/* the unit never cuts off (Mia): when and status sit on their own line under it */}
                <span className="min-w-0 flex-1">
                  <span className="block break-words">{r.unit} · {r.guest}</span>
                  <span className="block text-[11.5px] text-white/70">{r.checkIn === todayYmd ? 'Today' : 'Tomorrow'}{r.inspected ? ' · inspected' : ''}</span>
                </span>
              </li>))}
          </ul>
          {stays.rows.length > 8 ? <p className="mt-1.5 text-[11.5px] text-white/70">+{stays.rows.length - 8} more</p> : null}
        </section>
      ) : (
        <section className="rounded-2xl border border-line bg-white p-4">
          <h3 className="text-[14px] font-bold text-ink">VIP, big and owner stays</h3>
          <p className="mt-1 text-[12.5px] text-slate-600">{stays === false ? 'Could not read the stays.' : !stays || stays.key !== bm ? 'Loading…' : 'None arriving today or tomorrow.'}</p>
        </section>)}
    </>)
  const rail = <aside className="flex flex-col gap-3 w-full lg:w-[300px] shrink-0">{staysBox}{briefBox}</aside>

  return (
    <div className="flex flex-col gap-4">
      <header className="rounded-2xl px-5 py-4 text-white flex flex-wrap items-center gap-4" style={{ background: NAVY }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/stay-logo-white.svg" alt="Stay" className="h-7 w-auto" />
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.2em] text-white/70">Ops desk · preview</div>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Julius+Sans+One&display=swap" />
          <h1 className="text-[22px] leading-tight" style={{ fontFamily: '"Julius Sans One", var(--font-ui), sans-serif' }}>{opTitle(m, sub)}</h1>
          {m === 'North' ? <div className="mt-1.5 inline-flex gap-1" role="group" aria-label="Broward area">
            {OP_SUBS.map(s2 => <button key={s2} onClick={() => setSub(s2)} aria-pressed={sub === s2} className={'h-6 rounded-full px-2.5 text-[11.5px] font-semibold border ' + (sub === s2 ? 'border-transparent text-[#0A175F]' : 'border-white/30 text-white/85 hover:text-white')} style={sub === s2 ? { background: SAND } : undefined}>{opSubLabel(s2)}</button>)}
          </div> : null}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2" role="group" aria-label="Market">
          {OP_MARKETS.map(x => <button key={x} onClick={() => setM(x)} aria-pressed={m === x} className={pill(m === x)} style={m === x ? { background: SAND } : undefined}>{opMarketLabel(x)}</button>)}
        </div>
      </header>

      {/* THE MOST IMPORTANT KPI, FIRST (Jon 2026-12-28): labor cost per clean for the KPI week, for the market picked above. */}
      <LaborPerClean focus={m === 'All' ? null : m === 'Miami' ? ['miami'] : sub === 'Broward' ? ['broward'] : sub === 'Both' ? ['broward', 'westpalm', 'boynton', 'north'] : ['westpalm', 'boynton', 'north']} />

      {/* RETHINK (Jon 12-18 20:42Z): Dashboard, Today, Schedule first; the less used tabs sit under More. */}
      <div className="relative self-start max-w-full flex items-center gap-1">
      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-white p-1 max-w-full" aria-label="Desk tabs">
        {tabsFor(m).filter(k => !OP_MORE.includes(k)).map(k => <button key={k} onClick={() => { setTab(k); setMore(false) }} aria-pressed={tab === k} className={'shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-semibold ' + (tab === k ? 'text-white' : 'text-slate-600 hover:text-ink')} style={tab === k ? { background: NAVY } : undefined}>{OP_TAB_LABEL[k]}</button>)}
        <button onClick={() => setMore(v => !v)} aria-expanded={more} aria-pressed={OP_MORE.includes(tab)} className={'shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-semibold ' + (OP_MORE.includes(tab) ? 'text-white' : 'text-slate-600 hover:text-ink')} style={OP_MORE.includes(tab) ? { background: NAVY } : undefined}>{OP_MORE.includes(tab) ? OP_TAB_LABEL[tab] : 'More'} ▾</button>
      </nav>
      {more ? <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-48 rounded-xl border border-line bg-white p-1 shadow-lg">
        {OP_MORE.map(k => <button key={k} role="menuitem" onClick={() => { setTab(k); setMore(false) }} className={'block w-full rounded-lg px-3 py-2 text-left text-[13px] font-semibold ' + (tab === k ? 'text-white' : 'text-slate-700 hover:bg-[#FBF7F4]')} style={tab === k ? { background: NAVY } : undefined}>{OP_TAB_LABEL[k]}</button>)}
      </div> : null}
      </div>

      {tab === 'today' && bm !== 'All' && (bms.length === 1 ? <OnePageToday key={bm} market={bm} briefCard={<>{staysBox}{briefBox}</>} />
        : <div className="flex flex-col gap-4 lg:flex-row lg:items-start"><div className="min-w-0 flex-1">{each(x => <OnePageToday key={x} market={x} />)}</div>{rail}</div>)}
      {tab === 'today' && bm === 'All' && (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            {bm === 'All' ? (
              <div className="mb-3 inline-flex rounded-lg border border-line bg-white p-0.5 text-[12.5px] font-semibold" role="group" aria-label="View">
                {(['list', 'markets'] as const).map(v => <button key={v} onClick={() => setView(v)} aria-pressed={view === v} className={'rounded-md px-3 py-1 ' + (view === v ? 'text-white' : 'text-slate-600')} style={view === v ? { background: NAVY } : undefined}>{v === 'list' ? 'List' : 'Markets side by side'}</button>)}
              </div>) : null}
            {bm === 'All' && view === 'markets' ? <DeskGm onOpen={x => { setM(x); setSub('Both') }} /> : <CommandDayList market={bm} />}
          </div>
          {bm === 'All' && view === 'markets' ? null : rail}
        </div>)}
      {tab === 'dashboard' && <OnePageDash key={bm} market={bm} onTab={t => setTab(deskTab(m, t))} />}
      {/* Schedule: the list (assign) or the market's multi-calendar. The full Scheduler engine comes next (RETHINK piece 3). */}
      {/* RETHINK (Jon 12-18 20:47Z): one Scheduler, several views. Day = the real Scheduler (same picker, notes, tags,
          Staged → Push); Week = drag to a person and a day; List = assign from a list; Calendar = the market's stays.
          Every view stages; one Push sends it all (DeskPushBar). */}
      {tab === 'schedule' && <div className="flex flex-col gap-2">
        <div className="inline-flex max-w-full self-start overflow-x-auto whitespace-nowrap rounded-lg border border-line bg-white p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Schedule view">
          {(['day', 'week', 'list', 'property', 'calendar'] as const).map(v => <button key={v} onClick={() => setSchedView(v)} aria-pressed={schedView === v} className={'shrink-0 rounded-md px-3 py-1 ' + (schedView === v ? 'text-white' : 'text-slate-600')} style={schedView === v ? { background: NAVY } : undefined}>{v === 'day' ? 'Day' : v === 'week' ? 'Week' : v === 'list' ? 'By cleaner' : v === 'property' ? 'By property' : 'Calendar'}</button>)}
        </div>
        {/* SECTIONS (Jon 12-21): one pick for Week, By cleaner and By property. Day is the real Scheduler with its own filters. */}
        {schedView === 'week' || schedView === 'list' || schedView === 'property' ? <div className="flex max-w-full items-center gap-1 overflow-x-auto whitespace-nowrap" role="group" aria-label="Section">
          {SECTIONS.map(x => <button key={x.key} onClick={() => setSection(x.key)} aria-pressed={section === x.key} className={'h-7 shrink-0 rounded-full border px-2.5 text-[12px] font-semibold ' + (section === x.key ? 'text-white' : 'bg-white text-slate-600')} style={section === x.key ? { background: NAVY, borderColor: NAVY } : undefined}>{x.label}</button>)}
        </div> : null}
        {schedView !== 'list' && schedView !== 'property' ? <DeskPushBar key={bm + schedView} market={bm} onPushed={() => { /* the view reloads on its own Sync */ }} /> : null}
        {schedView === 'day' && each(x => <ScheduleBoard key={x} lockMarket={x === 'All' ? undefined : x} />)}
        {schedView === 'week' && each(x => <OnePageSchedule key={x} market={x} types={sectionTypes(section)} />)}
        {schedView === 'list' && each(x => <OnePageScheduleList key={x} market={x} types={sectionTypes(section)} />)}
        {schedView === 'property' && each(x => <OnePageByProperty key={x} market={x} types={sectionTypes(section)} />)}
        {schedView === 'calendar' && each(x => <ScheduleMultiCal key={x} lockMarket={x === 'All' ? undefined : x} />)}
      </div>}
      {tab === 'team' && (bm === 'All' ? <p className="text-[13px] text-slate-600">Pick Miami or Broward to see that team.</p> : each(x => <MarketTeam key={x} market={x} markets={[x]} lang="en" />))}
      {tab === 'upkeep' && each(x => <DeskUpkeep key={x} market={x} />)}
      {tab === 'inventory' && each(x => <DeskInventory key={x} market={x} />)}
      {tab === 'inspections' && each(x => <DeskInspections key={x} market={x} />)}
      {tab === 'newprops' && <DeskNewProps key={bm} market={bm} />}
      {LATER[tab] ? (
        <section className="rounded-2xl border border-line bg-white p-5 max-w-xl">
          <h2 className="text-[15px] font-bold text-ink">{OP_TAB_LABEL[tab]}</h2>
          <p className="mt-1 text-[13px] text-slate-600">This tab is being built into the desk. Until then it opens the page that does the job today.</p>
          <Link href={LATER[tab]!.href} className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>{LATER[tab]!.label} <ArrowRight size={14} /></Link>
        </section>) : null}
    </div>
  )
}
