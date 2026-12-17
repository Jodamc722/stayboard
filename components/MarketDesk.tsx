'use client'
// The market desk (app/market): pick a market, then Today (the command center for that market), Plan (the scheduler)
// and Brief (that market's short morning brief, read-only here; edit and send it on the Briefs page).
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { CommandCenter } from '@/components/CommandCenter'
import { MarketDashboard } from '@/components/MarketDashboard'
import { MARKET_PLAN, marketLabel, type DeskMarket } from '@/lib/market-heads-rules'

type Tab = 'today' | 'plan' | 'brief'
type Tile = { label: string; value: string; tone?: string; note?: string }
type Row = { id: string; title: string; meta?: string; note?: string; href?: string; hidden?: boolean; tone?: string }
type Section = { key: string; title: string; rows?: Row[]; groups?: { name: string; meta?: string; rows: Row[] }[]; empty?: string }
type Plan = { name: string; dayLabel: string; tiles: Tile[]; sections: Section[]; note?: string }
const tone = (t?: string) => t === 'red' ? 'text-rose-700' : t === 'amber' ? 'text-amber-700' : t === 'green' ? 'text-emerald-700' : 'text-ink'

export function MarketDesk({ markets, mine, heads, v2 = false, name = '' }: { markets: DeskMarket[]; mine: boolean; heads: Record<string, string[]>; v2?: boolean; name?: string }) {
  const [preview, setPreview] = useState<boolean | null>(null)
  useEffect(() => { try { setPreview(new URLSearchParams(window.location.search).get('v2') === '1') } catch { setPreview(false) } }, [])
  if (v2 || preview) return <MarketDashboard markets={markets} heads={heads} name={name} />
  return <ClassicDesk markets={markets} mine={mine} heads={heads} />
}

function ClassicDesk({ markets, mine, heads }: { markets: DeskMarket[]; mine: boolean; heads: Record<string, string[]> }) {
  const [market, setMarket] = useState<DeskMarket>(markets[0])
  const [tab, setTab] = useState<Tab>('today')
  const [brief, setBrief] = useState<{ m: DeskMarket; plan?: Plan; error?: string } | null>(null)
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      const m = sp.get('m') as DeskMarket | null, t = sp.get('tab') as Tab | null
      if (m && markets.includes(m)) setMarket(m)
      if (t === 'plan' || t === 'brief') setTab(t)
    } catch { /* defaults */ }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try { const u = new URL(window.location.href); u.searchParams.set('m', market); if (tab === 'today') u.searchParams.delete('tab'); else u.searchParams.set('tab', tab); u.searchParams.delete('market'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ }
    if (tab !== 'brief' || (brief && brief.m === market)) return
    setBrief({ m: market })
    fetch('/api/briefs?plan=' + MARKET_PLAN[market], { cache: 'no-store' }).then(r => r.json())
      .then(j => setBrief(j && j.ok ? { m: market, plan: j.plan } : { m: market, error: (j && j.error) || 'Could not load the brief.' }))
      .catch(() => setBrief({ m: market, error: 'Could not load the brief.' }))
  }, [market, tab]) // eslint-disable-line react-hooks/exhaustive-deps

  const chip = (m: DeskMarket) => (
    <button key={m} onClick={() => setMarket(m)} aria-pressed={market === m} className={'px-3 py-1.5 rounded-full text-[12.5px] font-semibold border ' + (market === m ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-ink border-line hover:bg-neutral-50')}>{marketLabel(m)}</button>
  )
  const tabBtn = (t: Tab, label: string) => (
    <button onClick={() => setTab(t)} aria-pressed={tab === t} className={'px-3 py-1.5 text-[12.5px] font-semibold border-l border-line first:border-l-0 ' + (tab === t ? 'bg-ink text-white' : 'bg-white text-muted hover:text-ink')}>{label}</button>
  )
  const who = (heads[market] || []).join(' · ')
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-[17px] font-bold text-ink mr-2">{mine ? 'My markets' : 'Market desk'}</h1>
        {markets.length > 1 && markets.map(chip)}
        {markets.length === 1 && <span className="text-[15px] font-semibold text-ink">{marketLabel(market)}</span>}
        {who && <span className="text-[12px] text-muted ml-auto">Run by {who}</span>}
      </div>
      <div className="inline-flex self-start rounded-xl border border-line overflow-hidden">{tabBtn('today', 'Today')}{tabBtn('plan', 'Plan')}{tabBtn('brief', 'Brief')}</div>

      {tab === 'today' && <CommandCenter key={market} initialMarket={market} />}

      {tab === 'plan' && (
        <div className="rounded-xl border border-line bg-white p-4 flex flex-col gap-2 max-w-xl">
          <div className="text-[14px] font-semibold text-ink">Plan {marketLabel(market)}</div>
          <p className="text-[12.5px] text-muted">Assign today's cleans, see each cleaner's KPI hours, and push the day to the {market} Slack channel when it's ready.</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/schedule" className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-[12.5px] font-semibold">Open the scheduler</Link>
            <Link href="/schedule?tab=planner" className="px-3 py-1.5 rounded-lg border border-line text-[12.5px] font-semibold text-ink">Weekly planner</Link>
            <Link href="/schedule?tab=inspections" className="px-3 py-1.5 rounded-lg border border-line text-[12.5px] font-semibold text-ink">Inspections</Link>
          </div>
        </div>
      )}

      {tab === 'brief' && (
        <div className="rounded-xl border border-line bg-white p-4 flex flex-col gap-3">
          {!brief || brief.m !== market || (!brief.plan && !brief.error) ? <div className="text-[12.5px] text-muted">Loading the {market} brief…</div>
            : brief.error ? <div className="text-[12.5px] text-rose-700">{brief.error}</div>
            : (() => { const p = brief.plan as Plan; return (
              <>
                <div className="flex items-baseline justify-between gap-2"><div className="text-[14px] font-semibold text-ink">{p.name} · {p.dayLabel}</div><Link href="/briefs" className="text-[12px] font-semibold text-brand-700 hover:underline">Edit or send</Link></div>
                {p.note && <div className="text-[12.5px] bg-app rounded-lg px-3 py-2">{p.note}</div>}
                {p.tiles?.length > 0 && <div className="flex flex-wrap gap-2">{p.tiles.map(t => <div key={t.label} className="rounded-lg border border-line px-3 py-1.5"><div className={'text-[15px] font-bold ' + tone(t.tone)}>{t.value}</div><div className="text-[10.5px] text-muted">{t.label}</div></div>)}</div>}
                {p.sections.map(s => {
                  const rows = (s.rows || []).filter(r => !r.hidden)
                  return (
                    <div key={s.key}>
                      <div className="text-[11px] uppercase tracking-wide text-muted font-semibold mb-1">{s.title}</div>
                      {rows.length === 0 && !(s.groups || []).length && <div className="text-[12px] text-muted">{s.empty || 'Nothing today.'}</div>}
                      {rows.map(r => <div key={r.id} className="text-[12.5px] py-0.5"><span className={'font-medium ' + tone(r.tone)}>{r.href ? <a href={r.href} className="hover:underline">{r.title}</a> : r.title}</span>{r.meta ? <span className="text-muted"> · {r.meta}</span> : null}</div>)}
                      {(s.groups || []).map(g => <div key={g.name} className="mt-1"><div className="text-[12.5px] font-semibold text-ink">{g.name}{g.meta ? <span className="font-normal text-muted"> · {g.meta}</span> : null}</div>{g.rows.filter(r => !r.hidden).map(r => <div key={r.id} className="text-[12px] pl-3 py-0.5">{r.title}{r.meta ? <span className="text-muted"> · {r.meta}</span> : null}</div>)}</div>)}
                    </div>
                  )
                })}
              </>
            ) })()}
        </div>
      )}
    </div>
  )
}
