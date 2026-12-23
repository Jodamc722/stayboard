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
import { isValidElement, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react'
import { kpiRows, fmtValue, fmtDelta, type KpiRow } from '@/lib/gm-kpis'
import { ComposedSlide } from '@/components/report/ComposedSlide'
import { isYmd, addDays, photoOfWeek, type DeckPhoto, marketWords, deskScope, hkTiles, upkeepLines, MARKET_KEYS, type MeetingDoc, type Meeting, type MeetingWeek, type HoursFlag, type BillView, type CompletionRow, type CustomSlide, type Section } from '@/lib/weekly-meeting-rules'
import { tr, kpiLabel, dayIn, flagWhy, asDeckLang, type DeckLang } from '@/lib/weekly-meeting-words'

type Any = any
export const STAGE_W = 1280, STAGE_H = 720
const LANG_KEY = 'lh.weekly.lang'
// STAY BRAND (Jon, 2026-12-21: "rebrand it to look more like Stay Hospitality"; lib/brand rules: navy, sand, white,
// Julius Sans One for titles, Montserrat for everything else, no gold). Set inline so every theme draws the same deck.
const INK = '#1B1F2E', NAVY = '#0A175F', SAND = '#FBF7F4', SAND2 = '#F3EADB', LINE = '#E6DCCD', SLATE = '#5B6170', RED = '#B42318'
const DISPLAY = "'Julius Sans One', 'Montserrat', sans-serif", UI = "'Montserrat', system-ui, sans-serif"
const LOGO_NAVY = '/stay-logo-navy.svg', LOGO_WHITE = '/stay-logo-white.svg'
const usd = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const r1 = (n: Any) => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n * 10) / 10) : '—')
const numOr = (n: Any) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '—')
/** A table shows this many rows on a slide. More rows make more slides; nothing is dropped. */
const ROWS = 6   // Mia 12-21: at most six rows a slide, in type a room can read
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
  /** The ops desk's answers for each market update, keyed by lib/weekly-meeting-rules deskScope (Miami, NorthAll…):
   *  dash = housekeeping KPI tiles + team (/api/one-page/dash), maint = billed vs clocked maintenance hours,
   *  props = homes coming online, upkeep = PM and deep-clean programs (one answer per market). Null while loading. */
  ops: Record<string, { dash: Any | null; maint: Any | null; props: Any | null; upkeep: Any[] | null; err: string[] }>
  /** /api/weekly/staffing: who works in each market now, by role. */
  staffing: Any | null; staffingErr: string | null
  /** /api/weekly/photos: our own homes, a few per market, for the cover and the market openers. */
  photos?: Record<string, DeckPhoto[]> | null
}

export type SlideDef = {
  key: string; title: string; body: ReactNode; dark?: boolean
  /** A navy slide with its own layout (the cover and the section openers): no heading, no footer line. */
  bare?: boolean
  /** Nothing to show this week: left out of the deck, named on the "All clear" slide instead (Mia 12-21). */
  empty?: boolean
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
  const head = [s.section ? tr(lang, s.section.title) : tr(lang, 'Weekly market meeting'), s.section?.lead || ''].filter(Boolean).join(' · ')
  const foot = `${tr(lang, 'Weekly market meeting')} · ${dayIn(lang, model.week.from)} ${tr(lang, 'to')} ${dayIn(lang, model.week.to)}`
  const dark = !!s.dark
  return (
    <div translate="no" style={{ width, height: STAGE_H * scale, position: 'relative', overflow: 'hidden' }}>
      <div style={{ width: STAGE_W, height: STAGE_H, transform: `scale(${scale})`, transformOrigin: 'top left', fontFamily: UI }}>
        <div className="relative h-full w-full overflow-hidden flex flex-col" style={{ background: dark ? NAVY : SAND, color: dark ? '#fff' : INK, padding: s.bare ? 0 : '40px 64px 64px' }}>
          {s.bare ? s.body : <>
            <div className="flex items-center" style={{ flex: 'none', gap: 16 }}>
              <p className="truncate" style={{ fontSize: 16, fontWeight: 600, color: dark ? 'rgba(255,255,255,0.7)' : SLATE, marginRight: 'auto' }}>{head}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={dark ? LOGO_WHITE : LOGO_NAVY} alt="Stay Hospitality" style={{ height: 30, width: 'auto', flex: 'none' }} />
            </div>
            {!s.custom ? <>
              <h2 style={{ fontFamily: DISPLAY, fontWeight: 400, fontSize: 38, lineHeight: 1.12, letterSpacing: '0.01em', marginTop: 10, flex: 'none', color: dark ? '#fff' : NAVY }}>{s.title}</h2>
              <div style={{ height: 3, width: 64, marginTop: 14, marginBottom: 22, flex: 'none', background: dark ? 'rgba(255,255,255,0.75)' : NAVY }} />
            </> : null}
            <div className="flex flex-col" style={{ flex: '1 1 auto', minHeight: 0, marginTop: s.custom ? 10 : 0 }}>{s.body}</div>
            <div className="absolute" style={{ left: 64, right: 64, bottom: 40, height: 1, background: dark ? 'rgba(255,255,255,0.2)' : LINE }} />
            <p className="absolute" style={{ left: 64, bottom: 14, fontSize: 14, fontWeight: 600, color: dark ? 'rgba(255,255,255,0.6)' : SLATE }}>{foot}</p>
          </>}
          {n ? <p className="absolute tabular-nums" style={{ right: 64, bottom: 14, fontSize: 14, fontWeight: 600, color: dark ? 'rgba(255,255,255,0.6)' : SLATE }}>{(at || 0) + 1} / {n}</p> : null}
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
      ink={INK} accent={NAVY} serif={DISPLAY} tint={(a: number) => `rgba(27,31,46,${a})`} noEyebrow
      heading={(node: ReactNode) => <><h2 style={{ fontFamily: DISPLAY, fontWeight: 400, color: NAVY, fontSize: 36, lineHeight: 1.12, margin: 0 }}>{node}</h2><div style={{ height: 3, width: 64, marginTop: 12, marginBottom: 4, background: NAVY }} /></>} />
  )
}

// ---- The slides ----------------------------------------------------------------------------------------------------

const th = 'text-left font-semibold'
const thS = { fontSize: 16, padding: '0 16px 10px 0', color: SLATE } as const
const tdS = { fontSize: 21, padding: '13px 16px 13px 0', lineHeight: 1.3, borderTop: '1px solid ' + LINE } as const
const rowCls = 'align-top'

function Tile({ label, value, sub, tone, small }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad' | 'warn' | null; small?: boolean }) {
  // Mia 12-21: a look-back deck has no green, amber or red; what moved is navy bold, the rest slate. No value, no tile.
  if (value == null || value === '' || value === '—') return null
  return (
    <div style={{ background: '#fff', border: '1px solid ' + LINE, borderRadius: 14, padding: small ? '14px 16px' : '18px 20px', boxShadow: 'inset 0 3px 0 ' + NAVY }}>
      <p style={{ fontSize: small ? 15 : 16, fontWeight: 600, lineHeight: 1.25, minHeight: small ? 38 : 40, color: SLATE }}>{label}</p>
      <p className="tabular-nums" style={{ fontSize: small ? 42 : 50, fontWeight: 600, lineHeight: 1.05, marginTop: 6, color: NAVY, whiteSpace: 'nowrap' }}>{value}</p>
      <p className="tabular-nums" style={{ fontSize: small ? 15 : 16, marginTop: 6, minHeight: small ? 20 : 22, fontWeight: tone === 'good' || tone === 'bad' ? 600 : 400, color: tone === 'good' || tone === 'bad' ? NAVY : SLATE }}>{sub || ' '}</p>
    </div>
  )
}
const Empty = ({ children }: { children: ReactNode }) => <p style={{ fontSize: 22, marginTop: 8, color: SLATE }}>{children}</p>
/** "Nothing this week": a slide whose whole body is this is left out and named on the All clear slide. */
const None = ({ children }: { children: ReactNode }) => <Empty>{children}</Empty>
const Foot = ({ children }: { children: ReactNode }) => <p style={{ fontSize: 15, marginTop: 14, color: SLATE }}>{children}</p>
const DEPT: Record<string, string> = { housekeeping: 'Housekeeping', supervision: 'Supervision', maintenance: 'Maintenance', inspection: 'Inspection' }

function kpiTiles(lang: DeckLang, keys: string[], kpi: Any | null, rev: Any | null, day: Any | null, small?: boolean): ReactNode[] | null {
  if (!kpi && !rev) return null
  const showMoney = kpi ? kpi.moneyHidden !== true : true
  const all = kpiRows({ kpi, rev, day }, null, { showMoney })
  const rows = keys.map(k => all.find(r => r.key === k)).filter((r): r is KpiRow => !!r && !r.hidden)
  return rows.map(r => (
    <Tile key={r.key} small={small} label={kpiLabel(lang, r.key, r.label)} value={fmtValue(r.fmt, r.value)}
      sub={r.delta == null || r.delta === 0 ? (r.prev == null ? '' : tr(lang, 'no change')) : `${r.delta > 0 ? '▲' : '▼'} ${fmtDelta(r, r.delta).replace(/^[+-]/, '')} ${tr(lang, 'vs')} ${fmtValue(r.fmt, r.prev)}`}
      tone={null} />
  ))
}

/** A full-bleed photo of one of our homes, with the building and market set small in the corner. */
function Photo({ p, where, style, cap = 'bl', capLeft = 28, mute = 0.85 }: { p: DeckPhoto; where?: string; style?: Record<string, Any>; cap?: 'bl' | 'none'; capLeft?: number | string; mute?: number }) {
  return (
    <div className="relative overflow-hidden" style={{ backgroundColor: '#1a2470', ...style }}>
      {/* A little less colour under the navy, so a sunset does not turn the wash violet (Mia 12-21). */}
      <div className="absolute inset-0" style={{ backgroundImage: `url("${p.url}")`, backgroundSize: 'cover', backgroundPosition: 'center', filter: mute < 1 ? `saturate(${mute})` : undefined }} />
      {cap === 'none' ? null : <p className="absolute" style={{ left: capLeft, bottom: 22, zIndex: 2, fontSize: 15, fontWeight: 600, color: '#fff', background: 'rgba(10,23,95,0.78)', padding: '6px 12px', borderRadius: 999 }}>{p.building}{where ? ' · ' + where : ''}</p>}
    </div>
  )
}

export function buildSlides(d: DeckModel, lang: DeckLang): SlideDef[] {
  const t = (en: string, vars?: Record<string, string | number>) => tr(lang, en, vars)
  const day = (ymd: string) => dayIn(lang, ymd)
  const out: SlideDef[] = []
  const secs = d.meeting.sections

  // The cover (Jon, 2026-12-21: "more Stay looks"): one of our homes full-bleed under a navy wash, the white Stay
  // mark, the meeting and the week. The agenda follows on its own slide.
  const agenda = secs.map(s => ({ title: t(s.title), lead: s.lead || '' }))
  const hero = photoOfWeek(d.photos?.all, d.week.from)
  out.push({ key: 'title', title: t('Weekly market meeting'), dark: true, bare: true, body: (
    <div className="relative h-full w-full">
      {hero ? <Photo p={hero} capLeft="62%" style={{ position: 'absolute', inset: 0 }} /> : null}
      <div className="absolute inset-0" style={{ background: hero ? 'linear-gradient(90deg, rgba(10,23,95,0.92) 0%, rgba(10,23,95,0.9) 40%, rgba(10,23,95,0.2) 100%)' : NAVY, pointerEvents: 'none' }} />
      <div className="relative flex flex-col h-full" style={{ padding: '64px 72px', width: hero ? '60%' : '100%' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO_WHITE} alt="Stay Hospitality" style={{ width: 230, height: 'auto' }} />
        <div style={{ marginTop: 'auto' }}>
          <h1 style={{ fontFamily: DISPLAY, fontWeight: 400, fontSize: 68, lineHeight: 1.06, letterSpacing: '0.01em' }}>{t('Weekly market meeting')}</h1>
          <div style={{ height: 3, width: 72, margin: '26px 0', background: SAND2 }} />
          <p style={{ fontSize: 26, fontWeight: 500 }}>{t('Week of')} {day(d.week.from)} {t('to')} {day(d.week.to)}</p>
          <p style={{ fontSize: 17, marginTop: 8, color: 'rgba(255,255,255,0.7)' }}>{t('against')} {day(d.week.prevFrom)} {t('to')} {day(d.week.prevTo)}</p>
        </div>
      </div>
    </div>
  ) })
  out.push({ key: 'agenda', title: t('Agenda'), body: null })   // filled in at the end, once we know which sections are all clear

  const lab = d.labor
  const loading = <Empty>{t('Loading…')}</Empty>

  let opened = 0
  secs.forEach(sec => {
    const push = (key: string, title: string, body: ReactNode) => out.push({ key: sec.id + ':' + key, title, body, section: sec, empty: isValidElement(body) && body.type === None })
    // Each section opens on its own navy slide: the number, the name, who presents it.
    const where = sec.kind === 'market' && sec.markets.length ? sec.markets.map(marketWords).join(' + ') : ''
    // Mia 12-21: full navy openers only for the presenters' sections (GM and the markets); the rest carry the small section label.
    // Each presenter's section opens on navy, with one of that market's homes beside it (Jon, 2026-12-21: "more Stay looks").
    const opPic = sec.kind === 'market' && sec.markets.length ? photoOfWeek(d.photos?.[sec.markets[0]], d.week.from, opened) : sec.kind === 'gm' ? photoOfWeek(d.photos?.all, d.week.from, 1) : null
    if (sec.kind === 'gm' || sec.kind === 'market') out.push({ key: sec.id + ':open', title: t(sec.title), dark: true, bare: true, section: sec, body: (
      <div className="flex h-full">
        <div className="flex flex-col h-full" style={{ padding: '56px 64px 56px 72px', width: opPic ? '52%' : '100%' }}>
          <div className="flex items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={LOGO_WHITE} alt="Stay Hospitality" style={{ height: 34, width: 'auto' }} />
          </div>
          <div style={{ marginTop: 'auto', marginBottom: 'auto' }}>
            <p className="tabular-nums" style={{ fontFamily: DISPLAY, fontSize: 110, lineHeight: 1, color: 'rgba(255,255,255,0.22)' }}>{String(++opened).padStart(2, '0')}</p>
            <h2 style={{ fontFamily: DISPLAY, fontWeight: 400, fontSize: 60, lineHeight: 1.08, marginTop: 8 }}>{t(sec.title)}</h2>
            <div style={{ height: 3, width: 72, margin: '22px 0', background: SAND2 }} />
            <p style={{ fontSize: 24 }}>{sec.lead ? t('Presented by {name}', { name: sec.lead }) : ''}{sec.lead && where ? ' · ' : ''}{where}</p>
          </div>
          <p style={{ fontSize: 15, fontWeight: 600, color: 'rgba(255,255,255,0.6)' }}>{t('Weekly market meeting')} · {day(d.week.from)} {t('to')} {day(d.week.to)}</p>
        </div>
        {opPic ? <Photo p={opPic} mute={1} where={sec.kind === 'market' ? marketWords(sec.markets[0]) : ''} style={{ width: '48%', height: '100%' }} /> : null}
      </div>
    ) })

    if (sec.kind === 'gm') {
      const tiles = kpiTiles(lang, GM_KPIS.slice(0, lab ? 10 : 12), d.kpi.all, d.rev.all, d.day, true)
      if (tiles && lab) {
        const showMoney = d.kpi.all ? d.kpi.all.moneyHidden !== true : true
        tiles.push(<Tile small key="hpc" label={t('Hours per clean')} value={r1(lab.hoursPerClean)} sub={showMoney && typeof lab.costPerClean === 'number' ? `${usd(lab.costPerClean)} ${t('labor a clean')}` : ''} />)
        tiles.push(<Tile small key="hrs" label={t('Hours on the clock')} value={r1(lab.totals?.hours)} sub={`${r1(lab.totals?.overtime)} ${t('overtime')} · ${lab.totals?.people ?? '—'} ${t('people')}`} tone={(lab.totals?.overtime || 0) > 0 ? 'warn' : null} />)
      }
      push('kpis', t('Last week in numbers'), tiles && tiles.length ? <><div className="grid grid-cols-6" style={{ gap: 12 }}>{tiles}</div><Foot>{t('The change is against the week before')}</Foot></> : loading)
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
      // HOUSEKEEPING KPIs (the ops desk's own numbers over the meeting's week: hours vs the KPI budget, cleans, speed).
      const scope = deskScope(sec.markets)
      const ops = d.ops[scope] || null
      const dash = ops?.dash
      const tiles = hkTiles(dash?.tiles)
      const hkTeam: Any[] = Array.isArray(dash?.team) ? (dash.team as Any[]).filter(r => (r.cleans || 0) + (r.toClean || 0) > 0).sort((a, b) => (b.cleans || 0) - (a.cleans || 0)) : []
      push('hk', t('Housekeeping KPIs'), !ops || ops.dash === null && !ops.err.length ? loading : !dash ? <Empty>{t('Could not load')}: {ops.err.join(' · ')}</Empty> : <>
        <div className="grid grid-cols-5" style={{ gap: 12 }}>{tiles.map((x: Any) => <Tile key={x.key} small label={x.label} value={String(x.value ?? '—')} sub={x.sub || ''} />)}</div>
        {hkTeam.length && dash.kpiView ? <table className="w-full" style={{ marginTop: 18 }}>
          <thead><tr>
            <th className={th} style={thS}>{t('Housekeeper')}</th><th className={th + ' text-right'} style={thS}>{t('Departure cleans')}</th>
            <th className={th + ' text-right'} style={thS}>{t('Hours per turn')}</th><th className={th + ' text-right'} style={thS}>{t('Within KPI')}</th>
            <th className={th + ' text-right'} style={thS}>{t('Clocked')}</th><th className={th + ' text-right'} style={{ ...thS, paddingRight: 0 }}>{t('KPI budget')}</th>
          </tr></thead>
          <tbody>{hkTeam.slice(0, 6).map(r => (
            <tr key={r.name} className={rowCls}>
              <td className="font-semibold whitespace-nowrap" style={{ ...tdS, color: INK }}>{r.name}</td>
              <td className="text-right tabular-nums" style={{ ...tdS }}>{r.cleans}</td>
              <td className="text-right tabular-nums" style={{ ...tdS }}>{r.hours == null ? '—' : Number(r.hours).toFixed(1) + ' h'}</td>
              <td className="text-right tabular-nums" style={{ ...tdS, color: r.withinPct == null ? SLATE : INK }}>{r.withinPct == null ? '—' : r.withinPct + '%'}</td>
              <td className="text-right tabular-nums" style={{ ...tdS }}>{r.clockedH == null ? '—' : r1(r.clockedH) + ' h'}</td>
              <td className="text-right tabular-nums" style={{ ...tdS, paddingRight: 0 }}>{r.budgetH == null ? '—' : r1(r.budgetH) + ' h'}</td>
            </tr>
          ))}</tbody>
        </table> : null}
        <Foot>{hkTeam.length > 6 ? t('Top 6 by cleans. ') : ''}{t('KPI hours come from each unit\'s budget in the DRR scorecard. Clocked hours are Homebase.')}</Foot>
      </>)

      // BILLABLE LABOR: maintenance hours billed to owners against hours on the clock (the desk's Maintenance card).
      const maint = ops?.maint
      const mRows: Any[] = Array.isArray(maint?.rows) ? maint.rows : []
      push('billable', t('Billable labor'), !ops || ops.maint === null && !ops.err.length ? loading : !maint ? <Empty>{t('Could not load')}: {ops.err.join(' · ')}</Empty> : maint.hidden ? <Empty>{t('Hours are shown to admins and the market lead only.')}</Empty> : !mRows.length && !(maint.total && (maint.total.clockedH || maint.total.billedH)) ? <None>{t('No maintenance hours in this market last week.')}</None> : <>
        {maint.total ? <div className="grid grid-cols-4" style={{ gap: 14, marginBottom: 16 }}>
          <Tile label={t('Hours billed')} value={r1(maint.total.billedH) + ' h'} sub={t('charges on finished tasks')} />
          <Tile label={t('Hours on the clock')} value={r1(maint.total.clockedH) + ' h'} sub={t('maintenance team, Homebase')} />
          <Tile label={t('Billed share')} value={maint.total.pct == null ? '—' : maint.total.pct + '%'} sub={t('billed hours over clocked hours')} />
          <Tile label={t('Tasks closed, no charge')} value={numOr(maint.total.noCharge)} sub={`${t('of')} ${numOr(maint.total.tasks)} ${t('tasks closed')}`} />
        </div> : null}
        {!mRows.length ? <Empty>{t('No maintenance hours in this market last week.')}</Empty> : <table className="w-full">
          <thead><tr><th className={th} style={thS}>{t('Person')}</th><th className={th + ' text-right'} style={thS}>{t('Clocked')}</th><th className={th + ' text-right'} style={thS}>{t('Billed')}</th><th className={th + ' text-right'} style={thS}>{t('Billed share')}</th><th className={th + ' text-right'} style={thS}>{t('Tasks closed')}</th><th className={th + ' text-right'} style={{ ...thS, paddingRight: 0 }}>{t('No charge')}</th></tr></thead>
          <tbody>{mRows.slice(0, 6).map(r => (
            <tr key={r.name} className={rowCls}>
              <td className="font-semibold" style={{ ...tdS, color: INK }}>{r.name}</td>
              <td className="text-right tabular-nums" style={tdS}>{r1(r.clockedH)} h</td>
              <td className="text-right tabular-nums" style={tdS}>{r1(r.billedH)} h</td>
              <td className="text-right tabular-nums" style={{ ...tdS, color: r.pct == null ? SLATE : INK }}>{r.pct == null ? '—' : r.pct + '%'}</td>
              <td className="text-right tabular-nums" style={tdS}>{r.tasks}</td>
              <td className="text-right tabular-nums" style={{ ...tdS, paddingRight: 0, color: r.noCharge ? INK : SLATE }}>{r.noCharge}</td>
            </tr>
          ))}</tbody>
        </table>}
        <Foot>{t('Billed hours = charges entered on finished Breezeway tasks ÷ the hourly charge rate. 17 West is unbilled by design.')}</Foot>
      </>)

      // Completion by team member, for this section's markets
      const mine = d.team ? d.team.filter(r => !sec.markets.length || sec.markets.indexOf(r.market) >= 0) : null
      const chunks = mine ? pages(mine, ROWS) : [[]]
      chunks.forEach((chunk, ci) => push('team' + ci, t('Completion by team member') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !mine
        ? <Empty>{d.teamErr ? `${t('Could not load')}: ${d.teamErr}` : t('Loading…')}</Empty>
        : !mine.length ? <None>{t('No tasks were scheduled for this market in the week.')}</None> : <>
          <table className="w-full">
            <thead><tr>
              <th className={th} style={thS}>{t('Person')}</th><th className={th} style={thS}>{t('Team')}</th>
              <th className={th + ' text-right'} style={thS}>{t('Assigned')}</th><th className={th + ' text-right'} style={thS}>{t('Finished')}</th>
              <th className={th + ' text-right'} style={thS}>{t('Completion')}</th><th className={th + ' text-right'} style={thS}>{t('Still open')}</th>
              <th className={th + ' text-right'} style={{ ...thS, paddingRight: 0 }}>{t('Hours')}</th>
            </tr></thead>
            <tbody>{chunk.map(r => (
              <tr key={r.name} className={rowCls}>
                <td className="font-semibold text-ink whitespace-nowrap" style={tdS}>{r.name}{!one ? <span className="text-muted font-normal" style={{ fontSize: 14 }}> · {marketWords(r.market)}</span> : null}</td>
                <td className="whitespace-nowrap" style={tdS}>{t(DEPT[r.dept] || 'Other')}</td>
                <td className="text-right tabular-nums" style={tdS}>{r.assigned}</td>
                <td className="text-right tabular-nums" style={tdS}>{r.finished}</td>
                <td className={'text-right tabular-nums ' + (r.pct == null ? 'text-muted' : 'text-ink')} style={tdS}>{r.pct == null ? '—' : r.pct + '%'}</td>
                <td className={'text-right tabular-nums ' + (r.open ? 'text-ink' : 'text-muted')} style={tdS}>{r.open}</td>
                <td className="text-right tabular-nums" style={{ ...tdS, paddingRight: 0 }}>{r.hours == null ? '—' : r.hours}</td>
              </tr>
            ))}</tbody>
          </table>
          <Foot>{t('Tasks are Breezeway, scheduled in the week. Hours are Homebase. A dash means no timecard matched the name.')}</Foot>
        </>))

      // PROJECTS AND ONBOARDING: the homes coming online in this market (the desk's New properties).
      const props: Any[] = Array.isArray(ops?.props?.rows) ? ops!.props.rows : []
      push('projects', t('Projects and onboarding'), !ops || ops.props === null && !ops.err.length ? loading : !ops.props ? <Empty>{t('Could not load')}: {ops.err.join(' · ')}</Empty> : !props.length ? <None>{t('No homes are onboarding in this market.')}</None> : <>
        <p className="tabular-nums" style={{ fontSize: 20, marginBottom: 12 }}><b style={{ color: NAVY }}>{props.length}</b> {t(props.length === 1 ? 'home coming online' : 'homes coming online')}</p>
        <table className="w-full">
          <thead><tr><th className={th} style={thS}>{t('Home')}</th><th className={th} style={thS}>{t('Live date')}</th><th className={th} style={thS}>{t('Stage')}</th><th className={th} style={{ ...thS, paddingRight: 0 }}>{t('Next step')}</th></tr></thead>
          <tbody>{props.slice(0, 6).map((r, k) => (
            <tr key={r.key || k} className={rowCls}>
              <td className="font-semibold" style={{ ...tdS, color: INK }}>{r.name || '—'}</td>
              <td className="whitespace-nowrap" style={tdS}>{r.liveDate && isYmd(r.liveDate) ? day(r.liveDate) : t('not set')}</td>
              <td className="whitespace-nowrap" style={tdS}>{r.stage ? t(String(r.stage)) : '—'}</td>
              <td style={{ ...tdS, paddingRight: 0, color: SLATE }}>{r.next || r.status || '—'}</td>
            </tr>
          ))}</tbody>
        </table>
        {props.length > 6 ? <Foot>+{props.length - 6} {t('more on the Ops desk')}</Foot> : null}
      </>)

      // GUEST REVIEWS: last week's reviews per market, and the units closest to a line.
      push('reviews', t('Guest reviews'), <>
        {mks.map(m => {
          const r = d.rev[m], h = r?.headline
          return (
            <div key={m} style={{ marginBottom: one ? 0 : 14 }}>
              {!one ? <p className="font-semibold" style={{ fontSize: 18, marginBottom: 8, color: INK }}>{marketWords(m)}</p> : null}
              {!r ? loading : !h ? <Empty>{t('Could not load')}</Empty> : <div className="grid grid-cols-5" style={{ gap: one ? 14 : 10 }}>
                <Tile small={!one} label={t('Reviews')} value={numOr(h.n)} />
                <Tile small={!one} label={t('Average')} value={h.avg == null ? '—' : String(h.avg)} sub={h.prevAvg == null ? '' : `${t('week before')} ${h.prevAvg}`} />
                <Tile small={!one} label={t('Five-star share')} value={h.fiveShare == null ? '—' : h.fiveShare + '%'} sub={h.prevFiveShare == null ? '' : `${t('week before')} ${h.prevFiveShare}%`} />
                <Tile small={!one} label={t('Low reviews')} value={numOr(h.lowCount)} />
                <Tile small={!one} label={t('Waiting for a reply')} value={numOr(h.awaitingReply)} />
              </div>}
            </div>
          )
        })}
        {(() => {
          const risk: Any[] = mks.flatMap(m => (d.rev[m]?.atRisk || []) as Any[]).slice(0, one ? 5 : 2)
          return risk.length ? <>
            <p style={{ fontSize: 16, fontWeight: 600, color: SLATE, marginTop: 18, marginBottom: 6 }}>{t('Units to watch')}</p>
            <ul>{risk.map((u, k) => (
              <li key={k} className="flex" style={{ gap: 14, padding: '7px 0', borderTop: '1px solid ' + LINE, fontSize: 17 }}>
                <span className="font-semibold" style={{ color: INK, minWidth: 220 }}>{u.unit}</span>
                <span style={{ color: SLATE }}>{u.topTheme ? t('Guests mention: {theme}', { theme: String(u.topTheme) }) : ''}{u.awaiting ? ' · ' + t('{n} waiting for a reply', { n: u.awaiting }) : ''}</span>
              </li>
            ))}</ul>
          </> : null
        })()}
        {one ? <Foot>{t('Reviews written in the week, Airbnb arrives in Guesty about two weeks late.')}</Foot> : null}
      </>)

      // PMs AND DEEP CLEANS: the recurring programs for this market (Upkeep).
      const lines = ops?.upkeep ? upkeepLines(ops.upkeep) : null
      push('upkeep', t('PMs and deep cleans'), !ops || !lines && !ops.err.length ? loading : !lines ? <Empty>{t('Could not load')}: {ops.err.join(' · ')}</Empty> : !lines.length ? <None>{t('No PM or deep-clean programs are set up for this market.')}</None> : <>
        <table className="w-full">
          <thead><tr><th className={th} style={thS}>{t('Program')}</th><th className={th + ' text-right'} style={thS}>{t('Late')}</th><th className={th + ' text-right'} style={thS}>{t('Over 90 days late')}</th><th className={th + ' text-right'} style={thS}>{t('Due in 14 days')}</th><th className={th + ' text-right'} style={{ ...thS, paddingRight: 0 }}>{t('On track')}</th></tr></thead>
          <tbody>{lines.slice(0, 6).map(l => (
            <tr key={l.key} className={rowCls}>
              <td className="font-semibold" style={{ ...tdS, color: INK }}>{l.label}</td>
              <td className="text-right tabular-nums font-semibold" style={{ ...tdS, color: l.late ? NAVY : SLATE }}>{l.late}</td>
              <td className="text-right tabular-nums" style={{ ...tdS, fontWeight: l.late90plus ? 600 : 400, color: l.late90plus ? NAVY : SLATE }}>{l.late90plus}</td>
              <td className="text-right tabular-nums" style={tdS}>{l.soon}</td>
              <td className="text-right tabular-nums" style={{ ...tdS, paddingRight: 0 }}>{l.ok + l.booked}</td>
            </tr>
          ))}</tbody>
        </table>
        <Foot>{t('From Upkeep: each unit\'s last finished Breezeway task for the program. Numbers are units, as of today.')}</Foot>
      </>)
    }

    if (sec.kind === 'onboarding') {
      const ob = d.onboarding
      const open: Any[] = ob ? (ob.rows as Any[]).filter(r => !r.live) : []
      const chunks = pages(open, ROWS)
      chunks.forEach((chunk, ci) => push('pipe' + ci, t('Onboarding pipeline') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !ob ? <Empty>{t('Could not load')}</Empty> : !open.length ? <None>{t('No owner onboardings are open.')}</None> : <>
        {ci === 0 ? <p className="tabular-nums" style={{ fontSize: 21, marginBottom: 12 }}><b>{ob.open}</b> {t('open')}{ob.late ? <span className="font-semibold" style={{ color: NAVY }}>{'   '}{ob.late} {t('past live date')}</span> : null}</p> : null}
        <table className="w-full">
          <thead><tr><th className={th} style={thS}>{t('Onboarding')}</th><th className={th} style={thS}>{t('Owner')}</th><th className={th} style={thS}>{t('Stage')}</th><th className={th} style={thS}>{t('Live date')}</th><th className={th} style={thS}>{t('Still missing')}</th></tr></thead>
          <tbody>{chunk.map(r => (
            <tr key={r.code} className={rowCls}>
              <td className="font-semibold text-ink" style={{ ...tdS }}>{r.property || '—'}</td>
              <td style={{ ...tdS }}>{r.owner}</td>
              <td className="whitespace-nowrap" style={{ ...tdS }}>{t(r.stage)}</td>
              <td className={'whitespace-nowrap ' + (r.late ? 'font-semibold' : !r.liveDate ? 'text-muted' : '')} style={{ ...tdS }}>{r.liveDate ? day(r.liveDate) + (r.late ? ` · ${Math.abs(r.daysToLive)} ${t(Math.abs(r.daysToLive) === 1 ? 'day late' : 'days late')}` : '') : t('not set')}</td>
              <td className="text-muted" style={{ ...tdS, paddingRight: 0 }}>{(r.missing as string[]).filter(m => m !== 'Live date').map(m => t(m)).join(', ') || '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      </>))
    }

    if (sec.kind === 'team') {
      const chunks = pages(d.flags, ROWS)
      chunks.forEach((chunk, ci) => push('hours' + ci, t('Hours vs tasks') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !lab
        ? <Empty>{d.laborErr ? `${t('Could not load')}: ${d.laborErr}` : t('Loading…')}</Empty>
        : !d.flags.length ? <None>{t('Nobody stands out this week.')}</None> : <>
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
                <td className="text-right tabular-nums text-ink" style={tdS}>{f.untracked}</td>
                <td className="text-muted" style={{ ...tdS, paddingLeft: 18 }}>{flagWhy(lang, f)}</td>
              </tr>
            ))}</tbody>
          </table>
          <Foot>{t('A question to ask, not a verdict. A timer that was never started, or work done outside Breezeway, looks the same from here.')}</Foot>
        </>))
    }

    if (sec.kind === 'bills') {
      const b = d.bills
      const chunks = pages(b.open, ROWS)
      chunks.forEach((chunk, ci) => push('bills' + ci, t('Bills') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !b.openCount && !b.open.length ? <None>{t('No open bills on the list.')}</None> : <>
        {ci === 0 ? <p style={{ fontSize: 22, marginBottom: 14 }} className="tabular-nums">
          <b>{b.openCount}</b> {t('open')} · <b>{usd(b.openTotal)}</b>
          {b.overdueCount ? <span className="font-semibold" style={{ color: RED }}>{'   '}{b.overdueCount} {t('past due')} · {usd(b.overdueTotal)}</span> : null}
          {b.noAmount ? <span className="text-muted" style={{ fontSize: 16 }}>{'   '}{b.noAmount} {t('with no amount')}</span> : null}
        </p> : null}
        {!b.open.length ? <Empty>{t('No open bills on the list.')}</Empty> : (
          <table className="w-full">
            <thead><tr><th className={th} style={thS}>{t('Vendor')}</th><th className={th} style={thS}>{t('Invoice')}</th><th className={th + ' text-right'} style={thS}>{t('Amount')}</th><th className={th} style={{ ...thS, paddingLeft: 18 }}>{t('Due')}</th><th className={th} style={thS}>{t('Note')}</th></tr></thead>
            <tbody>{chunk.map(x => (
              <tr key={x.id} className={rowCls}>
                <td className="font-semibold text-ink" style={tdS}>{x.vendor}</td>
                <td style={tdS}>{x.invoice || '—'}</td>
                <td className="text-right tabular-nums whitespace-nowrap" style={tdS}>{usd(x.amount)}</td>
                <td className={'whitespace-nowrap ' + (x.overdue ? 'font-semibold' : '')} style={{ ...tdS, paddingLeft: 18 }}>{x.due ? day(x.due) + (x.daysLate ? ` · ${x.daysLate} ${t(x.daysLate === 1 ? 'day late' : 'days late')}` : '') : '—'}</td>
                <td className="text-muted" style={tdS}>{x.note || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </>))
    }

    if (sec.kind === 'pending') {
      const ob = d.onboarding, q = d.queue, tl = d.day?.tiles
      const pend = [
          <Tile key="p1" label={t('Onboardings open')} value={numOr(ob?.open)} sub={ob?.late ? `${ob.late} ${t('past live date')}` : ''} tone={ob?.late ? 'bad' : null} />,
          <Tile key="p2" label={t('Units blocked now')} value={numOr(d.blocked?.liveNow)} sub={d.blocked ? `${numOr(d.blocked.nightsBlocked)} ${t('nights in 30 days')}` : ''} />,
          <Tile key="p3" label={t('Guest issues open')} value={numOr(tl?.glitches?.open)} sub={tl?.glitches?.overdue ? `${tl.glitches.overdue} ${t('overdue')}` : ''} tone={tl?.glitches?.overdue ? 'bad' : null} />,
          <Tile key="p4" label={t('Claims open')} value={numOr(tl?.claims?.open)} sub={tl?.claims?.dueSoon ? `${tl.claims.dueSoon} ${t('due soon')}` : ''} tone={tl?.claims?.dueSoon ? 'bad' : null} />,
          <Tile key="p5" label={t('Tasks and projects open')} value={numOr(q?.tasks?.open)} sub={q?.tasks?.overdue ? `${q.tasks.overdue} ${t('overdue')}` : ''} tone={q?.tasks?.overdue ? 'bad' : null} />,
          <Tile key="p6" label={t('Field tasks overdue')} value={numOr(tl?.overdue?.total)} />,
          <Tile key="p7" label={t('Unpaid stays')} value={numOr(q?.unpaid?.count)} sub={q?.unpaid ? `${q.unpaid.inHouse} ${t('in house')}` : ''} />,
          <Tile key="p8" label={t('Statement items flagged')} value={q?.statements ? numOr(q.statements.review + q.statements.action) : '—'} />,
      ].filter(Boolean)
      const shown = pend.filter((x: Any) => { const v = x?.props?.value; return v != null && v !== '' && v !== '—' })
      push('pending', t('Pending items'), !(ob || q || tl) ? loading : !shown.length ? <None>{t('Nothing is pending.')}</None> : (
        <div className="grid grid-cols-4" style={{ gap: 14 }}>{shown}</div>
      ))
    }

    if (sec.kind === 'topics') {
      d.doc.topics.forEach((tp, k) => push('topic:' + tp.id, t(tp.title), (
        <div className="flex" style={{ gap: 40 }}>
          <div className="lh-display text-brand-200 tabular-nums" style={{ fontSize: 150, lineHeight: 0.9, width: 190, flex: 'none' }}>{String(k + 1).padStart(2, '0')}</div>
          <div className="flex-1 min-w-0">
            {tp.note ? <p className="font-semibold text-muted" style={{ fontSize: 16, marginBottom: 10 }}>{t('Notes and decisions')}</p> : null}
            {tp.note ? <p className="text-ink whitespace-pre-wrap" style={{ fontSize: tp.note.length > 500 ? 19 : tp.note.length > 220 ? 23 : 28, lineHeight: 1.42, maxHeight: 430, overflow: 'hidden' }}>{tp.note}</p> : <p style={{ fontSize: 28, lineHeight: 1.4, color: SLATE, marginTop: 40 }}>{t('Open for discussion')}</p>}
          </div>
        </div>
      )))
    }

    if (sec.kind === 'upcoming') {
      const chunks = pages(d.doc.upcoming, ROWS)
      chunks.forEach((chunk, ci) => push('up' + ci, t('Coming up') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !d.doc.upcoming.length ? <None>{t('Nothing is on the list for a future meeting.')}</None> : (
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
      const chunks = pages(list, ROWS)
      chunks.forEach((chunk, ci) => push('act' + ci, t('Action items') + (chunks.length > 1 ? ` · ${ci + 1}/${chunks.length}` : ''), !list.length ? <None>{t('No action items yet.')}</None> : (
        <ul>{chunk.map(a => {
          const late = !a.doneAt && isYmd(a.due) && a.due < d.today
          return (
            <li key={a.id} className="flex items-start border-t border-line first:border-t-0" style={{ gap: 14, padding: '11px 0' }}>
              <span className={'inline-flex items-center justify-center rounded-md border-2 ' + (a.doneAt ? 'bg-brand-600 border-brand-600 text-white' : 'border-ink/40')} style={{ width: 24, height: 24, marginTop: 3, fontSize: 15, flex: 'none' }}>{a.doneAt ? '✓' : ''}</span>
              <span className={'mr-auto ' + (a.doneAt ? 'text-muted line-through' : 'text-ink')} style={{ fontSize: 21, lineHeight: 1.3 }}>{a.text}</span>
              <span className={'whitespace-nowrap ' + (a.owner ? 'font-semibold text-ink' : 'text-muted')} style={{ fontSize: 17, marginTop: 3 }}>{a.owner || t('no owner')}</span>
              <span className={'whitespace-nowrap text-right ' + (late ? 'font-semibold text-ink' : 'text-muted')} style={{ fontSize: 16, width: 150, marginTop: 4, flex: 'none' }}>{a.doneAt ? `${t('done')} ${day(String(a.doneAt).slice(0, 10))}` : a.due ? `${t(late ? 'was due' : 'due')} ${day(a.due)}` : t('no date')}</span>
            </li>
          )
        })}</ul>
      )))
    }

    if (sec.kind === 'staffing') {
      // STAFFING NEEDS (Jon, 2026-12-21: "we're gonna discuss staffing needs this first meeting"): who works in each
      // market now, by role, then the questions to answer together.
      const st = d.staffing?.byMarket || null
      const cols = MARKET_KEYS.filter(m => st && st[m])
      push('who', t('Who is on the team today'), !st ? (d.staffingErr ? <Empty>{t('Could not load')}: {d.staffingErr}</Empty> : loading) : (
        <div className="grid grid-cols-3" style={{ gap: 16 }}>
          {cols.map(m => {
            const v = st[m]
            return (
              <div key={m} style={{ background: '#fff', border: '1px solid ' + LINE, boxShadow: 'inset 0 3px 0 ' + NAVY, borderRadius: 14, padding: '14px 16px', minHeight: 0, overflow: 'hidden' }}>
                <p style={{ fontFamily: DISPLAY, fontSize: 30, color: NAVY }}>{marketWords(m)}</p>
                <p className="tabular-nums" style={{ fontSize: 18, color: SLATE, marginTop: 4 }}>{v.active} {t('working')} · {numOr(v.plannedHours)} {t('h planned next 7 days')}{v.cleansPerHk != null ? ` · ${v.cleansPerHk} ${t('cleans a housekeeper, 30 days')}` : ''}</p>
                {(v.groups as Any[]).map(g => (
                  <div key={g.key} style={{ marginTop: 14 }}>
                    <p style={{ fontSize: 18, fontWeight: 600, color: SLATE }}>{t(g.label)} · {g.people.length}</p>
                    <p style={{ fontSize: 18, lineHeight: 1.4, color: INK }}>{(g.people as string[]).slice(0, 14).join(', ')}{g.people.length > 14 ? ` +${g.people.length - 14}` : ''}</p>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      ))
      push('ask', t('Staffing needs: what we decide today'), (
        <div className="grid grid-cols-2" style={{ gap: 18 }}>
          {[
            [t('Where are we short?'), t('Market by market: housekeepers, supervisors, maintenance.')],
            [t('Which days?'), t('Weekends, turn-heavy days, holidays coming up.')],
            [t('How do we fill it?'), t('Hire, agency, move shifts, or cross-train.')],
            [t('Who owns it, and by when?'), t('Each need gets an owner and a date in the action items.')],
          ].map(([q, a], k) => (
            <div key={k} style={{ background: '#fff', border: '1px solid ' + LINE, borderRadius: 14, padding: '20px 22px' }}>
              <p className="tabular-nums" style={{ fontFamily: DISPLAY, fontSize: 30, color: 'rgba(10,23,95,0.3)' }}>{String(k + 1).padStart(2, '0')}</p>
              <p style={{ fontSize: 24, fontWeight: 600, color: NAVY, marginTop: 4 }}>{q}</p>
              <p style={{ fontSize: 17, color: SLATE, marginTop: 6 }}>{a}</p>
            </div>
          ))}
        </div>
      ))
    }

    if (sec.kind === 'uniforms') {
      // UNIFORMS: Ernesto's proposal (Slack, Dec 20) and where it stands. The mockup is his concept image.
      push('proposal', t('Uniform proposal'), (
        <div className="flex h-full" style={{ gap: 32, minHeight: 0 }}>
          <div style={{ width: '58%', flex: 'none' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/weekly-uniform-proposal.jpg" alt={t('Uniform concept: housekeeping and supervisors')} style={{ width: '100%', height: 'auto', borderRadius: 14, border: '1px solid ' + LINE }} />
            <p style={{ fontSize: 18, color: SLATE, marginTop: 8 }}>{t('Concept mockup by Ernesto Torres. The final shirts carry the official Stay Hospitality logo.')}</p>
          </div>
          <div className="flex-1 min-w-0">
            <p style={{ fontSize: 18, fontWeight: 600, color: SLATE }}>{t('Housekeeping')}</p>
            <p style={{ fontSize: 18, color: INK, marginTop: 2 }}>{t('Navy tunic with white piping, matching navy trousers.')}</p>
            <p style={{ fontSize: 18, fontWeight: 600, color: SLATE, marginTop: 14 }}>{t('Supervisors')}</p>
            <p style={{ fontSize: 18, color: INK, marginTop: 2 }}>{t('White blouse or dress shirt, navy dress trousers.')}</p>
            <p style={{ fontSize: 18, fontWeight: 600, color: SLATE, marginTop: 14 }}>{t('Why')}</p>
            <ul style={{ marginTop: 4 }}>{[t('A sharper look that sets us apart'), t('The logo on the chest at every property'), t('Buildings ask staff to arrive identified'), t('One look across the team')].map((b, k) => (
              <li key={k} className="flex" style={{ gap: 10, fontSize: 17, lineHeight: 1.35, padding: '4px 0', color: INK }}><span style={{ width: 7, height: 7, borderRadius: 9, background: NAVY, marginTop: 9, flex: 'none' }} />{b}</li>
            ))}</ul>
          </div>
        </div>
      ))
      push('plan', t('Uniforms: the plan'), (
        <div className="grid grid-cols-3" style={{ gap: 16 }}>
          <div style={{ background: '#fff', border: '1px solid ' + LINE, boxShadow: 'inset 0 3px 0 ' + NAVY, borderRadius: 14, padding: '18px 20px' }}>
            <p style={{ fontSize: 18, fontWeight: 600, color: SLATE }}>{t('Today, every shift')}</p>
            <ul style={{ marginTop: 8 }}>{[t('Black or navy shirt'), t('Black pants'), t('Name tag')].map((b, k) => <li key={k} style={{ fontSize: 20, padding: '5px 0', color: INK }}>{b}</li>)}</ul>
          </div>
          <div style={{ background: '#fff', border: '1px solid ' + LINE, boxShadow: 'inset 0 3px 0 ' + NAVY, borderRadius: 14, padding: '18px 20px' }}>
            <p style={{ fontSize: 18, fontWeight: 600, color: SLATE }}>{t('Two ways to go')}</p>
            <p style={{ fontSize: 18, fontWeight: 600, color: NAVY, marginTop: 8 }}>{t('A. Full uniform')}</p>
            <p style={{ fontSize: 18, color: SLATE }}>{t('The proposal as designed. Needs vendor quotes.')}</p>
            <p style={{ fontSize: 18, fontWeight: 600, color: NAVY, marginTop: 12 }}>{t('B. Plain shirts plus our logo')}</p>
            <p style={{ fontSize: 18, color: SLATE }}>{t('One solid color the team buys, with the logo added. Ernesto is testing one shirt to check the look and the cost.')}</p>
          </div>
          <div style={{ background: NAVY, color: '#fff', borderRadius: 14, padding: '18px 20px' }}>
            <p style={{ fontSize: 18, fontWeight: 600, color: SAND2 }}>{t('Next steps')}</p>
            <ul style={{ marginTop: 8 }}>{[t('Ernesto\'s test shirt: look and cost'), t('Vendors and quotes'), t('Pick the direction'), t('Roll out in January')].map((b, k) => <li key={k} className="flex" style={{ gap: 10, fontSize: 18, padding: '5px 0' }}><span className="tabular-nums" style={{ color: SAND2, width: 22 }}>{k + 1}</span>{b}</li>)}</ul>
          </div>
        </div>
      ))
    }

    if (sec.kind === 'lighthouse') {
      // LIGHTHOUSE: where the market teams work, one card a place.
      const places: [string, string, string][] = [
        [t('Ops desk'), '/plan', t('Dashboard, today\'s work, the schedule and inspections, by market.')],
        [t('KPI budget'), '/plan', t('Cleaning hours clocked against the KPI budget of the day\'s cleans, per housekeeper.')],
        [t('Upkeep'), '/upkeep', t('PMs, deep cleans and A/C programs: what is late and what is due.')],
        [t('Team portal'), '/learn', t('Training by role, in each person\'s own portal.')],
        [t('Weekly meeting'), '/weekly', t('This deck. Leads add their own slides, or ask the AI to build them.')],
        [t('Ask AI'), '/weekly', t('Type what you want to show, like a chat. It builds the slides from last week\'s numbers.')],
      ]
      push('places', t('Lighthouse: where we work'), (
        <div className="grid grid-cols-3" style={{ gap: 14 }}>
          {places.map(([name, path, what], k) => (
            <div key={k} style={{ background: '#fff', border: '1px solid ' + LINE, boxShadow: 'inset 0 3px 0 ' + NAVY, borderRadius: 14, padding: '16px 18px' }}>
              <p style={{ fontSize: 22, fontWeight: 600, color: NAVY }}>{name}</p>
              <p className="tabular-nums" style={{ fontSize: 18, color: SLATE, marginTop: 2 }}>lighthouse-stay.vercel.app{path}</p>
              <p style={{ fontSize: 19, lineHeight: 1.4, color: INK, marginTop: 8 }}>{what}</p>
            </div>
          ))}
        </div>
      ))
    }

    // The slides people added to this section, in their order.
    for (const cs of sec.slides) out.push({ key: sec.id + ':c:' + cs.id, title: cs.title || t('Slide'), section: sec, custom: cs, body: <CustomBody cs={cs} /> })
  })
  // Mia 12-21: a slide with nothing on it is left out; one "All clear" slide names them, so nothing silently disappears.
  const clear = out.filter(x => x.empty)
  const kept = out.filter(x => !x.empty)
  // The agenda, now that we know which sections have nothing this week: those stay listed, in slate, "all clear" (Mia 12-21).
  const live = new Set(kept.filter(x => x.section && !x.bare).map(x => x.section!.id))
  const ag = agenda.map((a, k) => ({ ...a, clear: !live.has(secs[k].id) }))
  const half = Math.ceil(Math.min(ag.length, 14) / 2)
  const agSlide = kept.find(x => x.key === 'agenda')
  if (agSlide) agSlide.body = (
    <div className="grid grid-cols-2" style={{ columnGap: 56 }}>
      {[ag.slice(0, half), ag.slice(half, 14)].map((col, c) => (
        <ol key={c}>{col.map((a, k) => (
          <li key={k} className="flex items-baseline" style={{ gap: 18, padding: '11px 0', borderTop: '1px solid ' + LINE }}>
            <span className="tabular-nums" style={{ fontFamily: DISPLAY, fontSize: 30, width: 44, flex: 'none', color: a.clear ? SLATE : NAVY, opacity: a.clear ? 0.55 : 1 }}>{String(c * half + k + 1).padStart(2, '0')}</span>
            <span style={{ fontSize: 22, color: a.clear ? SLATE : INK }}>{a.title}{a.lead && !a.clear ? <span style={{ color: SLATE, fontSize: 18 }}> · {a.lead}</span> : null}{a.clear ? <span style={{ fontSize: 18 }}> · {t('all clear')}</span> : null}</span>
          </li>
        ))}</ol>
      ))}
    </div>
  )
  if (clear.length) kept.push({ key: 'clear', title: t('All clear this week'), body: (
    <ul>{clear.map(x => (
      <li key={x.key} className="flex items-baseline" style={{ gap: 14, padding: '10px 0', borderTop: '1px solid ' + LINE, fontSize: 21 }}>
        <span className="font-semibold" style={{ color: INK, minWidth: 330 }}>{x.section ? t(x.section.title) : ''}</span>
        <span style={{ color: SLATE }}>{x.section && x.title !== t(x.section.title) ? x.title + ': ' : ''}{t('nothing this week')}</span>
      </li>
    ))}</ul>
  ) })
  // The close: the Stay mark, thank you, and the next meeting (a week from this one, the Monday after the KPI week).
  kept.push({ key: 'close', title: t('Thank you'), dark: true, bare: true, body: (
    <div className="relative h-full w-full">
      {hero ? <Photo p={photoOfWeek(d.photos?.all, d.week.from, 2) || hero} cap="none" mute={0.6} style={{ position: 'absolute', inset: 0 }} /> : null}
      <div className="absolute inset-0" style={{ background: hero ? 'rgba(10,23,95,0.88)' : NAVY }} />
      <div className="relative flex flex-col items-center justify-center h-full text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO_WHITE} alt="Stay Hospitality" style={{ width: 260, height: 'auto' }} />
        <h2 style={{ fontFamily: DISPLAY, fontWeight: 400, fontSize: 64, marginTop: 48 }}>{t('Thank you')}</h2>
        <div style={{ height: 3, width: 72, margin: '24px 0', background: SAND2 }} />
        <p style={{ fontSize: 24 }}>{t('Next meeting')}: {t('Monday')} {day(addDays(d.week.to, 9))}</p>
      </div>
    </div>
  ) })
  return kept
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

// ---- The meeting's numbers, as text, for Ask AI ---------------------------------------------------------------------

/** Everything the meeting shows, one fact a line, for app/api/weekly/ask. Built only from what this page already read
 *  for this person, so the AI sees no more than they do. Labels in English; names and figures as the boards gave them. */
export function factsOf(d: DeckModel): string {
  const L: string[] = []
  const add = (s: string) => { if (s) L.push(s) }
  add(`Week reviewed: ${d.week.from} to ${d.week.to} (Sunday to Saturday), compared with ${d.week.prevFrom} to ${d.week.prevTo}.`)
  const scopes = Object.keys(d.kpi)
  for (const m of scopes) {
    const kpi = d.kpi[m], rev = d.rev[m]
    if (!kpi && !rev) continue
    const rows = kpiRows({ kpi, rev, day: m === 'all' ? d.day : null }, null, { showMoney: kpi ? kpi.moneyHidden !== true : true }).filter(r => !r.hidden && r.value != null)
    const name = m === 'all' ? 'Portfolio' : marketWords(m)
    for (const r of rows) add(`${name} · ${r.label}: ${fmtValue(r.fmt, r.value)}${r.prev != null ? ` (week before ${fmtValue(r.fmt, r.prev)})` : ''}`)
    const h = rev?.headline
    if (h) add(`${name} · Reviews: ${h.n} reviews, average ${h.avg ?? 'n/a'}, five-star share ${h.fiveShare ?? 'n/a'}%, low reviews ${h.lowCount ?? 0}, waiting for a reply ${h.awaitingReply ?? 0}`)
    for (const u of ((rev?.atRisk || []) as Any[]).slice(0, 5)) add(`${name} · Unit to watch: ${u.unit}${u.topTheme ? ' (guests mention ' + u.topTheme + ')' : ''}`)
  }
  for (const sc of Object.keys(d.ops)) {
    const o = d.ops[sc], name = sc === 'NorthAll' ? 'Broward and Palm Beach' : sc === 'North' ? 'Palm Beach' : sc
    for (const t of hkTiles(o.dash?.tiles)) add(`${name} · Housekeeping · ${t.label}: ${t.value}${t.sub ? ' (' + t.sub + ')' : ''}`)
    for (const r of ((o.dash?.team || []) as Any[]).filter(r => r.cleans > 0).slice(0, 14)) add(`${name} · Housekeeper ${r.name}: ${r.cleans} departure cleans${r.withinPct != null ? ', ' + r.withinPct + '% within KPI' : ''}${r.clockedH != null ? ', ' + r1(r.clockedH) + ' h clocked' : ''}${r.budgetH != null ? ', KPI budget ' + r1(r.budgetH) + ' h' : ''}`)
    const mt = o.maint?.total
    if (mt) add(`${name} · Billable labor (maintenance): ${r1(mt.billedH)} h billed of ${r1(mt.clockedH)} h clocked${mt.pct != null ? ' = ' + mt.pct + '%' : ''}; ${mt.tasks} tasks closed, ${mt.noCharge} with no charge`)
    for (const r of ((o.maint?.rows || []) as Any[]).slice(0, 8)) add(`${name} · Maintenance ${r.name}: ${r1(r.billedH)} h billed of ${r1(r.clockedH)} h clocked`)
    for (const r of ((o.props?.rows || []) as Any[]).slice(0, 10)) add(`${name} · Onboarding ${r.name}: live date ${r.liveDate || 'not set'}, stage ${r.stage || 'n/a'}${r.next ? ', next: ' + r.next : ''}`)
    if (o.upkeep) for (const l of upkeepLines(o.upkeep)) add(`${name} · ${l.label}: ${l.late} late (${l.late90plus} over 90 days), ${l.soon} due in 14 days, ${l.ok + l.booked} on track`)
  }
  for (const m of Object.keys(d.staffing?.byMarket || {})) {
    const v = d.staffing.byMarket[m]
    add(`${marketWords(m)} · Staffing: ${v.active} working; ${(v.groups as Any[]).map(g => g.people.length + ' ' + g.label.toLowerCase()).join(', ')}; ${v.plannedHours} h planned next 7 days`)
  }
  for (const r of (d.team || []).slice(0, 30)) add(`Completion · ${r.name} (${marketWords(r.market)}): ${r.finished} of ${r.assigned} tasks finished${r.pct != null ? ' = ' + r.pct + '%' : ''}, ${r.open} still open`)
  for (const f of d.flags.slice(0, 10)) add(`Hours flag · ${f.name}: ${f.hours} h, ${f.tasks} tasks closed`)
  if (d.onboarding) add(`Owner onboardings: ${d.onboarding.open} open, ${d.onboarding.late} past their live date`)
  add(`Bills: ${d.bills.openCount} open, ${usd(d.bills.openTotal)}; ${d.bills.overdueCount} past due`)
  for (const a of d.doc.actions.filter(a => !a.doneAt).slice(0, 15)) add(`Action item: ${a.text}${a.owner ? ' · owner ' + a.owner : ''}${a.due ? ' · due ' + a.due : ''}`)
  for (const tp of d.doc.topics) add(`Topic: ${tp.title}${tp.note ? ' · ' + tp.note.replace(/\s+/g, ' ').slice(0, 200) : ''}`)
  return L.join('\n').slice(0, 16000)
}
