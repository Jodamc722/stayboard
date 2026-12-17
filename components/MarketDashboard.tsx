'use client'
// THE MARKET DASHBOARD (market dashboards PR 2; rules: lib/market-dash-rules; mockup artboard 1). One page per market
// head: the day's open/close progress in the header, tabs (Today · Schedule · Deep cleans · Maintenance · Inspections
// · Team · Brief), and on Today the dispatch board for that market, three cards (deep cleans due, preventive
// maintenance, today's inspections) and a right rail (their agent, this morning's brief, the opening checklist).
// Every number comes from an existing API; one that does not answer shows "Not connected yet", never a guess.
// Shown instead of the classic market desk when market_dash_v2 is on (or ?v2=1).
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { CalendarDays, ClipboardCheck, Sparkles, Wrench, ArrowRight, MessageCircle } from 'lucide-react'
import { CommandCenter } from '@/components/CommandCenter'
import { MARKET_PLAN, marketLabel, type DeskMarket } from '@/lib/market-heads-rules'
import { ocLine, ocItems, upkeepCards, inspectionsToday, greeting, marketPill, dashT, DASH_TABS, DASH_TAB_LABEL, type DashTab, type OcLite, type UpCard, type InspLite } from '@/lib/market-dash-rules'

const NAVY = '#0A175F'
const etHour = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date())) % 24
const etMin = () => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()); return (Number(p.find(x => x.type === 'hour')?.value) % 24) * 60 + Number(p.find(x => x.type === 'minute')?.value) }
const getJson = (u: string) => fetch(u, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)

export function MarketDashboard({ markets, heads, name }: { markets: DeskMarket[]; heads: Record<string, string[]>; name: string }) {
  const [market, setMarket] = useState<DeskMarket>(markets[0])
  const [tab, setTab] = useState<DashTab>('today')
  const [lang, setLang] = useState<'en' | 'es'>('en')
  const t = dashT(lang), es = lang === 'es'
  const [oc, setOc] = useState<{ open: OcLite | null; close: OcLite | null } | null>(null)
  const [up, setUp] = useState<{ m: string; deep: UpCard[]; pm: UpCard[] } | null | false>(null)
  const [insp, setInsp] = useState<{ m: string; rows: InspLite[] } | null | false>(null)
  const [brief, setBrief] = useState<{ m: string; lines: string[] } | null | false>(null)

  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      const m = sp.get('m') as DeskMarket | null, tb = sp.get('tab') as DashTab | null
      if (m && markets.includes(m)) setMarket(m)
      if (tb && (DASH_TABS as readonly string[]).includes(tb)) setTab(tb)
      const l = sp.get('lang') || window.localStorage?.getItem('cc-lang')
      if (l === 'es' || l === 'en') setLang(l)
    } catch { /* defaults */ }
    Promise.all([getJson('/api/open-close?mode=open'), getJson('/api/open-close?mode=close')]).then(([o, c]) => setOc({ open: o && o.ok !== false ? o : null, close: c && c.ok !== false ? c : null }))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try { const u = new URL(window.location.href); u.searchParams.set('m', market); if (tab === 'today') u.searchParams.delete('tab'); else u.searchParams.set('tab', tab); window.history.replaceState(null, '', u.toString()); window.localStorage?.setItem('cc-lang', lang) } catch { /* fine */ }
  }, [market, tab, lang])
  useEffect(() => {
    setUp(null); setInsp(null); setBrief(null)
    getJson('/api/upkeep?market=' + encodeURIComponent(market)).then(j => setUp(j && j.ok ? { m: market, ...upkeepCards(j.programs || []) } : false))
    getJson('/api/command-center').then(j => setInsp(j && j.ok ? { m: market, rows: inspectionsToday(j.tasks || [], market) } : false))
    getJson('/api/briefs?plan=' + MARKET_PLAN[market]).then(j => {
      if (!j || !j.ok) { setBrief(false); return }
      const p = j.plan || {}, lines: string[] = []
      for (const x of (p.tiles || []).slice(0, 4)) lines.push(`${x.value} ${x.label}`)
      for (const s of (p.sections || [])) for (const r of (s.rows || []).filter((r: any) => !r.hidden).slice(0, 2)) if (lines.length < 7) lines.push(r.title + (r.meta ? ' · ' + r.meta : ''))
      setBrief({ m: market, lines })
    })
  }, [market])

  const line = useMemo(() => ocLine(oc?.open ?? null, oc?.close ?? null, etMin(), lang), [oc, lang])
  const items = useMemo(() => ocItems(oc?.open ?? null, oc?.close ?? null, etMin(), lang), [oc, lang])
  const who = (heads[market] || []).join(' · ')
  const today = new Date().toLocaleDateString(es ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' })

  const card = (icon: React.ReactNode, title: string, href: string, body: React.ReactNode) => (
    <section className="rounded-2xl border border-line bg-white p-4 flex flex-col gap-2 min-w-[260px] flex-1">
      <header className="flex items-center gap-2"><span className="grid h-7 w-7 place-items-center rounded-lg text-white" style={{ background: NAVY }}>{icon}</span><h3 className="text-[14px] font-bold text-ink">{title}</h3>
        <Link href={href} className="ml-auto text-slate-400 hover:text-ink" aria-label={title}><ArrowRight size={15} /></Link></header>
      {body}
    </section>)
  const upRows = (rows: UpCard[] | undefined) => !rows ? <div className="text-[12.5px] text-slate-400">…</div>
    : !rows.length ? <div className="text-[12.5px] text-slate-500">{t('All current')}</div>
    : rows.slice(0, 4).map(r => (
      <div key={r.key} className="flex items-baseline gap-2 border-t border-line/60 pt-1.5 first:border-t-0 first:pt-0">
        <span className={'truncate text-[13px] ' + (r.late ? 'font-bold' : 'font-medium') + ' text-ink'}>{r.label}</span>
        <span className="ml-auto shrink-0 text-[12px]">
          {r.late ? <b style={{ color: NAVY }}>{r.late} {t('late')}</b> : null}{r.late && r.soon ? ' · ' : ''}{r.soon ? <span className="text-slate-600">{r.soon} {t('due soon')}</span> : null}
          {!r.late && !r.soon ? <span className="text-[#1F6B45]">{r.booked ? `${r.booked} ${t('booked')}` : t('All current')}</span> : null}
        </span>
      </div>))
  const notConnected = <div className="text-[12.5px] text-slate-500">{t('Not connected yet')}</div>

  const deepCard = card(<Sparkles size={14} />, t('Deep cleans due'), '/upkeep', up === false ? notConnected : upRows(up && up.m === market ? up.deep : undefined))
  const pmCard = card(<Wrench size={14} />, t('Preventive maintenance'), '/upkeep', up === false ? notConnected : upRows(up && up.m === market ? up.pm : undefined))
  const inspCard = card(<ClipboardCheck size={14} />, t('Inspections today'), '/schedule?tab=inspections', insp === false ? notConnected
    : !insp || insp.m !== market ? <div className="text-[12.5px] text-slate-400">…</div>
    : !insp.rows.length ? <div className="text-[12.5px] text-slate-500">{t('Nothing today')}</div>
    : insp.rows.slice(0, 5).map(r => (
      <a key={r.id} href={r.reportUrl || '/schedule?tab=inspections'} target={r.reportUrl ? '_blank' : undefined} rel="noreferrer" className={'flex items-baseline gap-2 border-t border-line/60 pt-1.5 first:border-t-0 first:pt-0 ' + (r.done ? 'opacity-50' : '')}>
        <span className="truncate text-[13px] font-medium text-ink">{r.done ? '✓ ' : ''}{r.unit}</span>
        <span className={'ml-auto shrink-0 text-[12px] ' + (!r.done && !r.assignees.length ? 'font-bold text-[#B42318]' : 'text-slate-600')}>{r.done ? t('Done') : r.assignees.length ? r.assignees.join(', ') : t('Nobody on it')}</span>
      </a>)))

  const rail = (
    <aside className="flex flex-col gap-3 w-full lg:w-[300px] shrink-0">
      <section className="rounded-2xl p-4 text-white" style={{ background: NAVY }}>
        <div className="flex items-center gap-2"><MessageCircle size={15} /><h3 className="text-[14px] font-bold">{t('Your agent')}</h3></div>
        <p className="mt-1 text-[12px] text-white/75">{t('Coming soon: name your agent and ask it anything about your market.')}</p>
        <div aria-disabled="true" className="mt-2 w-full rounded-lg bg-white/10 px-3 py-2 text-[12.5px] leading-snug text-white/50">{t('Ask about your market, team or schedule…')}</div>
      </section>
      <section className="rounded-2xl border border-line bg-white p-4">
        <h3 className="text-[14px] font-bold text-ink">{t("This morning's brief")}</h3>
        {brief === false ? notConnected : !brief || brief.m !== market ? <div className="text-[12.5px] text-slate-400">…</div>
          : <ul className="mt-1 flex flex-col gap-1">{brief.lines.map((l, i) => <li key={i} className="text-[12.5px] text-slate-700 truncate">{l}</li>)}</ul>}
        <button onClick={() => setTab('brief')} className="mt-2 text-[12px] font-semibold hover:underline" style={{ color: NAVY }}>{t('Open the full brief')}</button>
      </section>
      <section className="rounded-2xl border border-line bg-white p-4">
        <h3 className="text-[14px] font-bold text-ink">{t('Opening checklist')}</h3>
        {items.length ? <ul className="mt-1.5 flex flex-col gap-1">{items.map(it => <li key={it.key}><Link href={it.link} className={'flex items-center gap-2 text-[12.5px] hover:underline ' + (it.state === 'now' ? 'font-semibold text-[#B42318]' : it.state === 'done' ? 'text-slate-500' : 'text-[#0A175F]')}><span className="w-3 shrink-0 text-center">{it.state === 'done' ? '✓' : '○'}</span><span className="truncate">{it.label}</span></Link></li>)}</ul>
          : <div className="mt-1 text-[12px] text-slate-600">{line.text}</div>}
        <Link href="/checklist" className="mt-2 inline-block text-[12px] font-semibold hover:underline" style={{ color: NAVY }}>{t('Open the checklist')}</Link>
      </section>
    </aside>)

  return (
    <div className="flex flex-col gap-4">
      {/* HEADER */}
      <header className="rounded-2xl px-5 py-4 text-white flex flex-wrap items-center gap-4" style={{ background: `linear-gradient(120deg, ${NAVY}, #080F3B)` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/stay-logo-white.svg" alt="Stay" className="h-7 w-auto" />
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.2em] text-white/60">Lighthouse</div>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Julius+Sans+One&display=swap" />
          <h1 className="text-[22px] leading-tight" style={{ fontFamily: '"Julius Sans One", var(--font-ui), sans-serif' }}>{greeting(etHour(), name, lang)}</h1>
          <div className="text-[12.5px] text-white/70"><span className="capitalize">{today}</span>{who && !(heads[market] || []).some(h => name && h.toLowerCase() === name.split(/\s+/)[0].toLowerCase()) ? ` · ${t('Run by')} ${who}` : ''}</div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {markets.length > 1 ? markets.map(m => <button key={m} onClick={() => setMarket(m)} aria-pressed={market === m} className={'h-8 rounded-full px-3 text-[12.5px] font-semibold border ' + (market === m ? 'bg-[#F3EADB] text-[#0A175F] border-[#F3EADB]' : 'border-white text-white hover:bg-white/10')}>{marketLabel(m)}</button>)
            : <span className="h-8 rounded-full bg-[#F3EADB] px-3 text-[12.5px] font-semibold leading-8 text-[#0A175F]">{marketPill(markets)}</span>}
          <span className="inline-flex overflow-hidden rounded-lg border border-white/30">
            {(['en', 'es'] as const).map(l => <button key={l} onClick={() => setLang(l)} aria-pressed={lang === l} className={'h-8 px-2.5 text-[12px] font-semibold ' + (lang === l ? 'bg-white text-[#0A175F]' : 'text-white/80')}>{l.toUpperCase()}</button>)}
          </span>
          <Link href="/checklist" className={'h-8 rounded-lg px-3 text-[12.5px] font-semibold leading-8 ' + (line.tone === 'late' ? 'bg-[#B42318] text-white' : 'bg-white text-[#0A175F]')}>{line.text}</Link>
        </div>
      </header>

      {/* TABS */}
      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-white p-1 self-start max-w-full">
        {DASH_TABS.map(k => <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={'shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-semibold ' + (tab === k ? 'text-white' : 'text-slate-600 hover:text-ink')} style={tab === k ? { background: NAVY } : undefined}>{es ? DASH_TAB_LABEL[k].es : DASH_TAB_LABEL[k].en}</button>)}
      </nav>

      {tab === 'today' && (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <CommandCenter key={market} initialMarket={market} embedded lang={lang} />
            <div className="flex flex-wrap gap-3">{deepCard}{pmCard}{inspCard}</div>
          </div>
          {rail}
        </div>)}
      {tab === 'schedule' && (
        <section className="rounded-2xl border border-line bg-white p-5 flex flex-col gap-3 max-w-xl">
          <div className="flex items-center gap-2"><CalendarDays size={16} /><h2 className="text-[15px] font-bold text-ink">{marketLabel(market)}</h2></div>
          <div className="flex flex-wrap gap-2">
            <Link href="/schedule" className="rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>{t('Open the scheduler')}</Link>
            <Link href="/schedule?tab=planner" className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-ink">{t('Weekly planner')}</Link>
          </div>
        </section>)}
      {tab === 'deep' && <div className="flex flex-wrap gap-3 max-w-3xl">{deepCard}</div>}
      {tab === 'maintenance' && <div className="flex flex-wrap gap-3 max-w-3xl">{pmCard}</div>}
      {tab === 'inspections' && <div className="flex flex-wrap gap-3 max-w-3xl">{inspCard}</div>}
      {tab === 'team' && (
        <section className="rounded-2xl border border-line bg-white p-5 flex flex-col gap-2 max-w-xl">
          <p className="text-[13px] text-slate-600">{t('Team load, roster and scorecards for this market.')} {t('See the board on Today for each person\'s load.')}</p>
          <div className="flex flex-wrap gap-2"><Link href="/scoreboard" className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-ink">{t('Scorecards')}</Link><Link href="/team" className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-ink">{DASH_TAB_LABEL.team[lang]}</Link></div>
        </section>)}
      {tab === 'brief' && (
        <section className="rounded-2xl border border-line bg-white p-5 max-w-2xl">
          <h2 className="text-[15px] font-bold text-ink">{t("This morning's brief")} · {marketLabel(market)}</h2>
          {brief === false ? notConnected : !brief ? <div className="text-[12.5px] text-slate-400">…</div> : <ul className="mt-2 flex flex-col gap-1">{brief.lines.map((l, i) => <li key={i} className="text-[13px] text-slate-700">{l}</li>)}</ul>}
          <Link href="/briefs" className="mt-3 inline-block text-[12.5px] font-semibold hover:underline" style={{ color: NAVY }}>/briefs</Link>
        </section>)}
    </div>
  )
}
