'use client'
// THE WEEKLY MEETING'S SLIDES (Jon, 2026-12-21: "a Keynote type presentation designed around these topics for Monday
// calls… move it from English to Spanish… operate a lot like the owner reports… an overview GM update and [one] from
// Yoslenis and Guillermo… start with their last week's KPIs… then… build their own custom slides").
//
// buildSlides turns a meeting into its slides, section by section: each section's own slides drawn from live data
// (last week's numbers, completion by team member, the onboarding pipeline, bills…), then the slides people added to
// it. The page (components/WeeklyMeeting.tsx) shows the same slides small, to edit; WeeklyDeck presents them full
// screen. One list, so the editor and the presentation can never disagree.
//
// Every slide is drawn on a 1280 × 720 stage and scaled to where it is shown: a thumbnail, a laptop, a TV, a call.
// EN / ES switches the furniture (lib/weekly-meeting-words): labels translate; names, units and anything somebody
// typed, a slide they added included, stay exactly as written.
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react'
import { kpiRows, fmtValue, fmtDelta, type KpiRow } from '@/lib/gm-kpis'
import { ComposedSlide } from '@/components/report/ComposedSlide'
import { isYmd, marketWords, type MeetingDoc, type Meeting, type MeetingWeek, type HoursFlag, type BillView, type CompletionRow, type CustomSlide, type Section } from '@/lib/weekly-meeting-rules'
import { tr, kpiLabel, dayIn, flagWhy, asDeckLang, type DeckLang } from '@/lib/weekly-meeting-words'

type Any = any
export const STAGE_W = 1280, STAGE_H = 720
const LANG_KEY = 'lh.weekly.lang'
const INK = '#1B1F2E', NAVY = '#0A175F'
const usd = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const r1 = (n: Any) => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n * 10) / 10) : '—')
const numOr = (n: Any) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '—')
/** A table shows this many rows on a slide. More rows make more slides; nothing is dropped. */
const ROWS = 8
const pages = <T,>(xs: T[], n: number): T[][] => { const out: T[][] = []; for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n)); return out.length ? out : [[]] }

/** The numbers a GM update opens with, and the shorter set a market update opens with (keys from lib/gm-kpis). */
export const GM_KPIS = ['revenue', 'occupancy', 'adr', 'review_avg', 'five_star', 'low_reviews', 'departure_cleans', 'completion', 'on_time', 'issues_opened', 'issue_cost', 'labor_cost', 'labor_share']
export const MARKET_KPIS = ['occupancy', 'revenue', 'adr', 'review_avg', 'departure_cleans', 'completion', 'on_time', 'issues_opened']

/** Everything the slides are drawn from. `kpi` and `rev` are keyed by market ('all' is the portfolio). */
export type DeckModel = {
  today: string; week: MeetingWeek; meeting: Meeting; doc: MeetingDoc
  kpi: Record<string, Any | null>; rev: Record<string, Any | null>; day: Any | null
  labor: Any | null; laborErr: string | null
  flags: HoursFlag[]
  /** One row a team member (lib/weekly-meeting-rules completionRows); null while it loads or when it could not. */
  team: CompletionRow[] | null; teamErr: string | null
  bills: BillView
  onboarding: Any | null; queue: Any | null; blocked: Any | null
}

export type SlideDef = {
  key: string; title: string; body: ReactNode; dark?: boolean
  section?: Section
  /** Set on a slide somebody added: the page can edit, move and delete it. */
  custom?: CustomSlide
}

export const useDeckLang = (): [DeckLang, (l: DeckLang) => void] => {
  const [lang, setLang] = useState<DeckLang>('en')
  useEffect(() => { try { setLang(asDeckLang(localStorage.getItem(LANG_KEY))) } catch { /* private window */ } }, [])
  return [lang, (l: DeckLang) => { setLang(l); try { localStorage.setItem(LANG_KEY, l) } catch { /* fine */ } }]
}

// ---- One slide on its stage ----------------------------------------------------------------------------------------

/** A slide drawn `width` pixels wide (16:9). The stage is always 1280 × 720 inside and scaled as one piece. */
export function Stage({ slide, width, lang, model, at, n }: { slide: SlideDef; width: number; lang: DeckLang; model: DeckModel; at?: number; n?: number }) {
  const scale = width / STAGE_W
  const s = slide
  const head = [tr(lang, 'Weekly meeting'), `${dayIn(lang, model.week.from)} ${tr(lang, 'to')} ${dayIn(lang, model.week.to)}`, s.section ? tr(lang, s.section.title) : '', s.section?.lead || ''].filter(Boolean).join(' · ')
  return (
    <div style={{ width, height: STAGE_H * scale, position: 'relative', overflow: 'hidden' }}>
      <div style={{ width: STAGE_W, height: STAGE_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
        <div className={'relative h-full w-full overflow-hidden flex flex-col ' + (s.dark ? 'bg-brand-700 text-white' : 'bg-app text-ink')} style={{ padding: '48px 64px 52px' }}>
          {!s.dark ? <p className="text-brand-600 font-semibold uppercase" style={{ fontSize: 13, letterSpacing: '0.16em', flex: 'none' }}>{head}</p> : null}
          {!s.dark && !s.custom ? <>
            <h2 className="lh-display text-ink" style={{ fontSize: 40, lineHeight: 1.15, marginTop: 6, flex: 'none' }}>{s.title}</h2>
            <div className="bg-brand-600" style={{ height: 3, width: 72, marginTop: 14, marginBottom: 20, flex: 'none' }} />
          </> : null}
          <div className="flex flex-col" style={{ flex: '1 1 auto', minHeight: 0, marginTop: s.custom ? 8 : 0 }}>{s.body}</div>
          {n ? <p className={'absolute tabular-nums ' + (s.dark ? 'text-white/60' : 'text-muted')} style={{ right: 64, bottom: 20, fontSize: 13 }}>{(at || 0) + 1} / {n}</p> : null}
          <p className={'absolute font-semibold uppercase ' + (s.dark ? 'text-white/60' : 'text-muted')} style={{ left: 64, bottom: 20, fontSize: 12, letterSpacing: '0.18em' }}>Stay Hospitality</p>
        </div>
      </div>
    </div>
  )
}

/** Text on an added slide: as written when shown, a plain box when being edited (components/report/ComposedSlide's Ed). */
export const SlideText: ComponentType<{ v: string; set: (s: string) => void; edit: boolean; multiline?: boolean; placeholder?: string; className?: string }> = ({ v, set, edit, multiline, placeholder, className }) => {
  if (!edit) return <span className={className}>{v}</span>
  const st = { font: 'inherit', color: 'inherit', letterSpacing: 'inherit', lineHeight: 'inherit', textTransform: 'inherit' as const, background: 'rgba(10,23,95,0.05)', border: '1px dashed rgba(10,23,95,0.35)', borderRadius: 6, padding: '2px 6px', width: '100%', outline: 'none' }
  return multiline
    ? <textarea value={v} placeholder={placeholder} onChange={e => set(e.target.value)} rows={Math.max(2, Math.min(7, Math.ceil((v || '').length / 48) + (v || '').split('\n').length - 1))} style={{ ...st, resize: 'none', display: 'block' }} className={className} />
    : <input value={v} placeholder={placeholder} onChange={e => set(e.target.value)} style={st} className={className} />
}

/** The body of a slide somebody added, in the meeting's type and colours. `edit` makes every word editable in place. */
export function CustomBody({ cs, edit, set, pick }: { cs: CustomSlide; edit?: boolean; set?: (field: string, v: Any) => void; pick?: (j: number) => void }) {
  return (
    <ComposedSlide cs={cs} edit={!!edit} set={set || (() => { /* shown, not edited */ })} pick={pick || (() => { /* shown, not edited */ })} Ed={SlideText as Any}
      ink={INK} accent={NAVY} serif="var(--font-display)" tint={(a: number) => `rgba(27,31,46,${a})`} noEyebrow
      heading={(node: ReactNode) => <><h2 className="lh-display text-ink" style={{ fontSize: 38, lineHeight: 1.15, margin: 0 }}>{node}</h2><div className="bg-brand-600" style={{ height: 3, width: 72, marginTop: 12, marginBottom: 4 }} /></>} />
  )
}

// ---- The slides ----------------------------------------------------------------------------------------------------

const th = 'text-left font-semibold text-muted uppercase'
const thS = { fontSize: 12.5, letterSpacing: '0.06em', padding: '0 14px 10px 0' } as const
const tdS = { fontSize: 18, padding: '10px 14px 10px 0', lineHeight: 1.3 } as const
const rowCls = 'border-t border-line align-top'

function Tile({ label, value, sub, tone, small }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad' | 'warn' | null; small?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-white" style={{ padding: small ? '12px 14px' : '16px 18px' }}>
      <p className="font-semibold uppercase text-muted" style={{ fontSize: small ? 11.5 : 12.5, letterSpacing: '0.06em', lineHeight: 1.25, minHeight: small ? 29 : 32 }}>{label}</p>
      <p className="font-semibold text-ink tabular-nums" style={{ fontSize: small ? 28 : 36, lineHeight: 1.1, marginTop: 4 }}>{value}</p>
      <p className={'tabular-nums ' + (tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-700 font-semibold' : tone === 'warn' ? 'text-amber-700' : 'text-muted')} style={{ fontSize: small ? 13 : 15, marginTop: 4, minHeight: small ? 17 : 20 }}>{sub || ' '}</p>
    </div>
  )
}
const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted" style={{ fontSize: 22, marginTop: 8 }}>{children}</p>
const Foot = ({ children }: { children: ReactNode }) => <p className="text-muted" style={{ fontSize: 14.5, marginTop: 12 }}>{children}</p>
const DEPT: Record<string, string> = { housekeeping: 'Housekeeping', supervision: 'Supervision', maintenance: 'Maintenance', inspection: 'Inspection' }

function kpiTiles(lang: DeckLang, keys: string[], kpi: Any | null, rev: Any | null, day: Any | null, small?: boolean): ReactNode[] | null {
  if (!kpi && !rev) return null
  const showMoney = kpi ? kpi.moneyHidden !== true : true
  const all = kpiRows({ kpi, rev, day }, null, { showMoney })
  const rows = keys.map(k => all.find(r => r.key === k)).filter((r): r is KpiRow => !!r && !r.hidden)
  return rows.map(r => (
    <Tile key={r.key} small={small} label={kpiLabel(lang, r.key, r.label)} value={fmtValue(r.fmt, r.value)}
      sub={r.delta == null ? (r.prev == null ? '' : tr(lang, 'no change')) : `${fmtDelta(r, r.delta)} ${tr(lang, 'vs')} ${fmtValue(r.fmt, r.prev)}`}
      tone={r.trend === 1 ? 'good' : r.trend === -1 ? 'bad' : null} />
  ))
}

export function buildSlides(d: DeckModel, lang: DeckLang): SlideDef[] {
  const t = (en: string, vars?: Record<string, string | number>) => tr(lang, en, vars)
  const day = (ymd: string) => dayIn(lang, ymd)
  const out: SlideDef[] = []
  const secs = d.meeting.sections

  // Title and agenda
  const agenda = secs.map(s => t(s.title) + (s.lead ? ' · ' + s.lead : ''))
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
          {agenda.slice(0, 13).map((a, k) => <li key={k} className="flex gap-3"><span className="text-white/55 tabular-nums" style={{ width: 30, flex: 'none' }}>{k + 1}</span><span className="truncate">{a}</span></li>)}
        </ol>
        {agenda.length > 13 ? <p className="text-white/60" style={{ fontSize: 16, marginTop: 8 }}>+{agenda.length - 13} {t('more')}</p> : null}
      </div>
    </div>
  ) })

  const lab = d.labor
  const loading = <Empty>{t('Loading…')}</Empty>

  for (const sec of secs) {
    const push = (key: string, title: string, body: ReactNode) => out.push({ key: sec.id + ':' + key, title, body, section: sec })

    if (sec.kind === 'gm') {
      const tiles = kpiTiles(lang, GM_KPIS.slice(0, lab ? 10 : 12), d.kpi.all, d.rev.all, d.day)
      if (tiles && lab) {
        const showMoney = d.kpi.all ? d.kpi.all.moneyHidden !== true : true
        tiles.push(<Tile key="hpc" label={t('Hours per clean')} value={r1(lab.hoursPerClean)} sub={showMoney && typeof lab.costPerClean === 'number' ? `${usd(lab.costPerClean)} ${t('labor a clean')}` : ''} />)
        tiles.push(<Tile key="hrs" label={t('Hours on the clock')} value={r1(lab.totals?.hours)} sub={`${r1(lab.totals?.overtime)} ${t('overtime')} · ${lab.totals?.people ?? '—'} ${t('people')}`} tone={(lab.totals?.overtime || 0) > 0 ? 'warn' : null} />)
      }
      push('kpis', t('Last week in numbers'), tiles && tiles.length ? <><div className="grid grid-cols-4" style={{ gap: 14 }}>{tiles}</div><Foot>{t('The change is against the week before')}</Foot></> : loading)
    }

    if (sec.kind === 'market') {
      const mks = sec.markets.length ? sec.markets : ['all']
      const one = mks.length === 1
      push('kpis', t('Last week in numbers'), <>
        {mks.map(m => {
          const tiles = kpiTiles(lang, one ? MARKET_KPIS : MARKET_KPIS.filter(k => k !== 'adr' && k !== 'completion'), d.kpi[m], d.rev[m], null, !one)
          return (
            <div key={m} style={{ marginBottom: one ? 0 : 16 }}>
              {!one ? <p className="font-semibold text-ink" style={{ fontSize: 19, marginBottom: 8 }}>{marketWords(m)}</p> : null}
              {tiles && tiles.length ? <div className={one ? 'grid grid-cols-4' : 'grid grid-cols-6'} style={{ gap: one ? 14 : 10 }}>{tiles}</div> : loading}
            </div>
          )
        })}
        <Foot>{t('The change is against the week before')}</Foot>
      </>)
      // Completion by team member, for this section's markets
      const mine = d.team ? d.team.filter(r => !sec.markets.length || sec.markets.indexOf(r.market) >= 0) : null
      const chunks = mine ? pages(mine, ROWS + 1) : [[]]
      chunks.forEach((chunk, ci) => push('team' + ci, t('Completion by team member') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !mine
        ? <Empty>{d.teamErr ? `${t('Could not load')}: ${d.teamErr}` : t('Loading…')}</Empty>
        : !mine.length ? <Empty>{t('No tasks were scheduled for this market in the week.')}</Empty> : <>
          <table className="w-full">
            <thead><tr>
              <th className={th} style={thS}>{t('Person')}</th><th className={th} style={thS}>{t('Team')}</th>
              <th className={th + ' text-right'} style={thS}>{t('Assigned')}</th><th className={th + ' text-right'} style={thS}>{t('Finished')}</th>
              <th className={th + ' text-right'} style={thS}>{t('Completion')}</th><th className={th + ' text-right'} style={thS}>{t('Still open')}</th>
              <th className={th + ' text-right'} style={thS}>{t('Hours')}</th><th className={th + ' text-right'} style={{ ...thS, paddingRight: 0 }}>{t('Hours with no task')}</th>
            </tr></thead>
            <tbody>{chunk.map(r => (
              <tr key={r.name} className={rowCls}>
                <td className="font-semibold text-ink whitespace-nowrap" style={tdS}>{r.name}{!one ? <span className="text-muted font-normal" style={{ fontSize: 14 }}> · {marketWords(r.market)}</span> : null}</td>
                <td className="whitespace-nowrap" style={{ ...tdS, fontSize: 16 }}>{t(DEPT[r.dept] || 'Other')}</td>
                <td className="text-right tabular-nums" style={tdS}>{r.assigned}</td>
                <td className="text-right tabular-nums" style={tdS}>{r.finished}</td>
                <td className={'text-right tabular-nums font-semibold ' + (r.pct == null ? 'text-muted' : r.pct >= 95 ? 'text-emerald-700' : r.pct < 80 ? 'text-rose-700' : 'text-ink')} style={tdS}>{r.pct == null ? '—' : r.pct + '%'}</td>
                <td className={'text-right tabular-nums ' + (r.open ? 'text-rose-700 font-semibold' : 'text-muted')} style={tdS}>{r.open}</td>
                <td className="text-right tabular-nums" style={tdS}>{r.hours == null ? '—' : r.hours}</td>
                <td className={'text-right tabular-nums ' + (r.flagged ? 'text-rose-700 font-semibold' : '')} style={{ ...tdS, paddingRight: 0 }}>{r.noTask == null ? '—' : r.noTask}</td>
              </tr>
            ))}</tbody>
          </table>
          <Foot>{t('Tasks are Breezeway, scheduled in the week. Hours are Homebase. A dash means no timecard matched the name.')}</Foot>
        </>))
    }

    if (sec.kind === 'onboarding') {
      const ob = d.onboarding
      const open: Any[] = ob ? (ob.rows as Any[]).filter(r => !r.live) : []
      const chunks = pages(open, ROWS)
      chunks.forEach((chunk, ci) => push('pipe' + ci, t('Onboarding pipeline') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !ob ? <Empty>{t('Could not load')}</Empty> : !open.length ? <Empty>{t('No owner onboardings are open.')}</Empty> : <>
        {ci === 0 ? <p className="tabular-nums" style={{ fontSize: 21, marginBottom: 12 }}><b>{ob.open}</b> {t('open')}{ob.late ? <span className="text-rose-700 font-semibold">{'   '}{ob.late} {t('past live date')}</span> : null}</p> : null}
        <table className="w-full">
          <thead><tr><th className={th} style={thS}>{t('Onboarding')}</th><th className={th} style={thS}>{t('Owner')}</th><th className={th} style={thS}>{t('Stage')}</th><th className={th} style={thS}>{t('Live date')}</th><th className={th} style={thS}>{t('Still missing')}</th></tr></thead>
          <tbody>{chunk.map(r => (
            <tr key={r.code} className={rowCls}>
              <td className="font-semibold text-ink" style={{ ...tdS, fontSize: 17, padding: '9px 14px 9px 0' }}>{r.property || '—'}</td>
              <td style={{ ...tdS, fontSize: 16, padding: '9px 14px 9px 0' }}>{r.owner}</td>
              <td className="whitespace-nowrap" style={{ ...tdS, fontSize: 16, padding: '9px 14px 9px 0' }}>{t(r.stage)}</td>
              <td className={'whitespace-nowrap ' + (r.late ? 'text-rose-700 font-semibold' : !r.liveDate ? 'text-amber-700' : '')} style={{ ...tdS, fontSize: 16, padding: '9px 14px 9px 0' }}>{r.liveDate ? day(r.liveDate) + (r.late ? ` · ${Math.abs(r.daysToLive)} ${t(Math.abs(r.daysToLive) === 1 ? 'day late' : 'days late')}` : '') : t('not set')}</td>
              <td className="text-muted" style={{ ...tdS, fontSize: 15, padding: '9px 0' }}>{(r.missing as string[]).filter(m => m !== 'Live date').map(m => t(m)).join(', ') || '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      </>))
    }

    if (sec.kind === 'team') {
      const chunks = pages(d.flags, ROWS - 1)
      chunks.forEach((chunk, ci) => push('hours' + ci, t('A lot of hours, very few tasks') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !lab
        ? <Empty>{d.laborErr ? `${t('Could not load')}: ${d.laborErr}` : t('Loading…')}</Empty>
        : !d.flags.length ? <Empty>{t('Nobody stands out this week.')}</Empty> : <>
          <table className="w-full">
            <thead><tr>
              <th className={th} style={thS}>{t('Person')}</th><th className={th} style={thS}>{t('Team')}</th>
              <th className={th + ' text-right'} style={thS}>{t('Hours')}</th><th className={th + ' text-right'} style={thS}>{t('Tasks closed')}</th>
              <th className={th + ' text-right'} style={thS}>{t('Hours with no task')}</th><th className={th} style={{ ...thS, paddingLeft: 18 }}>{t('Why')}</th>
            </tr></thead>
            <tbody>{chunk.map(f => (
              <tr key={f.name} className={rowCls}>
                <td className="font-semibold text-ink whitespace-nowrap" style={tdS}>{f.name}</td>
                <td className="whitespace-nowrap" style={tdS}>{t(DEPT[f.dept] || 'Other')}</td>
                <td className="text-right tabular-nums" style={tdS}>{f.hours}</td>
                <td className="text-right tabular-nums" style={tdS}>{f.tasks}</td>
                <td className="text-right tabular-nums text-rose-700 font-semibold" style={tdS}>{f.untracked}</td>
                <td className="text-muted" style={{ ...tdS, fontSize: 16, paddingLeft: 18 }}>{flagWhy(lang, f)}</td>
              </tr>
            ))}</tbody>
          </table>
          <Foot>{t('A question to ask, not a verdict. A timer that was never started, or work done outside Breezeway, looks the same from here.')}</Foot>
        </>))
    }

    if (sec.kind === 'bills') {
      const b = d.bills
      const chunks = pages(b.open, ROWS)
      chunks.forEach((chunk, ci) => push('bills' + ci, t('Bills') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), <>
        {ci === 0 ? <p style={{ fontSize: 22, marginBottom: 14 }} className="tabular-nums">
          <b>{b.openCount}</b> {t('open')} · <b>{usd(b.openTotal)}</b>
          {b.overdueCount ? <span className="text-rose-700 font-semibold">{'   '}{b.overdueCount} {t('past due')} · {usd(b.overdueTotal)}</span> : null}
          {b.noAmount ? <span className="text-muted" style={{ fontSize: 16 }}>{'   '}{b.noAmount} {t('with no amount')}</span> : null}
        </p> : null}
        {!b.open.length ? <Empty>{t('No open bills on the list.')}</Empty> : (
          <table className="w-full">
            <thead><tr><th className={th} style={thS}>{t('Vendor')}</th><th className={th} style={thS}>{t('Invoice')}</th><th className={th + ' text-right'} style={thS}>{t('Amount')}</th><th className={th} style={{ ...thS, paddingLeft: 18 }}>{t('Due')}</th><th className={th} style={thS}>{t('Note')}</th></tr></thead>
            <tbody>{chunk.map(x => (
              <tr key={x.id} className={rowCls}>
                <td className="font-semibold text-ink" style={tdS}>{x.vendor}</td>
                <td style={{ ...tdS, fontSize: 16 }}>{x.invoice || '—'}</td>
                <td className="text-right tabular-nums whitespace-nowrap" style={tdS}>{usd(x.amount)}</td>
                <td className={'whitespace-nowrap ' + (x.overdue ? 'text-rose-700 font-semibold' : '')} style={{ ...tdS, fontSize: 16, paddingLeft: 18 }}>{x.due ? day(x.due) + (x.daysLate ? ` · ${x.daysLate} ${t(x.daysLate === 1 ? 'day late' : 'days late')}` : '') : '—'}</td>
                <td className="text-muted" style={{ ...tdS, fontSize: 15 }}>{x.note || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </>))
    }

    if (sec.kind === 'pending') {
      const ob = d.onboarding, q = d.queue, tl = d.day?.tiles
      push('pending', t('Pending items'), (
        <div className="grid grid-cols-4" style={{ gap: 14 }}>
          <Tile label={t('Onboardings open')} value={numOr(ob?.open)} sub={ob?.late ? `${ob.late} ${t('past live date')}` : ''} tone={ob?.late ? 'bad' : null} />
          <Tile label={t('Units blocked now')} value={numOr(d.blocked?.liveNow)} sub={d.blocked ? `${numOr(d.blocked.nightsBlocked)} ${t('nights in 30 days')}` : ''} />
          <Tile label={t('Guest issues open')} value={numOr(tl?.glitches?.open)} sub={tl?.glitches?.overdue ? `${tl.glitches.overdue} ${t('overdue')}` : ''} tone={tl?.glitches?.overdue ? 'bad' : null} />
          <Tile label={t('Claims open')} value={numOr(tl?.claims?.open)} sub={tl?.claims?.dueSoon ? `${tl.claims.dueSoon} ${t('due soon')}` : ''} tone={tl?.claims?.dueSoon ? 'bad' : null} />
          <Tile label={t('Tasks & Projects open')} value={numOr(q?.tasks?.open)} sub={q?.tasks?.overdue ? `${q.tasks.overdue} ${t('overdue')}` : ''} tone={q?.tasks?.overdue ? 'bad' : null} />
          <Tile label={t('Field tasks overdue')} value={numOr(tl?.overdue?.total)} />
          <Tile label={t('Unpaid stays')} value={numOr(q?.unpaid?.count)} sub={q?.unpaid ? `${q.unpaid.inHouse} ${t('in house')}` : ''} />
          <Tile label={t('Statement items flagged')} value={q?.statements ? numOr(q.statements.review + q.statements.action) : '—'} />
        </div>
      ))
    }

    if (sec.kind === 'topics') {
      d.doc.topics.forEach((tp, k) => push('topic:' + tp.id, t(tp.title), (
        <div className="flex" style={{ gap: 40 }}>
          <div className="lh-display text-brand-200 tabular-nums" style={{ fontSize: 150, lineHeight: 0.9, width: 190, flex: 'none' }}>{String(k + 1).padStart(2, '0')}</div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold uppercase text-muted" style={{ fontSize: 13, letterSpacing: '0.12em', marginBottom: 10 }}>{t('Notes and decisions')}</p>
            {tp.note ? <p className="text-ink whitespace-pre-wrap" style={{ fontSize: tp.note.length > 500 ? 19 : tp.note.length > 220 ? 23 : 28, lineHeight: 1.42, maxHeight: 430, overflow: 'hidden' }}>{tp.note}</p> : <Empty>{t('No notes yet.')}</Empty>}
          </div>
        </div>
      )))
    }

    if (sec.kind === 'upcoming') {
      const chunks = pages(d.doc.upcoming, ROWS + 1)
      chunks.forEach((chunk, ci) => push('up' + ci, t('Coming up') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !d.doc.upcoming.length ? <Empty>{t('Nothing is on the list for a future meeting.')}</Empty> : (
        <ul>{chunk.map(u => (
          <li key={u.id} className="flex items-start border-t border-line first:border-t-0" style={{ gap: 14, padding: '11px 0' }}>
            <span className="bg-brand-600 rounded-full" style={{ width: 9, height: 9, marginTop: 10, flex: 'none' }} />
            <span className="mr-auto text-ink" style={{ fontSize: 21, lineHeight: 1.3 }}>{u.text}</span>
            {u.by ? <span className="whitespace-nowrap text-muted" style={{ fontSize: 16, marginTop: 4 }}>{u.by}</span> : null}
          </li>
        ))}</ul>
      )))
    }

    if (sec.kind === 'actions') {
      const acts = d.doc.actions.filter(a => !a.doneAt).sort((a, c) => (a.due || '9').localeCompare(c.due || '9'))
      const done = d.doc.actions.filter(a => !!a.doneAt)
      const list = [...acts, ...done]
      const chunks = pages(list, ROWS + 1)
      chunks.forEach((chunk, ci) => push('act' + ci, t('Action items') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !list.length ? <Empty>{t('No action items yet.')}</Empty> : (
        <ul>{chunk.map(a => {
          const late = !a.doneAt && isYmd(a.due) && a.due < d.today
          return (
            <li key={a.id} className="flex items-start border-t border-line first:border-t-0" style={{ gap: 14, padding: '11px 0' }}>
              <span className={'inline-flex items-center justify-center rounded-md border-2 ' + (a.doneAt ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-ink/40')} style={{ width: 24, height: 24, marginTop: 3, fontSize: 15, flex: 'none' }}>{a.doneAt ? '✓' : ''}</span>
              <span className={'mr-auto ' + (a.doneAt ? 'text-muted line-through' : 'text-ink')} style={{ fontSize: 21, lineHeight: 1.3 }}>{a.text}</span>
              <span className={'whitespace-nowrap ' + (a.owner ? 'font-semibold text-ink' : 'text-amber-700')} style={{ fontSize: 17, marginTop: 3 }}>{a.owner || t('no owner')}</span>
              <span className={'whitespace-nowrap text-right ' + (late ? 'text-rose-700 font-semibold' : 'text-muted')} style={{ fontSize: 16, width: 150, marginTop: 4, flex: 'none' }}>{a.doneAt ? `${t('done')} ${day(String(a.doneAt).slice(0, 10))}` : a.due ? `${t(late ? 'was due' : 'due')} ${day(a.due)}` : t('no date')}</span>
            </li>
          )
        })}</ul>
      )))
    }

    // The slides people added to this section, in their order.
    for (const cs of sec.slides) out.push({ key: sec.id + ':c:' + cs.id, title: cs.title || t('Slide'), section: sec, custom: cs, body: <CustomBody cs={cs} /> })
  }
  return out
}

// ---- Presenting ----------------------------------------------------------------------------------------------------

export function WeeklyDeck({ model, onClose, startKey }: { model: DeckModel; onClose: () => void; startKey?: string }) {
  const [lang, pickLang] = useDeckLang()
  const [i, setI] = useState(0)
  const [w, setW] = useState(STAGE_W)
  const wrap = useRef<HTMLDivElement>(null)
  const t = useCallback((en: string) => tr(lang, en), [lang])
  const slides = useMemo(() => buildSlides(model, lang), [model, lang])
  const n = slides.length
  const at = Math.min(i, n - 1)
  const go = useCallback((dlt: number) => setI(x => Math.max(0, Math.min(n - 1, Math.min(x, n - 1) + dlt))), [n])
  // Open on the slide that was clicked, once.
  const started = useRef(false)
  useEffect(() => { if (started.current || !startKey) return; started.current = true; const k = slides.findIndex(s => s.key === startKey); if (k >= 0) setI(k) }, [slides, startKey])

  useEffect(() => {
    const fit = () => { const el = wrap.current; if (el) setW(Math.max(260, Math.floor(Math.min(el.clientWidth, el.clientHeight * (STAGE_W / STAGE_H))))) }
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
  const full = () => { try { if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => { /* fills the window instead */ }) } catch { /* not supported */ } }
  const close = () => { try { if (document.fullscreenElement) document.exitFullscreen?.() } catch { /* fine */ } onClose() }

  const s = slides[at]
  const bar = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold text-white/90 hover:bg-white/10 disabled:opacity-35'
  return (
    <div className="fixed inset-0 z-[200] flex flex-col bg-brand-900" role="dialog" aria-modal="true" aria-label={t('Weekly meeting')}>
      <div ref={wrap} className="flex-1 min-h-0 flex items-center justify-center overflow-hidden">
        <Stage slide={s} width={w} lang={lang} model={model} at={at} n={n} />
      </div>
      <div className="flex items-center gap-1 px-3 py-2 bg-brand-900 border-t border-white/10">
        <button className={bar} onClick={() => go(-1)} disabled={at === 0}><ChevronLeft size={15} /> {t('Previous')}</button>
        <button className={bar} onClick={() => go(1)} disabled={at === n - 1}>{t('Next')} <ChevronRight size={15} /></button>
        <span data-deck-at className="text-[12.5px] text-white/60 tabular-nums ml-2 mr-auto truncate">{at + 1} / {n} · {s.section ? tr(lang, s.section.title) + ' · ' : ''}{s.title}</span>
        <LangSwitch lang={lang} pick={pickLang} dark />
        <button className={bar} onClick={full} title={t('Full screen')}><Maximize2 size={14} /> <span className="hidden sm:inline">{t('Full screen')}</span></button>
        <button className={bar} onClick={close} title={t('Close')}><X size={15} /> <span className="hidden sm:inline">{t('Close')}</span></button>
      </div>
    </div>
  )
}

export function LangSwitch({ lang, pick, dark }: { lang: DeckLang; pick: (l: DeckLang) => void; dark?: boolean }) {
  return (
    <div className={'inline-flex rounded-lg border overflow-hidden ' + (dark ? 'border-white/25' : 'border-line')} role="group" aria-label="Language">
      {(['en', 'es'] as DeckLang[]).map(l => (
        <button key={l} onClick={() => pick(l)} aria-pressed={lang === l}
          className={'px-2.5 py-1.5 text-[12.5px] font-semibold ' + (dark ? (lang === l ? 'bg-white text-brand-800' : 'text-white/85 hover:bg-white/10') : (lang === l ? 'bg-brand-600 text-white' : 'bg-white text-ink hover:bg-app'))}>{l === 'en' ? 'English' : 'Español'}</button>
      ))}
    </div>
  )
}
