'use client'
// GARDEN → REPORTS → HOUSEKEEPING: minutes per occupied room (lib/garden/mpor, /api/garden/mpor).
// Jon, 2026-12-11: "An important KPI is minutes per room". Hazel's rules: the headline counts room attendants
// only; "All HK labor" adds housepersons and laundry; arrival touch-ups sit beside it; the target is provisional
// and moves with the mix. The tile and trend are hotel-level. The table is a manager view: first names, no
// colours, no over/under marks, never ranked.
import { useCallback, useEffect, useState } from 'react'

type Win = { days: number; rooms: number; estimated?: number; mpor: number | null; mporEst?: number | null; allMpor: number | null; target: number | null }
type Day = { date: string; attMin: number; supportMin: number; partial: boolean; serviced: number; departures: number; stayovers: number; other: number; arrivals: number; noName: number; punchedRooms: number; contractRooms: number; estStayovers?: number; mpor: number | null; allMpor: number | null; target: number | null; mporEst?: number | null; allMporEst?: number | null }
type Data = {
  ok: boolean; error?: string; scope: Scope; from: string; to: string; today: string
  day: Day | null; avg7: Win; avg30: Win; range: Win
  rangeRooms: { serviced: number; departures: number; stayovers: number; other: number; arrivals: number; noName: number; punchedRooms: number; contractRooms: number; estStayovers?: number }
  trend: { date: string; mpor: number | null; allMpor: number | null; target: number | null; serviced: number; partial: boolean }[]
  people: { name: string; hours: number; days: number; rooms: number; departures: number; stayovers: number; other: number; mpor: number | null; contract: boolean; costPerRoom?: number | null; rateKnown?: boolean }[]
  /** Only present for logins that may see money. */
  labor?: { coverage: number; supportCoverage: number; unratedAttendants: number; attendants: number; costPerRoom: number | null; allCostPerRoom: number | null; sample: { costPerRoom: number; attendants: number; rooms: number } | null } | null
  gaps: { date: string; rooms: number; roles: string[] }[]
  roles: { role: string; cls: string; punches: number; hours: number }[]
  unmatched?: { name: string; rooms: number }[]
  shortPunches?: { date: string; first: string; role: string; minutes: number }[]
  hoursFrom: string | null
}
type Scope = 'all' | 'garden' | 'botanica'
const SIDES: [Scope, string][] = [['all', 'Whole property'], ['garden', 'Garden'], ['botanica', 'Botanica']]
const RANGES: [number, string][] = [[1, 'Yesterday'], [7, 'Last 7 days'], [30, 'Last 30 days']]
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const usd = (n: number | null | undefined) => n == null ? '—' : '$' + n.toFixed(2)
const fmt = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
const m = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n)} min`)
const CLS: Record<string, string> = { attendant: 'Room attendant (headline)', support: 'Houseperson / laundry (all HK labor)', other: 'Not counted' }

function Trend({ points }: { points: Data['trend'] }) {
  const W = 640, H = 140, pad = 24
  const vals = points.flatMap(p => [p.mpor, p.target]).filter((v): v is number => v != null)
  if (!vals.length) return <div className="text-[12.5px] text-muted py-6">No days with both hours and rooms yet.</div>
  const max = Math.max(...vals) * 1.15, n = points.length
  const x = (i: number) => pad + (i * (W - 2 * pad)) / Math.max(1, n - 1)
  const y = (v: number) => H - pad - (v / max) * (H - 2 * pad)
  const line = (k: 'mpor' | 'target') => { let d = '', pen = false; points.forEach((p, i) => { const v = p[k]; if (v == null) { pen = false; return } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1) + ' '; pen = true }); return d }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Minutes per occupied room, last 60 days">
      <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke="currentColor" className="text-line" />
      <path d={line('target')} fill="none" stroke="#9CA3AF" strokeDasharray="4 4" strokeWidth={1.5} />
      <path d={line('mpor')} fill="none" stroke="#0A175F" strokeWidth={2} />
      {points.map((p, i) => p.mpor != null ? <circle key={p.date} cx={x(i)} cy={y(p.mpor)} r={2.2} fill="#0A175F"><title>{`${fmt(p.date)}: ${Math.round(p.mpor)} min · ${p.serviced} rooms${p.target != null ? ` · target ${Math.round(p.target)}` : ''}`}</title></circle> : null)}
      <text x={pad} y={H - 6} fontSize={10} fill="#6B7280">{fmt(points[0].date)}</text>
      <text x={W - pad} y={H - 6} fontSize={10} fill="#6B7280" textAnchor="end">{fmt(points[n - 1].date)}</text>
    </svg>
  )
}

export function GardenMpor() {
  const [scope, setScope] = useState<Scope>('all')
  const [span, setSpan] = useState(7)
  const [d, setD] = useState<Data | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true)
    try { const r = await fetch(`/api/garden/mpor?scope=${scope}&span=${span}`, { cache: 'no-store' }); setD(await r.json()) }
    catch (e: any) { setD({ ok: false, error: String(e?.message || e) } as any) }
    setBusy(false)
  }, [scope, span])
  useEffect(() => { load() }, [load])

  const pill = (on: boolean) => 'px-3 font-semibold border-l border-line first:border-l-0 ' + (on ? 'bg-ink text-white' : 'bg-white text-muted hover:text-ink')
  const whole = scope === 'all'
  const day = d?.day
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="inline-flex rounded-lg border border-line overflow-hidden text-[12.5px] h-8">
          {SIDES.map(([k, l]) => <button key={k} onClick={() => setScope(k)} className={pill(scope === k)}>{l}</button>)}
        </div>
        <div className="inline-flex rounded-lg border border-line overflow-hidden text-[12.5px] h-8">
          {RANGES.map(([k, l]) => <button key={k} onClick={() => setSpan(k)} className={pill(span === k)}>{l}</button>)}
        </div>
        {busy ? <span className="text-[12px] text-muted">Loading…</span> : null}
      </div>
      {d && !d.ok ? <div className="text-[13px] text-red-700">{d.error || 'Could not load.'}</div> : null}
      {d?.ok ? (
        <>
          <div className="rounded-xl border border-line bg-white p-4">
            <div className="text-[12px] uppercase tracking-wide text-muted">Minutes per occupied room · attendants who clock in · {day ? fmt(day.date) : '—'} <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-amber-800 normal-case tracking-normal">Provisional</span></div>
            <div className="flex items-end gap-6 flex-wrap mt-1">
              <div className="text-[34px] leading-none text-ink">{whole ? m(day?.mpor) : '—'}{day?.partial ? <span className="text-[12px] text-muted ml-2">partial (a punch is still open)</span> : null}</div>
              <div className="text-[13px] text-ink space-y-0.5">
                <div>7-day avg <b>{m(d.avg7.mpor)}</b> · 30-day avg <b>{m(d.avg30.mpor)}</b></div>
                <div>Target <b>{m(day?.target ?? d.avg7.target)}</b> <span className="text-muted">(provisional: 30 per departure, 15 per stayover)</span></div>
                {whole && day?.estStayovers && day.mporEst != null ? <div>With <b>{day.estStayovers}</b> estimated stayovers counted <b>{m(day.mporEst)}</b> <span className="text-muted">(estimate only, not in the headline until the stayover policy is confirmed)</span></div> : null}
                <div>All HK labor per occupied room <b>{whole ? m(day?.allMpor) : '—'}</b> <span className="text-muted">(attendants + housepersons + laundry, over rooms not by contract staff)</span></div>
              </div>
            </div>
            {day ? <div className="text-[12.5px] text-ink mt-2">Counted: {day.punchedRooms} rooms cleaned by attendants who clocked in{day.estStayovers ? <> · <b>{day.estStayovers}</b> more stayovers <i>estimated</i> (in house, not skipped, not logged as cleaned), shown on their own line only</> : null} · Rooms by contract staff: <b>{day.contractRooms}</b> (no clock time){day.serviced ? `, ${Math.round((day.contractRooms / day.serviced) * 100)}% of rooms` : ''}</div> : null}
            {day ? <div className="text-[12.5px] text-muted mt-1">{day.serviced} rooms logged as serviced ({day.departures} departures, {day.stayovers} stayovers, {day.other} other){day.estStayovers ? ` + ${day.estStayovers} estimated stayovers` : ''} · {day.arrivals} arrival touch-ups not counted · {day.serviced ? Math.round((day.noName / day.serviced) * 100) : 0}% of rooms have no attendant name</div> : null}
            {!whole ? <div className="text-[12.5px] text-muted mt-1">Homebase hours aren&apos;t split between Garden and Botanica, so minutes per room is a whole-property number. This side shows its rooms only.</div> : null}
          </div>

          {d.labor ? (
            <div className="rounded-xl border border-line bg-white p-4">
              <div className="text-[12px] uppercase tracking-wide text-muted">Labor cost per occupied room · {fmt(d.from)} to {fmt(d.to)} · visible only to logins that can see money</div>
              <div className="flex items-end gap-6 flex-wrap mt-1">
                <div className="text-[34px] leading-none text-ink">{usd(d.labor.costPerRoom)}</div>
                <div className="text-[13px] text-ink space-y-0.5">
                  <div>All HK labor per occupied room <b>{usd(d.labor.allCostPerRoom)}</b> <span className="text-muted">(attendants + housepersons + laundry)</span></div>
                  <div className="text-muted">Hours × the wage rate in Homebase. Rates cover <b className="text-ink">{Math.round(d.labor.coverage * 100)}%</b> of attendant hours{d.labor.supportCoverage < 1 ? ` and ${Math.round(d.labor.supportCoverage * 100)}% of houseperson/laundry hours` : ''}; a figure shows once it reaches 90%.</div>
                  {d.labor.costPerRoom == null && d.labor.sample ? <div>Sample: <b>{usd(d.labor.sample.costPerRoom)}</b> per room across the {d.labor.sample.attendants} attendant{d.labor.sample.attendants === 1 ? '' : 's'} with a rate ({d.labor.sample.rooms} rooms). Not the hotel figure.</div> : null}
                  {d.labor.unratedAttendants ? <div className="text-muted">{d.labor.unratedAttendants} of {d.labor.attendants} attendants have no wage rate in Homebase. Add their rates there and this fills in on the next sync.</div> : null}
                </div>
              </div>
            </div>
          ) : null}

          <div className="rounded-xl border border-line bg-white p-4">
            <div className="text-[12px] uppercase tracking-wide text-muted mb-1">Last 60 days · whole property <span className="normal-case">(solid: minutes per room · dashed: provisional target)</span></div>
            <Trend points={d.trend} />
            {d.hoursFrom ? <div className="text-[12px] text-muted">Homebase hours start {fmt(d.hoursFrom)}.</div> : <div className="text-[12px] text-muted">No Homebase hours loaded yet.</div>}
          </div>

          <div className="rounded-xl border border-line bg-white p-4">
            <div className="text-[12px] uppercase tracking-wide text-muted mb-2">By attendant · {fmt(d.from)} to {fmt(d.to)} · manager view</div>
            <table className="w-full text-[13px]">
              <thead><tr className="text-left text-muted text-[12px]"><th className="py-1">Attendant</th><th className="text-right">Paid hours</th><th className="text-right">Days</th><th className="text-right">Rooms</th><th className="text-right">Departures</th><th className="text-right">Stayovers</th><th className="text-right">Other</th>{whole ? <th className="text-right">Min / room</th> : null}{whole && d.labor ? <th className="text-right">Labor $ / room</th> : null}</tr></thead>
              <tbody>
                {d.people.map(p => (
                  <tr key={p.name} className="border-t border-line"><td className="py-1">{p.name}{p.contract ? <span className="text-muted"> · contract, no clock time</span> : null}</td><td className="text-right">{p.hours || '—'}</td><td className="text-right">{p.days || '—'}</td><td className="text-right">{p.rooms || '—'}</td><td className="text-right">{p.departures}</td><td className="text-right">{p.stayovers}</td><td className="text-right">{p.other}</td>{whole ? <td className="text-right">{m(p.mpor)}</td> : null}{whole && d.labor ? <td className="text-right">{p.contract ? <span className="text-muted">no clock time, rate unknown</span> : p.costPerRoom != null ? usd(p.costPerRoom) : <span className="text-muted">no rate in Homebase</span>}</td> : null}</tr>
                ))}
                {!d.people.length ? <tr><td colSpan={9} className="py-2 text-muted">No attendant hours or named rooms in this range.</td></tr> : null}
              </tbody>
            </table>
            <div className="text-[12px] text-muted mt-2">Rooms count when the clean names the attendant. {d.rangeRooms.contractRooms} of {d.rangeRooms.serviced} rooms were cleaned by contract staff (no clock time), so they sit outside minutes per room. {d.rangeRooms.noName} of {d.rangeRooms.serviced} rooms in this range have no name, so they count in the hotel total only.{d.rangeRooms.estStayovers ? ` ${d.rangeRooms.estStayovers} stayovers were estimated (not logged); they are shown on their own line and are not in minutes per room.` : ''} Stayovers are estimated from the daily due list until logged stayovers reach 90% of it for a week.</div>
          </div>

          {d.gaps.length || d.roles.length || d.unmatched?.length || d.shortPunches?.length ? (
            <details className="rounded-xl border border-line bg-white p-4 text-[12.5px]">
              <summary className="cursor-pointer text-ink font-semibold">Data checks ({d.gaps.length} day{d.gaps.length === 1 ? '' : 's'} with rooms but no attendant hours · {d.roles.length} Homebase roles · {d.unmatched?.length || 0} names with no match · {d.shortPunches?.length || 0} punches under 15 min)</summary>
              {d.unmatched?.length ? <div className="mt-2"><b>Names with no match</b> <span className="text-muted">(a Cloudbeds name that matches no one who clocked in; add an alias, or they count as contract)</span><ul className="mt-1 space-y-0.5">{d.unmatched.map(u => <li key={u.name}>{u.name}: {u.rooms} room{u.rooms === 1 ? '' : 's'}</li>)}</ul></div> : null}
              {d.shortPunches?.length ? <div className="mt-2"><b>Punches under 15 minutes</b> <span className="text-muted">(left out of the minutes)</span><ul className="mt-1 space-y-0.5">{d.shortPunches.map((p, i) => <li key={i}>{fmt(p.date)}: {p.first}, {p.role || 'no role'}, {p.minutes} min</li>)}</ul></div> : null}
              {d.gaps.length ? <ul className="mt-2 space-y-0.5">{d.gaps.map(g => <li key={g.date}>{fmt(g.date)}: {g.rooms} rooms, punched roles: {g.roles.join(', ') || 'none'}</li>)}</ul> : null}
              <table className="mt-3 w-full"><thead><tr className="text-left text-muted"><th>Homebase role</th><th>Counted as</th><th className="text-right">Hours</th></tr></thead>
                <tbody>{d.roles.map(r => <tr key={r.role} className="border-t border-line"><td className="py-0.5">{r.role}</td><td>{CLS[r.cls] || r.cls}</td><td className="text-right">{r.hours}</td></tr>)}</tbody></table>
            </details>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
