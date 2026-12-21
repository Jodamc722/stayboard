'use client'
// ONE-PAGE DESK, PIECE 4: the Upkeep and Inventory tabs, read-only (Jon 2026-12-17: no assigning from Upkeep until the
// data is clean; KPI tiles marked draft; Inventory per market, read-only). Rules: lib/one-page-upkeep-rules.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { upkeepMarket, upkeepTiles, upkeepList, countAge, type DeskMarket, type UpkeepProgramLite, type HubCard } from '@/lib/one-page-upkeep-rules'

const NAVY = '#0A175F', SLATE = '#6D7480'
const getJson = (u: string) => fetch(u, { cache: 'no-store' }).then(async r => ({ status: r.status, j: r.ok ? await r.json() : null })).catch(() => ({ status: 0, j: null }))
const todayNY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const where = (m: DeskMarket) => (m === 'All' ? 'all markets' : m === 'North' ? 'Palm Beach' : m)

function Note({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-line bg-white p-4 text-[13px] text-slate-600">{children}</p>
}

export function DeskUpkeep({ market }: { market: DeskMarket }) {
  const [data, setData] = useState<{ programs: UpkeepProgramLite[] } | 'none' | 'err' | null>(null)
  useEffect(() => {
    setData(null)
    getJson('/api/upkeep?market=' + encodeURIComponent(upkeepMarket(market))).then(({ status, j }) => {
      if (status === 401 || status === 403) return setData('none')
      setData(j && j.ok ? { programs: j.programs || [] } : 'err')
    })
  }, [market])
  const tiles = useMemo(() => (data && typeof data === 'object' ? upkeepTiles(data.programs) : []), [data])
  const list = useMemo(() => (data && typeof data === 'object' ? upkeepList(data.programs) : []), [data])

  if (data === null) return <Note>Loading upkeep for {where(market)}…</Note>
  if (data === 'none') return <Note>Your login can't see Upkeep yet.</Note>
  if (data === 'err') return <Note>Upkeep didn't load. <Link href="/upkeep" className="font-semibold underline" style={{ color: NAVY }}>Open Upkeep</Link></Note>
  return (
    <div className="max-w-3xl">
      <div className="grid grid-cols-2 gap-3">
        {tiles.map(t => (
          <div key={t.key} className="rounded-xl border border-line bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold" style={{ color: SLATE }}>{t.label}</span>
              <span className="rounded-full border px-2 py-0.5 text-[11px] font-semibold" style={{ color: SLATE, borderColor: '#D9DCE3' }}>Draft</span>
            </div>
            <div className="mt-1 text-[28px] font-bold leading-tight" style={{ color: NAVY }}>{t.pct === null ? '—' : t.pct + '%'}</div>
            <div className="text-[12.5px]" style={{ color: SLATE }}>
              {t.pct === null ? 'Not tracked here yet' : `${t.late} overdue of ${t.units} units` + (t.late90plus ? ` · ${t.late90plus} over 90 days` : '')}
            </div>
          </div>))}
      </div>
      <p className="mt-2 text-[12px]" style={{ color: SLATE }}>View only. Booking from here comes back once the upkeep data is cleaned up. Numbers are a draft until then.</p>

      <section className="mt-3 overflow-hidden rounded-xl border border-line bg-white">
        <div className="grid grid-cols-[1fr_repeat(4,96px)] gap-2 border-b border-line px-4 py-2 text-[13px] font-semibold" style={{ color: SLATE }}>
          <span>Program</span><span className="text-right">Overdue</span><span className="text-right">Due in 14 days</span><span className="text-right">Booked</span><span className="text-right">No record</span>
        </div>
        {list.length === 0 ? <p className="px-4 py-3 text-[13px] text-slate-600">No programs are on for {where(market)}.</p> : list.map(p => (
          <div key={p.key} className="grid grid-cols-[1fr_repeat(4,96px)] items-center gap-2 border-b border-line px-4 py-2 text-[13px] last:border-0">
            <span className="truncate font-semibold text-ink">{p.label}</span>
            <span className="text-right font-bold" style={{ color: p.late ? NAVY : SLATE }}>{p.late}</span>
            <span className="text-right" style={{ color: SLATE }}>{p.soon}</span>
            <span className="text-right" style={{ color: SLATE }}>{p.booked}</span>
            <span className={'text-right' + (p.none ? ' font-bold' : '')} style={{ color: p.none ? NAVY : SLATE }}>{p.none}</span>
          </div>))}
      </section>
      <Link href="/upkeep" className="mt-2 inline-flex items-center gap-1 text-[12.5px] font-semibold hover:underline" style={{ color: NAVY }}>Full Upkeep page <ArrowRight size={13} /></Link>
    </div>
  )
}

export function DeskInventory({ market }: { market: DeskMarket }) {
  const [hubs, setHubs] = useState<HubCard[] | 'err' | null>(null)
  useEffect(() => {
    setHubs(null)
    getJson('/api/one-page/inventory?market=' + encodeURIComponent(market)).then(({ j }) => setHubs(j && j.ok ? j.hubs || [] : 'err'))
  }, [market])
  const today = todayNY()
  if (hubs === null) return <Note>Loading supply rooms for {where(market)}…</Note>
  if (hubs === 'err') return <Note>Inventory didn't load.</Note>
  if (!hubs.length) return <Note>No supply room is set up for {where(market)} yet.</Note>
  return (
    <div className="max-w-3xl">
      <div className="grid gap-3 sm:grid-cols-2">
        {hubs.map(h => {
          const age = countAge(h.lastCount, today)
          return (
            <section key={h.id} className="rounded-xl border border-line bg-white p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[15px] font-bold text-ink">{h.name}</h3>
                <span className="text-[12px]" style={{ color: SLATE }}>{age.label}{age.days !== null && age.days > 0 ? ` · ${age.days}d ago` : ''}</span>
              </div>
              <div className="mt-1 text-[12.5px]" style={{ color: SLATE }}>{h.counted} of {h.items} items counted</div>
              {h.low.length ? (
                <div className="mt-3">
                  <div className="text-[13px] font-semibold" style={{ color: SLATE }}>At or under the low mark</div>
                  <ul className="mt-1 space-y-0.5 text-[13px]">
                    {h.low.slice(0, 8).map(l => <li key={l.name} className="flex justify-between gap-2"><span className="truncate text-ink">{l.name}</span><span className="shrink-0 font-semibold" style={{ color: NAVY }}>{l.expected} <span className="font-normal" style={{ color: SLATE }}>/ low {l.lowAt}</span></span></li>)}
                  </ul>
                  {h.low.length > 8 ? <div className="mt-1 text-[12px]" style={{ color: SLATE }}>+{h.low.length - 8} more</div> : null}
                </div>) : <p className="mt-3 text-[13px] text-slate-600">{h.counted ? 'Nothing at its low mark.' : 'No count yet, so no low marks to check.'}</p>}
              {h.uncountedFast.length ? <p className="mt-2 text-[12px]" style={{ color: SLATE }}>Count first: {h.uncountedFast.slice(0, 4).join(', ')}{h.uncountedFast.length > 4 ? ` +${h.uncountedFast.length - 4}` : ''}</p> : null}
            </section>)
        })}
      </div>
      <p className="mt-2 text-[12px]" style={{ color: SLATE }}>View only. Expected on hand = last count minus what cleans used since. Counts and low marks are set on the Inventory page.</p>
    </div>
  )
}
