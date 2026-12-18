'use client'
// THE OPS COMMAND CENTER — the Ops board's home page (rules: lib/command-center-rules; data: /api/command-center).
// The day by person, three colours (team · AI · needs a person now), filters for date, market, person and task type,
// English / Español, Ask the scheduler, urgent Slack, and a way into every page that owns the work. The filters live in
// the URL (?date= &market= &person= &kind= &lang=), so any page can link straight to "Broward, tomorrow, inspections".
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, ExternalLink, Plus } from 'lucide-react'
import { AddTaskSheet, type AddTaskSeed } from '@/components/AddTaskSheet'
import { BulkTaskSheet } from '@/components/BulkTaskSheet'
import { DayPrompt } from '@/components/DayPrompt'
import { DispatchBoard } from '@/components/DispatchBoard'
import { lanesOf, numbersOf, toneOf, ccT, esTask, typeTagOf, unassignedCleans, type CcTask } from '@/lib/command-center-rules'

type Data = { ok: boolean; error?: string; date: string; today: string; tasks: CcTask[]; onShift: Record<string, { label: string; market: string }>; people: string[]; slack: { id: string; summary: string; urgent: boolean; owner: string; channel: string; since: string; market: string }[]; shiftsKnown: boolean; dashV2?: boolean; kpiView?: boolean; shiftMin?: number }
const MARKETS = ['All', 'Miami', 'Broward', 'North']
const KINDS: { k: string; label: string }[] = [{ k: 'all', label: 'All tasks' }, { k: 'departures', label: 'Cleans' }, { k: 'inspections', label: 'Inspections' }, { k: 'strips', label: 'Strips' }, { k: 'maintenance', label: 'Maintenance' }, { k: 'other', label: 'Other' }]
const TONE: Record<string, string> = {
  team: 'bg-white border-line', ai: 'bg-violet-50 border-violet-300', now: 'bg-rose-50 border-rose-300', done: 'bg-app border-line opacity-60',
}
const addDays = (d: string, n: number) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
const niceDay = (d: string, lang: 'en' | 'es') => new Date(d + 'T12:00:00Z').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })

/** `initialMarket`: where a market head's desk opens (lib/market-heads-rules). The URL still wins.
 *  `embedded` (the market dashboard, PR 440): its navy header owns the date and the language and the market is fixed,
 *  so the date title, EN/ES and market chips are hidden here; `lang` then comes from that header. */
export function CommandCenter({ initialMarket, embedded = false, lang: langProp }: { initialMarket?: string; embedded?: boolean; lang?: 'en' | 'es' } = {}) {
  const [date, setDate] = useState('')
  const [market, setMarket] = useState(initialMarket && MARKETS.includes(initialMarket) ? initialMarket : 'All')
  const [person, setPerson] = useState('all')
  const [kind, setKind] = useState('all')
  const [lang, setLang] = useState<'en' | 'es'>('en')
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState(false)
  // ADD TASK (Jon, 2026-12-17: "Add button for tasks in ops board"): one unit, or many at once.
  const [addFor, setAddFor] = useState<AddTaskSeed | null>(null)
  const [bulk, setBulk] = useState(false)
  useEffect(() => { if (langProp) setLang(langProp) }, [langProp])
  const t = ccT(lang)
  // THE NEW DISPATCH BOARD (market dashboards PR 1): on with app_settings market_dash_v2, or ?v2=1 to preview.
  const [v2q, setV2q] = useState(false)

  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      if (sp.get('date')) setDate(sp.get('date') || '')
      if (sp.get('v2') === '1') setV2q(true)
      if (MARKETS.includes(sp.get('market') || '')) setMarket(sp.get('market') || 'All')
      if (sp.get('person')) setPerson(sp.get('person') || 'all')
      if (KINDS.some(k => k.k === sp.get('kind'))) setKind(sp.get('kind') || 'all')
      const l = sp.get('lang') || window.localStorage?.getItem('cc-lang')
      if (l === 'es' || l === 'en') setLang(l)
    } catch { /* defaults */ }
  }, [])
  const load = (d: string) => {
    setBusy(true)
    fetch('/api/command-center?' + new URLSearchParams({ ...(d ? { date: d } : {}), ...(lang === 'es' ? { lang: 'es' } : {}) }).toString(), { cache: 'no-store' }).then(r => r.json()).then((j: Data) => { setData(j); if (j.ok && !d) setDate(j.date) }).catch(() => setData({ ok: false, error: 'Could not load the day.' } as Data)).finally(() => setBusy(false))
  }
  useEffect(() => { load(date) }, [date, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  // THE BRIEF'S DETAILS ON THE BOARD (Jon, 2026-12-17: "the dashboard should include VIP arrivals, big arrivals, etc.
  // Kind of some of the details that are in the field briefs that get sent"). The same plan the morning brief is built
  // from: the market's own plan, or the ops plan for all markets. Its VIP / big booking / owner rows, and its arrivals.
  const [brief, setBrief] = useState<{ key: string; vip: { id: string; title: string; meta?: string; note?: string; tone?: string; tags: { text: string; tone?: string }[] }[]; arrivals: number | null } | null>(null)
  const [vipAll, setVipAll] = useState(false)
  // ASSIGNING THE UNASSIGNED DEPARTURE CLEANS (Jon, 2026-12-17: "we should be able to assign the departure cleans … they
  // can sit at the top as unassigned"). The scheduler's own push (/api/schedule/assign: the checkout's clean for that
  // listing and day, door code and notes written in) so the board and the scheduler assign the same way.
  const [roster, setRoster] = useState<{ id: number; name: string; departments: string[] }[]>([])
  const [assigning, setAssigning] = useState<Record<string, string>>({})
  useEffect(() => { fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {}) }, [])
  const assignClean = async (x: CcTask, personId: number) => {
    if (!x.listingId || !personId) return
    setAssigning(a => ({ ...a, [x.id]: 'busy' }))
    try {
      const r = await fetch('/api/schedule/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ listingId: x.listingId, date: date || data?.today, assigneeIds: [personId] }] }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j || !j.ok || !j.pushed) throw new Error((j && (j.error || (j.results && j.results[0] && j.results[0].error))) || 'failed')
      setAssigning(a => ({ ...a, [x.id]: 'ok' }))
      load(date)
    } catch (e: any) { setAssigning(a => ({ ...a, [x.id]: String(e?.message || e) })) }
  }
  useEffect(() => {
    const d = date || data?.today
    if (!d) return
    const plan = market === 'Miami' ? 'miami' : market === 'Broward' ? 'broward' : market === 'North' ? 'north' : 'ops'
    const key = plan + ':' + d
    if (brief && brief.key === key) return
    fetch('/api/briefs?' + new URLSearchParams({ plan, day: d }).toString(), { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (!j || !j.ok) { setBrief({ key, vip: [], arrivals: null }); return }
      const secs: any[] = j.plan?.sections || []
      const vip = (secs.find(x => x.key === 'vip')?.rows || []).filter((r: any) => !r.hidden).map((r: any) => ({ id: r.id, title: r.title, meta: r.meta, note: r.note, tone: r.tone, tags: Array.isArray(r.tags) ? r.tags : [] }))
      const arr = secs.find(x => x.key === 'arrivals')
      const arrivals = arr ? (arr.rows || []).length + (arr.groups || []).reduce((n: number, g: any) => n + (g.rows || []).length, 0) : null
      setBrief({ key, vip, arrivals })
    }).catch(() => setBrief({ key, vip: [], arrivals: null }))
  }, [date, data?.today, market]) // eslint-disable-line react-hooks/exhaustive-deps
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
  const v2 = !!(embedded || data?.dashV2 || v2q)
  const inMarket = useMemo(() => tasks.filter(x => market === 'All' || x.market === market), [tasks, market])
  const lanes = useMemo(() => lanesOf(tasks, data?.onShift || {}, { market, person, kind })
    // Unassigned departure cleans sit in their own block on top; the Unassigned lane keeps the rest.
    .map(l => l.person === 'Unassigned' ? { ...l, tasks: l.tasks.filter(x => !(x.kind === 'departures' && !x.done)) } : l).filter(l => l.tasks.length), [tasks, data?.onShift, market, person, kind])
  const nums = numbersOf(inMarket.filter(x => kind === 'all' || x.kind === kind))
  const people = useMemo(() => Array.from(new Set(inMarket.flatMap(x => x.assignees))).sort(), [inMarket])
  const slack = (data?.slack || []).filter(s => market === 'All' || s.market === market)
  const onCls = v2 ? 'bg-[#0A175F] text-white border-[#0A175F]' : 'bg-ink text-white border-ink'
  const chip = (on: boolean) => 'h-9 px-3 rounded-full text-[13px] font-semibold border ' + (on ? onCls : 'bg-white text-ink border-line hover:border-ink/40')
  const schedHref = (k: string) => '/schedule?' + new URLSearchParams({ ...(date ? { date } : {}), ...(k !== 'departures' && k !== 'all' ? { tab: k } : {}) }).toString()

  return (
    <div className="flex flex-col gap-4">
      {/* HEADER: date, market, person, type, language. Embedded: one slim row (pager, add, task type, person). */}
      <div className={embedded ? 'flex flex-wrap items-center gap-2' : 'contents'}>
      <div className={'flex flex-wrap items-end gap-3 ' + (embedded ? '' : 'justify-between')}>
        <div className={embedded ? 'hidden' : ''}>
          <h1 className="text-[22px] font-bold text-ink leading-tight">{date ? niceDay(date, lang) : '…'}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button aria-label="Previous day" onClick={() => setDate(addDays(date || data?.today || '', -1))} className="h-9 w-9 grid place-items-center rounded-lg border border-line bg-white"><ChevronLeft size={16} /></button>
          <button onClick={() => setDate(data?.today || '')} className="h-9 px-3 rounded-lg border border-line bg-white text-[13px] font-semibold">{t('Today')}</button>
          <button aria-label="Next day" onClick={() => setDate(addDays(date || data?.today || '', 1))} className="h-9 w-9 grid place-items-center rounded-lg border border-line bg-white"><ChevronRight size={16} /></button>
          <label className="sr-only" htmlFor="cc-date">{t('Date')}</label>
          <input id="cc-date" type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="h-9 rounded-lg border border-line bg-white px-2 text-[13px]" />
          <span className={'inline-flex rounded-lg border border-line overflow-hidden' + (embedded ? ' hidden' : '')} title="English / Español">
            <button onClick={() => setLang('en')} aria-pressed={lang === 'en'} className={'h-9 px-2.5 text-[12.5px] font-semibold ' + (lang === 'en' ? (v2 ? 'bg-[#0A175F] text-white' : 'bg-ink text-white') : 'bg-white text-muted')}>EN</button>
            <button onClick={() => setLang('es')} aria-pressed={lang === 'es'} className={'h-9 px-2.5 text-[12.5px] font-semibold ' + (lang === 'es' ? (v2 ? 'bg-[#0A175F] text-white' : 'bg-ink text-white') : 'bg-white text-muted')}>ES</button>
          </span>
          <button aria-label="Refresh" onClick={() => load(date)} className="h-9 w-9 grid place-items-center rounded-lg border border-line bg-white"><RefreshCw size={14} className={busy ? 'animate-spin' : ''} /></button>
          <button onClick={() => setAddFor({ date: date || undefined })} className={"h-9 px-3 inline-flex items-center gap-1 rounded-lg text-white text-[13px] font-semibold " + (v2 ? 'bg-[#0A175F]' : 'bg-brand-600')}><Plus size={14} />{t('Add task')}</button>
          <button onClick={() => setBulk(true)} className="h-9 px-3 rounded-lg border border-line bg-white text-[13px] font-semibold text-ink" title={t('One task on many units at once (e.g. strips), assigned in one go')}>{t('Add to many')}</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!embedded && MARKETS.map(m => <button key={m} onClick={() => { setMarket(m); setPerson('all') }} aria-pressed={market === m} className={chip(market === m)}>{m === 'All' ? t('All markets') : m}</button>)}
        <select aria-label={t('All tasks')} value={kind} onChange={e => setKind(e.target.value)} className="h-9 rounded-full border border-line bg-white px-3 text-[13px] font-semibold">
          {KINDS.map(k => <option key={k.k} value={k.k}>{t(k.label)}</option>)}
        </select>
        <label className="sr-only" htmlFor="cc-person">{t('Person')}</label>
        <select id="cc-person" value={person} onChange={e => setPerson(e.target.value)} className="h-9 rounded-full border border-line bg-white px-3 text-[13px] font-semibold">
          <option value="all">{t('All people')}</option>
          <option value="Unassigned">{t('Unassigned')}</option>
          {people.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      </div>

      {data && !data.ok ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-800">{data.error}</div> : null}

      {/* THE DAY IN ONE LINE (was four big tiles). Red only when it needs someone. The new board has its own strip. */}
      <div className={(v2 ? 'hidden ' : '') + "flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]"}>
        <span><b className="text-ink">{nums.cleansDone}/{nums.cleans}</b> <span className="text-muted">{t('Cleans done')}</span>{nums.sameDayOpen ? <span className="font-semibold text-rose-700"> · {nums.sameDayOpen} {t('same-day turns not started')}</span> : null}</span>
        {nums.unassigned > 0 && <span className="font-semibold text-rose-700">{nums.unassigned} {t('With nobody on them')}</span>}
        {nums.offShift > 0 && <span className="font-semibold text-rose-700">{nums.offShift} {t('Held by people who are off')}</span>}
        {nums.aiMade > 0 && <span className="text-violet-700"><b>{nums.aiMade}</b> {t('Made by AI today')}</span>}
        {brief && brief.arrivals != null && <span><b className="text-ink">{brief.arrivals}</b> <span className="text-muted">{t('arrivals')}</span></span>}
      </div>
      {/* VIPs, BIG BOOKINGS AND OWNERS (2026-12-17 pass: was a block of run-on lines). One small card each: the unit,
          its tags as pills, who and when, and the clean's state in colour. Four show; the rest open on tap. */}
      {brief && brief.vip.length > 0 && (
        <div className="flex flex-wrap items-stretch gap-2">
          <span className={'self-center text-[11px] font-bold uppercase tracking-wider mr-1 ' + (v2 ? 'text-[#0A175F]' : 'text-amber-800')}>{t('VIPs, big bookings and owners')}</span>
          {(vipAll ? brief.vip : brief.vip.slice(0, 4)).map(v => (
            <div key={v.id} className={'rounded-xl border px-2.5 py-1.5 min-w-[170px] max-w-[260px] ' + (v2 ? 'border-line bg-white' : v.tone === 'red' ? 'border-rose-200 bg-rose-50/60' : 'border-amber-200 bg-amber-50/60')}>
              <div className="flex items-center gap-1 flex-wrap">
                <b className="text-[12.5px] text-ink">{v.title}</b>
                {v.tags.slice(0, 2).map((g, i) => <span key={i} className={'rounded px-1 text-[10px] font-bold ' + (v2 ? (g.tone === 'red' ? 'bg-[#B42318] text-white' : 'bg-[#0A175F] text-white') : g.tone === 'red' ? 'bg-rose-100 text-rose-800' : g.tone === 'gold' ? 'bg-yellow-100 text-yellow-800' : 'bg-amber-100 text-amber-800')}>{g.text}</span>)}
              </div>
              {v.meta && <div className="text-[11.5px] text-muted truncate">{v.meta}</div>}
              {v.note && <div className={'text-[11px] font-semibold ' + (v.tone === 'red' ? 'text-rose-700' : 'text-ink/70')}>{v.note}</div>}
            </div>
          ))}
          {brief.vip.length > 4 && <button onClick={() => setVipAll(o => !o)} className="self-center text-[12px] font-semibold text-brand-700 hover:underline">{vipAll ? '−' : '+' + (brief.vip.length - 4)}</button>}
        </div>
      )}

      {/* UNASSIGNED DEPARTURE CLEANS, ON TOP, TO HAND OUT */}
      {(() => { const un = unassignedCleans(inMarket); if (!un.length || v2) return null
        const onShift = new Set(Object.keys(data?.onShift || {}).map(n => n.toLowerCase()))
        const people = roster.filter(p => !p.departments?.length || p.departments.some(d => /clean|housekeep/i.test(d))).sort((a, b) => Number(onShift.has(b.name.toLowerCase())) - Number(onShift.has(a.name.toLowerCase())) || a.name.localeCompare(b.name))
        return (
          <div className="rounded-2xl border border-rose-200 bg-rose-50/40 px-4 py-3">
            <div className="mb-2 text-[13px] font-bold text-rose-800">{t('Unassigned cleans')} · {un.length}</div>
            <div className="flex flex-wrap gap-2">
              {un.map(x => { const st = assigning[x.id]
                return (
                  <div key={x.id} className="rounded-xl border border-line bg-white px-2.5 py-1.5 min-w-[180px] max-w-[240px] flex-1">
                    <div className="flex items-center gap-1.5"><b className="truncate text-[12.5px] text-ink">{x.unit}</b>{x.sameDay ? <span className="text-[10px] font-bold text-rose-700">{t('Same-day')}</span> : null}</div>
                    {st === 'ok' ? <div className="text-[11.5px] font-semibold text-emerald-700">{t('Assigned')}</div>
                      : <select disabled={st === 'busy' || !x.listingId} value="" onChange={e => e.target.value && assignClean(x, Number(e.target.value))} className="mt-1 w-full rounded-lg border border-line bg-white px-1.5 py-1 text-[12px]">
                          <option value="">{st === 'busy' ? '…' : t('Assign to…')}</option>
                          {people.map(p => <option key={p.id} value={p.id}>{p.name}{onShift.has(p.name.toLowerCase()) ? ' ●' : ''}</option>)}
                        </select>}
                    {st && st !== 'ok' && st !== 'busy' && <div className="text-[10.5px] text-rose-700 truncate" title={st}>{t('Could not assign')}: {st}</div>}
                  </div>) })}
            </div>
          </div>) })()}

      <div className="flex flex-wrap items-start gap-4">
        {/* The new board takes the full width; Ask the scheduler and Slack wrap below it. */}
        {v2 && <div className="min-w-0" style={{ flex: '1 1 100%' }}>
          <DispatchBoard guarded={embedded} tasks={tasks} onShift={data?.onShift || {}} roster={roster} market={market} kind={kind} lang={lang} date={date || data?.today || ''}
            arrivals={brief?.arrivals ?? null} vipUnits={(brief?.vip || []).map(v => v.title)} shiftMin={data?.shiftMin} kpiView={!!data?.kpiView} onChanged={() => load(date)}
            reportHref={x => x.reportUrl || schedHref(x.kind)} />
        </div>}
        {/* THE DAY BY PERSON */}
        <div className={(v2 ? 'hidden ' : '') + "min-w-0 rounded-2xl border border-line bg-white overflow-hidden"} style={{ flex: '999 1 620px' }}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-line">
            <h2 className="text-[16px] font-bold text-ink">{t('The day, by person')}</h2>
          </div>
          {!lanes.length ? <div className="px-4 py-6 text-[13px] text-muted">{busy ? '…' : t('Nothing here for this filter.')}</div> : null}
          {lanes.map(l => (
            <div key={l.person} className="flex flex-wrap gap-3 px-4 py-3 border-b border-line/60 last:border-b-0">
              <div className="w-[150px] shrink-0">
                <div className="flex items-center gap-1">
                  <button onClick={() => setPerson(person === l.person ? 'all' : l.person)} className="text-left text-[14px] font-semibold text-ink hover:underline">{l.person === 'Unassigned' ? t('Unassigned') : l.person}</button>
                  {l.person !== 'Unassigned' && <button aria-label={'Add a task for ' + l.person} title={'Add a task for ' + l.person} onClick={() => setAddFor({ assigneeName: l.person, date: date || undefined })} className="h-5 w-5 grid place-items-center rounded-full border border-line text-muted hover:text-ink hover:border-ink/40"><Plus size={11} /></button>}
                </div>
                <div className="text-[11.5px] text-muted">{[l.market, l.person === 'Unassigned' ? '' : l.onShift ? l.shift || t('on shift') : t('not on shift'), `${l.tasks.filter(x => !x.done).length} ${t('open')}`].filter(Boolean).join(' · ')}</div>
                {l.flag ? <div className="mt-1 inline-block rounded-md bg-rose-50 px-1.5 py-0.5 text-[11px] font-bold text-rose-700">{l.flag.replace('Off today, still holds', t('Off today, still holds')).replace('with nobody on them', t('with nobody on them'))}</div> : null}
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                {l.tasks.map(x => { const tone = toneOf(x), tag = typeTagOf(x.name, x.kind)
                  return (
                    <a key={x.id + l.person} href={x.reportUrl || schedHref(x.kind)} target={x.reportUrl ? '_blank' : undefined} rel="noreferrer"
                      className={'block min-w-[150px] max-w-[230px] flex-1 rounded-xl border px-3 py-2 hover:shadow-sm ' + TONE[tone]}
                      title={[x.name, x.aiSource || '', x.offShift.length ? 'Not on shift: ' + x.offShift.join(', ') : ''].filter(Boolean).join('\n')}>
                      <div className="mb-0.5 flex items-center gap-1"><span className={'rounded px-1.5 py-px text-[10px] font-bold uppercase tracking-wide ' + tag.cls}>{lang === 'es' ? tag.es : tag.label}</span></div>
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                        <span className="truncate">{x.unit}</span>
                        {x.ai ? <span className="rounded bg-violet-200 px-1 text-[10px] font-bold text-violet-800">AI</span> : null}
                        {x.movedFrom ? <span title={'Guest extended: moved from ' + x.movedFrom + ', cleaner taken off in Breezeway'} className="rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-800">{t('Moved · extension')}</span> : null}
                      </div>
                      <div className="truncate text-[11.5px] text-muted">{lang === 'es' ? esTask(x.name) : x.name}</div>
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
            <DayPrompt day={date || data?.today || ''} lang={lang} onCreated={() => load(date)} />
          </div>
          {slack.length > 0 && <div className="rounded-2xl border border-line bg-white p-4">
            <h2 className="mb-1 text-[15px] font-bold text-ink">{t('Urgent in Slack')} <span className="font-medium text-muted">· {slack.length}</span></h2>
            {slack.slice(0, 4).map(s => (
              <div key={s.id} className="border-t border-line/60 py-2 first:border-t-0">
                <div className={'text-[13px] font-semibold ' + (s.urgent ? 'text-rose-800' : 'text-ink')}>{s.summary}</div>
                <div className="text-[11.5px] text-muted">{[s.channel, s.owner || 'nobody on it'].join(' · ')}</div>
              </div>))}
          </div>}
        </div>
      </div>
      {addFor && <AddTaskSheet key={JSON.stringify(addFor)} seed={addFor} boardDate={date || undefined} onClose={() => setAddFor(null)} onDone={() => { setAddFor(null); load(date) }} />}
      {bulk && <BulkTaskSheet date={date || undefined} departures={Array.from(new Map(inMarket.filter(x => x.kind === 'departures' && x.listingId).map(x => [x.listingId as string, { listingId: x.listingId as string, unit: x.unit, who: x.assignees.join(', ') }])).values())} onClose={() => setBulk(false)} onDone={() => { setBulk(false); load(date) }} />}
    </div>
  )
}
