'use client'
// THE WEEKLY MEETING, PRESENTED (Jon, 2026-12-21: "it should be a Keynote type presentation designed around these
// topics for Monday calls… a feature where I can move it from English to Spanish"). The Present button on
// /weekly opens this over the page: one slide a subject, built from the same numbers and the same saved bills,
// topics and action items the page shows, so there is nothing to prepare. Arrow keys or the buttons move; Esc
// closes; EN / ES switches the language (lib/weekly-meeting-words: labels translate, names and typed notes do not).
//
// Every slide is drawn on a 1280 × 720 stage and scaled to the window, so it looks the same on a laptop, a TV and
// a shared screen on a call.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react'
import { fmtValue, fmtDelta, type KpiRow } from '@/lib/gm-kpis'
import { isYmd, type MeetingDoc, type MeetingWeek, type HoursFlag, type BillView } from '@/lib/weekly-meeting-rules'
import { tr, kpiLabel, dayIn, flagWhy, asDeckLang, type DeckLang } from '@/lib/weekly-meeting-words'

type Any = any
const W = 1280, H = 720
const LANG_KEY = 'lh.weekly.lang'
const usd = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const r1 = (n: Any) => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n * 10) / 10) : '—')
const numOr = (n: Any) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '—')
/** A table shows this many rows on a slide; the rest are counted, never silently dropped. */
const ROWS = 8

export type DeckData = {
  today: string; week: MeetingWeek; doc: MeetingDoc
  rows: KpiRow[]; showMoney: boolean
  labor: Any | null; laborErr: string | null
  flags: HoursFlag[]
  bills: BillView
  onboarding: Any | null; queue: Any | null; day: Any | null; blocked: Any | null
}

type Slide = { key: string; title: string; body: ReactNode; dark?: boolean }

export function WeeklyDeck({ data, onClose }: { data: DeckData; onClose: () => void }) {
  const [lang, setLang] = useState<DeckLang>('en')
  const [i, setI] = useState(0)
  const [scale, setScale] = useState(1)
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => { try { setLang(asDeckLang(localStorage.getItem(LANG_KEY))) } catch { /* private window */ } }, [])
  const pickLang = (l: DeckLang) => { setLang(l); try { localStorage.setItem(LANG_KEY, l) } catch { /* fine */ } }
  const t = useCallback((en: string, vars?: Record<string, string | number>) => tr(lang, en, vars), [lang])

  const slides = useMemo(() => buildSlides(data, lang), [data, lang])
  const n = slides.length
  const at = Math.min(i, n - 1)
  const go = useCallback((d: number) => setI(x => Math.max(0, Math.min(n - 1, Math.min(x, n - 1) + d))), [n])

  useEffect(() => {
    const fit = () => { const el = wrap.current; if (el) setScale(Math.max(0.2, Math.min(el.clientWidth / W, el.clientHeight / H))) }
    fit(); window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (!document.fullscreenElement) onClose(); return }
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); go(1) }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(-1) }
      else if (e.key === 'Home') setI(0)
      else if (e.key === 'End') setI(n - 1)
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [go, n, onClose])
  const full = () => { try { const el = document.documentElement; if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.().catch(() => { /* fills the window instead */ }) } catch { /* not supported */ } }
  const close = () => { try { if (document.fullscreenElement) document.exitFullscreen?.() } catch { /* fine */ } onClose() }

  const s = slides[at]
  const bar = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold text-white/90 hover:bg-white/10 disabled:opacity-35'
  return (
    <div className="fixed inset-0 z-[200] flex flex-col bg-brand-900" role="dialog" aria-modal="true" aria-label={t('Weekly meeting')}>
      <div ref={wrap} className="relative flex-1 min-h-0 overflow-hidden">
        <div className="absolute left-1/2 top-1/2" style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${scale})` }}>
          <div className={'relative h-full w-full overflow-hidden ' + (s.dark ? 'bg-brand-700 text-white' : 'bg-app text-ink')} style={{ padding: '52px 64px 44px' }}>
            {!s.dark ? <>
              <p className="text-brand-600 font-semibold uppercase" style={{ fontSize: 13, letterSpacing: '0.16em' }}>{t('Weekly meeting')} · {dayIn(lang, data.week.from)} {t('to')} {dayIn(lang, data.week.to)}</p>
              <h2 className="lh-display text-ink" style={{ fontSize: 40, lineHeight: 1.15, marginTop: 6 }}>{s.title}</h2>
              <div className="bg-brand-600" style={{ height: 3, width: 72, marginTop: 14, marginBottom: 22 }} />
            </> : null}
            {s.body}
            <p className={'absolute tabular-nums ' + (s.dark ? 'text-white/60' : 'text-muted')} style={{ right: 64, bottom: 22, fontSize: 13 }}>{at + 1} / {n}</p>
            <p className={'absolute font-semibold uppercase ' + (s.dark ? 'text-white/60' : 'text-muted')} style={{ left: 64, bottom: 22, fontSize: 12, letterSpacing: '0.18em' }}>Stay Hospitality</p>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1 px-3 py-2 bg-brand-900 border-t border-white/10">
        <button className={bar} onClick={() => go(-1)} disabled={at === 0}><ChevronLeft size={15} /> {t('Previous')}</button>
        <button className={bar} onClick={() => go(1)} disabled={at === n - 1}>{t('Next')} <ChevronRight size={15} /></button>
        <span className="text-[12.5px] text-white/60 tabular-nums ml-2 mr-auto truncate">{at + 1} / {n} · {s.title}</span>
        <div className="inline-flex rounded-lg border border-white/25 overflow-hidden" role="group" aria-label="Language">
          {(['en', 'es'] as DeckLang[]).map(l => (
            <button key={l} onClick={() => pickLang(l)} aria-pressed={lang === l} className={'px-2.5 py-1.5 text-[12.5px] font-semibold ' + (lang === l ? 'bg-white text-brand-800' : 'text-white/85 hover:bg-white/10')}>{l === 'en' ? 'English' : 'Español'}</button>
          ))}
        </div>
        <button className={bar} onClick={full} title={t('Full screen')}><Maximize2 size={14} /> <span className="hidden sm:inline">{t('Full screen')}</span></button>
        <button className={bar} onClick={close} title={t('Close')}><X size={15} /> <span className="hidden sm:inline">{t('Close')}</span></button>
      </div>
    </div>
  )
}

// ---- The slides ----------------------------------------------------------------------------------------------

const th = 'text-left font-semibold text-muted uppercase'
const thS = { fontSize: 12.5, letterSpacing: '0.06em', padding: '0 14px 10px 0' } as const
const tdS = { fontSize: 19, padding: '11px 14px 11px 0', lineHeight: 1.3 } as const
const rowCls = 'border-t border-line align-top'

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad' | 'warn' | null }) {
  return (
    <div className="rounded-2xl border border-line bg-white" style={{ padding: '16px 18px' }}>
      <p className="font-semibold uppercase text-muted" style={{ fontSize: 12.5, letterSpacing: '0.06em', lineHeight: 1.25, minHeight: 32 }}>{label}</p>
      <p className="font-semibold text-ink tabular-nums" style={{ fontSize: 36, lineHeight: 1.1, marginTop: 4 }}>{value}</p>
      <p className={'tabular-nums ' + (tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-700 font-semibold' : tone === 'warn' ? 'text-amber-700' : 'text-muted')} style={{ fontSize: 15, marginTop: 4, minHeight: 20 }}>{sub || ' '}</p>
    </div>
  )
}

const More = ({ n, lang }: { n: number; lang: DeckLang }) => (n > 0 ? <p className="text-muted" style={{ fontSize: 16, marginTop: 10 }}>+{n} {tr(lang, 'more')}</p> : null)
const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted" style={{ fontSize: 22, marginTop: 8 }}>{children}</p>

function buildSlides(d: DeckData, lang: DeckLang): Slide[] {
  const t = (en: string, vars?: Record<string, string | number>) => tr(lang, en, vars)
  const day = (ymd: string) => dayIn(lang, ymd)
  const out: Slide[] = []
  const topics = d.doc.topics
  const agenda = [t('Last week in numbers'), t('A lot of hours, very few tasks'), t('Bills'), t('Pending items'), ...topics.map(x => t(x.title)), t('Action items')]

  // 1. Title and agenda
  out.push({ key: 'title', title: t('Weekly meeting'), dark: true, body: (
    <div className="flex h-full">
      <div className="flex flex-col justify-center" style={{ width: '52%' }}>
        <p className="font-semibold uppercase text-white/70" style={{ fontSize: 15, letterSpacing: '0.2em' }}>Stay Hospitality</p>
        <h1 className="lh-display" style={{ fontSize: 68, lineHeight: 1.08, marginTop: 14 }}>{t('Weekly meeting')}</h1>
        <div className="bg-white/70" style={{ height: 3, width: 84, margin: '22px 0' }} />
        <p style={{ fontSize: 26 }}>{t('Week of')} {day(d.week.from)} {t('to')} {day(d.week.to)}</p>
        <p className="text-white/65" style={{ fontSize: 17, marginTop: 6 }}>{t('against')} {day(d.week.prevFrom)} {t('to')} {day(d.week.prevTo)}</p>
      </div>
      <div className="flex flex-col justify-center border-l border-white/20" style={{ width: '48%', paddingLeft: 56 }}>
        <p className="font-semibold uppercase text-white/70" style={{ fontSize: 14, letterSpacing: '0.18em', marginBottom: 14 }}>{t('Agenda')}</p>
        <ol style={{ fontSize: agenda.length > 10 ? 19 : 22, lineHeight: 1.5 }}>
          {agenda.slice(0, 13).map((a, k) => <li key={k} className="flex gap-3"><span className="text-white/55 tabular-nums" style={{ width: 30 }}>{k + 1}</span><span className="truncate">{a}</span></li>)}
        </ol>
        {agenda.length > 13 ? <p className="text-white/60" style={{ fontSize: 16, marginTop: 8 }}>+{agenda.length - 13} {t('more')}</p> : null}
      </div>
    </div>
  ) })

  // 2. Last week in numbers
  const lab = d.labor
  const tiles: ReactNode[] = d.rows.slice(0, lab ? 10 : 12).map(r => (
    <Tile key={r.key} label={kpiLabel(lang, r.key, r.label)} value={fmtValue(r.fmt, r.value)}
      sub={r.delta == null ? (r.prev == null ? '' : t('no change')) : `${fmtDelta(r, r.delta)} ${t('vs')} ${fmtValue(r.fmt, r.prev)}`}
      tone={r.trend === 1 ? 'good' : r.trend === -1 ? 'bad' : null} />
  ))
  if (lab) {
    tiles.push(<Tile key="hpc" label={t('Hours per clean')} value={r1(lab.hoursPerClean)} sub={d.showMoney && typeof lab.costPerClean === 'number' ? `${usd(lab.costPerClean)} ${t('labor a clean')}` : ''} />)
    tiles.push(<Tile key="hrs" label={t('Hours on the clock')} value={r1(lab.totals?.hours)} sub={`${r1(lab.totals?.overtime)} ${t('overtime')} · ${lab.totals?.people ?? '—'} ${t('people')}`} tone={(lab.totals?.overtime || 0) > 0 ? 'warn' : null} />)
  }
  out.push({ key: 'kpis', title: t('Last week in numbers'), body: tiles.length
    ? <><div className="grid grid-cols-4" style={{ gap: 14 }}>{tiles}</div><p className="text-muted" style={{ fontSize: 15, marginTop: 14 }}>{t('The change is against the week before')}</p></>
    : <Empty>{t('Loading…')}</Empty> })

  // 3. Hours against tasks
  out.push({ key: 'hours', title: t('A lot of hours, very few tasks'), body: !lab
    ? <Empty>{d.laborErr ? `${t('Could not load')}: ${d.laborErr}` : t('Loading…')}</Empty>
    : !d.flags.length ? <Empty>{t('Nobody stands out this week.')}</Empty> : <>
      <table className="w-full">
        <thead><tr>
          <th className={th} style={thS}>{t('Person')}</th><th className={th} style={thS}>{t('Team')}</th>
          <th className={th + ' text-right'} style={thS}>{t('Hours')}</th><th className={th + ' text-right'} style={thS}>{t('Tasks closed')}</th>
          <th className={th + ' text-right'} style={thS}>{t('Hours with no task')}</th><th className={th} style={{ ...thS, paddingLeft: 18 }}>{t('Why')}</th>
        </tr></thead>
        <tbody>{d.flags.slice(0, ROWS - 1).map(f => (
          <tr key={f.name} className={rowCls}>
            <td className="font-semibold text-ink whitespace-nowrap" style={tdS}>{f.name}</td>
            <td className="whitespace-nowrap" style={tdS}>{t(({ housekeeping: 'Housekeeping', supervision: 'Supervision', maintenance: 'Maintenance', inspection: 'Inspection' } as Record<string, string>)[f.dept] || 'Other')}</td>
            <td className="text-right tabular-nums" style={tdS}>{f.hours}</td>
            <td className="text-right tabular-nums" style={tdS}>{f.tasks}</td>
            <td className="text-right tabular-nums text-rose-700 font-semibold" style={tdS}>{f.untracked}</td>
            <td className="text-muted" style={{ ...tdS, fontSize: 16, paddingLeft: 18 }}>{flagWhy(lang, f)}</td>
          </tr>
        ))}</tbody>
      </table>
      <More n={d.flags.length - (ROWS - 1)} lang={lang} />
      <p className="text-muted" style={{ fontSize: 14.5, marginTop: 12 }}>{t('A question to ask, not a verdict. A timer that was never started, or work done outside Breezeway, looks the same from here.')}</p>
    </> })

  // 4. Bills
  const b = d.bills
  out.push({ key: 'bills', title: t('Bills'), body: <>
    <p style={{ fontSize: 22, marginBottom: 14 }} className="tabular-nums">
      <b>{b.openCount}</b> {t('open')} · <b>{usd(b.openTotal)}</b>
      {b.overdueCount ? <span className="text-rose-700 font-semibold">{'   '}{b.overdueCount} {t('past due')} · {usd(b.overdueTotal)}</span> : null}
      {b.noAmount ? <span className="text-muted" style={{ fontSize: 16 }}>{'   '}{b.noAmount} {t('with no amount')}</span> : null}
    </p>
    {!b.open.length ? <Empty>{t('No open bills on the list.')}</Empty> : <>
      <table className="w-full">
        <thead><tr><th className={th} style={thS}>{t('Vendor')}</th><th className={th} style={thS}>{t('Invoice')}</th><th className={th + ' text-right'} style={thS}>{t('Amount')}</th><th className={th} style={{ ...thS, paddingLeft: 18 }}>{t('Due')}</th><th className={th} style={thS}>{t('Note')}</th></tr></thead>
        <tbody>{b.open.slice(0, ROWS).map(x => (
          <tr key={x.id} className={rowCls}>
            <td className="font-semibold text-ink" style={{ ...tdS, fontSize: 18 }}>{x.vendor}</td>
            <td style={{ ...tdS, fontSize: 16 }}>{x.invoice || '—'}</td>
            <td className="text-right tabular-nums whitespace-nowrap" style={{ ...tdS, fontSize: 18 }}>{usd(x.amount)}</td>
            <td className={'whitespace-nowrap ' + (x.overdue ? 'text-rose-700 font-semibold' : '')} style={{ ...tdS, fontSize: 16, paddingLeft: 18 }}>{x.due ? day(x.due) + (x.daysLate ? ` · ${x.daysLate} ${t(x.daysLate === 1 ? 'day late' : 'days late')}` : '') : '—'}</td>
            <td className="text-muted" style={{ ...tdS, fontSize: 15 }}>{x.note || '—'}</td>
          </tr>
        ))}</tbody>
      </table>
      <More n={b.open.length - ROWS} lang={lang} />
    </>}
  </> })

  // 5. Pending items
  const ob = d.onboarding, q = d.queue, tiles2 = d.day?.tiles
  const cnt = (v: Any) => numOr(v)
  out.push({ key: 'pending', title: t('Pending items'), body: (
    <div className="grid grid-cols-4" style={{ gap: 14 }}>
      <Tile label={t('Onboardings open')} value={cnt(ob?.open)} sub={ob?.late ? `${ob.late} ${t('past live date')}` : ''} tone={ob?.late ? 'bad' : null} />
      <Tile label={t('Units blocked now')} value={cnt(d.blocked?.liveNow)} sub={d.blocked ? `${numOr(d.blocked.nightsBlocked)} ${t('nights in 30 days')}` : ''} />
      <Tile label={t('Guest issues open')} value={cnt(tiles2?.glitches?.open)} sub={tiles2?.glitches?.overdue ? `${tiles2.glitches.overdue} ${t('overdue')}` : ''} tone={tiles2?.glitches?.overdue ? 'bad' : null} />
      <Tile label={t('Claims open')} value={cnt(tiles2?.claims?.open)} sub={tiles2?.claims?.dueSoon ? `${tiles2.claims.dueSoon} ${t('due soon')}` : ''} tone={tiles2?.claims?.dueSoon ? 'bad' : null} />
      <Tile label={t('Tasks & Projects open')} value={cnt(q?.tasks?.open)} sub={q?.tasks?.overdue ? `${q.tasks.overdue} ${t('overdue')}` : ''} tone={q?.tasks?.overdue ? 'bad' : null} />
      <Tile label={t('Field tasks overdue')} value={cnt(tiles2?.overdue?.total)} />
      <Tile label={t('Unpaid stays')} value={cnt(q?.unpaid?.count)} sub={q?.unpaid ? `${q.unpaid.inHouse} ${t('in house')}` : ''} />
      <Tile label={t('Statement items flagged')} value={q?.statements ? cnt(q.statements.review + q.statements.action) : '—'} />
    </div>
  ) })

  // 6. Onboarding pipeline
  const open: Any[] = ob ? (ob.rows as Any[]).filter(r => !r.live) : []
  out.push({ key: 'onboarding', title: t('Onboarding pipeline'), body: !ob ? <Empty>{t('Could not load')}</Empty> : !open.length ? <Empty>{t('No owner onboardings are open.')}</Empty> : <>
    <table className="w-full">
      <thead><tr><th className={th} style={thS}>{t('Onboarding')}</th><th className={th} style={thS}>{t('Owner')}</th><th className={th} style={thS}>{t('Stage')}</th><th className={th} style={thS}>{t('Live date')}</th><th className={th} style={thS}>{t('Still missing')}</th></tr></thead>
      <tbody>{open.slice(0, ROWS + 1).map(r => (
        <tr key={r.code} className={rowCls}>
          <td className="font-semibold text-ink" style={{ ...tdS, fontSize: 17, padding: '9px 14px 9px 0' }}>{r.property || '—'}</td>
          <td style={{ ...tdS, fontSize: 16, padding: '9px 14px 9px 0' }}>{r.owner}</td>
          <td className="whitespace-nowrap" style={{ ...tdS, fontSize: 16, padding: '9px 14px 9px 0' }}>{t(r.stage)}</td>
          <td className={'whitespace-nowrap ' + (r.late ? 'text-rose-700 font-semibold' : !r.liveDate ? 'text-amber-700' : '')} style={{ ...tdS, fontSize: 16, padding: '9px 14px 9px 0' }}>{r.liveDate ? day(r.liveDate) + (r.late ? ` · ${Math.abs(r.daysToLive)} ${t(Math.abs(r.daysToLive) === 1 ? 'day late' : 'days late')}` : '') : t('not set')}</td>
          <td className="text-muted" style={{ ...tdS, fontSize: 15, padding: '9px 0' }}>{(r.missing as string[]).filter(m => m !== 'Live date').map(m => t(m)).join(', ') || '—'}</td>
        </tr>
      ))}</tbody>
    </table>
    <More n={open.length - (ROWS + 1)} lang={lang} />
  </> })

  // 7. One slide a topic
  topics.forEach((tp, k) => out.push({ key: 'topic:' + tp.id, title: t(tp.title), body: (
    <div className="flex" style={{ gap: 40 }}>
      <div className="lh-display text-brand-200 tabular-nums" style={{ fontSize: 150, lineHeight: 0.9, width: 190 }}>{String(k + 1).padStart(2, '0')}</div>
      <div className="flex-1 min-w-0">
        <p className="font-semibold uppercase text-muted" style={{ fontSize: 13, letterSpacing: '0.12em', marginBottom: 10 }}>{t('Notes and decisions')}</p>
        {tp.note ? <p className="text-ink whitespace-pre-wrap" style={{ fontSize: tp.note.length > 500 ? 19 : tp.note.length > 220 ? 23 : 28, lineHeight: 1.42, maxHeight: 430, overflow: 'hidden' }}>{tp.note}</p> : <Empty>{t('No notes yet.')}</Empty>}
      </div>
    </div>
  ) }))

  // 8. Action items
  const acts = d.doc.actions.filter(a => !a.doneAt).sort((a, c) => (a.due || '9').localeCompare(c.due || '9'))
  const done = d.doc.actions.filter(a => !!a.doneAt)
  const list = [...acts, ...done]
  out.push({ key: 'actions', title: t('Action items'), body: !list.length ? <Empty>{t('No action items yet.')}</Empty> : <>
    <ul>{list.slice(0, ROWS + 1).map(a => {
      const late = !a.doneAt && isYmd(a.due) && a.due < d.today
      return (
        <li key={a.id} className="flex items-start border-t border-line first:border-t-0" style={{ gap: 14, padding: '11px 0' }}>
          <span className={'inline-flex items-center justify-center rounded-md border-2 ' + (a.doneAt ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-ink/40')} style={{ width: 24, height: 24, marginTop: 3, fontSize: 15, flex: 'none' }}>{a.doneAt ? '✓' : ''}</span>
          <span className={'mr-auto ' + (a.doneAt ? 'text-muted line-through' : 'text-ink')} style={{ fontSize: 21, lineHeight: 1.3 }}>{a.text}</span>
          <span className={'whitespace-nowrap ' + (a.owner ? 'font-semibold text-ink' : 'text-amber-700')} style={{ fontSize: 17, marginTop: 3 }}>{a.owner || t('no owner')}</span>
          <span className={'whitespace-nowrap text-right ' + (late ? 'text-rose-700 font-semibold' : 'text-muted')} style={{ fontSize: 16, width: 150, marginTop: 4 }}>{a.doneAt ? `${t('done')} ${day(String(a.doneAt).slice(0, 10))}` : a.due ? `${t(late ? 'was due' : 'due')} ${day(a.due)}` : t('no date')}</span>
        </li>
      )
    })}</ul>
    <More n={list.length - (ROWS + 1)} lang={lang} />
  </> })

  return out
}
