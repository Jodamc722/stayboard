'use client'
// THE TEAM SCORECARD (Jon, 2026-12-08: "a robust scorecard and history for each team member. This needs to
// sync with their stats, be correct and ensure we are on top of this"). The Scorecards tab on Team portals.
//
//   months         one button per month since December 2025; the current month says "so far"
//   data check     how many departure cleans Breezeway has and how many are on someone's card, the
//                  inspections and guest ratings behind the numbers, Homebase hours, and every name that
//                  matched nobody, with Link / Not on the team right there
//   needs attention one line per thing to act on (work credited to nobody first, then people)
//   the table      one row per person, every column sortable, score with the change from last month;
//                  tap a row for their history
//
// Numbers come from lib/team-scorecard (the same rules as the portal and the Team tab). Buttons, no drop-downs.
import { useCallback, useEffect, useState } from 'react'
import { Loader2, RefreshCw, ArrowUp, ArrowDown, X, Check, AlertTriangle, Info, Link2 } from 'lucide-react'
import { indexTone, type ScPerson } from '@/lib/kpi-scorecard'
import { nameMatches } from '@/lib/person-name'

// THE SCORE IS ERIC'S (Jon 2026-12-17: "use that on the dashboards and we will use that as kpis"). The Score column
// is Eric's DRR kpi-scorecard (budget 20 · unit norm 20 · reviews 30 · time on task 15 · timers 10 · turns 5), read
// through /api/scorecards/kpi?market=All. Lighthouse's own monthly 35/25/25/15 score is no longer shown anywhere;
// the month's cleans, by-4-pm, guest, inspection and hours columns and the data check stay as the facts behind it.

export type Part = { key: string; label: string; value: number; n: number; points: number; weight: number }
export type Card = {
  month: string; key: string; name: string; market: string | null; track: string | null
  cleans: number; turns: number; late: number; onTime: number | null; otherTasks: number; maintenance: number
  inspected: number; scored: number; passAvg: number | null; misses: number
  guestN: number; guestAvg: number | null; guestLow: number; guestVsUnit?: number | null; guestAdj?: number | null
  lowStays: { reviewId?: string; unit: string; checkIn: string; rating: number; comment: string; reason?: string; by?: string | null; norm?: number }[]
  guestExcluded?: { reviewId: string; unit: string; checkIn: string; rating: number; comment: string; reason: string; by: string }[]
  byBuilding?: { building: string; n: number; avg: number; norm: number }[]
  inspectionsDone: number; hours: number | null; daysWorked: number | null; workDays: number; noClockDays: string[]; cleansPerDay: number | null
  lastClean: string | null; score: number | null; parts: Part[]
}
type Check = {
  month: string; from: string; to: string; partial: boolean
  cleansFound: number; cleansCredited: number; cleansNobody: number
  inspectionsFound: number; inspectionsWithClean: number; scoredInspections: number
  reviewsWithCleanliness: number; reviewsCredited: number; reviewsExcluded?: number
  unmatched: { name: string; source: 'breezeway' | 'homebase'; cleans: number; tasks: number; hours: number; lead?: boolean }[]
  homebase: { ok: boolean; error: string | null; cards: number; hours: number; hoursCredited: number }
}
type Flag = { tone: 'bad' | 'warn' | 'info'; key: string | null; text: string }
type Data = {
  ok: boolean; error?: string; month: string; months: string[]; computedAt: string; check: Check; cards: Card[]
  prev: { key: string; score: number | null; cleans: number; onTime: number | null; guestAvg: number | null }[]
  attention: Flag[]; people: { key: string; name: string }[]
}
type SortKey = 'name' | 'score' | 'cleans' | 'onTime' | 'guestVsUnit' | 'passAvg' | 'inspected' | 'hours' | 'cleansPerDay' | 'noClock'

export const monthLabel = (m: string, short = false) => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-US', { month: short ? 'short' : 'long', year: 'numeric', timeZone: 'UTC' })
const pct = (n: number | null | undefined) => n == null ? '—' : `${Math.round(n * 100)}%`
const num = (n: number | null | undefined, d = 0) => n == null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d })
const when = (iso: string) => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
export const gradeOf = (s: number | null) => s == null ? null : s >= 90 ? 'Excellent' : s >= 80 ? 'Strong' : s >= 70 ? 'Steady' : 'Needs coaching'
export const gradeTone = (s: number | null) => s == null ? 'bg-app text-muted border-line' : s >= 90 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : s >= 80 ? 'bg-sky-50 text-sky-800 border-sky-200' : s >= 70 ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-rose-50 text-rose-800 border-rose-200'
const btn = (k: 'main' | 'ghost' = 'main') => k === 'main'
  ? 'inline-flex items-center gap-1.5 rounded-full bg-ink text-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-40'
  : 'inline-flex items-center gap-1.5 rounded-full border border-line bg-white text-ink px-3 py-1.5 text-[12px] font-semibold hover:bg-app disabled:opacity-40'

export function TeamScorecards() {
  const [month, setMonth] = useState<string>('')
  const [d, setD] = useState<Data | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'score', dir: -1 })
  const [linking, setLinking] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [allNames, setAllNames] = useState(false)
  const [eric, setEric] = useState<{ people: ScPerson[]; period: string } | null | 'off'>(null)
  useEffect(() => {
    fetch('/api/scorecards/kpi?market=All', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j =>
      setEric(j && j.ok && j.connected && Array.isArray(j.people) ? { people: j.people, period: j.period || '' } : 'off')).catch(() => setEric('off'))
  }, [])
  const ericOf = (name: string): ScPerson | null => (eric && eric !== 'off' ? eric.people.find(p => nameMatches(p.name, name)) || null : null)

  const load = useCallback(async (m: string, quiet = false) => {
    if (!quiet) setLoading(true)
    setErr(null)
    try {
      const r = await fetch('/api/training/scorecards' + (m ? '?month=' + m : ''), { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`)
      setD(j); if (!m) setMonth(j.month)
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load('') }, [load])
  const pick = (m: string) => { setMonth(m); load(m) }
  const post = async (k: string, body: any) => {
    setBusy(k); setErr(null)
    try {
      const r = await fetch('/api/training/scorecards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`)
      setLinking(null)
      await load(month, true)
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(null) }
  }

  if (loading && !d) return <div className="flex items-center gap-2 text-muted text-[13px] py-10 justify-center"><Loader2 size={15} className="animate-spin" /> Building the scorecards from Breezeway, Homebase and guest reviews…</div>
  if (!d) return <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px]">{err || 'Could not load.'}</div>

  const ck = d.check
  // Housekeeping first; anyone with no work and no hours this month is folded away unless asked for.
  const active = d.cards.filter(c => c.cleans || c.otherTasks || c.maintenance || c.inspectionsDone || (c.hours || 0) > 0)
  const quiet = d.cards.length - active.length
  const val = (c: Card, k: SortKey): number | string | null => k === 'name' ? c.name : k === 'noClock' ? c.noClockDays.length : k === 'score' ? (ericOf(c.name)?.score ?? null) : (c as any)[k]
  const rows = (showAll ? d.cards : active).slice().sort((a, b) => {
    const x = val(a, sort.k), y = val(b, sort.k)
    if (x == null && y == null) return a.name.localeCompare(b.name)
    if (x == null) return 1
    if (y == null) return -1
    return (typeof x === 'string' ? x.localeCompare(String(y)) : (x as number) - (y as number)) * sort.dir || a.name.localeCompare(b.name)
  })
  const tot = active.reduce((s, c) => ({ cleans: s.cleans + c.cleans, turns: s.turns + c.turns, late: s.late + c.late, gN: s.gN + c.guestN, gS: s.gS + (c.guestAvg || 0) * c.guestN, hours: s.hours + (c.hours || 0) }), { cleans: 0, turns: 0, late: 0, gN: 0, gS: 0, hours: 0 })
  const H = ({ k, children, right }: { k: SortKey; children: React.ReactNode; right?: boolean }) => (
    <th className={`px-2.5 py-2 font-semibold text-[11px] uppercase tracking-wide text-muted ${right ? 'text-right' : 'text-left'}`}>
      <button onClick={() => setSort(s => ({ k, dir: s.k === k ? (s.dir === 1 ? -1 : 1) : (k === 'name' || k === 'noClock' ? 1 : -1) }))} className="inline-flex items-center gap-1 hover:text-ink">
        {children}{sort.k === k ? (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : null}
      </button>
    </th>
  )
  const okLine = (ok: boolean, text: React.ReactNode) => (
    <li className="flex items-start gap-2 text-[12.5px] text-ink"><span className={`mt-0.5 shrink-0 ${ok ? 'text-emerald-600' : 'text-amber-600'}`}>{ok ? <Check size={14} /> : <AlertTriangle size={14} />}</span><span>{text}</span></li>
  )
  const leads = ck.unmatched.filter(u => u.lead)
  const leadSeen: Record<string, boolean> = {}
  const leadNames = leads.map(u => u.name.replace(/\s+/g, ' ').trim()).filter(n => !leadSeen[n.toLowerCase()] && (leadSeen[n.toLowerCase()] = true))
  const loose = ck.unmatched.filter(u => !u.lead)
  const bz = loose.filter(u => u.source === 'breezeway')
  const hb = loose.filter(u => u.source === 'homebase')

  return (
    <div>
      {/* months */}
      <div className="flex items-center gap-1.5 flex-wrap mb-3">
        {d.months.map(m => (
          <button key={m} onClick={() => pick(m)} className={`rounded-full px-3 py-1.5 text-[12px] font-semibold border ${m === month ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:bg-app'}`}>
            {monthLabel(m, true)}{m === d.months[0] ? ' · so far' : ''}
          </button>
        ))}
        <span className="ml-auto inline-flex items-center gap-2 text-[11.5px] text-muted">
          {loading ? <Loader2 size={13} className="animate-spin" /> : null}
          Updated {when(d.computedAt)}
          <button onClick={() => post('recompute', { action: 'recompute', month })} disabled={!!busy} className={btn('ghost')} title="Rebuild this month from Breezeway, Homebase and guest reviews now. Runs by itself every night for the last three months.">
            {busy === 'recompute' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Recompute
          </button>
        </span>
      </div>
      {err ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px] mb-3">{err}</div> : null}

      {/* team totals */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-3">
        {[
          ['Departure cleans', num(ck.cleansFound), (ck.partial ? 'so far · ' : '') + num(ck.cleansCredited) + ' on someone’s card'],
          ['Ready by 4 pm', tot.turns ? pct((tot.turns - tot.late) / tot.turns) : '—', `${tot.late} of ${tot.turns} same-day turns late`],
          ['Guest cleanliness', tot.gN ? (tot.gS / tot.gN).toFixed(2) : '—', `${tot.gN} Airbnb ratings, out of 5`],
          ['Supervisor checks', num(ck.inspectionsWithClean), `${ck.scoredInspections} with item scores`],
          ['Hours', ck.homebase.cards ? num(ck.homebase.hoursCredited) : '—', ck.homebase.ok ? 'Homebase, on someone’s card' : 'Homebase incomplete'],
        ].map(([l, v, s]) => (
          <div key={l} className="rounded-2xl border border-line bg-white px-3.5 py-3">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-muted">{l}</div>
            <div className="font-serif text-[26px] leading-none text-ink mt-1.5 tabular-nums">{v}</div>
            <div className="text-[11px] text-muted mt-1">{s}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2 mb-3">
        {/* the data check */}
        <section className="rounded-2xl border border-line bg-white px-4 py-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-2">Data check · {monthLabel(month)}</div>
          <ul className="space-y-1.5">
            {okLine(!ck.cleansNobody && !bz.some(u => u.cleans), <><b>{num(ck.cleansCredited)}</b> of {num(ck.cleansFound)} departure cleans in Breezeway are on someone’s card{ck.cleansNobody ? <> · <b>{ck.cleansNobody}</b> have nobody on them</> : null}.</>)}
            {okLine(true, <><b>{num(ck.inspectionsWithClean)}</b> of {num(ck.inspectionsFound)} supervisor inspections matched to the clean they checked (within 3 days) · {ck.scoredInspections} on a scored template.</>)}
            {okLine(true, <><b>{num(ck.reviewsCredited)}</b> of {num(ck.reviewsWithCleanliness)} guest cleanliness ratings credited to the clean before that guest checked in{ck.reviewsExcluded ? <> · <b>{ck.reviewsExcluded}</b> low ones taken off because they were not about the clean (open a person to see why)</> : null}.</>)}
            {okLine(ck.homebase.ok && !hb.some(u => u.hours > 0), ck.homebase.ok ? <><b>{num(ck.homebase.hoursCredited)}</b> of {num(ck.homebase.hours)} Homebase hours are on someone’s card.</> : <>Homebase: {ck.homebase.error}. Recompute to retry.</>)}
          </ul>
          {leadNames.length ? (
            <p className="mt-2.5 text-[12px] text-muted">Supervisors and managers not in the portal yet, so their own work is not scored here: {leadNames.join(', ')}.</p>
          ) : null}
          {loose.length ? (
            <div className="mt-3 border-t border-line pt-2.5">
              <div className="text-[11.5px] text-muted mb-1.5">Names that matched nobody. Link each to the person it is, or mark it as not on the team; the portals use the same links.</div>
              <ul className="divide-y divide-line">
                {loose.slice(0, allNames ? 60 : 6).map(u => (
                  <li key={u.source + u.name} className="py-1.5">
                    <div className="flex items-center gap-2 flex-wrap text-[12.5px]">
                      <span className="font-semibold text-ink">{u.name}</span>
                      <span className="rounded-full border border-line bg-app px-1.5 text-[10.5px] text-muted">{u.source === 'breezeway' ? 'Breezeway' : 'Homebase'}</span>
                      <span className="text-muted">{[u.cleans ? `${u.cleans} clean${u.cleans === 1 ? '' : 's'}` : '', u.tasks ? `${u.tasks} task${u.tasks === 1 ? '' : 's'}` : '', u.hours ? `${u.hours} h` : ''].filter(Boolean).join(' · ')}</span>
                      <span className="ml-auto inline-flex gap-1.5">
                        <button onClick={() => setLinking(linking === u.name ? null : u.name)} className={btn('ghost')}><Link2 size={12} /> Link</button>
                        <button disabled={!!busy} onClick={() => post('ignore:' + u.name, { action: 'link', name: u.name, personKey: 'ignore', month })} className={btn('ghost')}>{busy === 'ignore:' + u.name ? <Loader2 size={12} className="animate-spin" /> : null} Not on the team</button>
                      </span>
                    </div>
                    {linking === u.name ? (
                      <div className="mt-2 flex gap-1.5 flex-wrap">
                        {d.people.map(p => (
                          <button key={p.key} disabled={!!busy} onClick={() => post('link:' + u.name, { action: 'link', name: u.name, personKey: p.key, month })} className="rounded-full border border-line bg-white px-2.5 py-1 text-[12px] hover:bg-brand-50 hover:border-brand-200">{p.name}</button>
                        ))}
                        {busy === 'link:' + u.name ? <Loader2 size={14} className="animate-spin text-muted" /> : null}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {loose.length > 6 ? <button onClick={() => setAllNames(a => !a)} className="text-[12px] font-semibold text-muted hover:text-ink mt-1">{allNames ? 'Show fewer' : `Show all ${loose.length}`}</button> : null}
            </div>
          ) : null}
        </section>

        {/* needs attention */}
        <section className="rounded-2xl border border-line bg-white px-4 py-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-2">Needs attention</div>
          {d.attention.length ? (
            <ul className="space-y-1.5">
              {d.attention.slice(0, 14).map((f, i) => (
                <li key={i} className="flex items-start gap-2 text-[12.5px] text-ink">
                  <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${f.tone === 'bad' ? 'bg-rose-500' : f.tone === 'warn' ? 'bg-amber-500' : 'bg-sky-500'}`} />
                  {f.key ? <button onClick={() => setOpen(f.key)} className="text-left hover:underline">{f.text}</button> : <span>{f.text}</span>}
                </li>
              ))}
            </ul>
          ) : <p className="text-[12.5px] text-muted flex items-center gap-2"><Check size={14} className="text-emerald-600" /> Nothing to chase this month.</p>}
          <p className="text-[11px] text-muted mt-3 flex items-start gap-1.5"><Info size={12} className="mt-0.5 shrink-0" /> Score = Eric’s housekeeper score{eric && eric !== 'off' && eric.period ? ` (${eric.period})` : ''}: speed vs budget 20 · speed vs the unit’s usual time 20 · cleanliness reviews 30 · time on task 15 · timers started 10 · turns ready 5. 70 = on target. Ranked from 10 cleans. The speed indexes under it are time taken ÷ what it should take: 0.90 or under is green, 1.10 or over is red.</p>
        </section>
      </div>

      {/* the table */}
      <div className="rounded-2xl border border-line bg-white overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead className="border-b border-line bg-app/60">
            <tr>
              <H k="name">Team member</H><H k="score">Score (Eric)</H><H k="cleans" right>Cleans</H><H k="onTime" right>By 4 pm</H>
              <H k="guestVsUnit" right>Guest vs unit</H><H k="passAvg" right>Pass</H><H k="inspected" right>Checked</H>
              <H k="hours" right>Hours</H><H k="cleansPerDay" right>Per day</H><H k="noClock" right>No punch</H>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map(c => {
              const e = ericOf(c.name)
              const tn = indexTone(e?.vsNorm), tb = indexTone(e?.vsBudget)
              const tc = (t: 'good' | 'bad' | null) => t === 'good' ? 'text-emerald-700' : t === 'bad' ? 'text-rose-700' : ''
              return (
                <tr key={c.key} onClick={() => setOpen(c.key)} className="hover:bg-app/60 cursor-pointer">
                  <td className="px-2.5 py-2"><div className="font-semibold text-ink">{c.name}</div><div className="text-[11px] text-muted">{[c.market, c.inspectionsDone ? `${c.inspectionsDone} inspections done` : '', c.maintenance ? `${c.maintenance} maintenance` : '', c.otherTasks ? `${c.otherTasks} other tasks` : ''].filter(Boolean).join(' · ')}</div></td>
                  <td className="px-2.5 py-2 whitespace-nowrap">
                    {eric === null ? <span className="text-muted text-[11.5px]">…</span>
                      : !e || e.score == null ? <span className="text-muted text-[11.5px]" title={eric === 'off' ? 'Eric’s scorecard did not load' : 'Not on Eric’s scorecard'}>—</span>
                      : <>
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-semibold ${gradeTone(e.score)}`}>{e.score}{e.ranked && e.rank ? ` · #${e.rank} ${e.market}` : ' · not ranked'}</span>
                        <div className="text-[11px] text-muted mt-0.5">unit <span className={tc(tn)}>{e.vsNorm == null ? '—' : e.vsNorm.toFixed(2)}</span> · budget <span className={tc(tb)}>{e.vsBudget == null ? '—' : e.vsBudget.toFixed(2)}</span></div>
                      </>}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{c.cleans}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{c.turns ? <>{pct(c.onTime)}<span className="text-muted text-[11px]"> /{c.turns}</span></> : '—'}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums" title={c.guestN ? `Her average ${c.guestAvg?.toFixed(2)} of 5 over ${c.guestN} stays; each unit's normal taken into account${c.guestExcluded?.length ? `; ${c.guestExcluded.length} low rating(s) not counted` : ''}` : ''}>{c.guestN && c.guestVsUnit != null ? <><span className={c.guestVsUnit >= 0.05 ? 'text-emerald-700' : c.guestVsUnit <= -0.25 ? 'text-rose-700' : ''}>{c.guestVsUnit >= 0 ? '+' : '−'}{Math.abs(c.guestVsUnit).toFixed(2)}</span><span className="text-muted text-[11px]"> /{c.guestN}</span></> : '—'}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{c.scored ? <>{pct(c.passAvg)}<span className="text-muted text-[11px]"> /{c.scored}</span></> : '—'}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{c.inspected || '—'}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{c.hours == null ? '—' : num(c.hours, 0)}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{c.cleansPerDay == null ? '—' : c.cleansPerDay.toFixed(1)}</td>
                  <td className={`px-2.5 py-2 text-right tabular-nums ${c.noClockDays.length >= 2 ? 'text-amber-700 font-semibold' : ''}`}>{c.noClockDays.length || '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {quiet ? <button onClick={() => setShowAll(s => !s)} className="mt-2 text-[12px] font-semibold text-muted hover:text-ink">{showAll ? 'Hide' : 'Show'} {quiet} with no work or hours this month</button> : null}
      <p className="text-[11px] text-muted mt-2">“/n” is how many the number is built from. Guest vs unit: how the guests’ Airbnb cleanliness ratings for her cleans compare with what each unit usually gets (+ is better), credited to the last departure clean before they checked in; low ratings that were not about the clean are not counted. Pass: share of items passed on supervisor inspections with item scores. Per day: departure cleans per day clocked in.</p>

      {open ? <HistorySheet personKey={open} name={d.cards.find(c => c.key === open)?.name || ''} onClose={() => setOpen(null)} /> : null}
    </div>
  )
}

function HistorySheet({ personKey, name, onClose }: { personKey: string; name: string; onClose: () => void }) {
  const [h, setH] = useState<Card[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    fetch('/api/training/scorecards?person=' + encodeURIComponent(personKey), { cache: 'no-store' }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); setH(j.history) }).catch(e => setErr(String(e?.message || e)))
  }, [personKey])
  useEffect(() => { const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = prev } }, [])
  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-3xl h-full bg-app overflow-y-auto p-4 sm:p-6" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 mb-4">
          <div className="min-w-0 flex-1"><div className="text-[11px] font-bold uppercase tracking-wider text-muted">Scorecard history</div><div className="font-serif text-[26px] text-ink leading-tight">{name}</div></div>
          <button onClick={onClose} className="w-9 h-9 rounded-full border border-line bg-white inline-flex items-center justify-center text-muted hover:text-ink"><X size={18} /></button>
        </div>
        {err ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px]">{err}</div> : null}
        {!h && !err ? <div className="flex items-center gap-2 text-muted text-[13px] py-10 justify-center"><Loader2 size={15} className="animate-spin" /> Loading…</div> : null}
        {h ? <ScoreHistory history={h} mode="manager" onCall={async (reviewId, call, month) => {
          const r = await fetch('/api/training/scorecards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'review', reviewId, call, month }) })
          const j = await r.json().catch(() => ({}))
          if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`)
          const k = await fetch('/api/training/scorecards?person=' + encodeURIComponent(personKey), { cache: 'no-store' }).then(x => x.json())
          if (k.ok) setH(k.history)
        }} /> : null}
      </div>
    </div>
  )
}

/** One person's months: a score/cleans chart, the month table, and the newest month's breakdown. Used on the
 *  Scorecards tab and on a person's own page (where `mode="self"` leaves out the score and the grade). */
export function ScoreHistory({ history, mode, lang = 'en', onCall }: { history: Card[]; mode: 'manager' | 'self'; lang?: 'en' | 'es'; onCall?: (reviewId: string, call: 'count' | 'exclude' | '', month: string) => Promise<void> }) {
  const [calling, setCalling] = useState<string | null>(null)
  const [callErr, setCallErr] = useState<string | null>(null)
  const call = async (id: string, c: 'count' | 'exclude' | '', month: string) => { if (!onCall) return; setCalling(id); setCallErr(null); try { await onCall(id, c, month) } catch (e: any) { setCallErr(e?.message || String(e)) } finally { setCalling(null) } }
  const es = lang === 'es'
  const [sel, setSel] = useState<string | null>(history[0]?.month || null)
  if (!history.length) return <p className="text-[13px] text-muted py-6">{es ? 'Todavía no hay meses guardados.' : 'No months on file yet.'}</p>
  const asc = history.slice().reverse()
  const top = Math.max(1, ...asc.map(c => c.cleans))
  const cur = history.find(c => c.month === sel) || history[0]
  const showScore = mode === 'manager'
  // Lighthouse's own monthly score is retired in favour of Eric's (Jon 12-17); months show the facts only.
  const showLhScore = false
  const mName = (m: string) => new Date(m + '-15T12:00:00Z').toLocaleDateString(es ? 'es-US' : 'en-US', { month: 'short', timeZone: 'UTC' })
  return (
    <div>
      {/* chart: cleans as bars, the score as a dot above each */}
      <div className="rounded-2xl border border-line bg-white px-4 pt-4 pb-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-3">{es ? 'Limpiezas por mes' : 'Cleans by month'}</div>
        <div className="flex items-end gap-1.5 h-36">
          {asc.map(c => (
            <button key={c.month} onClick={() => setSel(c.month)} className="flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1 group" title={`${c.month}: ${c.cleans} cleans`}>
              {showLhScore ? <span className={`text-[10.5px] font-semibold tabular-nums ${c.score == null ? 'text-transparent' : 'text-ink'}`}>{c.score ?? '·'}</span> : <span className="text-[10.5px] text-muted tabular-nums">{c.cleans || ''}</span>}
              <span className={`w-full rounded-t-md ${c.month === cur.month ? 'bg-brand-600' : 'bg-brand-600/20 group-hover:bg-brand-600/40'}`} style={{ height: Math.max(2, (c.cleans / top) * 100) + '%' }} />
            </button>
          ))}
        </div>
        <div className="flex gap-1.5 mt-1.5">{asc.map(c => <span key={c.month} className={`flex-1 min-w-0 text-center text-[10px] uppercase tracking-wide ${c.month === cur.month ? 'text-ink font-bold' : 'text-muted'}`}>{mName(c.month)}</span>)}</div>
      </div>

      {/* the selected month */}
      <div className="rounded-2xl border border-line bg-white px-4 py-3.5 mt-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="lh-display text-[20px] text-ink">{new Date(cur.month + '-15T12:00:00Z').toLocaleDateString(es ? 'es-US' : 'en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</div>
          {showLhScore && cur.score != null ? <span className={`rounded-full border px-2 py-0.5 text-[11.5px] font-semibold ${gradeTone(cur.score)}`}>{cur.score} · {gradeOf(cur.score)}</span> : null}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
          {[
            [es ? 'Limpiezas de salida' : 'Departure cleans', String(cur.cleans), cur.cleansPerDay != null ? `${cur.cleansPerDay.toFixed(1)} ${es ? 'por día trabajado' : 'per day worked'}` : ''],
            [es ? 'Listas antes de las 4' : 'Ready by 4 pm', cur.turns ? pct(cur.onTime) : '—', cur.turns ? `${cur.late} ${es ? 'de' : 'of'} ${cur.turns} ${es ? 'tarde' : 'late'}` : (es ? 'sin llegadas el mismo día' : 'no same-day arrivals')],
            ...(showScore ? [['Guest cleanliness', cur.guestN ? cur.guestAvg!.toFixed(2) : '—', cur.guestN ? `${cur.guestVsUnit != null ? (cur.guestVsUnit >= 0 ? '+' : '−') + Math.abs(cur.guestVsUnit).toFixed(2) + ' vs those units’ normal · ' : ''}${cur.guestN} ratings${cur.guestExcluded?.length ? ` · ${cur.guestExcluded.length} not counted` : ''}` : 'no ratings yet']] : []),
            [es ? 'Inspecciones del supervisor' : 'Supervisor checks', String(cur.inspected), cur.scored ? `${pct(cur.passAvg)} ${es ? 'aprobado' : 'passed'} · ${cur.misses} ${es ? 'fallas' : 'misses'}` : (es ? 'sin puntaje' : 'none with item scores')],
            [es ? 'Horas (Homebase)' : 'Hours (Homebase)', cur.hours == null ? '—' : num(cur.hours, 1), cur.daysWorked != null ? `${cur.daysWorked} ${es ? 'días' : 'days'}` : ''],
            [es ? 'Días sin marcar' : 'Days with no punch', String(cur.noClockDays.length), cur.noClockDays.length ? cur.noClockDays.map(x => x.slice(5)).join(', ') : (es ? 'ninguno' : 'none')],
            [es ? 'Otras tareas' : 'Other tasks', String(cur.otherTasks + cur.maintenance), cur.maintenance ? `${cur.maintenance} ${es ? 'mantenimiento' : 'maintenance'}` : ''],
            ...(cur.inspectionsDone ? [[es ? 'Inspecciones hechas' : 'Inspections done', String(cur.inspectionsDone), es ? 'como supervisor' : 'as supervisor']] : []),
          ].map(([l, v, s]) => (
            <div key={l} className="rounded-xl bg-app/70 px-3 py-2.5">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-muted">{l}</div>
              <div className="text-[22px] font-semibold leading-none text-ink mt-1 tabular-nums">{v}</div>
              {s ? <div className="text-[11px] text-muted mt-1">{s}</div> : null}
            </div>
          ))}
        </div>
        {showLhScore && cur.parts.length ? (
          <div className="mt-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">How the score is built</div>
            <ul className="space-y-1">
              {cur.parts.map(p => (
                <li key={p.key} className="flex items-center gap-2 text-[12px]">
                  <span className="w-44 shrink-0 text-ink">{p.label} <span className="text-muted">· {p.weight}%</span></span>
                  <span className="flex-1 h-2 rounded-full bg-app overflow-hidden"><span className="block h-full bg-ink" style={{ width: p.points + '%' }} /></span>
                  <span className="w-10 text-right tabular-nums text-ink">{p.points}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {/* GUEST REVIEWS — managers only (Jon, 2026-12-08). By property, the low ratings that count, and the ones
            taken off because they were not about her clean, each with the reason and a button to overrule it. */}
        {showScore && cur.byBuilding?.length ? (
          <div className="mt-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">Guest cleanliness by property · against each one’s normal</div>
            <ul className="divide-y divide-line">
              {cur.byBuilding.map(b => {
                const gap = b.avg - b.norm
                return (
                  <li key={b.building} className="py-1.5 flex items-center gap-2 text-[12px]">
                    <span className="flex-1 min-w-0 truncate text-ink font-semibold">{b.building}</span>
                    <span className="text-muted tabular-nums">{b.n} rating{b.n === 1 ? '' : 's'}</span>
                    <span className="w-24 text-right tabular-nums text-ink">{b.avg.toFixed(2)} <span className="text-muted">/ {b.norm.toFixed(2)}</span></span>
                    <span className={`w-14 text-right tabular-nums font-semibold ${gap >= 0.05 ? 'text-emerald-700' : gap <= -0.25 ? 'text-rose-700' : 'text-muted'}`}>{gap >= 0 ? '+' : '−'}{Math.abs(gap).toFixed(2)}</span>
                  </li>
                )
              })}
            </ul>
            <p className="text-[11px] text-muted mt-1">Her average / what that property usually gets (its last 12 months).</p>
          </div>
        ) : null}
        {callErr ? <p className="mt-2 text-[12px] text-rose-700">{callErr}</p> : null}
        {showScore && cur.lowStays.length ? (
          <div className="mt-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">Low ratings counted against her clean</div>
            <ul className="divide-y divide-line">
              {cur.lowStays.map((x, i) => (
                <li key={x.reviewId || i} className="py-1.5 text-[12px] flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <b className="text-ink">{x.unit}</b> <span className="text-muted">· check-in {x.checkIn.slice(5)} · {x.rating}/5{x.norm ? ` · unit usually ${x.norm.toFixed(2)}` : ''}</span>
                    {x.comment ? <div className="text-muted">“{x.comment}”</div> : null}
                    {x.reason ? <div className="text-[11px] text-muted">{x.by === 'manager' ? 'You counted it' : 'Read as'}: {x.reason}</div> : null}
                  </div>
                  {onCall && x.reviewId ? <button disabled={!!calling} onClick={() => call(x.reviewId!, 'exclude', cur.month)} className="shrink-0 rounded-full border border-line bg-white px-2.5 py-1 text-[11.5px] font-semibold hover:bg-app">{calling === x.reviewId ? <Loader2 size={12} className="animate-spin" /> : 'Don’t count'}</button> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {showScore && cur.guestExcluded?.length ? (
          <div className="mt-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">Not counted · not about her clean</div>
            <ul className="divide-y divide-line">
              {cur.guestExcluded.map(x => (
                <li key={x.reviewId} className="py-1.5 text-[12px] flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <b className="text-ink">{x.unit}</b> <span className="text-muted">· check-in {x.checkIn.slice(5)} · {x.rating}/5</span>
                    <div className="text-ink">{x.reason || 'Not about the clean'} <span className="text-[11px] text-muted">· {x.by === 'manager' ? 'your call' : x.by === 'ai' ? 'read by AI' : 'from the tags'}</span></div>
                    {x.comment ? <div className="text-muted">“{x.comment}”</div> : null}
                  </div>
                  {onCall ? <button disabled={!!calling} onClick={() => call(x.reviewId, 'count', cur.month)} className="shrink-0 rounded-full border border-line bg-white px-2.5 py-1 text-[11.5px] font-semibold hover:bg-app">{calling === x.reviewId ? <Loader2 size={12} className="animate-spin" /> : 'Count it'}</button> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {/* every month */}
      <div className="rounded-2xl border border-line bg-white overflow-x-auto mt-3">
        <table className="w-full text-[12px]">
          <thead className="border-b border-line bg-app/60 text-[10.5px] uppercase tracking-wide text-muted">
            <tr>
              <th className="px-2.5 py-2 text-left">{es ? 'Mes' : 'Month'}</th>
              {showLhScore ? <th className="px-2.5 py-2 text-left">Score</th> : null}
              <th className="px-2.5 py-2 text-right">{es ? 'Limpiezas' : 'Cleans'}</th><th className="px-2.5 py-2 text-right">{es ? 'Antes 4' : 'By 4 pm'}</th>
              {showScore ? <th className="px-2.5 py-2 text-right">Guest vs unit</th> : null}<th className="px-2.5 py-2 text-right">{es ? 'Aprob.' : 'Pass'}</th><th className="px-2.5 py-2 text-right">{es ? 'Horas' : 'Hours'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {history.map(c => (
              <tr key={c.month} onClick={() => setSel(c.month)} className={`cursor-pointer ${c.month === cur.month ? 'bg-app/70' : 'hover:bg-app/40'}`}>
                <td className="px-2.5 py-1.5 font-semibold text-ink">{new Date(c.month + '-15T12:00:00Z').toLocaleDateString(es ? 'es-US' : 'en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}</td>
                {showLhScore ? <td className="px-2.5 py-1.5">{c.score != null ? <span className={`rounded-full border px-1.5 text-[11px] font-semibold ${gradeTone(c.score)}`}>{c.score}</span> : <span className="text-muted">—</span>}</td> : null}
                <td className="px-2.5 py-1.5 text-right tabular-nums">{c.cleans}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{c.turns ? pct(c.onTime) : '—'}</td>
                {showScore ? <td className="px-2.5 py-1.5 text-right tabular-nums">{c.guestN && c.guestVsUnit != null ? `${c.guestVsUnit >= 0 ? '+' : '−'}${Math.abs(c.guestVsUnit).toFixed(2)}` : '—'}</td> : null}
                <td className="px-2.5 py-1.5 text-right tabular-nums">{c.scored ? pct(c.passAvg) : '—'}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{c.hours == null ? '—' : num(c.hours, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
