'use client'
// LABOR COST PER CLEAN, FIRST ON THE PAGE (Jon, 2026-12-28: "this should live at the very top of the ops preview page
// when you open it as this is the most important KPI ... the GM one should show me each market"; "when you click into
// it, it should show you the days in that KPI week, the work and then each person's assigned tasks very clearly and
// easily and should give you things to look for and look into").
//
// One card for the Ops desk preview, the ops board and the GM page, all from /api/labor/kpi-week, so they can't
// disagree. The week is the KPI week, Sunday to Saturday; it opens on the last full one, because a running week moves
// with every open shift. Rules: lib/labor-week-rules. Dollars and people come only to someone with the money permission.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sumAreas, areaLabel, type AreaRow, type DayRow, type PersonWeek, type Look, type WeekTask } from '@/lib/labor-week-rules'

type Drr = { from: string | null; to: string | null; people: { name: string; score: number | null; minPerClean: number | null; vsBudget: number | null }[] } | null
type Week = { ok: boolean; money: boolean; today: string; from: string; to: string; through: string | null; total: AreaRow; areas: AreaRow[]; days: DayRow[]; people: PersonWeek[]; look: Look[]; agencyFees: number | null; drr: Drr }

const NAVY = '#0A175F', SAND = '#F3EADB'
const MAIN = ['broward', 'miami', 'westpalm', 'boynton']
const plus = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const word = (d: string, o: Intl.DateTimeFormatOptions) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
const md = (d: string) => word(d, { month: 'short', day: 'numeric' })
const usd = (n: number | null | undefined) => (n == null ? '—' : '$' + Math.round(n).toLocaleString('en-US'))
const h1 = (n: number | null | undefined) => (n == null ? '—' : (Math.round(n * 10) / 10).toString())
const hm = (m: number) => { const h = Math.floor(m / 60); return h ? `${h}h ${String(Math.round(m % 60)).padStart(2, '0')}m` : `${Math.round(m)}m` }
const s = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const sunday = (d: string) => plus(d, -new Date(d + 'T12:00:00Z').getUTCDay())

/** `focus` = the KPI markets the page is set to (null = all of them). `startOpen` opens the week's detail at once. */
export function LaborPerClean({ focus = null, startOpen = false }: { focus?: string[] | null; startOpen?: boolean }) {
  const thisSun = useMemo(() => sunday(todayET()), [])
  const [from, setFrom] = useState(() => plus(thisSun, -7))
  const [weeks, setWeeks] = useState<Record<string, Week | 'failed'>>({})
  const [denied, setDenied] = useState(false)
  const [open, setOpen] = useState(startOpen)
  const [pick, setPick] = useState<string | null>(null)
  const asked = useRef<Set<string>>(new Set())
  const load = useCallback((f: string) => {
    if (asked.current.has(f)) return
    asked.current.add(f)
    fetch('/api/labor/kpi-week?day=' + f, { cache: 'no-store' })
      .then(async r => { if (r.status === 401 || r.status === 403) { setDenied(true); return } const j = await r.json().catch(() => null); if (!r.ok || !j?.ok) throw new Error(); setWeeks(w => ({ ...w, [f]: j })) })
      .catch(() => { asked.current.delete(f); setWeeks(w => ({ ...w, [f]: 'failed' })) })
  }, [])
  const w = weeks[from], ok = w && w !== 'failed' ? w : null
  useEffect(() => { load(from) }, [from, load])
  useEffect(() => { if (ok) load(plus(from, -7)) }, [ok, from, load])   // the week before, for the change, once this one is up
  const focusKey = focus ? focus.join() : ''
  useEffect(() => { setPick(null) }, [focusKey])
  // Somebody with no labor access gets the page as it was, with no empty box on top.
  if (denied) return null

  const before = weeks[plus(from, -7)], prev = before && before !== 'failed' ? before : null
  const keys = pick ? [pick] : focus
  const big = ok ? sumAreas(ok.areas, keys) : null
  const old = prev && prev.through ? sumAreas(prev.areas, keys) : null
  const live = from === thisSun, money = !ok || ok.money
  const diff = big && old ? (money ? (big.perClean != null && old.perClean != null ? Math.round(big.perClean) - Math.round(old.perClean) : null) : (big.hoursPerClean != null && old.hoursPerClean != null ? Math.round((big.hoursPerClean - old.hoursPerClean) * 10) / 10 : null)) : null
  const tiles = ok ? MAIN.map(k => ok.areas.find(a => a.key === k)).filter((a): a is AreaRow => !!a && (!focus || focus.includes(a.key))) : []
  const rest = ok && !focus ? ok.areas.filter(a => !MAIN.includes(a.key) && (a.cleans > 0 || a.hours >= 1)) : []
  const range = `${word(from, { weekday: 'short' })} ${md(from)} to ${word(plus(from, 6), { weekday: 'short' })} ${md(plus(from, 6))}`
  const btn = 'h-8 min-w-8 rounded-lg border border-line bg-white px-2.5 text-[12.5px] font-semibold text-ink disabled:opacity-40'

  return (
    <section aria-label="Labor cost per clean" className="rounded-2xl border border-line bg-white" style={{ borderTop: `4px solid ${NAVY}` }}>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3.5 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-bold text-ink">{money ? 'Labor cost per clean' : 'Clocked hours per clean'}</h2>
          <p className="text-[12.5px] text-muted">KPI week, {range}</p>
        </div>
        <div className="ml-auto flex items-center gap-1.5" role="group" aria-label="KPI week">
          <button className={btn} aria-label="The week before" onClick={() => setFrom(f => plus(f, -7))}>‹</button>
          <button className={btn} aria-pressed={from === plus(thisSun, -7)} style={from === plus(thisSun, -7) ? { background: SAND, color: NAVY } : undefined} onClick={() => setFrom(plus(thisSun, -7))}>Last week</button>
          <button className={btn} aria-pressed={live} style={live ? { background: SAND, color: NAVY } : undefined} onClick={() => setFrom(thisSun)}>This week</button>
          <button className={btn} aria-label="The week after" disabled={live} onClick={() => setFrom(f => plus(f, 7))}>›</button>
        </div>
      </div>

      {w === 'failed' ? <p className="px-4 pb-4 pt-3 text-[13px] text-ink sm:px-5">Couldn&apos;t work out this week just now. <button className="font-semibold underline" style={{ color: NAVY }} onClick={() => { setWeeks(x => { const y = { ...x }; delete y[from]; return y }); load(from) }}>Try again</button></p>
        : !ok || !big ? <p className="px-4 pb-5 pt-4 text-[13px] text-muted sm:px-5">Adding up the week&apos;s hours and cleans…</p>
        : !ok.through ? <p className="px-4 pb-4 pt-3 text-[13px] text-ink sm:px-5">This KPI week started today. Its first figure is ready tomorrow, once today&apos;s shifts are clocked out.</p>
        : <>
          <div className="flex flex-col gap-4 px-4 pb-4 pt-3 sm:px-5 lg:flex-row lg:items-stretch lg:gap-6">
            <div className="lg:w-[250px] lg:shrink-0">
              <div>
                <span className="text-[52px] font-bold leading-none tabular-nums" style={{ color: NAVY }}>{money ? usd(big.perClean) : h1(big.hoursPerClean) + ' h'}</span>
              </div>
              <p className="mt-1.5 text-[13px] text-ink">{big.label}{live ? `, through ${word(ok.through, { weekday: 'long' })}` : ''}</p>
              <p className="text-[12.5px] text-muted">{s(big.cleans, 'clean')}, {h1(big.hoursPerClean)} clocked hours each{money && big.goal ? `. P&L goal ${usd(big.goal)}` : ''}.</p>
              {diff != null ? <p className="mt-0.5 text-[12.5px] font-semibold text-ink">{diff === 0 ? 'Same as the week before' : `${diff > 0 ? 'Up' : 'Down'} ${money ? '$' + Math.abs(diff) : Math.abs(diff) + ' h'} from the week before`}</p> : null}
            </div>
            {tiles.length > 1 ? <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 md:grid-cols-4" role="group" aria-label="By market">
              {tiles.map(a => { const o = prev?.areas.find(x => x.key === a.key), on = pick === a.key; return (
                <button key={a.key} aria-pressed={on} onClick={() => { setPick(on ? null : a.key); if (!on && ok.money) setOpen(true) }} className="rounded-xl border p-3 text-left hover:bg-[#FBF7F4]" style={{ borderColor: on ? NAVY : undefined, background: on ? SAND : undefined }}>
                  <span className="block text-[12.5px] font-semibold text-ink">{a.label}</span>
                  <span className="mt-1 block text-[26px] font-bold leading-none tabular-nums" style={{ color: NAVY }}>{money ? usd(a.perClean) : h1(a.hoursPerClean) + ' h'}</span>
                  <span className="mt-1.5 block text-[12px] leading-snug text-muted">{s(a.cleans, 'clean')}, {h1(a.hoursPerClean)} h each</span>
                  {money ? <span className="block text-[12px] leading-snug text-muted">{o?.perClean != null ? `${usd(o.perClean)} the week before` : a.goal ? `Goal ${usd(a.goal)}` : ''}</span> : null}
                </button>) })}
            </div> : null}
          </div>
          {rest.length ? <p className="px-4 pb-3 text-[12px] text-muted sm:px-5">Also in the total: {rest.map(a => `${a.label.toLowerCase()} (${s(a.cleans, 'clean')}${money && a.perClean ? ` at ${usd(a.perClean)}` : ''})`).join(', ')}.</p> : null}
          {ok.money ? <>
            <button onClick={() => setOpen(v => !v)} aria-expanded={open} className="flex w-full items-center gap-2 border-t border-line px-4 py-2.5 text-left text-[13px] font-semibold sm:px-5" style={{ color: NAVY }}>
              {open ? 'Close the week' : 'Open the week: days, people and what to look into'}
              {!open && ok.look.length ? <span className="ml-auto rounded-full px-2 py-0.5 text-[12px]" style={{ background: SAND }}>{ok.look.length} to look into</span> : null}
            </button>
            {open ? <WeekDetail key={from} w={ok} keys={keys} /> : null}
          </> : null}
        </>}
    </section>
  )
}

/** The week opened up: what to look into, the days, then each person and their tasks. */
function WeekDetail({ w, keys }: { w: Week; keys: string[] | null }) {
  const [day, setDay] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [who, setWho] = useState<string | null>(null)
  const people = useRef<HTMLDivElement>(null)
  const inScope = (areas?: string[]) => !keys || !areas || areas.some(a => keys.includes(a))
  const days = w.days.map(d => ({ d, a: keys ? sumAreas(d.areas, keys) : { cleans: d.cleans, hours: d.hours, perClean: d.perClean, hoursPerClean: d.hoursPerClean } }))
  const top = Math.max(1, ...days.map(x => x.a.perClean || 0))
  const look = w.look.filter(l => inScope(l.areas) && (!l.day || !day || l.day === day))
  const shown = all ? look : look.slice(0, 5)
  const list = w.people.filter(p => inScope(p.areas)).filter(p => !day || p.days.some(d => d.day === day))
  const drr = new Map((w.drr?.people || []).map(p => [p.name, p]))
  const goTo = (l: Look) => { if (l.day) setDay(l.day); if (l.who) setWho(l.who); if (l.day || l.who) requestAnimationFrame(() => people.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })) }
  const H = 'text-[14px] font-bold text-ink'
  return (
    <div className="flex flex-col gap-5 border-t border-line px-4 py-4 sm:px-5">
      <div>
        <h3 className={H}>Look into</h3>
        {!look.length ? <p className="mt-1 text-[13px] text-muted">Nothing stands out{day ? ' on this day' : ' this week'}.</p>
          : <ul className="mt-1.5 divide-y divide-line">{shown.map(l => <li key={l.key}>
            <button onClick={() => goTo(l)} disabled={!l.day && !l.who} className="block w-full py-2 text-left enabled:hover:bg-[#FBF7F4]">
              <span className="block text-[13.5px] font-semibold text-ink">{l.title}</span>
              <span className="block text-[12.5px] leading-snug text-muted">{l.detail}</span>
            </button></li>)}</ul>}
        {look.length > 5 ? <button onClick={() => setAll(v => !v)} className="mt-1 text-[12.5px] font-semibold underline" style={{ color: NAVY }}>{all ? 'Show the top five' : `Show all ${look.length}`}</button> : null}
      </div>

      <div>
        <h3 className={H}>Day by day</h3>
        <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
          {days.map(({ d, a }) => { const on = day === d.day; return (
            <button key={d.day} aria-pressed={on} onClick={() => { setDay(on ? null : d.day); setWho(null) }} className="flex items-center gap-3 rounded-xl border px-3 py-2 text-left hover:bg-[#FBF7F4] sm:block" style={{ borderColor: on ? NAVY : undefined, background: on ? SAND : undefined }}>
              <span className="w-[76px] shrink-0 text-[12.5px] font-semibold text-ink sm:block sm:w-auto">{word(d.day, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
              <span className="w-[52px] shrink-0 text-[19px] font-bold tabular-nums sm:mt-0.5 sm:block sm:w-auto" style={{ color: NAVY }}>{usd(a.perClean)}</span>
              <span className="hidden h-1.5 rounded-full sm:my-1.5 sm:block" style={{ width: `${Math.round(((a.perClean || 0) / top) * 100)}%`, background: NAVY, opacity: a.perClean ? 1 : 0 }} />
              <span className="min-w-0 text-[12px] leading-snug text-muted sm:block">{s(a.cleans, 'clean')}, {h1(a.hours)} h clocked</span>
            </button>) })}
        </div>
      </div>

      <div ref={people} className="scroll-mt-16">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className={H}>{day ? `People and tasks, ${word(day, { weekday: 'long', month: 'short', day: 'numeric' })}` : 'People and tasks, whole week'}</h3>
          {day ? <button onClick={() => setDay(null)} className="text-[12.5px] font-semibold underline" style={{ color: NAVY }}>Show the whole week</button> : null}
        </div>
        <ul className="mt-1.5 divide-y divide-line">{list.map(p => <Person key={p.name} p={p} day={day} open={who === p.name || (!!day && who == null)} onToggle={() => setWho(who === p.name ? '' : p.name)} drr={drr.get(p.name)} />)}</ul>
        {!list.length ? <p className="mt-1 text-[13px] text-muted">No housekeeper clocked in or had a task here.</p> : null}
      </div>

      <p className="text-[12px] leading-relaxed text-muted">Hours are Homebase clocked time. Cleans and tasks are Breezeway&apos;s.{w.agencyFees ? ` Pay includes ${usd(w.agencyFees)} of agency fees.` : ''} Supervisors and maintenance are not in the cost.{w.drr ? ` Usual times and scores are from Eric's DRR, ${w.drr.from ? md(w.drr.from) : ''} to ${w.drr.to ? md(w.drr.to) : ''}.` : ''} A task two people shared shows for both, and the figure counts it once. <a href="/labor" className="font-semibold underline" style={{ color: NAVY }}>Full labor table</a></p>
    </div>
  )
}

function Person({ p, day, open, onToggle, drr }: { p: PersonWeek; day: string | null; open: boolean; onToggle: () => void; drr?: { score: number | null; minPerClean: number | null; vsBudget: number | null } }) {
  const days = day ? p.days.filter(d => d.day === day) : p.days
  const one = day ? days[0] : null
  const hours = one ? one.clockedH : p.hours, cleans = one ? one.cleans : p.cleans, gap = one ? one.gapH || 0 : p.gapH
  return (
    <li>
      <button onClick={onToggle} aria-expanded={open} className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2.5 text-left hover:bg-[#FBF7F4]">
        <span className="text-[14px] font-semibold text-ink">{p.name}</span>
        <span className="text-[12.5px] text-muted">{p.areas.map(areaLabel).join(', ')}</span>
        <span className="basis-full text-[12.5px] tabular-nums text-ink sm:ml-auto sm:basis-auto">
          {h1(hours)} h clocked, {s(cleans, 'clean')}{!one && p.shared ? ` (${p.shared} shared)` : ''}{gap >= 1 ? <>, <b>{h1(gap)} h with no task running</b></> : null}
          <span aria-hidden className="ml-2" style={{ color: NAVY }}>{open ? '▾' : '▸'}</span>
        </span>
      </button>
      {open ? <div className="pb-3">
        {!day && drr && (drr.score != null || drr.minPerClean != null) ? <p className="mb-1.5 text-[12.5px] text-muted">Eric&apos;s DRR: {[drr.score != null ? `score ${drr.score}` : '', drr.minPerClean != null ? `${drr.minPerClean} min a clean` : '', drr.vsBudget != null ? `${Math.round(drr.vsBudget * 100)}% of the time budget` : ''].filter(Boolean).join(', ')}.</p> : null}
        {days.map(d => <div key={d.day} className="mb-2">
          {!day ? <p className="text-[12.5px] font-semibold text-ink">{word(d.day, { weekday: 'short', month: 'short', day: 'numeric' })} <span className="font-normal text-muted">{d.clockedH ? `${h1(d.clockedH)} h clocked, ${h1(d.timedH)} h on tasks` : 'not clocked in'}</span></p> : null}
          {d.tasks.length ? <ul>{d.tasks.map(t => <Task key={t.id} t={t} me={p.name} />)}</ul> : <p className="py-1 text-[12.5px] font-semibold text-ink">No task in Breezeway that day.</p>}
        </div>)}
      </div> : null}
    </li>
  )
}

function Task({ t, me }: { t: WeekTask; me: string }) {
  const mates = t.team.filter(n => n !== me).map(n => n.split(/\s+/)[0])
  const slow = t.usualMin != null && t.minutes != null && t.minutes >= t.usualMin * 1.5
  const name = t.clean ? 'Departure clean' : t.name.replace(/⚠.*$/, '').trim()
  return (
    <li className="flex items-baseline gap-3 py-1 text-[12.5px] leading-snug">
      <span className="min-w-0 flex-1 break-words text-ink"><a className="hover:underline" href={'https://app.breezeway.io/task/' + encodeURIComponent(t.id)} target="_blank" rel="noreferrer">{t.clean ? <><b>{t.unit}</b>, clean</> : <>{name}{t.unit !== 'No unit' ? <span className="text-muted">, {t.unit}</span> : null}</>}</a>{mates.length ? <span className="text-muted"> with {mates.join(', ')}</span> : null}</span>
      <span className={'shrink-0 text-right tabular-nums ' + (slow ? 'font-bold text-ink' : 'text-muted')}>{!t.done ? 'Not finished' : t.minutes == null ? 'No timer' : hm(t.minutes)}{t.usualMin && t.minutes != null ? <span className="font-normal text-muted"> of {hm(t.usualMin)}</span> : null}</span>
    </li>
  )
}
