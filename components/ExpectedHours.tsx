'use client'
// EXPECTED HOURS (Jon 12-30): "how many hours those girls should be working for the day so that they can communicate
// on the front end." One market, one day: each cleaner's expected hours (Eric's DRR unit times with the allowance
// added back, rounded to 15 minutes), the units behind it, the cleans nobody has yet, and units with no DRR number.
// Read-only. ?date=YYYY-MM-DD&market=Miami|Broward|North (both kept in the URL so the Slack link opens the same view).
import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { hm, short, withAllow, dollars } from '@/lib/expected-hours-rules'

const NAVY = '#0A175F', SAND = '#F3EADB', SLATE = '#6D7480'
const MARKETS = ['Miami', 'Broward', 'North']
const mkLabel = (m: string) => (m === 'North' ? 'Palm Beach' : m)
type Clean = { id: string; unit: string; min: number | null; share: number; done: boolean; held?: string; dup?: boolean; est?: boolean; estFrom?: string }
type Day = { ok: boolean; error?: string; date: string; market: string; allow: number; people: { name: string; cleans: Clean[]; cleanMin: number; expectedMin: number }[]; unassigned: { cleans: Clean[]; cleanMin: number; expectedMin: number }; missing: { id: string; unit: string }[]; complete: boolean; total: { cleans: number; cleanMin: number; expectedMin: number }; drrSyncedAt: string | null; drrOk: boolean; rate: number | null }
const tomorrowET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + 86400000))
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const dayLabel = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })

export function ExpectedHours() {
  const sp = useSearchParams(), router = useRouter()
  const qd = sp.get('date') || '', qm = sp.get('market') || ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : tomorrowET()
  const market = MARKETS.includes(qm) ? qm : 'Miami'
  const [d, setD] = useState<Day | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let dead = false
    setD(null); setErr(null)
    fetch(`/api/expected-hours?date=${date}&market=${market}`, { cache: 'no-store' }).then(r => r.json()).then(j => { if (dead) return; if (!j?.ok) setErr(j?.error || 'Could not load.'); else setD(j) }).catch(() => { if (!dead) setErr('Could not load.') })
    return () => { dead = true }
  }, [date, market])
  const go = (dt: string, mk: string) => router.replace(`/schedule/expected-hours?date=${dt}&market=${mk}`)
  const pct = d ? Math.round(d.allow * 100) : 20
  return (
    <div className="max-w-3xl">
      <header className="mb-4">
        <p className="text-[11px] uppercase tracking-[0.18em] text-muted font-semibold">Scheduler</p>
        <h1 className="text-2xl font-bold text-ink mt-1 tracking-tight">Expected hours · {mkLabel(market)} · {dayLabel(date)}</h1>
        <p className="text-[13px] text-muted mt-1">Each cleaner&apos;s day from the unit times in Eric&apos;s KPI scorecard{pct > 0 ? <>, divided by {(1 - pct / 100).toFixed(2)} (setting expected_hours.allow {pct}%)</> : <>, used as they are</>}. Travel is already inside Eric&apos;s times, so nothing else is added. Rounded to 15 minutes. Departure cleans only; a shared clean is split evenly.{d && d.rate ? ` Dollars are estimates at $${d.rate.toFixed(2)} an hour.` : d ? ' No pay rate is set for this market yet, so no dollars.' : ''}</p>
      </header>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button onClick={() => go(addDays(date, -1), market)} className="h-8 rounded-lg border border-line bg-white px-2.5 text-[12.5px]">Previous day</button>
        <input type="date" value={date} onChange={e => e.target.value && go(e.target.value, market)} className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px]" />
        <button onClick={() => go(addDays(date, 1), market)} className="h-8 rounded-lg border border-line bg-white px-2.5 text-[12.5px]">Next day</button>
        <div className="ml-auto flex gap-1">{MARKETS.map(m => <button key={m} onClick={() => go(date, m)} className="h-8 rounded-lg px-3 text-[12.5px] font-semibold" style={m === market ? { background: NAVY, color: '#fff' } : { background: SAND, color: NAVY }}>{mkLabel(m)}</button>)}</div>
      </div>
      {err ? <p className="text-[13px]" style={{ color: SLATE }}>{err}</p> : !d ? <p className="text-[13px] text-muted">Loading…</p> : (
        <div className="flex flex-col gap-3">
          {!d.drrOk && <p className="rounded-xl p-3 text-[13px]" style={{ background: SAND, color: NAVY }}>Eric&apos;s KPI scorecard has not synced, so no unit has a time yet.</p>}
          <section className="rounded-2xl border border-line bg-white p-4">
            <div className="flex items-baseline justify-between"><h2 className="text-[14px] font-semibold text-ink">{d.people.length} cleaner{d.people.length === 1 ? '' : 's'} · {d.total.cleans} clean{d.total.cleans === 1 ? '' : 's'}</h2><span className="text-[13px] font-semibold tabular-nums" style={{ color: NAVY }}>{hm(d.total.expectedMin)} in all</span></div>
            {d.complete ? <p className="text-[12px] text-muted mt-0.5">Every clean has a cleaner.</p> : null}
          </section>
          {d.people.map(p => (
            <section key={p.name} className="rounded-2xl border border-line bg-white p-4">
              <div className="flex items-baseline justify-between"><h3 className="text-[14px] font-semibold text-ink">{p.name}</h3><span className="text-[15px] font-bold tabular-nums" style={{ color: NAVY }}>{hm(p.expectedMin)}</span></div>
              <p className="text-[12px] text-muted">{p.cleans.length} clean{p.cleans.length === 1 ? '' : 's'} · {short(p.cleanMin)} cleaning time{d.rate ? ` · $${dollars(p.expectedMin, d.rate)} labor est.` : ''}</p>
              <ul className="mt-2 divide-y divide-[#EEF0F4]">{p.cleans.map(c => <Row key={c.id} c={c} allow={d.allow} rate={d.rate} />)}</ul>
            </section>))}
          {d.unassigned.cleans.length > 0 && (
            <section className="rounded-2xl border bg-white p-4" style={{ borderColor: NAVY }}>
              <div className="flex items-baseline justify-between"><h3 className="text-[14px] font-semibold text-ink">Nobody on it yet</h3><span className="text-[15px] font-bold tabular-nums" style={{ color: NAVY }}>{hm(d.unassigned.expectedMin)}</span></div>
              <ul className="mt-2 divide-y divide-[#EEF0F4]">{d.unassigned.cleans.map(c => <Row key={c.id} c={c} allow={d.allow} rate={d.rate} />)}</ul>
            </section>)}
          {d.missing.length > 0 && (
            <section className="rounded-2xl p-4" style={{ background: SAND }}>
              <h3 className="text-[13px] font-semibold" style={{ color: NAVY }}>No time in Eric&apos;s scorecard ({d.missing.length})</h3>
              <p className="text-[12px] mt-0.5" style={{ color: SLATE }}>These cleans add nothing to anyone&apos;s hours until the unit gets a time: {d.missing.map(m => m.unit).join(', ')}.</p>
            </section>)}
          {(() => { const est = [...d.people.flatMap(p => p.cleans), ...d.unassigned.cleans].filter(c => c.estFrom); const units = Array.from(new Set(est.map(c => c.unit))); return units.length > 0 ? (
            <section className="rounded-2xl p-4" style={{ background: SAND }}>
              <h3 className="text-[13px] font-semibold" style={{ color: NAVY }}>Estimated, not in Eric&apos;s scorecard yet ({units.length})</h3>
              <p className="text-[12px] mt-0.5" style={{ color: SLATE }}>These units borrow the time of the same-size units in their building until Eric adds them: {units.join(', ')}.</p>
            </section>) : null })()}
          {d.drrSyncedAt ? <p className="text-[11.5px] text-muted">Unit times synced {new Date(d.drrSyncedAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET.</p> : null}
        </div>)}
    </div>
  )
}

function Row({ c, allow, rate }: { c: Clean; allow: number; rate: number | null }) {
  // Each unit: Eric's cleaning time, then the time on the clock with the allowance, then the labor dollars (est.).
  const exp = c.min == null ? null : withAllow(c.min * c.share, allow)
  const usd = exp == null ? null : dollars(exp, rate)
  return (
    <li className="flex items-center justify-between py-1.5 text-[13px]">
      <span className="text-ink">{c.unit}{c.share < 1 ? <span className="text-muted"> · shared, 1/{Math.round(1 / c.share)}</span> : null}{c.done ? <span className="text-muted"> · done</span> : null}{c.held ? <span className="text-muted"> · on supervisor ({c.held.split(/\s+/)[0]})</span> : null}{c.dup ? <span className="font-semibold" style={{ color: NAVY }}> · possible duplicate</span> : null}{c.est ? <span className="text-muted"> · est. ({c.estFrom || 'sides added'})</span> : null}</span>
      <span className="tabular-nums text-muted">{c.min == null || exp == null ? 'no time' : `${short(c.min * c.share)} cleaning · ${short(exp)} on the clock${usd != null ? ` · $${usd} est.` : ''}`}</span>
    </li>
  )
}
