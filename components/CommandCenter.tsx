'use client'
// THE OPS COMMAND CENTER — the Ops board's home page (rules: lib/command-center-rules; data: /api/command-center).
// The day by person, three colours (team · AI · needs a person now), filters for date, market, person and task type,
// English / Español, Ask the scheduler, urgent Slack, and a way into every page that owns the work. The filters live in
// the URL (?date= &market= &person= &kind= &lang=), so any page can link straight to "Broward, tomorrow, inspections".
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, ExternalLink } from 'lucide-react'
import { SchedulePrompt } from '@/components/SchedulePrompt'
import { lanesOf, numbersOf, toneOf, ccT, type CcTask } from '@/lib/command-center-rules'

type Data = { ok: boolean; error?: string; date: string; today: string; tasks: CcTask[]; onShift: Record<string, { label: string; market: string }>; people: string[]; slack: { id: string; summary: string; urgent: boolean; owner: string; channel: string; since: string; market: string }[]; shiftsKnown: boolean }
const MARKETS = ['All', 'Miami', 'Broward', 'North']
const KINDS: { k: string; label: string }[] = [{ k: 'all', label: 'All tasks' }, { k: 'departures', label: 'Cleans' }, { k: 'inspections', label: 'Inspections' }, { k: 'strips', label: 'Strips' }, { k: 'maintenance', label: 'Maintenance' }, { k: 'other', label: 'Other' }]
const TONE: Record<string, string> = {
  team: 'bg-white border-line', ai: 'bg-violet-50 border-violet-300', now: 'bg-rose-50 border-rose-300', done: 'bg-app border-line opacity-60',
}
const addDays = (d: string, n: number) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
const niceDay = (d: string, lang: 'en' | 'es') => new Date(d + 'T12:00:00Z').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })

/** `initialMarket`: where a market head's desk opens (lib/market-heads-rules). The URL still wins. */
export function CommandCenter({ initialMarket }: { initialMarket?: string } = {}) {
  const [date, setDate] = useState('')
  const [market, setMarket] = useState(initialMarket && MARKETS.includes(initialMarket) ? initialMarket : 'All')
  const [person, setPerson] = useState('all')
  const [kind, setKind] = useState('all')
  const [lang, setLang] = useState<'en' | 'es'>('en')
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState(false)
  const t = ccT(lang)

  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      if (sp.get('date')) setDate(sp.get('date') || '')
      if (MARKETS.includes(sp.get('market') || '')) setMarket(sp.get('market') || 'All')
      if (sp.get('person')) setPerson(sp.get('person') || 'all')
      if (KINDS.some(k => k.k === sp.get('kind'))) setKind(sp.get('kind') || 'all')
      const l = sp.get('lang') || window.localStorage?.getItem('cc-lang')
      if (l === 'es' || l === 'en') setLang(l)
    } catch { /* defaults */ }
  }, [])
  const load = (d: string) => {
    setBusy(true)
    fetch('/api/command-center' + (d ? '?date=' + d : ''), { cache: 'no-store' }).then(r => r.json()).then((j: Data) => { setData(j); if (j.ok && !d) setDate(j.date) }).catch(() => setData({ ok: false, error: 'Could not load the day.' } as Data)).finally(() => setBusy(false))
  }
  useEffect(() => { load(date) }, [date]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      const u = new URL(window.location.href)
      const set = (k: string, v: string, def: string) => { if (v && v !== def) u.searchParams.set(k, v); else u.searchParams.delete(k) }
      set('date', date === data?.today ? '' : date, ''); set('market', market, 'All'); set('person', person, 'all'); set('kind', kind, 'all'); set('lang', lang, 'en')
      window.history.replaceState(null, '', u.toString())
      window.localStorage?.setItem('cc-lang', lang)
    } catch { /* fine */ }
  }, [date, market, person, kind, lang, data?.today])

  const tasks = data?.tasks || []
  const inMarket = useMemo(() => tasks.filter(x => market === 'All' || x.market === market), [tasks, market])
  const lanes = useMemo(() => lanesOf(tasks, data?.onShift || {}, { market, person, kind }), [tasks, data?.onShift, market, person, kind])
  const nums = numbersOf(inMarket.filter(x => kind === 'all' || x.kind === kind))
  const people = useMemo(() => Array.from(new Set(inMarket.flatMap(x => x.assignees))).sort(), [inMarket])
  const slack = (data?.slack || []).filter(s => market === 'All' || s.market === market)
  const chip = (on: boolean) => 'h-9 px-3 rounded-full text-[13px] font-semibold border ' + (on ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:border-ink/40')
  const schedHref = (k: string) => '/schedule?' + new URLSearchParams({ ...(date ? { date } : {}), ...(k !== 'departures' && k !== 'all' ? { tab: k } : {}) }).toString()

  return (
    <div className="flex flex-col gap-4">
      {/* HEADER: date, market, person, type, language */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[11.5px] font-bold uppercase tracking-wider text-muted">{t('Ops command center')}</div>
          <h1 className="text-[26px] font-bold text-ink leading-tight">{date ? niceDay(date, lang) : '…'}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button aria-label="Previous day" onClick={() => setDate(addDays(date || data?.today || '', -1))} className="h-9 w-9 grid place-items-center rounded-lg border border-line bg-white"><ChevronLeft size={16} /></button>
          <button onClick={() => setDate(data?.today || '')} className="h-9 px-3 rounded-lg border border-line bg-white text-[13px] font-semibold">{t('Today')}</button>
          <button aria-label="Next day" onClick={() => setDate(addDays(date || data?.today || '', 1))} className="h-9 w-9 grid place-items-center rounded-lg border border-line bg-white"><ChevronRight size={16} /></button>
          <label className="sr-only" htmlFor="cc-date">{t('Date')}</label>
          <input id="cc-date" type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="h-9 rounded-lg border border-line bg-white px-2 text-[13px]" />
          <span className="inline-flex rounded-lg border border-line overflow-hidden" title="English / Español">
            <button onClick={() => setLang('en')} aria-pressed={lang === 'en'} className={'h-9 px-2.5 text-[12.5px] font-semibold ' + (lang === 'en' ? 'bg-ink text-white' : 'bg-white text-muted')}>EN</button>
            <button onClick={() => setLang('es')} aria-pressed={lang === 'es'} className={'h-9 px-2.5 text-[12.5px] font-semibold ' + (lang === 'es' ? 'bg-ink text-white' : 'bg-white text-muted')}>ES</button>
          </span>
          <button aria-label="Refresh" onClick={() => load(date)} className="h-9 w-9 grid place-items-center rounded-lg border border-line bg-white"><RefreshCw size={14} className={busy ? 'animate-spin' : ''} /></button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {MARKETS.map(m => <button key={m} onClick={() => { setMarket(m); setPerson('all') }} aria-pressed={market === m} className={chip(market === m)}>{m === 'All' ? t('All markets') : m}</button>)}
        <span className="mx-1 h-6 w-px bg-line" />
        {KINDS.map(k => <button key={k.k} onClick={() => setKind(k.k)} aria-pressed={kind === k.k} className={chip(kind === k.k)}>{t(k.label)}</button>)}
        <label className="sr-only" htmlFor="cc-person">{t('Person')}</label>
        <select id="cc-person" value={person} onChange={e => setPerson(e.target.value)} className="h-9 rounded-full border border-line bg-white px-3 text-[13px] font-semibold">
          <option value="all">{t('All people')}</option>
          <option value="Unassigned">{t('Unassigned')}</option>
          {people.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>

      {data && !data.ok ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-800">{data.error}</div> : null}

      {/* FOUR NUMBERS */}
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <Num label={t('Cleans done')} value={`${nums.cleansDone} / ${nums.cleans}`} note={nums.sameDayOpen ? `${nums.sameDayOpen} ${t('same-day turns not started')}` : ''} red={nums.sameDayOpen > 0} />
        <Num label={t('Held by people who are off')} value={String(nums.offShift)} red={nums.offShift > 0} note={data && !data.shiftsKnown ? 'Homebase shifts not loaded' : ''} />
        <Num label={t('With nobody on them')} value={String(nums.unassigned)} red={nums.unassigned > 0} />
        <Num label={t('Made by AI today')} value={String(nums.aiMade)} violet />
      </div>

      <div className="flex flex-wrap items-start gap-4">
        {/* THE DAY BY PERSON */}
        <div className="min-w-0 rounded-2xl border border-line bg-white overflow-hidden" style={{ flex: '999 1 620px' }}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-line">
            <h2 className="text-[16px] font-bold text-ink">{t('The day, by person')}</h2>
            <div className="flex flex-wrap gap-3 text-[12px] text-muted">
              <Legend cls="bg-white border-line" text={t('Made by the team')} />
              <Legend cls="bg-violet-50 border-violet-400" text={t('Made or suggested by AI')} />
              <Legend cls="bg-rose-50 border-rose-400" text={t('Needs a person now')} />
            </div>
          </div>
          {!lanes.length ? <div className="px-4 py-6 text-[13px] text-muted">{busy ? '…' : t('Nothing here for this filter.')}</div> : null}
          {lanes.map(l => (
            <div key={l.person} className="flex flex-wrap gap-3 px-4 py-3 border-b border-line/60 last:border-b-0">
              <div className="w-[150px] shrink-0">
                <button onClick={() => setPerson(person === l.person ? 'all' : l.person)} className="text-left text-[14px] font-semibold text-ink hover:underline">{l.person === 'Unassigned' ? t('Unassigned') : l.person}</button>
                <div className="text-[11.5px] text-muted">{[l.market, l.person === 'Unassigned' ? '' : l.onShift ? l.shift || t('on shift') : t('not on shift'), `${l.tasks.filter(x => !x.done).length} ${t('open')}`].filter(Boolean).join(' · ')}</div>
                {l.flag ? <div className="mt-1 inline-block rounded-md bg-rose-50 px-1.5 py-0.5 text-[11px] font-bold text-rose-700">{l.flag.replace('Off today, still holds', t('Off today, still holds')).replace('with nobody on them', t('with nobody on them'))}</div> : null}
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                {l.tasks.map(x => { const tone = toneOf(x)
                  return (
                    <a key={x.id + l.person} href={x.reportUrl || schedHref(x.kind)} target={x.reportUrl ? '_blank' : undefined} rel="noreferrer"
                      className={'block min-w-[150px] max-w-[230px] flex-1 rounded-xl border px-3 py-2 hover:shadow-sm ' + TONE[tone]}
                      title={[x.name, x.aiSource || '', x.offShift.length ? 'Not on shift: ' + x.offShift.join(', ') : ''].filter(Boolean).join('\n')}>
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                        <span className="truncate">{x.unit}</span>
                        {x.ai ? <span className="rounded bg-violet-200 px-1 text-[10px] font-bold text-violet-800">AI</span> : null}
                        {x.movedFrom ? <span title={'Guest extended: moved from ' + x.movedFrom + ', cleaner taken off in Breezeway'} className="rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-800">Moved · extension</span> : null}
                      </div>
                      <div className="truncate text-[11.5px] text-muted">{x.name}</div>
                      <div className="mt-0.5 flex flex-wrap gap-1 text-[10.5px] font-bold">
                        {x.sameDay && !x.done ? <span className="text-rose-700">{t('Same-day')}</span> : null}
                        {x.started ? <span className="text-emerald-700">{t('In progress')}</span> : null}
                        {x.done ? <span className="text-muted">{t('Done')}</span> : null}
                      </div>
                    </a>) })}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-app/60 px-4 py-3 text-[12.5px]">
            <span className="text-muted">{inMarket.length} {t('tasks')} · {market === 'All' ? t('All markets') : market}</span>
            <a href={schedHref(kind)} className="inline-flex items-center gap-1 rounded-lg bg-ink px-3 py-1.5 font-semibold text-white">{t('Go to')} {t('Schedule')} · {t('Push to Slack')} <ExternalLink size={12} /></a>
          </div>
        </div>

        {/* SIDE: ask, slack, pages */}
        <div className="flex min-w-0 flex-col gap-3" style={{ flex: '1 1 320px' }}>
          <div className="rounded-2xl border border-line bg-white p-4">
            <h2 className="mb-2 text-[15px] font-bold text-ink">{t('Ask the scheduler')}</h2>
            <SchedulePrompt tab={kind !== 'all' && kind !== 'departures' ? (kind as any) : undefined} placeholder={lang === 'es' ? 'Dale a Paola las dos limpiezas de Arya de Yunisleidi' : "Give Yunisleidi's two Arya cleans to Paola"} onCreated={() => load(date)} />
          </div>
          <div className="rounded-2xl border border-line bg-white p-4">
            <h2 className="mb-1 text-[15px] font-bold text-ink">{t('Urgent in Slack')} <span className="font-medium text-muted">· {slack.length}</span></h2>
            {slack.slice(0, 6).map(s => (
              <div key={s.id} className="border-t border-line/60 py-2 first:border-t-0">
                <div className={'text-[13px] font-semibold ' + (s.urgent ? 'text-rose-800' : 'text-ink')}>{s.summary}</div>
                <div className="text-[11.5px] text-muted">{[s.channel, s.owner || 'nobody on it'].join(' · ')}</div>
              </div>))}
            {!slack.length ? <div className="text-[12.5px] text-muted">{t('nothing open')}</div> : null}
          </div>
          <div className="rounded-2xl border border-line bg-white p-4">
            <h2 className="mb-2 text-[15px] font-bold text-ink">{t('Go to')}</h2>
            <div className="flex flex-wrap gap-2 text-[13px]">
              {[['Schedule', schedHref(kind)], ['Glitches', '/glitches'], ['Inbox', '/inbox'], ['Briefs', '/briefs']].map(([l, h]) => <a key={l} href={h} className="rounded-lg border border-line px-3 py-1.5 font-semibold text-ink hover:bg-app">{t(l)}</a>)}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Num({ label, value, note, red, violet }: { label: string; value: string; note?: string; red?: boolean; violet?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-white px-4 py-3">
      <div className="text-[12.5px] font-medium text-muted">{label}</div>
      <div className={'mt-0.5 text-[26px] font-bold ' + (red ? 'text-rose-700' : violet ? 'text-violet-700' : 'text-ink')}>{value}</div>
      {note ? <div className={'text-[12px] ' + (red ? 'font-semibold text-rose-700' : 'text-muted')}>{note}</div> : null}
    </div>
  )
}
function Legend({ cls, text }: { cls: string; text: string }) {
  return <span className="inline-flex items-center gap-1.5"><span className={'h-3 w-3 rounded border-2 ' + cls} />{text}</span>
}
