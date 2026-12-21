'use client'
// THE CALLS DESK, CALM (Jon 2026-12-17 4:01 PM ET: "noisy, loud, no KPIs at the top"; board 9, approved 4:04 PM ET).
//
// Navy band (eyebrow, title, range) and the KPI strip below it (BoardKpis board="calls"); filters; three lanes on sand:
//   TO CALL     a missed inbound call nobody returned (RED, the only red), then today's welcome and after-stay calls,
//               then the rest of the 72-hour window
//   FOLLOW-UPS  calls tried without an answer (attempts > 0), still open
//   DONE TODAY  folds to one summary card; "Show them" opens the list
// One quiet card per call: who, unit + context, the due line, the opening line (lib/calls-next), Call (tel:) and
// Log outcome. Logging goes through the same routes as the classic desk (/api/welcome-call, /api/post-checkout-call),
// which stays one click away ("Classic desk": scripts, claims, ID & deposits, scoreboard). Pillar: Direct and maximize
// the team (and Absolute clarity).
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2, Phone } from 'lucide-react'
import { BoardKpis } from '@/components/BoardKpis'
import { unitLabel } from '@/lib/segments'
import { welcomeNext, postNext } from '@/lib/calls-next'
import { useCachedFetch } from '@/lib/swr'
import { useAccess } from '@/lib/useAccess'
import type { DayWaiting } from '@/app/api/command/waiting/route'

export type BoardWelcome = {
  id: string; guest: string; listing: string; building: string; check_in: string; phone: string; notes: string
  status: { balance: number; parking: number | null }
  mandatory: boolean; tier: string; done: boolean; outcome: string; attempts: number; calledBy: string; calledAt: string
  due: boolean; dueToday: boolean; lastChance: boolean; closed: boolean; sensitive: boolean; recovery: unknown | null; repeat?: number
}
export type BoardPost = {
  id: string; guest: string; listing: string; building: string; check_out: string; phone: string
  glitches: unknown[]; recovery: unknown | null; done: boolean; outcome: string; attempts: number; calledBy: string; calledAt: string; closed: boolean; repeat?: number
}

const LABEL = 'text-[11px] font-semibold uppercase tracking-[0.14em] text-muted'
const CALL = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-4 rounded-full bg-brand-800 text-white text-[12.5px] font-semibold hover:bg-brand-700'
const SELECT = 'min-h-[36px] w-[10.5rem] shrink-0 rounded-full border border-line bg-white px-3 text-[12.5px] font-semibold text-ink'
const CHIP = 'px-3 py-1 rounded-full text-[12.5px] font-semibold border'
const tel = (p: string) => 'tel:' + String(p || '').replace(/[^+\d]/g, '')
const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const short = (ymd: string) => { const t = Date.parse(String(ymd).slice(0, 10) + 'T12:00:00Z'); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '' }
const clock = (iso: string) => { try { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) } catch { return '' } }
const ago = (iso: string, now: number) => { const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000)); return m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago' }
// Building first, as people read it ("17 West 409"), through the shared label helper (lib/segments unitLabel).
const unitOf = (building: string, listing: string) => unitLabel(listing && building && !listing.toLowerCase().startsWith(building.toLowerCase()) ? building + ' ' + listing : listing || building, building)

type Kind = 'missed' | 'welcome' | 'post'
type Card = { key: string; kind: Kind; lane: 'call' | 'follow' | 'done'; sort: number; who: string; context: string; due: string; late?: boolean; open?: string; phone: string; id: string; red?: boolean; outcome?: string; href?: string }

const WELCOME_OUT: [string, string][] = [['reached', 'Reached'], ['voicemail', 'Voicemail'], ['no_answer', 'No answer'], ['texted', 'Texted instead']]
const POST_OUT: [string, string][] = [['happy', 'Reached, all good'], ['issue', 'Reached, raised an issue'], ['no_answer', 'No answer']]
const OUT_WORD: Record<string, string> = { reached: 'Reached', voicemail: 'Voicemail', happy: 'Reached', issue: 'Issue raised', done: 'Done' }

function LogOutcome({ c, onDone }: { c: Card; onDone: (outcome: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const opts = c.kind === 'post' ? POST_OUT : WELCOME_OUT
  const log = async (o: string) => {
    if (!o) return
    setBusy(true); setErr('')
    try {
      // "Texted instead" is logged as a voicemail-style contact (the guest was reached in writing) with the reason on the note.
      const body = c.kind === 'post' ? { reservationId: c.id, outcome: o }
        : o === 'texted' ? { reservationId: c.id, outcome: 'voicemail', value: 'Texted instead', note: 'Texted instead of a call' } : { reservationId: c.id, outcome: o }
      const r = await fetch(c.kind === 'post' ? '/api/post-checkout-call' : '/api/welcome-call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.ok === false || j.error) throw new Error(j.message || j.error || 'Could not log it.')
      onDone(o)
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy(false)
  }
  return (
    <>
      <select aria-label={'Log outcome for ' + c.who} value="" disabled={busy} onChange={e => log(e.target.value)} className={SELECT}>
        <option value="">{busy ? 'Saving…' : 'Log outcome'}</option>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {busy ? <Loader2 size={13} className="animate-spin text-muted" /> : null}
      {err ? <span className="basis-full text-[12px] text-rose-700">{err}</span> : null}
    </>
  )
}

function CallCard({ c, canLog, onLogged }: { c: Card; canLog: boolean; onLogged: (o: string) => void }) {
  const chip = c.kind === 'missed' ? null : <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11.5px] font-semibold text-muted">{c.kind === 'welcome' ? 'Welcome' : 'After stay'}</span>
  return (
    <article className={'rounded-xl bg-white px-3.5 py-3 border ' + (c.red ? 'border-rose-700' : 'border-line')}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="text-[14.5px] font-semibold text-brand-800 truncate">{c.who}</h4>
          <p className="text-[12.5px] text-muted leading-snug">{c.context}</p>
        </div>
        {c.red ? <span className="shrink-0 rounded-full bg-rose-700 px-2 py-0.5 text-[11.5px] font-semibold text-white">Missed call</span> : chip}
      </div>
      {c.lane !== 'done' ? <p className={'mt-1.5 text-[12.5px] font-semibold ' + (c.red ? 'text-rose-700' : 'text-brand-800')}>{c.due}{c.late ? <span className="font-bold"> · late</span> : null}</p> : <p className="mt-1.5 text-[12.5px] text-ink">{c.due}</p>}
      {c.open && c.lane !== 'done' ? <p className="mt-2 rounded-lg bg-app px-3 py-2 text-[12.5px] text-ink">{c.open}</p> : null}
      {c.lane !== 'done' ? (
        <div className="mt-2.5 flex items-center gap-2">
          {c.phone ? <a href={tel(c.phone)} className={CALL}><Phone size={13} /> Call</a> : <span className="text-[12px] text-muted">No phone on the booking</span>}
          {c.kind !== 'missed' && canLog ? <LogOutcome c={c} onDone={onLogged} /> : null}
          {c.kind === 'missed' && c.href ? <Link href={c.href} prefetch={false} className="text-[12.5px] font-semibold text-brand-800 underline underline-offset-2">Open the thread</Link> : null}
        </div>
      ) : null}
    </article>
  )
}

function Lane({ title, items, children }: { title: string; items: number; children: ReactNode }) {
  return (
    <section className="rounded-2xl p-3 min-w-0" style={{ background: '#F3EADB' }} aria-label={title}>
      <h3 className="flex items-center justify-between px-1 mb-2"><span className={LABEL + ' text-ink/80'}>{title}</span><span className="rounded-full bg-brand-800 px-2 text-[11.5px] font-bold text-white tabular-nums">{items}</span></h3>
      <div className="space-y-2">{children}</div>
    </section>
  )
}

export function CallsBoard({ rows: rows0, outRows, today }: { rows: BoardWelcome[]; outRows: BoardPost[]; today: string }) {
  // Phones the Guesty mirror is missing (stub Airbnb guests): asked once, the same way the classic desk does.
  const [rows, setRows] = useState(rows0)
  useEffect(() => {
    setRows(rows0)
    const missing = rows0.filter(r => !r.phone).map(r => String(r.id))
    if (!missing.length) return
    let dead = false
    fetch('/api/calls/guest-phones', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reservationIds: missing }) })
      .then(r => r.json()).then(j => { const ph: Record<string, string> = (j && j.ok && j.phones) || {}; if (!dead && Object.keys(ph).length) setRows(rows0.map(x => (!x.phone && ph[String(x.id)]) ? { ...x, phone: ph[String(x.id)] } : x)) })
      .catch(() => { /* the card says there is no phone */ })
    return () => { dead = true }
  }, [rows0])
  const router = useRouter()
  const acc = useAccess()
  const canLog = !acc.loading && acc.atLeast('welcome-calls', 'edit')
  const waitQ = useCachedFetch<DayWaiting & { error?: string }>(!acc.loading && acc.atLeast('messages', 'view') ? '/api/command/waiting' : null, { ttl: 60_000 })
  const wait = waitQ.data && waitQ.data.ok ? waitQ.data : null
  const now = wait ? Date.parse(wait.now) : Date.now()
  const [filter, setFilter] = useState<'all' | Kind>('all')
  const [logged, setLogged] = useState<Record<string, string>>({})
  const [showDone, setShowDone] = useState(false)
  const isToday = (iso: string) => !!iso && ymdET(new Date(iso)) === today

  const cards = useMemo<Card[]>(() => {
    const out: Card[] = []
    for (const m of wait?.missed.rows || []) out.push({ key: 'm' + m.number, kind: 'missed', lane: 'call', sort: -1e13 + Date.parse(m.at), red: true, id: m.number, phone: m.number,
      who: m.name || m.display, context: [m.unit, m.name ? m.display : '', m.voicemail ? 'left a voicemail' : 'no voicemail', m.tries > 1 ? m.tries + ' tries' : ''].filter(Boolean).join(' · '),
      due: 'Call back now · ' + ago(m.at, now), href: m.href, open: m.reservationId ? undefined : 'No booking matches this number yet.' })
    for (const r of rows) {
      const lo = logged['w' + r.id]
      const done = !!lo ? lo !== 'no_answer' : r.done
      if (r.closed && !done) continue
      if (done) { if (lo || isToday(r.calledAt)) out.push({ key: 'w' + r.id, kind: 'welcome', lane: 'done', sort: 0, id: r.id, phone: r.phone, who: r.guest, context: unitOf(r.building, r.listing), due: (OUT_WORD[lo === 'texted' ? 'voicemail' : lo || r.outcome] || 'Done') + (r.calledBy && !lo ? ' · ' + r.calledBy : '') + (r.calledAt && !lo ? ' · ' + clock(r.calledAt) : ''), outcome: lo || r.outcome }); continue }
      const tries = r.attempts + (lo === 'no_answer' ? 1 : 0)
      const isTodayArr = String(r.check_in).slice(0, 10) === today
      out.push({ key: 'w' + r.id, kind: 'welcome', lane: tries > 0 ? 'follow' : 'call', sort: (r.dueToday || r.due ? 0 : 1e6) + (r.mandatory ? 0 : 1000) + Date.parse(String(r.check_in).slice(0, 10)) / 1e5,
        id: r.id, phone: r.phone, who: r.guest, context: unitOf(r.building, r.listing) + ' · arrives ' + (isTodayArr ? 'today' : short(r.check_in)) + (r.mandatory ? ' · must call' : ''),
        due: tries > 0 ? 'No answer ' + (tries === 1 ? 'once' : tries + ' times') + ' · try again' : r.lastChance || isTodayArr ? 'Due today' : 'Due by ' + short(r.check_in), late: r.lastChance && !isTodayArr,
        open: welcomeNext({ repeat: r.repeat, notes: r.notes, recovery: !!r.recovery, owes: r.status?.balance || 0, parkingBooked: r.status?.parking != null, sensitive: r.sensitive }) })
    }
    for (const r of outRows) {
      const lo = logged['p' + r.id]
      const done = !!lo ? lo !== 'no_answer' : r.done
      if (r.closed && !done) continue
      if (done) { if (lo || isToday(r.calledAt)) out.push({ key: 'p' + r.id, kind: 'post', lane: 'done', sort: 0, id: r.id, phone: r.phone, who: r.guest, context: unitOf(r.building, r.listing), due: (OUT_WORD[lo || r.outcome] || 'Done') + (r.calledBy && !lo ? ' · ' + r.calledBy : ''), outcome: lo || r.outcome }); continue }
      const tries = r.attempts + (lo === 'no_answer' ? 1 : 0)
      out.push({ key: 'p' + r.id, kind: 'post', lane: tries > 0 ? 'follow' : 'call', sort: 500 + Date.parse(String(r.check_out).slice(0, 10)) / 1e5, id: r.id, phone: r.phone, who: r.guest,
        context: unitOf(r.building, r.listing) + ' · checked out ' + short(r.check_out), due: tries > 0 ? 'No answer ' + (tries === 1 ? 'once' : tries + ' times') + ' · try again' : 'Due today',
        open: postNext({ repeat: r.repeat, glitches: (r.glitches || []).length, recovery: !!r.recovery }) })
    }
    return out.sort((a, b) => a.sort - b.sort)
  }, [rows, outRows, wait, logged, today, now])   // eslint-disable-line react-hooks/exhaustive-deps

  const shown = filter === 'all' ? cards : cards.filter(c => c.kind === filter)
  const n = (k: Kind) => cards.filter(c => c.kind === k && c.lane !== 'done').length
  const lane = (l: Card['lane']) => shown.filter(c => c.lane === l)
  const done = lane('done')
  const reached = done.filter(c => /reached|happy|issue|done/.test(String(c.outcome))).length
  const vm = done.filter(c => /voicemail|texted/.test(String(c.outcome))).length
  const onLogged = (c: Card) => (o: string) => setLogged(x => ({ ...x, [(c.kind === 'post' ? 'p' : 'w') + c.id]: o }))
  return (
    <div>
      <BoardKpis board="calls" band={{ eyebrow: 'Guests', title: 'Calls' }} />
      <div className="flex items-center gap-2 mb-3">
      <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap min-w-0 flex-1 -mx-1 px-1" role="group" aria-label="Show">
        {([['all', 'All', cards.filter(c => c.lane !== 'done').length], ['missed', 'Missed calls', n('missed')], ['welcome', 'Welcome', n('welcome')], ['post', 'After stay', n('post')]] as const).map(([k, l, c]) => (
          <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={CHIP + ' ' + (filter === k ? 'bg-brand-800 border-brand-800 text-white' : 'bg-white border-line text-ink hover:border-ink/40')}>{l} {c}</button>
        ))}
      </div>
        <span className="ml-auto hidden sm:flex items-center gap-3 text-[12.5px] shrink-0">
          <Link href="/welcome-calls?tab=checks" prefetch={false} className="font-semibold text-brand-800 underline underline-offset-2">ID &amp; deposits</Link>
          <button onClick={() => router.push('/welcome-calls?view=classic')} className="font-semibold text-brand-800 underline underline-offset-2">Classic desk (scripts, scoreboard)</button>
        </span>
        {/* PHONE: the two links fold into More (Mia 12-17), so the chips stay on one line. */}
        <details className="sm:hidden relative shrink-0">
          <summary className={CHIP + ' list-none cursor-pointer bg-white border-line text-ink'}>More</summary>
          <div className="absolute right-0 mt-1 z-20 rounded-xl border border-line bg-white shadow-lg p-1 flex flex-col text-[13px] min-w-[13rem]">
            <Link href="/welcome-calls?tab=checks" prefetch={false} className="px-3 py-2 rounded-lg hover:bg-app font-semibold text-brand-800">ID &amp; deposits</Link>
            <button onClick={() => router.push('/welcome-calls?view=classic')} className="text-left px-3 py-2 rounded-lg hover:bg-app font-semibold text-brand-800">Classic desk (scripts, scoreboard)</button>
          </div>
        </details>
      </div>
      <div className="grid gap-3 lg:grid-cols-3 items-start">
        <Lane title="To call" items={lane('call').length}>
          {lane('call').length ? lane('call').map(c => <CallCard key={c.key} c={c} canLog={canLog} onLogged={onLogged(c)} />) : <p className="px-1 py-2 text-[12.5px] text-muted">Nothing here.</p>}
        </Lane>
        <Lane title="Follow-ups" items={lane('follow').length}>
          {lane('follow').length ? lane('follow').map(c => <CallCard key={c.key} c={c} canLog={canLog} onLogged={onLogged(c)} />) : <p className="px-1 py-2 text-[12.5px] text-muted">Nothing here.</p>}
        </Lane>
        <Lane title="Done today" items={done.length}>
          <div className="rounded-xl bg-white border border-line px-3.5 py-3">
            <p className="text-[12.5px] text-ink">{done.length ? done.length + (done.length === 1 ? ' call' : ' calls') + ' logged · ' + reached + ' reached · ' + vm + ' voicemail or text' : 'No calls logged yet today.'}</p>
            {done.length ? <button onClick={() => setShowDone(s => !s)} aria-expanded={showDone} className="mt-1 text-[12.5px] font-semibold text-brand-800 underline underline-offset-2">{showDone ? 'Hide them' : 'Show them'}</button> : null}
          </div>
          {showDone ? done.map(c => <CallCard key={c.key} c={c} canLog={false} onLogged={() => {}} />) : null}
        </Lane>
      </div>
    </div>
  )
}
