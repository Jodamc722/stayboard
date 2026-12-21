'use client'
// BULLETIN v3 ON TODAY (Jon, 2026-12-21 7:15 AM ET: "clean up the bulletin… doesn't operate or look good. It should
// show KPIs, some highlights, etc., and alerts"; mockup approved 7:21 AM ET). Spec: bulletin-revamp-spec.md "v3".
// A white section, top to bottom: header (BULLETIN, updated time, This week / Last 30 days, ··· menu, Post), "Needs
// someone now" (alerts hide at 0; red outline only for guests waiting and calls not returned), six "This week vs last
// week" tiles, then one highlight and one watch line. Data: /api/command/bulletin/v3 (+ the day's /today for the
// highlight). Cleans, inspections and hours belong to the Ops desk, so they are not here.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useCachedFetch } from '@/lib/swr'
import { useHealth } from './health-bus'
import Link from 'next/link'
import { changeLine, type Alert, type V3Kpi, type Watch } from '@/lib/bulletin-v3-rules'
import type { TodayRes } from './BulletinSections'
import type { Post } from '@/lib/bulletin'

const NAVY = '#0A175F', SAND = '#F3EADB', SLATE = '#6D7480', RED = '#B42318'
type V3Res = { ok: boolean; asOf: string; preset: '7d' | '30d'; alerts: Alert[]; unread: string[]; kpis: V3Kpi[]; five: number | null; watch: Watch[]; error?: string }

export function BulletinV3(p: {
  today: TodayRes | null; posts: Post[]; canPost: boolean; posting: boolean; onPost: () => void
  onSaver: () => void; onLive: () => void; autoStart: boolean; onAutoStart: (on: boolean) => void
}) {
  const [preset, setPreset] = useState<'7d' | '30d'>('7d')
  const q = useCachedFetch<V3Res>('/api/command/bulletin/v3?range=' + preset, { ttl: 120_000 })
  const v = q.data?.ok ? q.data : null
  const health = useHealth()
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const off = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc) }
  }, [menu])
  const priorWord = preset === '30d' ? 'prior 30 days' : 'last week'
  const updated = v ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(v.asOf)) : null
  const label = (s: string) => <h3 className="text-[14px] font-semibold" style={{ color: SLATE }}>{s}</h3>

  // ── highlight: staff named in a 5★ review, then Employee of the month, then a 5★ quote
  const t = p.today
  const named = t?.named?.[0]
  const eotm = p.posts.find(x => x.kind === 'eotm')
  const love = t?.love?.[0]
  const photo = named ? t?.photos?.[named.who.trim().toLowerCase()] : undefined
  const fiveTail = v?.five ? ` · plus ${v.five} five-star ${v.five === 1 ? 'review' : 'reviews'} ${preset === '30d' ? 'in the last 30 days' : 'this week'}` : ''
  let highlight: ReactNode = null
  if (named) highlight = (
    <div className="flex items-start gap-3">
      {photo
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photo} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
        : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[14px] font-bold" style={{ background: SAND, color: NAVY }}>{initials(named.who)}</span>}
      <div className="min-w-0">
        <p className="text-[18px] font-semibold leading-snug" style={{ color: NAVY }}>{named.who} got a shout-out in a 5★ review</p>
        <p className="mt-1 text-[14px] leading-snug text-ink/80 line-clamp-3">“{named.quote}”</p>
        <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>{named.guest || 'A guest'}, {named.unit}{fiveTail}</p>
      </div>
    </div>)
  else if (eotm) highlight = (
    <div>
      <p className="text-[18px] font-semibold leading-snug" style={{ color: NAVY }}>Employee of the month: {eotm.title}</p>
      {eotm.body ? <p className="mt-1 text-[14px] text-ink/80 line-clamp-2">{eotm.body}</p> : null}
      {fiveTail ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>{fiveTail.replace(/^ · plus /, 'Plus ')}</p> : null}
    </div>)
  else if (love) highlight = (
    <div>
      <p className="text-[18px] font-semibold leading-snug line-clamp-3" style={{ color: NAVY }}>“{love.quote}”</p>
      <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>{love.guest}, {love.unit}{fiveTail}</p>
    </div>)

  const ctl = 'h-8 rounded-full px-3 text-[12.5px] font-semibold'
  return (
    <section className="w-full rounded-2xl bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(10,23,95,0.08),0_6px_20px_rgba(10,23,95,0.06)]" aria-label="Bulletin">
      {/* header */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-[22px] leading-none" style={{ fontFamily: 'var(--font-display)', color: NAVY, letterSpacing: '0.04em' }}>BULLETIN</h2>
        <span className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: SLATE }}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: NAVY }} aria-hidden />
          {updated ? 'updated ' + updated : q.error ? 'could not update' : 'loading'}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <div className="inline-flex rounded-full p-0.5" style={{ background: SAND }} role="group" aria-label="Range">
            {(['7d', '30d'] as const).map(k => <button key={k} onClick={() => setPreset(k)} aria-pressed={preset === k} className={'h-7 rounded-full px-3 text-[12px] font-semibold ' + (preset === k ? 'bg-white shadow-sm' : '')} style={{ color: preset === k ? NAVY : SLATE }}>{k === '7d' ? 'This week' : 'Last 30 days'}</button>)}
          </div>
          <div className="relative" ref={menuRef}>
            <button onClick={() => setMenu(m => !m)} aria-expanded={menu} aria-haspopup="menu" aria-label="More" className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[#F7F2EA]" style={{ color: SLATE }}><MoreHorizontal size={18} /></button>
            {menu ? (
              <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-56 rounded-xl bg-white p-1 shadow-lg ring-1 ring-black/5">
                <button role="menuitem" onClick={() => { setMenu(false); p.onSaver() }} className="block w-full rounded-lg px-3 py-2 text-left text-[13px] font-semibold hover:bg-[#F7F2EA]" style={{ color: NAVY }}>Screensaver mode</button>
                {p.canPost ? <button role="menuitem" onClick={() => { setMenu(false); p.onLive() }} className="block w-full rounded-lg px-3 py-2 text-left text-[13px] font-semibold hover:bg-[#F7F2EA]" style={{ color: NAVY }}>Live (second screen)</button> : null}
                <label className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-semibold hover:bg-[#F7F2EA]" style={{ color: NAVY }}>
                  <input type="checkbox" checked={p.autoStart} onChange={e => p.onAutoStart(e.target.checked)} style={{ accentColor: NAVY }} />
                  Auto-start when idle
                </label>
              </div>) : null}
          </div>
          {p.canPost ? <button onClick={p.onPost} aria-expanded={p.posting} className={ctl + ' text-white'} style={{ background: NAVY }}>Post</button> : null}
        </div>
      </div>

      {/* needs someone now */}
      <div className="mt-4">
        {label('Needs someone now')}
        {!v ? <p className="mt-2 text-[13px]" style={{ color: SLATE }}>{q.error ? 'Could not read the alerts.' : 'Loading…'}</p>
          : !v.alerts.length ? <p className="mt-2 text-[14px] font-semibold" style={{ color: NAVY }}>{v.unread.length ? 'Some alerts could not be read right now.' : 'Nothing waiting on anyone right now'}</p>
          : (
            <div className="mt-2 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {v.alerts.map(a => (
                <button key={a.key} onClick={() => { health.open?.(a.tile); if (health.open) setTimeout(() => document.getElementById('day-kpis')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }}
                  className="rounded-xl bg-white px-3.5 py-3 text-left hover:bg-[#FBF7F4]" style={{ boxShadow: `inset 0 0 0 1.5px ${a.urgent ? RED : SAND}` }}>
                  <div className="text-[40px] font-bold leading-none tabular-nums" style={{ color: a.urgent ? RED : NAVY }}>{a.n}</div>
                  <div className="mt-1.5 text-[13px] font-semibold leading-snug" style={{ color: NAVY }}>{a.label}</div>
                  <div className="text-[12px]" style={{ color: SLATE }}>{a.sub}</div>
                </button>))}
            </div>)}
        {v && v.alerts.length && v.unread.length ? <p className="mt-1.5 text-[12px]" style={{ color: SLATE }}>Some alerts could not be read right now.</p> : null}
      </div>

      {/* this week vs last week */}
      <div className="mt-5">
        {label(preset === '30d' ? 'Last 30 days vs the 30 before' : 'This week vs last week')}
        <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
          {(v?.kpis || []).map(k => {
            const ch = changeLine(k, priorWord)
            return (
              <div key={k.key} className="rounded-xl px-3.5 py-3" style={{ background: '#FBF7F4' }}>
                <div className="text-[28px] font-bold leading-none tabular-nums" style={{ color: NAVY }}>{fmtKpi(k)}</div>
                <div className="mt-1.5 text-[12.5px] font-semibold leading-snug" style={{ color: NAVY }}>{k.label}</div>
                {k.sub ? <div className="text-[12px]" style={{ color: SLATE }}>{k.sub}</div> : null}
                <div className={'mt-0.5 text-[12px] ' + (ch.bad ? 'font-bold' : '')} style={{ color: ch.bad ? NAVY : SLATE }}>{ch.text}</div>
              </div>)
          })}
          {!v ? <p className="col-span-full text-[13px]" style={{ color: SLATE }}>{q.error ? 'Could not read the numbers.' : 'Loading…'}</p> : null}
        </div>
      </div>

      {/* highlight + watch */}
      {highlight || (v?.watch.length) ? (
        <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
          {highlight ? <div>{label('Highlight')}<div className="mt-2">{highlight}</div></div> : <div />}
          {v?.watch.length ? (
            <div>{label('Watch')}
              <ul className="mt-2 flex flex-col gap-1.5">{v.watch.map(w => <li key={w.text}><Link href={w.href} className="text-[13.5px] leading-snug hover:underline" style={{ color: NAVY }}>{w.text} →</Link></li>)}</ul>
            </div>) : null}
        </div>) : null}
    </section>)
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]?.toUpperCase()).join('')
function fmtKpi(k: V3Kpi): string {
  if (k.unit === 'ratio') return k.pair ? `${k.pair[0]} / ${k.pair[1]}` : '—'
  if (k.value == null) return '—'
  return k.unit === 'stars' ? k.value.toFixed(2) + '★' : k.unit === 'pct' ? k.value + '%' : k.unit === 'days' ? k.value.toFixed(1) : String(k.value)
}
