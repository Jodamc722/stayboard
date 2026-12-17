'use client'
// TEAM PORTAL v3: THE PERSON'S OWN APP (Jon, 2026-12-17, on v2: "It looks terrible ... the homepage should be
// their dashboard, like stats ... the Today tab ... should just be in the schedule, show today and then the work
// below. The learning should be their training section and me should be their settings and stats ... give me the
// ability to hide a photo, and when they sign up for the first time ... go through who they are, adding a
// profile photo"). Built from the mock Jon approved (team-portals/v3/portal-v3-mock.png) and Mia's v3 rules:
// sand page, white cards with a soft shadow and no borders, navy + slate only (no green, no gold), big numbers
// 32/700 tabular, Julius only for the greeting and page titles, four tabs with a navy bar on the active one.
//
//   Home      navy band: photo, "Hi, Ana", today's shift, a ring of today's jobs (opens Schedule); then this
//             week against goals, the last inspection, a milestone and what is due
//   Schedule  a day strip for the week; the picked day's shift, then its work (each job opens in Breezeway);
//             coming up; hours
//   Learn     the course (CourseView) under a progress ring, notices that still need them first
//   Me        photo + name, a few numbers, settings (language, show my photo), and the rest one tap away
//   Setup     first sign-in only: language, is this you, photo, apps, save to phone, done
import { useState, type ReactNode } from 'react'
import { Home, CalendarDays, GraduationCap, UserRound, ChevronRight, ChevronLeft, ExternalLink, Bell, ClipboardCheck, FileText, BarChart3, Eye, Globe, Check, Smartphone, Loader2, Play } from 'lucide-react'
import type { Profile, Lang, Act } from '@/components/MemberProfile'
import { APPS, Inspections } from '@/components/MemberProfile'
import { CourseView } from '@/components/CourseView'
import { DocsTab, ReportsTab, taskName } from '@/components/MemberPortal'
import { ScoreHistory } from '@/components/TeamScorecards'
import { AboutForm, Avatar, PhotoButton, BirthdayPicker } from '@/components/MemberAbout'
import { NoticesTab, noticesOpen, kindOf, type Kind } from '@/components/MemberDashboard'

const julius: React.CSSProperties = { fontFamily: "var(--font-display, 'Julius Sans One'), 'Montserrat', sans-serif", fontWeight: 400, letterSpacing: '0.04em' }
const tab: React.CSSProperties = { fontVariantNumeric: 'tabular-nums lining-nums' }
const at = (s: string) => new Date(s.slice(0, 10) + 'T12:00:00Z')
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (s: string, n: number) => { const d = at(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d) }
const sunOf = (s: string) => addDays(s, -at(s).getUTCDay())
const loc = (l: Lang) => (l === 'es' ? 'es-US' : 'en-US')
const fmt = (s: string, l: Lang, o: Intl.DateTimeFormatOptions) => at(s).toLocaleDateString(loc(l), { ...o, timeZone: 'UTC' })
const pct = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n * 100)}%`)
const shiftText = (s: string | null | undefined) => (s ? s.replace(/:00/g, '').replace(/\s*[–-]\s*/g, '–') : '')
const bzUrl = (id: string) => 'https://app.breezeway.io/task/' + encodeURIComponent(id)
const firstName = (d: Profile) => d.portal?.about?.answers?.nickname || d.person.name.split(' ')[0]
const shadow = 'shadow-[0_1px_3px_rgba(10,23,95,0.08),0_4px_14px_rgba(10,23,95,0.05)]'
// GOALS ON HOME: samples until Jon sets them (said so on the mock); one place to change them.
export const GOALS = { onTime: 0.95, pass: 0.9, teamPass: 0.9 }
const MILESTONES = [25, 50, 100, 250, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000]

const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-[18px] bg-white ${shadow} ${className}`}>{children}</div>
const H2 = ({ children, right }: { children: ReactNode; right?: ReactNode }) => <div className="flex items-baseline justify-between mt-6 mb-2.5 px-0.5"><h2 className="text-[18px] font-semibold text-ink">{children}</h2>{right}</div>

const L = {
  en: {
    home: 'Home', schedule: 'Schedule', learn: 'Learn', me: 'Me', hi: 'Hi', off: 'Off today', openSched: 'Open schedule', jobsDone: (a: number, b: number) => `${a} of ${b} ${b === 1 ? 'job' : 'jobs'} done`,
    allDone: 'All done for today', next: 'Next', noJobs: 'No jobs assigned today', week: 'This week', cleans: 'cleans', jobs: 'jobs done', onTime: 'ready by 4 PM', pass: 'inspection pass', insp: 'inspections', team: 'team pass', own: 'own cleans', open: 'open today', hours: 'hours', doneToday: (n: number) => `${n} done today`,
    goal: (g: string) => `Goal ${g}`, lastWk: (n: number) => `Last week: ${n}`, lastInsp: 'Last inspection', noInsp: 'No inspection yet', milestone: 'Your milestone', depCleans: 'departure cleans', tasks: 'jobs', toGo: (n: number, m: number) => `${n.toLocaleString()} to ${m.toLocaleString()}`,
    due: (n: number) => (n === 1 ? '1 thing due this week' : `${n} things due this week`), newNotice: (n: number) => (n === 1 ? '1 new notice' : `${n} new notices`), start: 'Start', openB: 'Open', dueOn: 'due', bday: 'Happy birthday week! 🎂',
    weekOf: (d: string) => `Week of ${d} · from Homebase`, today: 'Today', work: 'Your work', workToday: 'Your work today', nothing: 'Nothing assigned', offDay: 'Off', noShift: 'No shift in Homebase', comingUp: 'Coming up', done: 'Done', inProg: 'In progress', sched: 'Scheduled', clocked: (t: string) => `clocked in ${t}`, jobsN: (n: number) => (n === 1 ? '1 job' : `${n} jobs`), hoursTitle: 'Hours', thisWeek: 'This week', lastWeek: 'Last week', noneYet: 'Nothing assigned yet', soFar: 'so far',
    learnSub: (left: number) => (left ? `${left} left to finish` : 'Course complete'), numbers: 'Your numbers', monthly: 'Month by month', inMonth: (m: string) => `${m}`, allTime: 'all time', settings: 'Settings', language: 'Language', showPhoto: 'Show my photo', showSub: 'Team and supervisors see it', blocked: 'Hidden by your manager', notices: 'Notifications', noticesSub: (n: number) => (n ? `${n} to check` : 'All caught up'), about: 'About me', aboutSub: 'Photo, nickname, birthday', reports: 'My inspections', reportsSub: 'Inspections of your cleans', docs: 'Documents', docsSub: (n: number) => (n ? `${n} ${n === 1 ? 'file' : 'files'}` : 'Upload your documents'), apps: 'Your apps', appsSub: 'Tap each one once it works on your phone.', appsOf: (a: number, b: number) => `${a} of ${b} set up`, months: (n: number) => (n >= 12 ? `with Stay ${Math.floor(n / 12)} yr${n >= 24 ? 's' : ''}` : `with Stay ${n} mo`), back: 'Me',
  },
  es: {
    home: 'Inicio', schedule: 'Horario', learn: 'Aprender', me: 'Yo', hi: 'Hola', off: 'Libre hoy', openSched: 'Ver horario', jobsDone: (a: number, b: number) => `${a} de ${b} ${b === 1 ? 'trabajo' : 'trabajos'} listos`,
    allDone: 'Todo listo por hoy', next: 'Sigue', noJobs: 'Hoy no tienes trabajos', week: 'Esta semana', cleans: 'limpiezas', jobs: 'trabajos', onTime: 'listas a las 4 PM', pass: 'inspección', insp: 'inspecciones', team: 'aprobado equipo', own: 'limpiezas propias', open: 'pendientes hoy', hours: 'horas', doneToday: (n: number) => `${n} listos hoy`,
    goal: (g: string) => `Meta ${g}`, lastWk: (n: number) => `Semana pasada: ${n}`, lastInsp: 'Última inspección', noInsp: 'Aún sin inspección', milestone: 'Tu meta', depCleans: 'limpiezas de salida', tasks: 'trabajos', toGo: (n: number, m: number) => `faltan ${n.toLocaleString()} para ${m.toLocaleString()}`,
    due: (n: number) => (n === 1 ? '1 pendiente esta semana' : `${n} pendientes esta semana`), newNotice: (n: number) => (n === 1 ? '1 aviso nuevo' : `${n} avisos nuevos`), start: 'Empezar', openB: 'Abrir', dueOn: 'para el', bday: '¡Feliz semana de cumpleaños! 🎂',
    weekOf: (d: string) => `Semana del ${d} · de Homebase`, today: 'Hoy', work: 'Tu trabajo', workToday: 'Tu trabajo de hoy', nothing: 'Nada asignado', offDay: 'Libre', noShift: 'Sin turno en Homebase', comingUp: 'Próximos días', done: 'Listo', inProg: 'En curso', sched: 'Programado', clocked: (t: string) => `entrada ${t}`, jobsN: (n: number) => (n === 1 ? '1 trabajo' : `${n} trabajos`), hoursTitle: 'Horas', thisWeek: 'Esta semana', lastWeek: 'Semana pasada', noneYet: 'Aún nada asignado', soFar: 'hasta ahora',
    learnSub: (left: number) => (left ? `Te faltan ${left}` : 'Curso completo'), numbers: 'Tus números', monthly: 'Mes a mes', inMonth: (m: string) => `${m}`, allTime: 'en total', settings: 'Ajustes', language: 'Idioma', showPhoto: 'Mostrar mi foto', showSub: 'La ven el equipo y supervisores', blocked: 'Ocultada por tu supervisor', notices: 'Avisos', noticesSub: (n: number) => (n ? `${n} por revisar` : 'Todo al día'), about: 'Sobre mí', aboutSub: 'Foto, apodo, cumpleaños', reports: 'Mis inspecciones', reportsSub: 'Las inspecciones de tus limpiezas', docs: 'Documentos', docsSub: (n: number) => (n ? `${n} ${n === 1 ? 'archivo' : 'archivos'}` : 'Sube tus documentos'), apps: 'Tus apps', appsSub: 'Toca cada una cuando funcione en tu teléfono.', appsOf: (a: number, b: number) => `${a} de ${b} listas`, months: (n: number) => (n >= 12 ? `con Stay ${Math.floor(n / 12)} año${n >= 24 ? 's' : ''}` : `con Stay ${n} mes${n === 1 ? '' : 'es'}`), back: 'Yo',
  },
}

type TabKey = 'home' | 'schedule' | 'learn' | 'me'
type Sub = null | 'notices' | 'about' | 'reports' | 'docs' | 'months' | 'apps'

/** WHAT IS DUE (Mia 12-17: one definition for the Learn badge, the Home line and Learn's "Due this week"):
 *  a lesson not finished whose due date is within 7 days or past, or that was pushed to them again (retraining or
 *  a notice); and every notice still open (unread, or its lessons not done). A lesson a notice already lists counts
 *  once, under the notice. Course lessons with no date are not "due"; a new hire's day one shows 0. */
export function dueSoon(d: Profile) {
  const notices = noticesOpen(d.notices)
  const onNotice = new Set(notices.flatMap(n => n.items.map(i => i.id)))
  const soon = addDays(d.today, 7)
  const fin = (r: Profile['training'][number]) => !!r.assignment?.completedAt && (!r.quiz || !!r.quiz.passedAt)
  const pushed = (r: Profile['training'][number]) => r.assignment?.reason === 'retraining' || r.assignment?.reason === 'notice'
  // In their first week the course is on "Your first week" (Mia: "6 trainings due" on day one is alarming).
  const fresh = isFresh(d)
  const training = d.training.filter(r => r.assignment && !fin(r) && !onNotice.has(r.id)
    && (pushed(r) || (!fresh && !!r.assignment.dueOn && r.assignment.dueOn <= soon)))
    .sort((a, b) => String(a.assignment?.dueOn || '9').localeCompare(String(b.assignment?.dueOn || '9')))
  return { training, notices, count: training.length + notices.length }
}

export function PortalApp({ data, lang, onLang, act, onChanged, preview = false }: { data: Profile; lang: Lang; onLang: (l: Lang) => void; act: Act; onChanged: () => void; preview?: boolean }) {
  const [t, setT] = useState<TabKey>('home')
  const [sub, setSub] = useState<Sub>(null)
  const [setupClosed, setSetupClosed] = useState(false)
  const kind = kindOf(data.onboarding.track)
  const v = L[lang]
  const go = (k: TabKey) => { setT(k); setSub(null); try { window.scrollTo({ top: 0 }) } catch { /* no window */ } }
  const open = (s: Sub) => { setT('me'); setSub(s); try { window.scrollTo({ top: 0 }) } catch { /* no window */ } }
  const readNotice = (id: string) => { act({ action: 'notice.read', id }).then(onChanged).catch(() => { /* shown again next load */ }) }
  const badge = dueSoon(data).count

  // FIRST SIGN-IN: only for someone not onboarded yet who has not been through it (or skipped it). Never in a
  // manager's preview (nothing saves there).
  const needSetup = !preview && !setupClosed && !data.portal.about?.setupAt && !data.onboarding.onboardedAt
  if (needSetup) return <Setup data={data} lang={lang} onLang={onLang} act={act} onChanged={onChanged} onDone={() => setSetupClosed(true)} />

  const bar: { k: TabKey; icon: ReactNode; label: string }[] = [
    { k: 'home', icon: <Home size={22} />, label: v.home },
    { k: 'schedule', icon: <CalendarDays size={22} />, label: v.schedule },
    { k: 'learn', icon: <GraduationCap size={22} />, label: v.learn },
    { k: 'me', icon: <UserRound size={22} />, label: v.me },
  ]
  return (
    <div className="min-h-[100dvh] bg-[#FBF7F4] text-ink pb-24" style={{ fontFamily: "'Montserrat',system-ui,sans-serif" }}>
      {preview ? <div className="sticky top-0 z-30 bg-ink text-white text-center text-[12.5px] font-semibold px-3 py-2">Preview of {data.person.name}'s portal. This is what they see. Nothing you tap here is saved.</div> : null}
      <div className="max-w-md mx-auto">
        {t === 'home' ? <HomeTab data={data} lang={lang} onLang={onLang} kind={kind} go={go} open={open} /> : null}
        {t === 'schedule' ? <ScheduleTab data={data} lang={lang} onLang={onLang} /> : null}
        {t === 'learn' ? <LearnTab data={data} lang={lang} onLang={onLang} act={act} onChanged={onChanged} readNotice={readNotice} onNotices={() => open('notices')} /> : null}
        {t === 'me' && !sub ? <MeTab data={data} lang={lang} onLang={onLang} kind={kind} act={act} onChanged={onChanged} open={open} /> : null}
        {t === 'me' && sub ? (
          <>
            <TopBar lang={lang} onLang={onLang}><button type="button" onClick={() => setSub(null)} className="mt-3 inline-flex items-center gap-1 text-[14px] font-semibold text-white/85"><ChevronLeft size={18} />{v.back}</button></TopBar>
            <div className="px-4 pt-1">
              {sub === 'notices' ? <NoticesTab notices={data.notices} lang={lang} onTraining={() => go('learn')} onRead={readNotice} /> : null}
              {sub === 'about' ? <AboutForm data={data} lang={lang} mode="self" act={act} onChanged={onChanged} /> : null}
              {sub === 'reports' ? <><ReportsTab data={data} lang={lang} mode="self" />{data.inspections.reports.length || data.inspections.rows.length ? <Inspections data={data} lang={lang} mode="self" /> : null}</> : null}
              {sub === 'docs' ? <DocsTab data={data} lang={lang} mode="self" act={act} onChanged={onChanged} /> : null}
              {sub === 'apps' ? <><h2 className="text-[18px] font-semibold text-ink mt-6 px-0.5">{v.apps}</h2><p className="text-[14px] text-[#5E6470] mt-1 px-0.5">{v.appsSub}</p><AppsList data={data} lang={lang} act={act} onChanged={onChanged} /></> : null}
              {sub === 'months' ? <div className="mt-4"><ScoreHistory history={data.portal.history || []} mode="self" lang={lang} /></div> : null}
            </div>
          </>
        ) : null}
      </div>
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-white shadow-[0_-1px_0_rgba(10,23,95,0.08)]" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <div className="max-w-md mx-auto grid grid-cols-4">
          {bar.map(b => {
            const on = t === b.k
            return (
              <button key={b.k} type="button" onClick={() => go(b.k)} aria-current={on ? 'page' : undefined} className={`relative flex flex-col items-center gap-1 pt-2.5 pb-2 text-[12px] font-semibold ${on ? 'text-brand-600' : 'text-[#5E6470]'}`}>
                {on ? <span className="absolute top-0 left-1/2 -translate-x-1/2 w-12 h-[3px] rounded-b bg-brand-600" /> : null}
                <span className="relative">{b.icon}{b.k === 'learn' && badge ? <span className="absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#B42318] text-white text-[10px] font-bold leading-[17px] text-center ring-2 ring-white">{badge}</span> : null}</span>
                {b.label}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}

function LangToggle({ lang, onLang }: { lang: Lang; onLang: (l: Lang) => void }) {
  return (
    <div className="inline-flex rounded-full bg-white/15 p-0.5 text-[12px] font-bold">
      {(['en', 'es'] as Lang[]).map(l => <button key={l} type="button" onClick={() => onLang(l)} aria-pressed={lang === l} className={`rounded-full px-2.5 py-1 ${lang === l ? 'bg-white text-brand-600' : 'text-white/80'}`}>{l === 'en' ? 'EN' : 'ES'}</button>)}
    </div>
  )
}
/** The navy top of every tab: logo + EN/ES, then whatever the tab puts under it. */
function TopBar({ lang, onLang, children, round = true, hideLang = false }: { lang: Lang; onLang: (l: Lang) => void; children?: ReactNode; round?: boolean; hideLang?: boolean }) {
  return (
    <div className={`bg-brand-600 text-white px-[18px] pt-3.5 pb-5 ${round ? 'rounded-b-[28px]' : ''}`}>
      <div className="flex items-center justify-between h-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/stay-logo-white.svg" alt="Stay Hospitality" className="h-[26px] w-auto" />
        {hideLang ? null : <LangToggle lang={lang} onLang={onLang} />}
      </div>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------- Home
function HomeTab({ data, lang, onLang, kind, go, open }: { data: Profile; lang: Lang; onLang: (l: Lang) => void; kind: Kind; go: (k: TabKey) => void; open: (s: Sub) => void }) {
  const v = L[lang]
  const today = data.schedule.flatMap(w => w.days).find(d => d.date === data.today)
  const shift = today ? (today.status === 'Working' && today.shift ? shiftText(today.shift) : v.off) : ''
  const chip = [fmt(data.today, lang, { weekday: 'short', month: 'short', day: 'numeric' }), shift].filter(Boolean).join(' · ')
  const jobs = data.tasks.today
  const doneN = jobs.filter(j => j.status === 'done').length
  const next = jobs.find(j => j.status !== 'done')
  const ring = jobs.length ? doneN / jobs.length : 0
  const deg = Math.round(ring * 360)
  return (
    <>
      <TopBar lang={lang} onLang={onLang}>
        <div className="flex items-center gap-3 mt-4">
          <span className="rounded-full ring-2 ring-white/85"><Avatar url={data.portal.about?.photoUrl} name={data.person.name} size={52} /></span>
          <div className="min-w-0">
            <h1 className="text-[24px] leading-tight" style={julius}>{v.hi}, {firstName(data)}</h1>
            <span className="inline-block mt-1 rounded-full bg-[#F3EADB] text-brand-600 text-[13px] font-semibold px-2.5 py-1">{chip}</span>
          </div>
        </div>
        <button type="button" onClick={() => go('schedule')} className="mt-4 w-full text-left rounded-[20px] bg-white/[0.08] p-3.5 flex items-center gap-4">
          {jobs.length ? (
            <span className="w-[78px] h-[78px] rounded-full shrink-0 inline-flex items-center justify-center" style={{ background: `conic-gradient(#fff 0 ${deg}deg, rgba(255,255,255,.18) ${deg}deg 360deg)` }}>
              <span className="w-[62px] h-[62px] rounded-full bg-[#16246E] flex flex-col items-center justify-center leading-none"><span className="text-[20px] font-bold" style={tab}>{doneN}/{jobs.length}</span></span>
            </span>
          ) : <span className="w-[60px] h-[60px] rounded-full bg-white/10 shrink-0 inline-flex items-center justify-center"><CalendarDays size={24} /></span>}
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{jobs.length ? (next ? v.jobsDone(doneN, jobs.length) : v.allDone) : v.noJobs}</span>
            {next ? <span className="block text-[14px] text-white/80 mt-0.5 truncate">{v.next}: {next.unit || taskName(next.name, lang)}</span> : null}
            <span className="inline-flex items-center gap-1 mt-2 rounded-full bg-[#F3EADB] text-brand-600 text-[13px] font-bold px-3 py-1.5">{v.openSched}<ChevronRight size={14} /></span>
          </span>
        </button>
      </TopBar>
      <div className="px-4">
        {isFresh(data) ? <FirstWeek data={data} lang={lang} go={go} open={open} /> : <><H2>{v.week}</H2><WeekTiles data={data} lang={lang} kind={kind} /></>}
        <Milestone data={data} lang={lang} kind={kind} />
        {isFresh(data) ? null : <DueCard data={data} lang={lang} go={go} />}
        <BirthdayNote data={data} lang={lang} />
      </div>
    </>
  )
}

/** Every tile: number, label, a bar ONLY when there is a goal (Mia 12-17), one line. */
function Tile({ n, label, bar, mean, wide, quiet }: { n: string; label: string; bar?: number | null; mean?: string; wide?: boolean; quiet?: boolean }) {
  return (
    <Card className={`px-3.5 pt-3.5 pb-3 ${wide ? 'col-span-2' : ''}`}>
      <div className="text-[32px] font-bold text-brand-600 leading-[1.1]" style={tab}>{n}</div>
      <div className="text-[14px] font-medium text-[#5E6470]">{label}</div>
      {bar != null ? <div className="h-1.5 rounded-full bg-[#F3EADB] mt-2.5 overflow-hidden"><div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.max(3, Math.min(100, bar * 100))}%` }} /></div> : null}
      {mean ? <div className={`text-[13px] font-semibold mt-1.5 ${quiet ? 'text-[#5E6470]' : 'text-brand-600'}`} style={tab}>{mean}</div> : null}
    </Card>
  )
}
/** "▲ 7 vs last week" (slate), for tiles with no goal. */
const vsLast = (now: number, last: number, lang: Lang) => {
  const d = Math.round((now - last) * 10) / 10
  if (!d) return lang === 'es' ? 'Igual que la semana pasada' : 'Same as last week'
  return `${d > 0 ? '▲' : '▼'} ${Math.abs(d)} ${lang === 'es' ? 'vs semana pasada' : 'vs last week'}`
}

/** No week of history yet (new hire): show "Your first week" instead of empty KPI tiles. */
function isFresh(d: Profile) {
  const st = d.portal.story
  if (st && (st.cleansAll >= 10 || st.tasksAll >= 10)) return false
  const start = (st?.firstTask || d.portal.details.hiredOn || d.onboarding.startDate || '').slice(0, 10)
  return !start || start > addDays(d.today, -7)
}
const FW = {
  en: { title: 'Your first week', apps: 'Apps set up', course: 'Your course', next: 'Next shift', none: 'Your supervisor adds it in Homebase', start: 'Start', cont: 'Continue', view: 'View', setUp: 'Set up', done: 'Done', of: (a: number, b: number) => `${a} of ${b}` },
  es: { title: 'Tu primera semana', apps: 'Apps listas', course: 'Tu curso', next: 'Próximo turno', none: 'Tu supervisor lo agrega en Homebase', start: 'Empezar', cont: 'Continuar', view: 'Ver', setUp: 'Configurar', done: 'Listo', of: (a: number, b: number) => `${a} de ${b}` },
}
function FirstWeek({ data, lang, go, open }: { data: Profile; lang: Lang; go: (k: TabKey) => void; open: (s: Sub) => void }) {
  const w = FW[lang]
  const keys = appsNeed(data), on = appsOn(data)
  const total = data.stats.trainingTotal, done = data.stats.trainingDone
  const days = data.schedule.flatMap(x => x.days).filter(x => x.status === 'Working' && x.date >= data.today).sort((a, b) => a.date.localeCompare(b.date))
  const nx = days.find(x => x.date > data.today) || days[0]
  const row = (label: string, value: string, sub: string, btn: ReactNode) => (
    <div className="flex items-center gap-3 px-4 py-3.5">
      <span className="flex-1 min-w-0"><span className="block text-[14px] font-medium text-[#5E6470]">{label}</span><span className="block text-[16px] font-semibold text-ink" style={tab}>{value}</span>{sub ? <span className="block text-[13px] text-[#5E6470] truncate">{sub}</span> : null}</span>
      {btn}
    </div>
  )
  const pill = (t: string, k: TabKey, solid = true) => <button type="button" onClick={() => go(k)} className={`shrink-0 rounded-full px-4 py-2 text-[14px] font-bold ${solid ? 'bg-brand-600 text-white' : 'border-[1.5px] border-brand-600 text-brand-600'}`}>{t}</button>
  return (
    <>
      <H2>{w.title}</H2>
      <Card className="overflow-hidden divide-y divide-[#F2ECE2]">
        {row(w.apps, w.of(on, keys.length), '', on < keys.length ? <button type="button" onClick={() => open('apps')} className="shrink-0 rounded-full px-4 py-2 text-[14px] font-bold border-[1.5px] border-brand-600 text-brand-600">{w.setUp}</button> : <span className="shrink-0 text-[13px] font-semibold text-[#5E6470]">✓ {w.done}</span>)}
        {total ? row(w.course, w.of(done, total), data.onboarding.trackLabel || '', done < total ? pill(done ? w.cont : w.start, 'learn') : <span className="shrink-0 text-[13px] font-semibold text-[#5E6470]">✓ {w.done}</span>) : null}
        {row(w.next, nx ? `${fmt(nx.date, lang, { weekday: 'short' }).replace('.', '')} ${at(nx.date).getUTCDate()} · ${shiftText(nx.shift)}` : '—', nx ? (data.person.market || '') : w.none, pill(w.view, 'schedule', false))}
      </Card>
    </>
  )
}

function WeekTiles({ data, lang, kind }: { data: Profile; lang: Lang; kind: Kind }) {
  const v = L[lang]
  const sun = sunOf(data.today), lastSun = addDays(sun, -7)
  const inWk = (d: string, a: string, b: string) => d.slice(0, 10) >= a && d.slice(0, 10) <= b
  const cleansWk = data.portal.cleans.filter(c => inWk(c.date, sun, data.today))
  const cleansLast = data.portal.cleans.filter(c => inWk(c.date, lastSun, addDays(sun, -1))).length
  const arr = cleansWk.filter(c => c.arrival), chk = cleansWk.filter(c => c.inspection && c.inspection.passRate != null)
  const onTime = arr.length ? arr.filter(c => !c.late).length / arr.length : null
  const pass = chk.length ? chk.reduce((a, c) => a + (c.inspection!.passRate || 0), 0) / chk.length : null
  const all = [...data.tasks.recent, ...data.tasks.today]
  const doneIn = (a: string, b: string) => new Set(all.filter(x => x.status === 'done' && inWk(x.date, a, b)).map(x => x.id)).size
  const met = (x: number | null, g: number) => (x == null ? v.goal(pct(g)) : `${v.goal(pct(g))}${x >= g ? ' ✓' : ''}`)
  const last = data.portal.cleans.filter(c => c.inspection).sort((a, b) => String(b.inspection!.at || b.date).localeCompare(String(a.inspection!.at || a.date)))[0]
  const lastDid = data.portal.reports.theyDid.slice().sort((a, b) => b.at.localeCompare(a.at))[0]
  const lastCard = (unit: string | null, score: string, when: string, who?: string | null) => (
    <Card className="px-3.5 py-3.5 flex flex-col justify-center">
      <div className="text-[14px] font-medium text-[#5E6470]">{v.lastInsp}</div>
      <div className="text-[16px] font-semibold text-ink mt-1 truncate">{unit || '—'}</div>
      <div className="text-[13px] text-[#5E6470] mt-0.5 truncate">{[when, who].filter(Boolean).join(' · ')}</div>
      <div className="mt-2"><span className="rounded-xl bg-brand-600 text-white text-[13px] font-bold px-2.5 py-1" style={tab}>{score}</span></div>
    </Card>
  )
  const when = (s: string | null | undefined) => (s ? fmt(s, lang, { month: 'short', day: 'numeric' }) : '')
  if (kind === 'fix') {
    const doneWk = doneIn(sun, data.today), doneLast = doneIn(lastSun, addDays(sun, -1))
    return (
      <div className="grid grid-cols-2 gap-3">
        <Tile n={String(doneWk)} label={v.jobs} mean={vsLast(doneWk, doneLast, lang)} quiet />
        <Tile n={String(data.tasks.today.filter(x => x.status !== 'done').length)} label={v.open} mean={v.doneToday(data.tasks.today.filter(x => x.status === 'done').length)} quiet />
        <Tile n={data.hours.ok ? `${data.hours.thisWeek}` : '—'} label={v.hours} mean={data.hours.ok ? vsLast(data.hours.thisWeek, data.hours.lastWeek, lang) : undefined} quiet wide />
      </div>
    )
  }
  if (kind === 'lead') {
    const did = data.portal.reports.theyDid.filter(r => r.at.slice(0, 10) >= sun), ds = did.filter(r => r.passRate != null)
    const didLast = data.portal.reports.theyDid.filter(r => inWk(r.at, lastSun, addDays(sun, -1))).length
    const teamPass = ds.length ? ds.reduce((a, r) => a + (r.passRate || 0), 0) / ds.length : null
    return (
      <div className="grid grid-cols-2 gap-3">
        <Tile n={String(did.length)} label={v.insp} mean={vsLast(did.length, didLast, lang)} quiet />
        <Tile n={pct(teamPass)} label={v.team} bar={teamPass} mean={met(teamPass, GOALS.teamPass)} />
        <Tile n={String(cleansWk.length)} label={v.own} mean={vsLast(cleansWk.length, cleansLast, lang)} quiet />
        {lastDid ? lastCard(lastDid.unit, lastDid.passRate != null ? pct(lastDid.passRate) : lastDid.score != null ? `${lastDid.score}/5` : '✓', when(lastDid.at), lastDid.cleaner) : <Tile n="—" label={v.lastInsp} />}
      </div>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-3">
      <Tile n={String(cleansWk.length)} label={v.cleans} mean={vsLast(cleansWk.length, cleansLast, lang)} quiet />
      <Tile n={pct(onTime)} label={v.onTime} bar={onTime} mean={met(onTime, GOALS.onTime)} />
      <Tile n={pct(pass)} label={v.pass} bar={pass} mean={met(pass, GOALS.pass)} />
      {last ? lastCard(last.unit, last.inspection!.passRate != null ? pct(last.inspection!.passRate) : last.inspection!.score != null ? `${last.inspection!.score}/5` : '✓', when(last.inspection!.at || last.date)) : <Card className="px-3.5 py-3.5"><div className="text-[14px] font-medium text-[#5E6470]">{v.lastInsp}</div><div className="text-[15px] text-ink mt-1">{v.noInsp}</div></Card>}
    </div>
  )
}

function Milestone({ data, lang, kind }: { data: Profile; lang: Lang; kind: Kind }) {
  const v = L[lang]
  const st = data.portal.story
  if (!st) return null
  const cleaner = kind !== 'fix' && st.cleansAll >= 10
  const n = cleaner ? st.cleansAll : st.tasksAll
  if (!n) return null
  const goal = MILESTONES.find(m => m > n) || Math.ceil((n + 1) / 5000) * 5000
  const prev = [0, ...MILESTONES].filter(m => m <= n).pop() || 0
  return (
    <>
      <H2>{v.milestone}</H2>
      <Card className="px-4 py-3.5">
        <div className="flex items-baseline justify-between gap-2"><span className="text-[16px] font-semibold text-ink" style={tab}>{n.toLocaleString()} {cleaner ? v.depCleans : v.tasks}</span><span className="text-[14px] text-[#5E6470] whitespace-nowrap" style={tab}>{v.toGo(goal - n, goal)}</span></div>
        <div className="h-2 rounded-full bg-[#F3EADB] mt-2.5 overflow-hidden"><div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.max(3, ((n - prev) / (goal - prev)) * 100)}%` }} /></div>
      </Card>
    </>
  )
}

function DueCard({ data, lang, go }: { data: Profile; lang: Lang; go: (k: TabKey) => void }) {
  const v = L[lang]
  const { training: due, notices: unread, count } = dueSoon(data)
  if (!count) return null
  const first = due[0]
  const title = v.due(count)
  const sub = due.length ? `${v.next}: ${(lang === 'es' && first.title.es) || first.title.en}${first.assignment?.dueOn ? ` · ${v.dueOn} ${fmt(first.assignment.dueOn, lang, { weekday: 'short', month: 'short', day: 'numeric' })}` : ''}` : ((lang === 'es' && unread[0].title.es) || unread[0].title.en)
  return (
    <>
      <H2>{title}</H2>
      <Card className="flex items-center gap-3 px-4 py-3.5">
        <span className="w-10 h-10 rounded-xl bg-[#E8EAF4] text-brand-600 inline-flex items-center justify-center shrink-0">{due.length ? <Play size={19} /> : <Bell size={19} />}</span>
        <span className="flex-1 min-w-0 text-[15px] font-semibold text-ink line-clamp-2">{sub}</span>
        <button type="button" onClick={() => go('learn')} className="shrink-0 rounded-full bg-brand-600 text-white px-4 py-2 text-[14px] font-bold">{due.length ? v.start : v.openB}</button>
      </Card>
    </>
  )
}

function BirthdayNote({ data, lang }: { data: Profile; lang: Lang }) {
  const b = data.portal.details.birthday
  if (!b || !/^\d\d-\d\d$/.test(b)) return null
  const sun = sunOf(data.today), sat = addDays(sun, 6)
  const y = data.today.slice(0, 4)
  const hit = [`${y}-${b}`, `${Number(y) + 1}-${b}`].some(d => d >= sun && d <= sat)
  if (!hit) return null
  return <div className="mt-3 rounded-2xl bg-[#F3EADB] text-brand-600 px-4 py-3 text-[14px] font-semibold">{L[lang].bday}</div>
}

// ---------------------------------------------------------------- Schedule
function ScheduleTab({ data, lang, onLang }: { data: Profile; lang: Lang; onLang: (l: Lang) => void }) {
  const v = L[lang]
  const [sel, setSel] = useState(data.today)
  const days = data.schedule.flatMap(w => w.days)
  const dayOf = (d: string) => days.find(x => x.date === d)
  const sun = sunOf(data.today)
  const strip = Array.from({ length: 7 }, (_, i) => addDays(sun, i))
  const all = [...data.tasks.recent, ...data.tasks.today, ...data.tasks.upcoming]
  const jobsOn = (d: string) => (d === data.today ? data.tasks.today : all.filter(x => x.date === d))
  const s = dayOf(sel)
  const jobs = jobsOn(sel)
  const nextId = sel === data.today ? jobs.find(j => j.status !== 'done')?.id : undefined
  const clock = sel === data.today ? data.hours.days.find(h => h.date === sel && h.clockIn) : null
  const clockT = clock?.clockIn ? new Date(clock.clockIn).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
  const coming = days.filter(d => d.date > (sel > data.today ? sel : data.today) && d.status === 'Working').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4)
  return (
    <>
      <TopBar lang={lang} onLang={onLang}>
        <h1 className="text-[24px] mt-3.5" style={julius}>{v.schedule}</h1>
        <p className="text-[13px] text-white/80 mt-0.5">{v.weekOf(fmt(sun, lang, { month: 'short', day: 'numeric' }))}</p>
        <div className="grid grid-cols-7 gap-1.5 mt-3.5">
          {strip.map(d => {
            const x = dayOf(d), work = x?.status === 'Working', on = d === sel
            return (
              <button key={d} type="button" onClick={() => setSel(d)} aria-pressed={on} className={`rounded-[14px] py-1.5 text-center text-[11px] font-semibold ${on ? 'bg-white text-brand-600' : 'bg-white/[0.08] text-white/75'}`}>
                {fmt(d, lang, { weekday: 'short' }).replace('.', '')}
                <span className={`block text-[17px] font-bold mt-0.5 ${on ? 'text-brand-600' : work ? 'text-white' : 'text-white/45'}`} style={tab}>{at(d).getUTCDate()}</span>
                <span className={`block w-[5px] h-[5px] rounded-full mx-auto mt-0.5 ${work ? (on ? 'bg-brand-600' : 'bg-[#C9B79A]') : 'bg-transparent'}`} />
              </button>
            )
          })}
        </div>
      </TopBar>
      <div className="px-4">
        <H2>{sel === data.today ? `${v.today} · ` : ''}{fmt(sel, lang, { weekday: 'short', month: 'short', day: 'numeric' })}</H2>
        <Card className="px-4 py-3.5 flex items-center justify-between gap-3">
          <span className="min-w-0"><span className="block text-[16px] font-bold text-ink">{s ? (s.status === 'Working' && s.shift ? shiftText(s.shift) : v.offDay) : v.noShift}</span>{s?.status === 'Working' ? <span className="block text-[14px] text-[#5E6470]">{[data.person.market, clockT ? v.clocked(clockT) : ''].filter(Boolean).join(' · ')}</span> : null}</span>
          {jobs.length ? <span className="shrink-0 rounded-full bg-[#F3EADB] text-brand-600 text-[13px] font-bold px-3 py-1">{v.jobsN(jobs.length)}</span> : null}
        </Card>
        <H2 right={<a href="https://app.breezeway.io" target="_blank" rel="noopener noreferrer" className="text-[13px] font-semibold text-brand-600 inline-flex items-center gap-1">Breezeway<ExternalLink size={13} /></a>}>{sel === data.today ? v.workToday : v.work}</H2>
        <Card className="overflow-hidden divide-y divide-[#F2ECE2]">
          {!jobs.length ? <p className="px-4 py-3.5 text-[15px] text-[#5E6470]">{sel >= data.today ? v.noneYet : v.nothing}</p> : jobs.map(j => {
            const done = j.status === 'done', isNext = j.id === nextId
            return (
              <a key={j.id} href={bzUrl(j.id)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 px-4 py-3.5">
                <span className="flex-1 min-w-0"><span className={`block text-[16px] font-semibold ${done ? 'text-[#5E6470]' : 'text-ink'}`}>{j.unit || '—'}</span><span className="block text-[14px] text-[#5E6470] line-clamp-2">{taskName(j.name, lang)}{j.cleaner ? ` · ${j.cleaner}` : ''}</span></span>
                <span className={`shrink-0 rounded-full text-[13px] font-semibold px-3 py-1 whitespace-nowrap ${done ? 'text-[#5E6470]' : isNext ? 'bg-brand-600 text-white' : j.status === 'in progress' ? 'border-[1.5px] border-brand-600 text-brand-600' : 'border-[1.5px] border-[#8A90A0] text-[#3B4256]'}`}>{done ? `✓ ${v.done}` : isNext && j.status !== 'in progress' ? `${v.next} ↗` : j.status === 'in progress' ? v.inProg : v.sched}</span>
              </a>
            )
          })}
        </Card>
        {coming.length ? (
          <>
            <H2>{v.comingUp}</H2>
            <Card className="overflow-hidden divide-y divide-[#F2ECE2]">
              {coming.map(d => {
                const js = jobsOn(d.date)
                return (
                  <button key={d.date} type="button" onClick={() => { setSel(d.date); try { window.scrollTo({ top: 0 }) } catch { /* */ } }} className="w-full text-left flex items-center gap-3 px-4 py-3.5">
                    <span className="w-14 text-[13px] font-bold text-[#5E6470]">{fmt(d.date, lang, { weekday: 'short' }).replace('.', '')} {at(d.date).getUTCDate()}</span>
                    <span className="flex-1 min-w-0"><span className="block text-[15px] font-bold text-ink">{shiftText(d.shift)}</span><span className="block text-[13px] text-[#5E6470] truncate">{js.length ? `${v.jobsN(js.length)} ${v.soFar} · ${js.map(j => j.unit).filter(Boolean).slice(0, 2).join(', ')}` : v.noneYet}</span></span>
                    <ChevronRight size={18} className="text-[#A4A9B6] shrink-0" />
                  </button>
                )
              })}
            </Card>
          </>
        ) : null}
        {data.hours.ok ? (
          <>
            <H2>{v.hoursTitle}</H2>
            <div className="grid grid-cols-2 gap-3">
              <Tile n={`${data.hours.thisWeek}`} label={`${v.hours} · ${v.thisWeek.toLowerCase()}`} />
              <Tile n={`${data.hours.lastWeek}`} label={`${v.hours} · ${v.lastWeek.toLowerCase()}`} />
            </div>
          </>
        ) : null}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- Learn
function LearnTab({ data, lang, onLang, act, onChanged, readNotice, onNotices }: { data: Profile; lang: Lang; onLang: (l: Lang) => void; act: Act; onChanged: () => void; readNotice: (id: string) => void; onNotices: () => void }) {
  const v = L[lang]
  const total = data.stats.trainingTotal, done = data.stats.trainingDone
  const share = total ? done / total : 0, deg = Math.round(share * 360)
  return (
    <>
      <TopBar lang={lang} onLang={onLang}>
        <div className="flex items-center gap-4 mt-3.5">
          <span className="w-[74px] h-[74px] rounded-full shrink-0 inline-flex items-center justify-center" style={{ background: `conic-gradient(#fff 0 ${deg}deg, rgba(255,255,255,.2) ${deg}deg 360deg)` }}>
            <span className="w-[58px] h-[58px] rounded-full bg-brand-600 inline-flex items-center justify-center text-[17px] font-bold" style={tab}>{done}/{total}</span>
          </span>
          <div><h1 className="text-[24px]" style={julius}>{v.learn}</h1><p className="text-[13px] text-white/80 mt-0.5">{[data.onboarding.trackLabel, v.learnSub(Math.max(0, total - done))].filter(Boolean).join(' · ')}</p></div>
        </div>
      </TopBar>
      <div className="px-4">
        <CourseView data={data} lang={lang} mode="self" act={act} onChanged={onChanged} look="v3" due={dueSoon(data)} onNotice={() => onNotices()} />
      </div>
    </>
  )
}

// ---------------------------------------------------------------- Me
function MeTab({ data, lang, onLang, kind, act, onChanged, open }: { data: Profile; lang: Lang; onLang: (l: Lang) => void; kind: Kind; act: Act; onChanged: () => void; open: (s: Sub) => void }) {
  const v = L[lang]
  const about = data.portal.about
  const st = data.portal.story
  const months = st?.since ? Math.max(0, Math.round((at(data.today).getTime() - at(st.since).getTime()) / (30.44 * 86400000))) : null
  const cur = (data.portal.history || [])[0]
  const monthName = fmt(data.today, lang, { month: 'short' })
  const unread = noticesOpen(data.notices).length
  const [busy, setBusy] = useState(false)
  const hidden = !!about?.hidden, blocked = !!about?.blocked
  const flip = async () => { if (blocked) return; setBusy(true); try { await act({ action: 'photo.hide', hide: !hidden }); onChanged() } catch { /* stays as is */ } finally { setBusy(false) } }
  const cells: [string, string][] = kind === 'fix'
    ? [[String(cur ? cur.otherTasks + cur.maintenance : 0), `${v.jobs} · ${monthName}`], [data.hours.ok ? `${data.hours.thisWeek}` : '—', `${v.hours} · ${v.thisWeek.toLowerCase()}`], [(st?.tasksAll || 0).toLocaleString(), v.allTime]]
    : kind === 'lead'
      ? [[String(cur?.inspectionsDone ?? 0), `${v.insp} · ${monthName}`], [String(cur?.cleans ?? 0), `${v.cleans} · ${monthName}`], [((st && st.cleansAll >= 10 ? st.cleansAll : st?.tasksAll) || 0).toLocaleString(), v.allTime]]
      : [[String(cur?.cleans ?? 0), `${v.cleans} · ${monthName}`], [cur?.scored ? pct(cur.passAvg) : '—', `${v.pass} · ${monthName}`], [(st?.cleansAll || 0).toLocaleString(), v.allTime]]
  const row = (icon: ReactNode, title: string, sub: string, onClick: () => void) => (
    <button type="button" onClick={onClick} className="w-full text-left flex items-center gap-3 px-4 py-3.5">
      <span className="w-10 h-10 rounded-xl bg-[#E8EAF4] text-brand-600 inline-flex items-center justify-center shrink-0">{icon}</span>
      <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold text-ink">{title}</span><span className="block text-[13px] text-[#5E6470] truncate">{sub}</span></span>
      <ChevronRight size={18} className="text-[#A4A9B6] shrink-0" />
    </button>
  )
  return (
    <>
      <TopBar lang={lang} onLang={onLang} hideLang>
        <div className="flex flex-col items-center text-center mt-2">
          <PhotoButton data={data} lang={lang} act={act} onChanged={onChanged} size={84} />
          <h1 className="text-[20px] font-bold mt-2.5">{data.person.name}</h1>
          <p className="text-[13px] text-white/80">{[data.onboarding.trackLabel, data.person.market, months != null ? v.months(months) : null].filter(Boolean).join(' · ')}</p>
        </div>
      </TopBar>
      <div className="px-4">
        <H2 right={<button type="button" onClick={() => open('months')} className="text-[13px] font-semibold text-brand-600 inline-flex items-center gap-0.5">{v.monthly}<ChevronRight size={14} /></button>}>{v.numbers}</H2>
        <Card className="grid grid-cols-3 py-3">
          {cells.map(([n, l], i) => <div key={l} className={`px-3.5 ${i ? 'border-l border-[#ECE3D4]' : ''}`}><div className="text-[22px] font-bold text-brand-600 leading-tight" style={tab}>{n}</div><div className="text-[12.5px] text-[#5E6470] leading-snug">{l}</div></div>)}
        </Card>
        <H2>{v.settings}</H2>
        <Card className="overflow-hidden divide-y divide-[#F2ECE2]">
          <div className="flex items-center gap-3 px-4 py-3.5">
            <span className="w-10 h-10 rounded-xl bg-[#E8EAF4] text-brand-600 inline-flex items-center justify-center shrink-0"><Globe size={19} /></span>
            <span className="flex-1 text-[15px] font-semibold text-ink">{v.language}</span>
            <span className="inline-flex rounded-full bg-[#EEE7DA] p-0.5 text-[12.5px] font-bold">
              {(['en', 'es'] as Lang[]).map(l => <button key={l} type="button" onClick={() => onLang(l)} aria-pressed={lang === l} className={`rounded-full px-3 py-1.5 ${lang === l ? 'bg-white text-brand-600 shadow-sm' : 'text-[#5E6470]'}`}>{l === 'en' ? 'English' : 'Español'}</button>)}
            </span>
          </div>
          <div className="flex items-center gap-3 px-4 py-3.5">
            <span className="w-10 h-10 rounded-xl bg-[#E8EAF4] text-brand-600 inline-flex items-center justify-center shrink-0"><Eye size={19} /></span>
            <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold text-ink">{v.showPhoto}</span><span className="block text-[13px] text-[#5E6470]">{blocked ? v.blocked : v.showSub}</span></span>
            <button type="button" role="switch" aria-checked={!hidden && !blocked} disabled={blocked || busy} onClick={flip} className={`relative w-11 h-[26px] rounded-full shrink-0 transition-colors ${!hidden && !blocked ? 'bg-brand-600' : 'bg-[#D5D8E2]'} disabled:opacity-60`}>
              {busy ? <Loader2 size={14} className="absolute inset-0 m-auto animate-spin text-white" /> : <span className={`absolute top-[3px] w-5 h-5 rounded-full bg-white transition-all ${!hidden && !blocked ? 'right-[3px]' : 'left-[3px]'}`} />}
            </button>
          </div>
          {row(<Bell size={19} />, v.notices, v.noticesSub(unread), () => open('notices'))}
          {row(<UserRound size={19} />, v.about, v.aboutSub, () => open('about'))}
          {row(<Smartphone size={19} />, v.apps, v.appsOf(appsOn(data), appsNeed(data).length), () => open('apps'))}
          {row(<ClipboardCheck size={19} />, v.reports, v.reportsSub, () => open('reports'))}
          {row(<FileText size={19} />, v.docs, v.docsSub(data.portal.docs.length), () => open('docs'))}
          {row(<BarChart3 size={19} />, v.monthly, '', () => open('months'))}
        </Card>
      </div>
    </>
  )
}

// ---------------------------------------------------------------- First sign-in
const SU = {
  en: { skip: 'Skip', next: 'Next', later: "I'll do it later", welcome: (n: string) => `Welcome, ${n}`, langQ: 'Your language', langSub: 'Your app, training and messages will be in this language.', youQ: 'Is this you?', youSub: 'From your hire record. Tell us what to call you.', wrong: "Something's wrong? Tell your supervisor.", call: 'What should we call you?', bday: 'Birthday', shirt: 'Shirt size', photoQ: 'Add your photo', photoSub: 'A clear photo of your face, for your profile and your team.', showTeam: 'Show my photo to the team', showSub: 'Off = your initials. Change it any time in Me.', appsQ: 'Your apps', appsSub: 'Set these up on your phone. Tap each one when it works.', homeQ: 'Save Stay to your phone', iphone: 'iPhone: tap Share, then "Add to Home Screen".', android: 'Android: tap ⋮, then "Add to Home screen".', homeSub: 'Then Stay opens like an app, right from your home screen.', doneQ: "You're set", doneSub: 'Your schedule, work, training and numbers are all here.', go: 'Open my app', started: 'started' },
  es: { skip: 'Saltar', next: 'Siguiente', later: 'Lo hago después', welcome: (n: string) => `Bienvenido, ${n}`, langQ: 'Tu idioma', langSub: 'Tu app, capacitación y mensajes estarán en este idioma.', youQ: '¿Eres tú?', youSub: 'De tu registro de contratación. Dinos cómo llamarte.', wrong: '¿Algo está mal? Dile a tu supervisor.', call: '¿Cómo te llamamos?', bday: 'Cumpleaños', shirt: 'Talla de camiseta', photoQ: 'Agrega tu foto', photoSub: 'Una foto clara de tu cara, para tu perfil y tu equipo.', showTeam: 'Mostrar mi foto al equipo', showSub: 'Apagado = tus iniciales. Cámbialo cuando quieras en Yo.', appsQ: 'Tus apps', appsSub: 'Instálalas en tu teléfono. Toca cada una cuando funcione.', homeQ: 'Guarda Stay en tu teléfono', iphone: 'iPhone: toca Compartir y luego "Agregar a inicio".', android: 'Android: toca ⋮ y luego "Agregar a la pantalla principal".', homeSub: 'Así Stay se abre como una app desde tu pantalla.', doneQ: '¡Listo!', doneSub: 'Tu horario, trabajo, capacitación y números están aquí.', go: 'Abrir mi app', started: 'empezó' },
}
const SHIRTS = ['S', 'M', 'L', 'XL', '2XL']

function Setup({ data, lang, onLang, act, onChanged, onDone }: { data: Profile; lang: Lang; onLang: (l: Lang) => void; act: Act; onChanged: () => void; onDone: () => void }) {
  const s = SU[lang]
  const [step, setStep] = useState(0)
  const [nick, setNick] = useState(data.portal.about?.answers?.nickname || data.person.name.split(' ')[0])
  const [bday, setBday] = useState(data.portal.details.birthday || '')
  const [shirt, setShirt] = useState(data.portal.about?.answers?.shirt || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const hidden = !!data.portal.about?.hidden
  const LAST = 5
  const finish = async () => { setBusy(true); try { await act({ action: 'setup.done' }) } catch { /* shows again next time */ } finally { setBusy(false); onChanged(); onDone() } }
  const next = async () => {
    setErr('')
    if (step === 1) {
      setBusy(true)
      try { await act({ action: 'about.save', answers: { nickname: nick, shirt }, birthday: bday }); onChanged() } catch (e: any) { setErr(e?.message || String(e)); setBusy(false); return }
      setBusy(false)
    }
    if (step === LAST) return finish()
    setStep(step + 1)
  }
  const field = 'w-full rounded-[14px] border-[1.5px] border-[#ECE3D4] bg-white px-3.5 py-3 text-[16px] text-ink focus:border-brand-600 outline-none'
  const big = (on: boolean) => `w-full rounded-[18px] py-4 text-[17px] font-bold bg-white ${shadow} border-2 ${on ? 'border-brand-600 text-brand-600' : 'border-transparent text-ink'}`
  return (
    <div className="min-h-[100dvh] bg-[#FBF7F4] text-ink flex flex-col" style={{ fontFamily: "'Montserrat',system-ui,sans-serif" }}>
      <div className="max-w-md w-full mx-auto flex-1 flex flex-col">
        {step === 0 ? (
          <div className="bg-brand-600 text-white rounded-b-[36px] h-56 flex flex-col items-center justify-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/stay-logo-white.svg" alt="Stay Hospitality" className="h-12 w-auto" />
            <div className="text-[22px]" style={julius}>{s.welcome(data.person.name.split(' ')[0])}</div>
          </div>
        ) : null}
        <div className="px-[22px] pt-5 flex items-center justify-between">
          <div className="flex gap-1.5">{Array.from({ length: LAST + 1 }, (_, i) => <span key={i} className={`w-6 h-[5px] rounded-full ${i <= step ? 'bg-brand-600' : 'bg-[#E2D9CB]'}`} />)}</div>
          {step > 0 && step < LAST ? <button type="button" onClick={finish} className="text-[14px] font-semibold text-[#5E6470]">{s.skip}</button> : null}
        </div>
        <div className="flex-1 px-[22px] pt-6">
          {step === 0 ? <>
            <h1 className="text-[24px] font-semibold text-brand-600">{s.langQ}</h1>
            <p className="text-[15px] text-[#5E6470] mt-2">{s.langSub}</p>
            <div className="mt-4 space-y-3">{(['en', 'es'] as Lang[]).map(l => <button key={l} type="button" onClick={() => onLang(l)} className={big(lang === l)}>{l === 'en' ? 'English' : 'Español'}</button>)}</div>
          </> : null}
          {step === 1 ? <>
            <h1 className="text-[24px] font-semibold text-brand-600">{s.youQ}</h1>
            <p className="text-[15px] text-[#5E6470] mt-2">{s.youSub}</p>
            <Card className="mt-4 px-4 py-3.5">
              <div className="text-[18px] font-semibold text-ink">{data.person.name}</div>
              <div className="text-[14px] text-[#5E6470] mt-0.5">{[data.onboarding.trackLabel, data.person.market, data.portal.details.hiredOn ? `${s.started} ${fmt(data.portal.details.hiredOn, lang, { month: 'short', day: 'numeric' })}` : null].filter(Boolean).join(' · ')}</div>
              <div className="text-[13px] font-semibold text-brand-600 mt-2">{s.wrong}</div>
            </Card>
            <label className="block mt-4"><span className="block text-[13px] font-bold text-[#3B4256] mb-1.5">{s.call}</span><input value={nick} onChange={e => setNick(e.target.value)} maxLength={40} className={field} /></label>
            <div className="mt-4"><span className="block text-[13px] font-bold text-[#3B4256] mb-1.5">{s.bday}</span><BirthdayPicker value={bday} onChange={setBday} lang={lang} compact /></div>
            <div className="mt-4"><span className="block text-[13px] font-bold text-[#3B4256] mb-1.5">{s.shirt}</span><div className="flex flex-wrap gap-2">{SHIRTS.map(z => <button key={z} type="button" onClick={() => setShirt(shirt === z ? '' : z)} className={`rounded-full px-4 py-2 text-[14px] font-semibold border-[1.5px] ${shirt === z ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-[#ECE3D4] text-[#3B4256]'}`}>{z}</button>)}</div></div>
          </> : null}
          {step === 2 ? <>
            <h1 className="text-[24px] font-semibold text-brand-600">{s.photoQ}</h1>
            <p className="text-[15px] text-[#5E6470] mt-2">{s.photoSub}</p>
            <div className="flex justify-center mt-7"><PhotoButton data={data} lang={lang} act={act} onChanged={onChanged} size={160} /></div>
            <Card className="mt-7 flex items-center gap-3 px-4 py-3.5">
              <span className="w-10 h-10 rounded-xl bg-[#E8EAF4] text-brand-600 inline-flex items-center justify-center shrink-0"><Eye size={19} /></span>
              <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold text-ink">{s.showTeam}</span><span className="block text-[13px] text-[#5E6470]">{s.showSub}</span></span>
              <button type="button" role="switch" aria-checked={!hidden} onClick={() => act({ action: 'photo.hide', hide: !hidden }).then(onChanged).catch(() => { /* stays */ })} className={`relative w-11 h-[26px] rounded-full shrink-0 ${!hidden ? 'bg-brand-600' : 'bg-[#D5D8E2]'}`}><span className={`absolute top-[3px] w-5 h-5 rounded-full bg-white ${!hidden ? 'right-[3px]' : 'left-[3px]'}`} /></button>
            </Card>
          </> : null}
          {step === 3 ? <>
            <h1 className="text-[24px] font-semibold text-brand-600">{s.appsQ}</h1>
            <p className="text-[15px] text-[#5E6470] mt-2">{s.appsSub}</p>
            <AppsList data={data} lang={lang} act={act} onChanged={onChanged} />
          </> : null}
          {step === 4 ? <>
            <h1 className="text-[24px] font-semibold text-brand-600">{s.homeQ}</h1>
            <p className="text-[15px] text-[#5E6470] mt-2">{s.homeSub}</p>
            <Card className="mt-4 px-4 py-4 space-y-3">
              <p className="flex gap-3 text-[15px] text-ink"><Smartphone size={20} className="text-brand-600 shrink-0 mt-0.5" />{s.iphone}</p>
              <p className="flex gap-3 text-[15px] text-ink"><Smartphone size={20} className="text-brand-600 shrink-0 mt-0.5" />{s.android}</p>
            </Card>
          </> : null}
          {step === 5 ? <div className="text-center pt-10">
            <span className="mx-auto w-20 h-20 rounded-full bg-brand-600 text-white inline-flex items-center justify-center"><Check size={38} /></span>
            <h1 className="text-[24px] font-semibold text-brand-600 mt-5">{s.doneQ}</h1>
            <p className="text-[15px] text-[#5E6470] mt-2">{s.doneSub}</p>
          </div> : null}
          {err ? <p className="text-[14px] text-[#B42318] mt-3">{err}</p> : null}
        </div>
        <div className="px-[22px] pt-4 pb-7">
          <button type="button" onClick={next} disabled={busy} className="w-full rounded-2xl bg-brand-600 text-white py-4 text-[16px] font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60">{busy ? <Loader2 size={17} className="animate-spin" /> : null}{step === LAST ? s.go : s.next}</button>
          {step === 2 ? <button type="button" onClick={() => setStep(3)} className="w-full text-center text-[14px] font-semibold text-brand-600 mt-3">{s.later}</button> : null}
        </div>
      </div>
    </div>
  )
}

/** The apps they need, each one a tap to mark set up (Setup step 3, and Me → Your apps). */
function AppsList({ data, lang, act, onChanged }: { data: Profile; lang: Lang; act: Act; onChanged: () => void }) {
  const need = ((data.onboarding as any).appsNeeded as string[] | undefined) || []
  const apps = APPS.filter(a => !need.length || need.indexOf(a.key) >= 0)
  return (
    <Card className="mt-4 overflow-hidden divide-y divide-[#F2ECE2]">
              {apps.map(a => {
                const on = !!(data.onboarding.apps as any)[a.key]
                return (
                  <button key={a.key} type="button" onClick={() => act({ action: 'app', app: a.key, on: !on }).then(onChanged).catch(() => { /* stays */ })} className="w-full text-left flex items-center gap-3 px-4 py-3.5">
                    <span className={`w-7 h-7 rounded-full inline-flex items-center justify-center shrink-0 ${on ? 'bg-brand-600 text-white' : 'border-[1.5px] border-[#C5C9D4] text-transparent'}`}><Check size={15} /></span>
                    <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold text-ink">{a.label}</span><span className="block text-[13px] text-[#5E6470]">{a.how[lang]}</span></span>
                  </button>
                )
              })}
            </Card>
  )
}
const appsNeed = (d: Profile) => { const n = ((d.onboarding as any).appsNeeded as string[] | undefined) || []; return n.length ? n : APPS.map(a => a.key) }
const appsOn = (d: Profile) => appsNeed(d).filter(k => (d.onboarding.apps as any)[k]).length
