'use client'
// THEIR OWN DASHBOARD, ONCE ONBOARDING IS DONE (Jon, 2026-12-17: "once they complete their onboarding, they should
// have their own like mini dashboard with their schedule today and then like stats/historical"). Built on the
// portal board of the market-dashboards canvas ("Tu semana" numbers, Today, Training) and on data the portal
// already loads, so nothing new is fetched:
//
//   WeekCard      this week: the seven days (shift or off) and three numbers for the week so far
//   LastCheck     the latest supervisor inspection of one of their cleans, and what was missed
//   MonthsCard    month by month: departure cleans as bars, this month against last month
//   DueTraining   only when a lesson is waiting (retraining or new), with one button
//
// A score / team ranking slot is left out on purpose: scores stay Jon-only until the incentive plan is approved.
import type { ReactNode } from 'react'
import { ChevronRight, ClipboardCheck, Check, X, GraduationCap, TrendingUp, TrendingDown, Minus } from 'lucide-react'
import type { Profile, Lang } from '@/components/MemberProfile'
import { taskName } from '@/components/MemberPortal'

// v3 (Mia 12-17): Julius only for greetings and page titles; card titles are Montserrat semibold.
const serif: React.CSSProperties = { fontFamily: "'Montserrat', system-ui, sans-serif", fontWeight: 600, letterSpacing: '0' }
const H = ({ children, right }: { children: ReactNode; right?: ReactNode }) => <div className="flex items-baseline justify-between mb-2 mt-5 px-1"><h2 className="text-[17px] font-semibold text-ink">{children}</h2>{right}</div>
const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-2xl bg-white border border-line ${className}`}>{children}</div>
const pct = (n: number | null | undefined) => n == null ? '—' : `${Math.round(n * 100)}%`
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const at = (s: string) => new Date(s.slice(0, 10) + 'T12:00:00Z')
const day = (s: string | null, lang: Lang, o: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) => s ? at(s).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { ...o, timeZone: 'UTC' }) : ''
/** "8:00 AM – 4:00 PM" -> "8a–4p"; anything else is shown as it is. */
const shortShift = (s: string | null) => s ? s.replace(/:00/g, '').replace(/\s*(AM|PM)/gi, m => m.trim()[0].toLowerCase()).replace(/\s*–\s*/g, '–').replace(/\s*-\s*/g, '–') : ''

const T = {
  en: { week: 'This week', so: 'so far', cleans: 'Cleans', onTime: 'Ready by 4\u00a0PM', insp: 'Inspection pass', hours: 'Hours', off: 'Off', last: 'Your last inspection', noInsp: 'No inspection of your cleans yet. Your supervisor sends them to you.', all: '100% — nothing missed', missed: 'Missed', by: 'by', seeAll: 'All reports', months: 'Month by month', cleansBars: 'Departure cleans', vs: (m: string) => `vs ${m}`, open: 'My months', training: 'Training waiting', go: 'Open', watch: 'Watch for', tasksDone: 'Jobs done', todayOpen: 'Open today', didInsp: 'Inspections done', teamPass: 'Their pass avg', didTitle: 'Your latest inspections', noDid: 'No inspections filed yet.', inspDone: 'Inspections done', tasksBars: 'Jobs done' },
  es: { week: 'Esta semana', so: 'hasta hoy', cleans: 'Limpiezas', onTime: 'Listas a las 4\u00a0PM', insp: 'Inspección', hours: 'Horas', off: 'Libre', last: 'Tu última inspección', noInsp: 'Aún no hay inspecciones de tus limpiezas. Tu supervisor te las envía.', all: '100% — nada faltó', missed: 'Faltó', by: 'por', seeAll: 'Todos los reportes', months: 'Mes a mes', cleansBars: 'Limpiezas de salida', vs: (m: string) => `vs ${m}`, open: 'Mis meses', training: 'Por hacer', go: 'Abrir', watch: 'Cuida', tasksDone: 'Trabajos hechos', todayOpen: 'Pendientes hoy', didInsp: 'Inspecciones hechas', teamPass: 'Promedio aprobado', didTitle: 'Tus últimas inspecciones', noDid: 'Aún no hay inspecciones registradas.', inspDone: 'Inspecciones hechas', tasksBars: 'Trabajos hechos' },
}

/** Sunday of the week that holds `today` (YYYY-MM-DD); Stay weeks run Sunday to Saturday. */
function weekStart(today: string): string { const d = at(today); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return ymd(d) }

/** Which dashboard a role gets: housekeepers (clean), handymen (fix), supervisors and field leads (lead). */
export type Kind = 'clean' | 'fix' | 'lead'
export function kindOf(track: string | null | undefined): Kind {
  const t = (track || '').toLowerCase()
  if (t.includes('maint') || t.includes('handy')) return 'fix'
  if (t.includes('supervisor') || t.includes('field') || t.includes('ops')) return 'lead'
  return 'clean'
}

export function WeekCard({ data, lang, kind = 'clean' }: { data: Profile; lang: Lang; kind?: Kind }) {
  const t = T[lang]
  const mon = weekStart(data.today)
  const shifts = new Map<string, { status: string; shift: string | null }>()
  for (const w of data.schedule) for (const d of w.days) shifts.set(d.date, d)
  const days = Array.from({ length: 7 }, (_, i) => { const d = at(mon); d.setUTCDate(d.getUTCDate() + i); return ymd(d) })
  // The week's numbers from the cleans the portal already lists (last 30 days), Monday to today.
  const wk = data.portal.cleans.filter(c => c.date.slice(0, 10) >= mon && c.date.slice(0, 10) <= data.today)
  const arrivals = wk.filter(c => c.arrival)
  const onTime = arrivals.length ? arrivals.filter(c => !c.late).length / arrivals.length : null
  const checked = wk.filter(c => c.inspection && c.inspection.passRate != null)
  const pass = checked.length ? checked.reduce((a, c) => a + (c.inspection!.passRate || 0), 0) / checked.length : null
  // Handymen: jobs closed this week and what is still open today. Supervisors: inspections they filed this week.
  const allTasks = [...data.tasks.recent, ...data.tasks.today]
  const doneWk = new Set(allTasks.filter(x => x.status === 'done' && x.date.slice(0, 10) >= mon && x.date.slice(0, 10) <= data.today).map(x => x.id)).size
  const openToday = data.tasks.today.filter(x => x.status !== 'done').length
  const did = data.portal.reports.theyDid.filter(r => r.at.slice(0, 10) >= mon)
  const didScored = did.filter(r => r.passRate != null)
  const didPass = didScored.length ? didScored.reduce((a, r) => a + (r.passRate || 0), 0) / didScored.length : null
  const stats: [string, string][] = kind === 'fix' ? [[t.tasksDone, String(doneWk)], [t.todayOpen, String(openToday)], [t.hours, data.hours.ok ? `${data.hours.thisWeek}` : '—']]
    : kind === 'lead' ? [[t.didInsp, String(did.length)], [t.teamPass, pct(didPass)], [t.cleans, String(wk.length)]]
    : [[t.cleans, String(wk.length)], [t.onTime, pct(onTime)], [t.insp, pct(pass)]]
  const stat = (label: string, value: string) => (
    <div className="rounded-xl bg-white/10 px-3 py-2"><div className="text-[11.5px] font-semibold leading-tight text-white/70">{label}</div><div className="text-[20px] font-semibold tabular-nums leading-tight mt-0.5">{value}</div></div>
  )
  return (
    <div className="mt-3 rounded-2xl bg-brand-600 text-white px-4 pt-4 pb-3">
      <div className="flex items-baseline justify-between"><span className="text-[18px]" style={serif}>{t.week}</span><span className="text-[11.5px] text-white/60">{t.so}</span></div>
      <div className="grid grid-cols-3 gap-2 mt-3">
        {stats.map(([l, v]) => <div key={l}>{stat(l, v)}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1 mt-3">
        {days.map(d => {
          const s = shifts.get(d), off = !s || s.status === 'OFF' || s.status === 'REQ OFF' || s.status !== 'Working'
          const isToday = d === data.today
          return (
            <div key={d} className={`rounded-lg px-0.5 py-1.5 text-center ${isToday ? 'bg-white text-brand-600' : d < data.today ? 'text-white/50' : 'text-white'}`}>
              <div className="text-[10.5px] font-bold uppercase">{day(d, lang, { weekday: 'narrow' })}</div>
              <div className="text-[13px] font-semibold tabular-nums">{at(d).getUTCDate()}</div>
              <div className={`text-[10px] leading-tight mt-0.5 ${isToday ? 'text-brand-600' : 'text-white/70'}`}>{off ? (s ? t.off : '·') : shortShift(s!.shift)}</div>
            </div>
          )
        })}
      </div>
      <div className="flex items-center justify-between text-[12px] text-white/70 mt-2 px-1">
        <span>{t.hours}: <b className="text-white">{data.hours.ok ? `${data.hours.thisWeek} h` : '—'}</b></span>
        <span>{lang === 'es' ? 'semana pasada' : 'last week'} {data.hours.ok ? `${data.hours.lastWeek} h` : '—'}</span>
      </div>
    </div>
  )
}

export function LastCheck({ data, lang, onAll }: { data: Profile; lang: Lang; onAll: () => void }) {
  const t = T[lang]
  const c = data.portal.cleans.filter(x => x.inspection).sort((a, b) => String(b.inspection!.at || b.date).localeCompare(String(a.inspection!.at || a.date)))[0]
  const top = data.portal.kpis.topMisses.slice(0, 2)
  return (
    <>
      <H right={<button type="button" onClick={onAll} className="text-[12px] font-semibold text-brand-600 inline-flex items-center gap-0.5">{t.seeAll}<ChevronRight size={14} /></button>}>{t.last}</H>
      <Card className="px-4 py-3">
        {!c ? <p className="text-[13px] text-muted">{t.noInsp}</p> : <>
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-full bg-brand-50 text-brand-600 inline-flex items-center justify-center shrink-0"><ClipboardCheck size={17} /></span>
            <span className="flex-1 min-w-0"><span className="block text-[14.5px] font-semibold text-ink truncate">{c.unit || '—'}</span><span className="block text-[12px] text-muted truncate">{day(c.inspection!.at || c.date, lang)}{c.inspection!.inspector ? ` · ${t.by} ${c.inspection!.inspector}` : ''}</span></span>
            <span className={`shrink-0 rounded-full text-[12px] font-bold px-2.5 py-1 ${c.inspection!.misses.length ? 'bg-[#F3EADB] text-brand-600' : 'bg-emerald-50 text-emerald-700'}`}>{c.inspection!.passRate != null ? pct(c.inspection!.passRate) : c.inspection!.score != null ? `${c.inspection!.score}/5` : '✓'}</span>
          </div>
          {c.inspection!.misses.length
            ? <ul className="mt-2.5 space-y-1 text-[13px] text-ink">{c.inspection!.misses.map((m, i) => <li key={i} className="flex items-start gap-1.5"><X size={14} className="text-muted shrink-0 mt-0.5" /><span><b>{t.missed}:</b> {lang === 'es' && m.es ? m.es : m.en}</span></li>)}</ul>
            : <p className="mt-2 text-[13px] text-emerald-700 flex items-center gap-1.5"><Check size={14} />{t.all}</p>}
          {top.length ? <p className="mt-2.5 pt-2.5 border-t border-line/70 text-[12px] text-muted">{t.watch}: {top.map(m => `${lang === 'es' && m.es ? m.es : m.en} ×${m.n}`).join(' · ')}</p> : null}
        </>}
      </Card>
    </>
  )
}

export function MonthsCard({ data, lang, onOpen, kind = 'clean' }: { data: Profile; lang: Lang; onOpen: () => void; kind?: Kind }) {
  const t = T[lang]
  const hist = (data.portal.history || []).slice(0, 6)
  if (!hist.length) return null
  const asc = hist.slice().reverse()
  type M = (typeof hist)[number]
  const val = (c: M) => kind === 'fix' ? c.otherTasks + c.maintenance : kind === 'lead' ? c.inspectionsDone : c.cleans
  const top = Math.max(1, ...asc.map(val))
  const cur = hist[0], prev = hist[1]
  const mName = (m: string, long = false) => new Date(m + '-15T12:00:00Z').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: long ? 'long' : 'short', timeZone: 'UTC' })
  const Delta = ({ a, b, fmt }: { a: number | null; b: number | null | undefined; fmt: (n: number) => string }) => {
    if (a == null || b == null) return <span className="text-[11px] text-muted">—</span>
    const d = a - b, Icon = Math.abs(d) < 1e-9 ? Minus : d > 0 ? TrendingUp : TrendingDown
    return <span className="inline-flex items-center gap-0.5 text-[11px] text-muted"><Icon size={12} />{t.vs(fmt(b))}</span>
  }
  const row = (label: string, v: string, delta: ReactNode) => (
    <div className="flex items-center gap-2 py-1.5"><span className="flex-1 text-[13px] text-ink/80">{label}</span><span className="text-[14px] font-semibold tabular-nums text-ink">{v}</span><span className="w-24 text-right">{delta}</span></div>
  )
  return (
    <>
      <H right={<button type="button" onClick={onOpen} className="text-[12px] font-semibold text-brand-600 inline-flex items-center gap-0.5">{t.open}<ChevronRight size={14} /></button>}>{t.months}</H>
      <Card className="px-4 pt-3 pb-2">
        <div className="text-[11px] text-muted mb-2">{kind === 'fix' ? t.tasksBars : kind === 'lead' ? t.inspDone : t.cleansBars}</div>
        <div className="flex items-end gap-1.5 h-20">
          {asc.map(c => (
            <div key={c.month} className="flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-0.5">
              <span className="text-[10.5px] text-muted tabular-nums">{val(c) || ''}</span>
              <span className={`w-full rounded-t ${c.month === cur.month ? 'bg-brand-600' : 'bg-brand-600/20'}`} style={{ height: Math.max(3, (val(c) / top) * 100) + '%' }} />
            </div>
          ))}
        </div>
        <div className="flex gap-1.5 mt-1">{asc.map(c => <span key={c.month} className={`flex-1 min-w-0 text-center text-[11px] ${c.month === cur.month ? 'text-ink font-bold' : 'text-muted'}`}>{mName(c.month)}</span>)}</div>
        <div className="mt-2 pt-1 border-t border-line/70 divide-y divide-line/50">
          <div className="pt-1.5 text-[13px] font-semibold text-ink capitalize">{mName(cur.month, true)}</div>
          {kind === 'fix' ? row(t.tasksDone, String(val(cur)), <Delta a={val(cur)} b={prev ? val(prev) : null} fmt={n => String(n)} />) : null}
          {kind === 'lead' ? row(t.inspDone, String(cur.inspectionsDone), <Delta a={cur.inspectionsDone} b={prev?.inspectionsDone} fmt={n => String(n)} />) : null}
          {kind !== 'fix' ? row(t.cleans, String(cur.cleans), <Delta a={cur.cleans} b={prev?.cleans} fmt={n => String(n)} />) : null}
          {kind === 'clean' ? row(t.onTime, cur.turns ? pct(cur.onTime) : '—', <Delta a={cur.turns ? cur.onTime : null} b={prev?.turns ? prev.onTime : null} fmt={pct} />) : null}
          {kind === 'clean' ? row(t.insp, cur.scored ? pct(cur.passAvg) : '—', <Delta a={cur.scored ? cur.passAvg : null} b={prev?.scored ? prev.passAvg : null} fmt={pct} />) : null}
          {row(t.hours, cur.hours == null ? '—' : `${Math.round(cur.hours)} h`, <Delta a={cur.hours} b={prev?.hours} fmt={n => `${Math.round(n)} h`} />)}
        </div>
      </Card>
    </>
  )
}

/** Supervisors: the inspections they filed most recently (they grade others; their own cleans are rare). */
export function DidChecks({ data, lang, onAll }: { data: Profile; lang: Lang; onAll: () => void }) {
  const t = T[lang]
  const rows = data.portal.reports.theyDid.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3)
  return (
    <>
      <H right={<button type="button" onClick={onAll} className="text-[12px] font-semibold text-brand-600 inline-flex items-center gap-0.5">{t.seeAll}<ChevronRight size={14} /></button>}>{t.didTitle}</H>
      <Card className="divide-y divide-line/60">
        {!rows.length ? <p className="px-4 py-3 text-[13px] text-muted">{t.noDid}</p> : rows.map(r => (
          <div key={r.id} className="px-4 py-2.5 flex items-center gap-3">
            <ClipboardCheck size={16} className="text-brand-600 shrink-0" />
            <span className="flex-1 min-w-0"><span className="block text-[14px] font-semibold text-ink truncate">{r.unit || '—'}</span><span className="block text-[12px] text-muted truncate">{day(r.at, lang)}{r.cleaner ? ` · ${r.cleaner}` : ''}</span></span>
            <span className="shrink-0 text-[13px] font-semibold tabular-nums text-ink">{r.passRate != null ? pct(r.passRate) : r.score != null ? `${r.score}/5` : '—'}</span>
          </div>
        ))}
      </Card>
    </>
  )
}

/** Only when something is waiting: the first unfinished lesson (retraining first), with a button. */
export function DueTraining({ data, lang, onGo }: { data: Profile; lang: Lang; onGo: () => void }) {
  const t = T[lang]
  // A lesson an open notice already asks for shows on that notice; this card is for the rest.
  const onNotice = new Set(noticesOpen(data.notices).flatMap(n => n.items.map(i => i.id)))
  const open = data.training.filter(r => !onNotice.has(r.id) && (r.assignment && !r.assignment.completedAt || (r.quiz && !r.quiz.passedAt)))
  if (!open.length) return null
  const first = open.slice().sort((a, b) => (b.assignment?.reason === 'retraining' || b.assignment?.reason === 'notice' ? 1 : 0) - (a.assignment?.reason === 'retraining' || a.assignment?.reason === 'notice' ? 1 : 0))[0]
  const title = (lang === 'es' && first.title.es) || first.title.en
  const late = first.assignment?.dueOn && first.assignment.dueOn < data.today
  return (
    <button type="button" onClick={onGo} className="mt-3 w-full text-left rounded-2xl bg-white border border-line border-l-4 border-l-brand-600 px-4 py-3 flex items-center gap-3">
      <GraduationCap size={20} className="text-brand-600 shrink-0" />
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-brand-600"><span className="truncate">{t.training}</span>{open.length > 1 ? <span className="shrink-0 rounded-full bg-brand-50 px-1.5 text-[10.5px] tabular-nums">{open.length}</span> : null}</span>
        <span className="block text-[14.5px] font-semibold text-ink truncate">{title}</span>
        {first.assignment?.dueOn ? <span className={`block text-[12px] ${late ? 'text-brand-600 font-semibold' : 'text-muted'}`}>{lang === 'es' ? (late ? 'Vencida' : 'Para el') : (late ? 'Past due' : 'Due')} {day(first.assignment.dueOn, lang)}</span> : null}
      </span>
      <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-brand-600 text-white px-3.5 py-2 text-[13px] font-bold">{t.go}<ChevronRight size={15} /></span>
    </button>
  )
}

// ---------------------------------------------------------------- notices (the notifications hub, 2026-12-17)
export type Notice = { id: string; title: { en: string; es: string | null }; body: { en: string; es: string | null }; at: string; dueOn: string | null; read: boolean; items: { id: string; title: { en: string; es: string | null }; done: boolean }[] }
const two = (o: { en: string; es: string | null }, lang: Lang) => (lang === 'es' && o.es ? o.es : o.en)
const N = {
  en: { title: 'Notifications', none: 'No notifications yet. Messages from the office show here.', fresh: 'New', todo: 'To do', done: 'Done', due: 'Due', start: 'Start the training', all: 'See all', read: 'Got it' },
  es: { title: 'Notificaciones', none: 'Aún no hay notificaciones. Los mensajes de la oficina aparecen aquí.', fresh: 'Nuevo', todo: 'Por hacer', done: 'Hecho', due: 'Para el', start: 'Empezar la capacitación', all: 'Ver todas', read: 'Entendido' },
}
/** Unread notices, and notices whose lessons are not done yet, waiting for them. */
export const noticesOpen = (ns: Notice[] | undefined) => (ns || []).filter(n => !n.read || n.items.some(i => !i.done))

function NoticeBody({ n, lang, onTraining, onRead }: { n: Notice; lang: Lang; onTraining: () => void; onRead?: () => void }) {
  const t = N[lang]
  const left = n.items.filter(i => !i.done).length
  return (
    <>
      {two(n.body, lang) ? <p className="text-[13.5px] text-ink/85 mt-1.5 whitespace-pre-line leading-relaxed">{two(n.body, lang)}</p> : null}
      {n.items.length ? <ul className="mt-2.5 space-y-1.5">{n.items.map(i => (
        <li key={i.id} className="flex items-center gap-2 text-[13px]">
          <span className={`w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 ${i.done ? 'bg-emerald-600 text-white' : 'border border-ink/25'}`}>{i.done ? <Check size={12} /> : null}</span>
          <span className={i.done ? 'text-muted line-through' : 'text-ink font-medium'}>{two(i.title, lang)}</span>
        </li>
      ))}</ul> : null}
      <div className="flex items-center gap-2 mt-3">
        {left ? <button type="button" onClick={onTraining} className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-brand-600 text-white py-2.5 text-[13.5px] font-bold">{t.start}<ChevronRight size={15} /></button>
          : !n.read && onRead ? <button type="button" onClick={onRead} className="flex-1 rounded-xl border border-line bg-white py-2.5 text-[13.5px] font-semibold text-ink">{t.read}</button> : null}
      </div>
    </>
  )
}

/** On Home, first thing: what the office sent that still needs them. */
export function NoticeCards({ notices, lang, onTraining, onRead, onAll }: { notices: Notice[] | undefined; lang: Lang; onTraining: () => void; onRead: (id: string) => void; onAll: () => void }) {
  const open = noticesOpen(notices)
  if (!open.length) return null
  const t = N[lang], n = open[0]
  return (
    <div className="mt-3 rounded-2xl bg-white border border-line border-l-4 border-l-brand-600 px-4 py-3.5">
      <div className="flex items-center gap-2">
        <span className="text-[12px] font-bold text-brand-600">{!n.read ? t.fresh : t.todo}{n.dueOn ? ` · ${t.due} ${day(n.dueOn, lang)}` : ''}</span>
        {open.length > 1 ? <button type="button" onClick={onAll} className="ml-auto text-[12px] font-semibold text-brand-600">{t.all} · {open.length}</button> : null}
      </div>
      <div className="text-[18px] leading-snug mt-1 text-ink" style={serif}>{two(n.title, lang)}</div>
      <NoticeBody n={n} lang={lang} onTraining={onTraining} onRead={() => onRead(n.id)} />
    </div>
  )
}

export function NoticesTab({ notices, lang, onTraining, onRead }: { notices: Notice[] | undefined; lang: Lang; onTraining: () => void; onRead: (id: string) => void }) {
  const t = N[lang], ns = notices || []
  return (
    <>
      <H>{t.title}</H>
      {!ns.length ? <p className="text-[13px] text-muted px-1">{t.none}</p> : (
        <div className="space-y-2">{ns.map(n => (
          <Card key={n.id} className={`px-4 py-3 ${!n.read ? 'border-l-4 border-l-brand-600' : ''}`}>
            <div className="flex items-baseline gap-2"><span className="flex-1 min-w-0 text-[15px] font-semibold text-ink">{two(n.title, lang)}</span><span className="shrink-0 text-[11.5px] text-muted">{day(n.at, lang)}</span></div>
            {n.dueOn && n.items.some(i => !i.done) ? <div className="text-[12px] text-brand-600 font-semibold mt-0.5">{t.due} {day(n.dueOn, lang)}</div> : null}
            <NoticeBody n={n} lang={lang} onTraining={onTraining} onRead={() => onRead(n.id)} />
          </Card>
        ))}</div>
      )}
    </>
  )
}

// ---------------------------------------------------------------- v2 Home (Jon 2026-12-17 approved the mock: "Looks good go,
// but remember, they're likely to use Breezeway for their task. I'm OK with being able to open the Breezeway task from here
// but you don't need the now feature or big.") Home fits one phone screen: greeting line, Today list (each row opens the
// task in Breezeway), one To do card, one This week row. Stats, story and notices live on the Me tab. Mia's v2 review.
const bzUrl = (id: string) => 'https://app.breezeway.io/task/' + encodeURIComponent(id)
const V = {
  en: { today: 'Today', nxt: 'Next', none: 'Nothing assigned today.', noneYet: 'Nothing assigned yet.', shifts: 'Your next shifts', noShifts: 'Your supervisor adds your shifts in Homebase.', cont: 'Continue', setup: (a: string) => `Set up ${a}`, done: 'Done', prog: 'In progress', sch: 'Scheduled', open: 'Open in Breezeway', todo: 'To do', start: 'Start', openN: 'Open', trainings: (n: number) => n === 1 ? '1 training due' : `${n} trainings due`, notices: (n: number) => n === 1 ? '1 new notice' : `${n} new notices`, next: 'Next', due: 'due', week: 'This week', cleans: 'cleans', by4: 'by 4 PM', insp: 'inspection', jobs: 'jobs done', openT: 'open today', hours: 'hours', inspD: 'inspections', team: 'team pass', own: 'own cleans', shift: 'Shift', off: 'Off today', bday: 'birthday', hi: 'Hi' },
  es: { today: 'Hoy', nxt: 'Siguiente', none: 'Nada asignado hoy.', noneYet: 'Aún no tienes nada asignado.', shifts: 'Tus próximos turnos', noShifts: 'Tu supervisor añade tus turnos en Homebase.', cont: 'Continuar', setup: (a: string) => `Configura ${a}`, done: 'Listo', prog: 'En curso', sch: 'Programado', open: 'Abrir en Breezeway', todo: 'Por hacer', start: 'Empezar', openN: 'Abrir', trainings: (n: number) => n === 1 ? '1 capacitación pendiente' : `${n} capacitaciones pendientes`, notices: (n: number) => n === 1 ? '1 aviso nuevo' : `${n} avisos nuevos`, next: 'Sigue', due: 'para el', week: 'Esta semana', cleans: 'limpiezas', by4: 'a las 4 PM', insp: 'inspección', jobs: 'trabajos', openT: 'pendientes hoy', hours: 'horas', inspD: 'inspecciones', team: 'aprobado', own: 'limpiezas', shift: 'Turno', off: 'Libre hoy', bday: 'cumpleaños', hi: 'Hola' },
}

/** "Thu, Dec 17 · 9 AM–5 PM · 🎂 Dec 22": the greeting's second line, as parts (each kept unbroken).
 *  The birthday shows only in its own week (Mia, v2 review). */
export function greetLine(data: Profile, lang: Lang): string[] {
  const v = V[lang]
  const parts = [at(data.today).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })]
  const today = data.schedule.flatMap(w => w.days).find(d => d.date === data.today)
  if (today) parts.push(today.status === 'Working' && today.shift ? today.shift.replace(/:00/g, '').replace(/\s*[–-]\s*/g, '–') : v.off)
  const b = data.portal.details.birthday
  if (b && /^\d\d-\d\d$/.test(b)) {
    const sun = weekStart(data.today), sat = ymd(new Date(at(sun).getTime() + 6 * 86400000))
    const hit = [data.today.slice(0, 4), String(Number(data.today.slice(0, 4)) + 1)].map(y => `${y}-${b}`).find(d => d >= sun && d <= sat)
    if (hit) parts.push(`🎂 ${day(hit, lang)}`)
  }
  return parts
}

/** Today's tasks, big rows; each opens the task in Breezeway (that's where the work happens). The first unfinished one is tinted. */
export function TodayList({ data, lang, fresh }: { data: Profile; lang: Lang; fresh?: boolean }) {
  const v = V[lang]
  const rows = data.tasks.today
  const nextId = rows.find(r => r.status !== 'done')?.id
  return (
    <>
      <div className="flex items-baseline justify-between mt-4 mb-2 px-0.5"><h2 className="text-[17px] font-semibold text-ink">{v.today}</h2>{rows.length ? <span className="text-[14px] font-semibold text-brand-600">{rows.length}</span> : null}</div>
      <Card className="overflow-hidden divide-y divide-line/60">
        {!rows.length ? <p className="px-4 py-3 text-[15px] text-muted">{fresh ? v.noneYet : v.none}</p> : rows.map(r => (
          <a key={r.id} href={bzUrl(r.id)} target="_blank" rel="noopener noreferrer" aria-label={`${r.unit} · ${v.open}`} className={`flex items-center gap-3 px-4 py-3 ${r.id === nextId ? 'bg-[#F3EADB]' : ''} ${r.status === 'done' ? 'opacity-55' : ''}`}>
            <span className="flex-1 min-w-0"><span className="block text-[16px] font-semibold text-ink truncate">{r.unit || '—'}</span><span className="block text-[14px] text-ink/70 line-clamp-2">{taskName(r.name, lang)}{r.cleaner ? ` · ${r.cleaner}` : ''}</span></span>
            <span className={`shrink-0 rounded-full px-3 py-1 text-[14px] font-semibold ${r.status === 'done' ? 'text-emerald-700' : r.status === 'in progress' || r.id === nextId ? 'bg-brand-600 text-white' : 'border-[1.5px] border-[#6D7480] text-ink/80'}`}>{r.status === 'done' ? `✓ ${v.done}` : r.status === 'in progress' ? v.prog : r.id === nextId ? v.nxt : v.sch}</span>
            <ChevronRight size={16} className="text-muted/60 shrink-0" />
          </a>
        ))}
      </Card>
    </>
  )
}

/** One To do card: lessons due (from notices or training) first, else unread notices. Nothing waiting = no card. */
export function TodoCard({ data, lang, onTraining, onNotices }: { data: Profile; lang: Lang; onTraining: () => void; onNotices: () => void }) {
  const v = V[lang]
  const due = data.training.filter(r => r.assignment && !r.assignment.completedAt || (r.quiz && !r.quiz.passedAt))
  const unread = (data.notices || []).filter(n => !n.read)
  if (!due.length && !unread.length) return null
  const lesson = due.slice().sort((a, b) => String(a.assignment?.dueOn || '9').localeCompare(String(b.assignment?.dueOn || '9')))[0]
  const training = due.length > 0
  const n = training ? due.length : unread.length
  const title = training ? v.trainings(n) : v.notices(n)
  const sub = training ? `${v.next}: ${(lang === 'es' && lesson.title.es) || lesson.title.en}${lesson.assignment?.dueOn ? ` · ${v.due} ${day(lesson.assignment.dueOn, lang)}` : ''}` : two(unread[0].title, lang)
  return (
    <>
      <h2 className="text-[17px] font-semibold text-ink mt-4 mb-2 px-0.5">{v.todo}</h2>
      <Card className="flex items-center gap-3 px-4 py-3">
        <span className="flex-1 min-w-0"><span className="block text-[16px] font-semibold text-ink">{title}</span><span className="block text-[14px] text-ink/70 line-clamp-2">{sub}</span></span>
        <button type="button" onClick={training ? onTraining : onNotices} className="shrink-0 rounded-full bg-brand-600 text-white px-4 py-2 text-[14px] font-bold">{training ? v.start : v.openN}</button>
      </Card>
    </>
  )
}

/** This week in one white row of three numbers, by role. */
export function WeekRow({ data, lang, kind }: { data: Profile; lang: Lang; kind: Kind }) {
  const v = V[lang]
  const mon = weekStart(data.today)
  const wk = data.portal.cleans.filter(c => c.date.slice(0, 10) >= mon && c.date.slice(0, 10) <= data.today)
  const arr = wk.filter(c => c.arrival), chk = wk.filter(c => c.inspection && c.inspection.passRate != null)
  const onTime = arr.length ? arr.filter(c => !c.late).length / arr.length : null
  const pass = chk.length ? chk.reduce((a, c) => a + (c.inspection!.passRate || 0), 0) / chk.length : null
  const all = [...data.tasks.recent, ...data.tasks.today]
  const doneWk = new Set(all.filter(x => x.status === 'done' && x.date.slice(0, 10) >= mon && x.date.slice(0, 10) <= data.today).map(x => x.id)).size
  const did = data.portal.reports.theyDid.filter(r => r.at.slice(0, 10) >= mon), ds = did.filter(r => r.passRate != null)
  const didPass = ds.length ? ds.reduce((a, r) => a + (r.passRate || 0), 0) / ds.length : null
  const cells: [string, string][] = kind === 'fix' ? [[String(doneWk), v.jobs], [String(data.tasks.today.filter(x => x.status !== 'done').length), v.openT], [data.hours.ok ? `${data.hours.thisWeek}` : '—', v.hours]]
    : kind === 'lead' ? [[String(did.length), v.inspD], [pct(didPass), v.team], [String(wk.length), v.own]]
    : [[String(wk.length), v.cleans], [pct(onTime), v.by4], [pct(pass), v.insp]]
  return (
    <>
      <h2 className="text-[17px] font-semibold text-ink mt-4 mb-2 px-0.5">{v.week}</h2>
      <Card className="grid grid-cols-3 divide-x divide-line/60">
        {cells.map(([n, l]) => <div key={l} className="px-4 py-3"><div className="text-[20px] font-bold tabular-nums text-ink leading-tight">{n}</div><div className="text-[13px] text-ink/70">{l}</div></div>)}
      </Card>
    </>
  )
}

/** Me tab: their story in one white row (the big navy story card stays on the manager's view). */
export function StoryRow({ data, lang }: { data: Profile; lang: Lang }) {
  const st = data.portal.story
  if (!st) return null
  const es = lang === 'es'
  const cleaner = st.cleansAll >= 10
  const all = cleaner ? st.cleansAll : st.tasksAll
  const year = cleaner ? st.cleansYear : st.tasksYear
  const months = st.since ? Math.max(0, Math.round((at(data.today).getTime() - at(st.since).getTime()) / (30.44 * 86400000))) : null
  const cells: [string, string][] = [[all.toLocaleString(), cleaner ? (es ? 'limpiezas en total' : 'cleans all time') : (es ? 'tareas en total' : 'tasks all time')]]
  if (year !== all) cells.push([year.toLocaleString(), es ? `en ${st.year}` : `in ${st.year}`])
  if (months != null) cells.push([months >= 12 ? `${Math.floor(months / 12)} ${es ? 'año' : 'yr'}${months >= 24 ? (es ? 's' : 's') : ''}` : `${months} ${es ? 'mes' : 'mo'}`, es ? 'con Stay' : 'with Stay'])
  return (
    <>
      <h2 className="text-[17px] font-semibold text-ink mt-4 mb-2 px-0.5">{es ? 'Tu historia' : 'Your story'}</h2>
      <Card className={`grid ${cells.length === 3 ? 'grid-cols-3' : cells.length === 2 ? 'grid-cols-2' : 'grid-cols-1'} divide-x divide-line/60`}>
        {cells.map(([n, l]) => <div key={l} className="px-4 py-3"><div className="text-[20px] font-bold tabular-nums text-ink leading-tight">{n}</div><div className="text-[13px] text-ink/70">{l}</div></div>)}
      </Card>
    </>
  )
}

/** Before onboarding is done: the one next step as the To do card (same look as the v2 Home). */
export function SetupTodo({ title, sub, lang, onGo }: { title: string; sub?: string; lang: Lang; onGo: () => void }) {
  const v = V[lang]
  return (
    <>
      <h2 className="text-[17px] font-semibold text-ink mt-4 mb-2 px-0.5">{v.todo}</h2>
      <Card className="flex items-center gap-3 px-4 py-3">
        <span className="flex-1 min-w-0"><span className="block text-[16px] font-semibold text-ink">{title}</span>{sub ? <span className="block text-[14px] text-ink/70 line-clamp-2">{sub}</span> : null}</span>
        <button type="button" onClick={onGo} className="shrink-0 rounded-full bg-brand-600 text-white px-4 py-2 text-[14px] font-bold">{v.cont}</button>
      </Card>
    </>
  )
}
export const setupLabel = (app: string, lang: Lang) => V[lang].setup(app)

/** New hire: the next three shifts as plain rows (no numbers to show yet). */
export function NextShifts({ data, lang }: { data: Profile; lang: Lang }) {
  const v = V[lang]
  const rows = data.schedule.flatMap(w => w.days).filter(d => d.date >= data.today && d.status === 'Working').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3)
  return (
    <>
      <h2 className="text-[17px] font-semibold text-ink mt-4 mb-2 px-0.5">{v.shifts}</h2>
      <Card className="divide-y divide-line/60">
        {!rows.length ? <p className="px-4 py-3 text-[15px] text-muted">{v.noShifts}</p> : rows.map(d => (
          <div key={d.date} className="flex items-center justify-between gap-3 px-4 py-3 text-[15px]">
            <span className="text-ink">{d.date === data.today ? `${v.today} · ` : ''}{day(d.date, lang, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
            <span className="font-semibold text-ink tabular-nums">{d.shift ? d.shift.replace(/:00/g, '').replace(/\s*[–-]\s*/g, '–') : ''}</span>
          </div>
        ))}
      </Card>
    </>
  )
}
