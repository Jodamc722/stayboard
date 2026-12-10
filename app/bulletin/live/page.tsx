'use client'
// BULLETIN LIVE MODE (Jon, 2026-12-09): "move it to another screen … like a screen saver … live button, real
// stats, live data, live dashboard for the day" and "should show incoming calls, answer time, message
// response time etc". LEADERS ONLY (the API refuses anyone else); opened from the Live button on the
// Bulletin band as its own window so it can be dragged to a second monitor. Refreshes every 60s, keeps the
// screen awake (Wake Lock) and has a Fullscreen button. People status lives here and NEVER on /bulletin/tv.
import { useCallback, useEffect, useRef, useState } from 'react'
import { TODAY_URL, type TodayRes } from '@/components/command/BulletinSections'

type Live = {
  ok: boolean; error?: string; today: string; asOf: string
  live: { tone: 'green' | 'amber'; old: string[] }
  sources: { source: string; at: string | null }[]
  phones: { inbound: number; answered: number; missed: number; hangup: number; outbound: number; medianAnswerSec: number | null; longestAnswerSec: number | null; byHour: number[]; lastHour: number
    notCalledBack: { id: string; who: string; number: string; ageMin: number; result: string }[]; answeredBy: { who: string; n: number }[] }
  messages: { waiting: number; oldestWaitMin: number | null; list: { unit: string; guest: string; waitMin: number; overdue: boolean }[]; truncated: boolean
    medianFirstMin: number | null; withinSla: number | null; slaCount: number; inToday: number | null; outToday: number | null }
  people: { rows: { name: string; status: 'working' | 'available' | 'not_in' | 'done'; detail: string; minutes?: number }[]; homebaseOk: boolean }
}

const clock = (iso?: string | null) => { if (!iso) return '–'; try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return '–' } }
const hm = (iso?: string | null) => { if (!iso) return 'unknown'; try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return 'unknown' } }
const mins = (m: number | null | undefined) => m == null ? '–' : m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
const secs = (s: number | null | undefined) => s == null ? '–' : s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's'

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-2xl border border-line bg-white p-5 min-w-0"><h2 className="text-[13px] font-bold uppercase tracking-wider text-muted mb-3">{title}</h2>{children}</section>
}
function Big({ v, label, tone }: { v: React.ReactNode; label: string; tone?: 'amber' | 'emerald' }) {
  return <div className="min-w-0"><div className={'lh-display text-[40px] leading-none tabular-nums ' + (tone === 'amber' ? 'text-amber-700' : tone === 'emerald' ? 'text-emerald-700' : 'text-ink')}>{v}</div><div className="text-[13px] text-muted mt-1">{label}</div></div>
}
const STATUS: Record<string, { label: string; cls: string }> = {
  working: { label: 'Working', cls: 'bg-emerald-50 text-emerald-800' },
  available: { label: 'Available', cls: 'bg-sky-50 text-sky-800' },
  not_in: { label: 'Not in yet', cls: 'bg-slate-100 text-slate-700' },
  done: { label: 'Done for the day', cls: 'bg-slate-50 text-muted' },
}

export default function BulletinLive() {
  const [d, setD] = useState<Live | null>(null)
  const [t, setT] = useState<TodayRes | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([fetch('/api/command/bulletin/live', { cache: 'no-store' }), fetch(TODAY_URL, { cache: 'no-store' }).then(r => r.json()).catch(() => null)])
      const j = await a.json().catch(() => ({}))
      if (!a.ok || !j.ok) { setErr(j.error || 'Could not load'); return }
      setD(j); setErr('')
      if (b?.ok) setT(b)
    } catch (e: any) { setErr(String(e?.message || e)) }
  }, [])
  useEffect(() => { load(); const id = setInterval(load, 60_000); return () => clearInterval(id) }, [load])
  // keep the screen awake while this is open
  const lock = useRef<any>(null)
  useEffect(() => {
    const get = async () => { try { if ((navigator as any).wakeLock && document.visibilityState === 'visible') lock.current = await (navigator as any).wakeLock.request('screen') } catch { /* not allowed: the screen may sleep */ } }
    get()
    const vis = () => { if (document.visibilityState === 'visible') get() }
    document.addEventListener('visibilitychange', vis)
    return () => { document.removeEventListener('visibilitychange', vis); try { lock.current?.release?.() } catch { /* fine */ } }
  }, [])
  const full = () => { try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen() } catch { /* not supported */ } }

  if (!d) return <div className="fixed inset-0 z-[60] bg-slate-50 flex items-center justify-center text-[20px] text-muted">{err || 'Loading live mode…'}</div>
  const p = d.phones, m = d.messages
  const maxH = Math.max(1, ...p.byHour)
  const hourNow = (() => { try { return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date())) } catch { return 23 } })()
  const notClean = (t?.needs || []).filter(n => n.key.startsWith('arr:'))
  return (
    <div className="fixed inset-0 z-[60] bg-slate-50 overflow-y-auto p-6">
      <header className="flex items-center gap-4 mb-5">
        <div className="lh-display text-[34px] leading-none text-ink">Live</div>
        <span title={(d.sources || []).map(s => s.source + ': ' + hm(s.at)).join(' · ')} className={'inline-flex items-center gap-2 rounded-full px-3 h-8 text-[14px] font-semibold ' + (d.live.tone === 'green' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800')}>
          <span className={'w-2.5 h-2.5 rounded-full ' + (d.live.tone === 'green' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500')} />
          live · updated {clock(d.asOf)}{d.live.old.length ? ' · ' + d.live.old.join(', ') + ' older than 15 min' : ''}
        </span>
        {err && <span className="text-[13px] text-amber-700">Reconnecting…</span>}
        <span className="flex-1" />
        <button onClick={full} className="rounded-lg border border-line bg-white px-3 h-9 text-[14px] font-semibold text-ink hover:border-ink/40">Fullscreen</button>
      </header>

      <div className="grid xl:grid-cols-2 gap-5">
        <Card title="Phones today">
          <div className="grid grid-cols-4 gap-4">
            <Big v={p.inbound} label="Calls in" />
            <Big v={p.answered} label="Answered" tone="emerald" />
            <Big v={p.missed} label="Missed" tone={p.missed ? 'amber' : undefined} />
            <Big v={p.hangup} label="Hung up" />
          </div>
          <div className="grid grid-cols-3 gap-4 mt-4">
            <Big v={secs(p.medianAnswerSec)} label="Median answer time" />
            <Big v={secs(p.longestAnswerSec)} label="Longest today" />
            <Big v={p.lastHour} label="Calls, last hour" />
          </div>
          <div className="flex items-end gap-1 h-16 mt-4" aria-label="Calls by hour today">
            {p.byHour.slice(6, Math.max(7, hourNow + 1)).map((n, i) => <div key={i} title={(i + 6) + ':00 · ' + n} className="flex-1 bg-ink/70 rounded-t" style={{ height: Math.max(2, Math.round(60 * n / maxH)) + 'px' }} />)}
          </div>
          <div className="grid grid-cols-2 gap-5 mt-4 text-[14px]">
            <div>
              <div className="font-semibold text-ink mb-1">Not called back yet</div>
              {p.notCalledBack.length ? <ul className="space-y-0.5">{p.notCalledBack.map(c => <li key={c.id}>{c.who} <span className="text-muted">{c.number} · {mins(c.ageMin)} ago</span></li>)}</ul> : <div className="text-muted">All called back.</div>}
            </div>
            <div>
              <div className="font-semibold text-ink mb-1">Who answered</div>
              {p.answeredBy.length ? <ul className="space-y-0.5">{p.answeredBy.map(a => <li key={a.who}>{a.who} <span className="text-muted">· {a.n}</span></li>)}</ul> : <div className="text-muted">No calls answered yet.</div>}
            </div>
          </div>
        </Card>

        <Card title="Guest messages">
          <div className="grid grid-cols-4 gap-4">
            <Big v={m.waiting} label={'Waiting now' + (m.truncated ? ' (1,000+)' : '')} tone={m.waiting ? 'amber' : 'emerald'} />
            <Big v={mins(m.oldestWaitMin)} label="Longest wait" />
            <Big v={m.medianFirstMin == null ? '–' : m.medianFirstMin + 'm'} label="Median first reply today" />
            <Big v={m.withinSla == null ? '–' : m.withinSla + '%'} label={'Within 1h SLA (' + m.slaCount + ')'} />
          </div>
          <div className="text-[14px] text-muted mt-3">Today: {m.inToday ?? '–'} in from guests · {m.outToday ?? '–'} out from the team (not automated)</div>
          {m.list.length > 0 && (
            <ul className="mt-3 text-[14px] space-y-0.5">
              {m.list.map((w, i) => <li key={i} className="flex gap-2"><span className="font-semibold text-ink">{w.unit}</span><span>{w.guest}</span><span className={w.overdue ? 'text-amber-700' : 'text-muted'}>· waiting {mins(w.waitMin)}</span></li>)}
            </ul>
          )}
        </Card>

        <Card title="The day">
          {t ? (
            <>
              <div className="grid grid-cols-3 gap-4">
                <Big v={<>{t.band.cleans.done}<span className="text-[22px] text-muted"> / {t.band.cleans.due}</span></>} label="Cleans done" />
                <Big v={t.buildings.reduce((a, b) => a + b.checkIns, 0)} label="Arrivals today" />
                <Big v={t.band.issuesOpen} label="Guest issues open" />
              </div>
              {notClean.length > 0 && <div className="mt-3 text-[14px]"><div className="font-semibold text-ink mb-1">Arriving, clean not finished</div>{notClean.map(n => <div key={n.key}>{n.text.en}</div>)}</div>}
              <table className="w-full text-[14px] tabular-nums mt-3">
                <thead><tr className="text-left text-muted"><th className="font-semibold py-1">Building</th><th className="font-semibold text-right">In</th><th className="font-semibold text-right">Out</th><th className="font-semibold text-right">Cleans</th><th className="font-semibold text-right">Turns</th></tr></thead>
                <tbody>{t.buildings.map(b => <tr key={b.building} className="border-t border-line/60"><td className="py-1 font-semibold">{b.label}</td><td className="text-right">{b.checkIns}</td><td className="text-right">{b.checkOuts}</td><td className="text-right">{b.cleansDone} / {b.cleansDue}</td><td className="text-right">{b.sameDayTurns}</td></tr>)}</tbody>
              </table>
              <div className="text-[12px] text-muted mt-2">Check-ins done isn’t tracked: Guesty has no checked-in status for these stays.</div>
            </>
          ) : <div className="text-muted">Loading the day…</div>}
        </Card>

        <Card title="People on today (leaders only)">
          {!d.people.homebaseOk && <div className="text-[13px] text-amber-700 mb-2">Homebase didn’t answer; showing Breezeway tasks only.</div>}
          {d.people.rows.length ? (
            <ul className="text-[14px] divide-y divide-line/60">
              {d.people.rows.map(r => (
                <li key={r.name} className="py-1.5 flex items-center gap-3">
                  <span className={'rounded-full px-2 h-6 inline-flex items-center text-[12px] font-semibold shrink-0 ' + STATUS[r.status].cls}>{STATUS[r.status].label}</span>
                  <span className="font-semibold text-ink">{r.name.split(/\s+/)[0]}</span>
                  <span className="text-muted truncate">{r.status === 'working' ? r.detail + ' · ' + mins(r.minutes) : r.detail}</span>
                </li>
              ))}
            </ul>
          ) : <div className="text-muted">Nobody on yet.</div>}
          <div className="text-[12px] text-muted mt-2">Tasks are as fresh as Breezeway’s 30-minute sync. “Where” is the unit of the open task; there is no GPS.</div>
        </Card>
      </div>
    </div>
  )
}
