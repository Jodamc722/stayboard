'use client'
// ONE PERSON'S PAGE (Jon, 2026-11-25): "where they can see their stats, hours worked, tasks assigned,
// training and profile. And schedule when pushed." · "once approved they can also see their
// inspections."
//
// The SAME view in two places: /learn/<code> on the person's phone (mode 'self' — they tick their
// apps, watch, take quizzes, sign the handbook) and the manager's sheet on Training → People (mode
// 'manager' — read the same page, plus the issues and the activity log). Tabs are buttons, never
// a drop-down. English / Spanish throughout.
import { useState, type ReactNode } from 'react'
import { KpiBoard, Signals, CleansTab, DocsTab, DetailsCard, ReportsTab, TodayCard, taskName } from '@/components/MemberPortal'
import { CourseView } from '@/components/CourseView'
import { ScoreHistory } from '@/components/TeamScorecards'
import { AboutForm, AboutPrompt, AboutTags, StoryCard, BirthdayLine } from '@/components/MemberAbout'
import { TodayList, TodoCard, WeekRow, StoryRow, LastCheck, MonthsCard, DidChecks, NoticeCards, NoticesTab, noticesOpen, kindOf, type Notice } from '@/components/MemberDashboard'
import { Bell, Check, Play, BookOpen, FileText, ChevronDown, Loader2, Circle, CalendarDays, ClipboardCheck, GraduationCap, ExternalLink, AlertTriangle, RotateCcw, Home, ListChecks, MoreHorizontal, ChevronRight, ChevronLeft, BarChart3, UserRound } from 'lucide-react'

export type Lang = 'en' | 'es'
export type Q = { q: { en: string; es: string | null }; options: { en: string[]; es: string[] | null } }
export type TrainingRow = {
  id: string; kind: 'video' | 'faq' | 'doc'; title: { en: string; es: string | null }; summary: { en: string | null; es: string | null }; body: { en: string | null; es: string | null }
  durationSec: number | null; url: { en: string | null; es: string | null }; onTrack: boolean
  assignment: { dueOn: string | null; completedAt: string | null; reason: string | null; round: number } | null
  quiz: { questions: Q[]; passedAt: string | null; lastScore: string | null; attempts: number } | null
}
type Task = { id: string; date: string; unit: string; name: string; status: 'done' | 'in progress' | 'scheduled'; clean: boolean }
export type Profile = {
  ok: true; migrated: boolean; today: string
  person: { key: string; name: string; email: string | null; phone: string | null; lang: Lang; dept: string | null; market: string | null; code: string }
  onboarding: {
    track: string | null; trackLabel: string | null; startDate: string | null; apps: Record<string, string | null>
    ack: { name: string; at: string; version: string } | null; invitedAt: string | null; inviteError: string | null; onboardedAt: string | null
    steps: { key: string; done: boolean; label: { en: string; es: string } }[]; percent: number; handbookVersion: string
    appsNeeded?: string[]; inspectFirst?: number
  }
  training: TrainingRow[]
  modules?: { id: string; title: { en: string; es: string | null }; summary: { en: string | null; es: string | null }; itemIds: string[]; done: number; total: number }[]
  schedule: { weekStart: string; market: string; pushedAt: string; days: { date: string; status: string; shift: string | null }[] }[]
  tasks: { today: Task[]; upcoming: Task[]; recent: Task[] }
  hours: { ok: boolean; error?: string; days: { date: string; hours: number; clockIn: string | null; clockOut: string | null; open: boolean }[]; thisWeek: number; lastWeek: number; last14: number }
  inspections: { reports: { code: string; createdAt: string; sentAt: string | null; avgScore: number | null; avgPassRate: number | null; count: number }[]; rows: { taskId: string; date: string | null; unit: string | null; score: number | null; passRate: number | null; misses: number; reportCode: string | null }[] }
  stats: { cleans30: number; tasks30: number; hours14: number; hoursPerClean: number | null; avgScore: number | null; avgPassRate: number | null; inspections: number; trainingDone: number; trainingTotal: number; quizzesPassed: number; openIssues: number }
  issues: { id: string; kind: string; note: string | null; ref: string | null; itemIds: string[]; status: string; createdBy: string | null; createdAt: string; closedAt: string | null }[]
  activity: { kind: string; detail: any; by: string | null; at: string }[]
  access?: { id: string; personKey: string; kind: string; place: string; label: string | null; givenOn: string; givenBy: string | null; returnedOn: string | null; returnedBy: string | null; note: string | null }[]
  trainingCleans?: { inspectFirst: number; rows: { n: number; taskId: string; date: string; unit: string; status: string; inspectionTaskId: string | null; inspectedBy: string[]; state: 'filed' | 'due' | 'missed' | 'later' }[] }
  portal: {
    details: { title: string | null; agency: string | null; employmentType: string | null; hiredOn: string | null; birthday: string | null; slackId: string | null; notes: string | null }
    cleans: { id: string; date: string; unit: string; finishedAt: string | null; arrival: boolean; late: boolean; inspection: { taskId: string; at: string | null; inspector: string | null; score: number | null; passRate: number | null; misses: { en: string; es: string | null }[]; kind: string | null } | null }[]
    kpis: { cleans30: number; tasks30: number; turns: number; onTime: number | null; lateCleans: number; inspected: number; inspScore: number | null; inspPass: number | null; missCount: number; topMisses: { en: string; es: string | null; n: number }[]; hoursThisWeek: number | null; hoursLastWeek: number | null; hours14: number | null; daysWorked14: number | null; noClockDays: string[]; trainingDone: number; trainingTotal: number; trainingLate: number }
    signals: { tone: 'bad' | 'warn' | 'good' | 'info'; text: string }[]
    reports: { ofTheirCleans: ReportRow[]; theyDid: ReportRow[] }
    docs: { id: string; kind: string; title: string; mime: string | null; size: number | null; shared: boolean; bySelf: boolean; expiresOn: string | null; uploadedBy: string | null; createdAt: string; url: string | null }[]
    about: { photoUrl: string | null; answers: Record<string, string>; at: string | null }
    story: { year: number; cleansAll: number; cleansYear: number; tasksAll: number; tasksYear: number; since: string | null; sinceIsHire: boolean; firstTask: string | null } | null
    company: { year: number; stays: number | null; nights: number | null; cleans: number | null; tasks: number | null; reviews: number | null } | null
    history?: import('@/components/TeamScorecards').Card[]
  }
  notices?: Notice[]
  ms?: number
}
export type ReportRow = { id: string; at: string; unit: string; name: string; inspector: string | null; cleaner: string | null; cleanAt: string | null; score: number | null; passRate: number | null; misses: number | null; url: string | null }
export type Act = (body: Record<string, any>) => Promise<any>
type TabKey = 'home' | 'training' | 'cleans' | 'schedule' | 'work' | 'inspections' | 'docs' | 'profile' | 'record' | 'score' | 'notices' | 'more'

const APPS: { key: string; label: string; how: { en: string; es: string } }[] = [
  { key: 'homebase', label: 'Homebase', how: { en: 'Your schedule and hours. Clock in when you start, clock out when you finish.', es: 'Tu horario y horas. Marca entrada al empezar y salida al terminar.' } },
  { key: 'breezeway', label: 'Breezeway', how: { en: 'Your tasks: every clean, inspection and job.', es: 'Tus tareas: cada limpieza, inspección y trabajo.' } },
  { key: 'slack', label: 'Slack', how: { en: 'How the team talks. Add your photo, role, email and phone.', es: 'Cómo habla el equipo. Agrega tu foto, puesto, correo y teléfono.' } },
  { key: 'lighthouse', label: 'Lighthouse', how: { en: 'This page. Save it to your home screen.', es: 'Esta página. Guárdala en tu pantalla de inicio.' } },
]
const T = {
  en: {
    hi: 'Hi', tabs: { home: 'Overview', training: 'Training', cleans: 'Cleans + tasks', schedule: 'Schedule + hours', work: 'Hours + tasks', inspections: 'Inspections', docs: 'Documents', profile: 'About + details', record: 'Record', score: 'Scorecard', notices: 'Notifications', more: 'More' },
    onboarding: 'Your onboarding', onboarded: 'Onboarded', apps: 'Set up your apps', imIn: "I'm set up", setUp: 'Done', training: 'Training', todo: 'To do', done: 'Done',
    watch: 'Watch', markDone: 'Mark as done', takeQuiz: 'Take the quiz', quiz: 'Quiz', submit: 'Check my answers', passed: 'Passed', tryAgain: 'Not quite — the ones in red are wrong. Try again.', allRight: 'All correct. Done!',
    handbook: 'Standards sign-off', signIntro: 'I have read the Stay Hospitality brand standards in this training and I agree to follow them.', typeName: 'Type your full name', sign: 'Sign', signed: 'Signed',
    due: 'Due', late: 'Late', redo: 'Redo', min: 'min', noVideo: 'The video is not ready in this language yet.', open: 'Open',
    schedule: 'Schedule · from Homebase', noSchedule: 'No shifts in Homebase for this week or next yet.', off: 'Off',
    hours: 'Hours', thisWeek: 'This week', lastWeek: 'Last week', hoursErr: 'Hours are not available right now.', noHours: 'No hours yet.',
    tasks: 'Tasks', today: 'Today', upcoming: 'Coming up', recent: 'Recent', noTasks: 'Nothing assigned.',
    inspections: 'Scorecards sent', noInsp: 'No scorecard sent yet.', report: 'Open the report', score: 'Score', pass: 'Pass',
    stats: { cleans: 'Cleans · 30 days', hours: 'Hours · this week', score: 'Inspection score', training: 'Training done' },
    profile: { name: 'Name', email: 'Email', phone: 'Phone', track: 'Role', market: 'Market', start: 'Start date', lang: 'Language' },
    stepsLabel: 'steps', module: 'Module', more: 'More training', next: 'Up next', cont: 'Continue', allDone: 'Course complete', lessons: 'lessons',
  },
  es: {
    hi: 'Hola', tabs: { home: 'Inicio', training: 'Capacitación', cleans: 'Limpiezas + tareas', schedule: 'Horario + horas', work: 'Horas + tareas', inspections: 'Mis reportes', docs: 'Documentos', profile: 'Sobre mí', record: 'Historial', score: 'Mis meses', notices: 'Avisos', more: 'Más' },
    onboarding: 'Tu incorporación', onboarded: 'Incorporado', apps: 'Configura tus apps', imIn: 'Ya estoy', setUp: 'Hecho', training: 'Capacitación', todo: 'Por hacer', done: 'Hecho',
    watch: 'Ver', markDone: 'Marcar como hecho', takeQuiz: 'Hacer la prueba', quiz: 'Prueba', submit: 'Revisar mis respuestas', passed: 'Aprobada', tryAgain: 'Casi — las rojas están mal. Inténtalo otra vez.', allRight: '¡Todo correcto!',
    handbook: 'Firma de estándares', signIntro: 'He leído los estándares de marca de Stay Hospitality en esta capacitación y acepto seguirlos.', typeName: 'Escribe tu nombre completo', sign: 'Firmar', signed: 'Firmado',
    due: 'Para', late: 'Vencido', redo: 'Repetir', min: 'min', noVideo: 'El video aún no está listo en este idioma.', open: 'Abrir',
    schedule: 'Horario · de Homebase', noSchedule: 'Aún no hay turnos en Homebase para esta semana ni la próxima.', off: 'Libre',
    hours: 'Horas', thisWeek: 'Esta semana', lastWeek: 'Semana pasada', hoursErr: 'Las horas no están disponibles ahora.', noHours: 'Aún no hay horas.',
    tasks: 'Tareas', today: 'Hoy', upcoming: 'Próximas', recent: 'Recientes', noTasks: 'Nada asignado.',
    inspections: 'Reportes enviados', noInsp: 'Aún no se ha enviado un reporte.', report: 'Abrir el reporte', score: 'Puntaje', pass: 'Aprobado',
    stats: { cleans: 'Limpiezas · 30 días', hours: 'Horas · esta semana', score: 'Puntaje de inspección', training: 'Capacitación hecha' },
    profile: { name: 'Nombre', email: 'Correo', phone: 'Teléfono', track: 'Puesto', market: 'Mercado', start: 'Inicio', lang: 'Idioma' },
    stepsLabel: 'pasos', module: 'Módulo', more: 'Más capacitación', next: 'Lo siguiente', cont: 'Continuar', allDone: 'Curso completo', lessons: 'lecciones',
  },
}
// STAY BRAND (Jon 12-17): titles in the display face (Julius Sans One in the Stay theme), one weight only, never
// faux-bold; numbers stay in Montserrat (see `figure`).
const serif: React.CSSProperties = { fontFamily: "var(--font-display, 'Julius Sans One'), 'Montserrat', sans-serif", fontWeight: 400, letterSpacing: '0.01em' }
const figure: React.CSSProperties = { fontFamily: "'Montserrat', system-ui, sans-serif", fontVariantNumeric: 'tabular-nums lining-nums', letterSpacing: '-0.01em' }
const day = (ymd: string | null, lang: Lang, wd = false) => ymd ? new Date(ymd.slice(0, 10) + 'T12:00:00').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', wd ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' }) : ''
const time = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
const pct = (n: number | null) => n == null ? '—' : `${Math.round(n * 100)}%`
const tx = (o: { en: string | null; es: string | null }, lang: Lang) => (lang === 'es' && o.es ? o.es : o.en) || ''
const H = ({ children, n }: { children: ReactNode; n?: number }) => <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted mb-2 mt-5 px-1">{children}{n != null ? ` · ${n}` : ''}</h2>
const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-2xl bg-white border border-line ${className}`}>{children}</div>

export function MemberProfile({ data, lang, mode, act, onChanged, managerSlot }: { data: Profile; lang: Lang; mode: 'self' | 'manager'; act: Act; onChanged: () => void; managerSlot?: ReactNode }) {
  const t = T[lang]
  // Everyone opens on the first tab: for the person that is today (their shift, their tasks) with what to do
  // next right under it. It used to open on Training until onboarding was finished.
  const [tab, setTab] = useState<TabKey>('home')
  // In the order each reader asks. A manager: how are they doing, what did they do, was it checked, when do
  // they work, are they trained, paperwork, who they are, what happened. The person: today, my schedule, my
  // reports, my training (Jon, 2026-12-07: "a portal they can use to see schedule, their reports").
  const tabs: TabKey[] = mode === 'manager' ? ['home', 'score', 'cleans', 'inspections', 'schedule', 'training', 'docs', 'profile', 'record'] : ['home', 'schedule', 'inspections', 'cleans', 'score', 'training', 'docs', 'profile']
  const s = data.stats
  // THEIR OWN PORTAL NAVIGATES LIKE A PHONE APP (Jon, 2026-12-08: "improve the portal visually, how it works").
  // Eight wrapping tab buttons became a bar fixed to the bottom of the screen: Home, Work, Schedule, Learn,
  // More. More holds the four pages they open less (reports, my months, documents, about me). A manager's view
  // of a person keeps one scrolling row of tabs inside the sheet.
  const self = mode === 'self'
  const MORE: TabKey[] = ['notices', 'inspections', 'score', 'docs', 'profile']
  const unread = noticesOpen(data.notices).length
  const readNotice = (id: string) => { act({ action: 'notice.read', id }).then(onChanged).catch(() => { /* shown again next load */ }) }
  // Done with onboarding (and past day one): their own mini dashboard (Jon, 2026-12-17), shaped by role.
  const dash = !!data.onboarding.onboardedAt && !isNew(data)
  const kind = kindOf(data.onboarding.track)
  const BAR: { k: TabKey; icon: ReactNode; en: string; es: string }[] = [
    { k: 'home', icon: <Home size={21} />, en: 'Home', es: 'Inicio' },
    { k: 'cleans', icon: <ListChecks size={21} />, en: 'Work', es: 'Trabajo' },
    { k: 'schedule', icon: <CalendarDays size={21} />, en: 'Schedule', es: 'Horario' },
    { k: 'training', icon: <GraduationCap size={21} />, en: 'Learn', es: 'Aprender' },
    { k: 'more', icon: <UserRound size={21} />, en: 'Me', es: 'Yo' },
  ]
  const go = (k: TabKey) => { setTab(k); try { window.scrollTo({ top: 0 }) } catch { /* no window */ } }
  const barOn = (k: TabKey) => tab === k || (k === 'more' && MORE.indexOf(tab) >= 0)
  return (
    <div className={self ? 'pb-24' : ''}>
      {self ? (
        <nav className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-line" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
          <div className="max-w-xl mx-auto grid grid-cols-5">
            {BAR.map(b => (
              <button key={b.k} type="button" onClick={() => go(b.k)} className={`flex flex-col items-center gap-0.5 pt-2 pb-1.5 text-[10.5px] font-semibold ${barOn(b.k) ? 'text-ink' : 'text-muted/80'}`}>
                <span className={`relative inline-flex items-center justify-center w-11 h-7 rounded-full ${barOn(b.k) ? 'bg-brand-600 text-white' : ''}`}>{b.icon}{b.k === 'more' && unread ? <span className="absolute -top-0.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-brand-600 text-white ring-2 ring-white text-[10px] font-bold leading-4 text-center">{unread}</span> : null}</span>
                {lang === 'es' ? b.es : b.en}
              </button>
            ))}
          </div>
        </nav>
      ) : null}
      {self && MORE.indexOf(tab) >= 0 ? (
        <button type="button" onClick={() => go('more')} className="inline-flex items-center gap-1 text-[13px] font-semibold text-muted mb-1"><ChevronLeft size={16} />{lang === 'es' ? 'Yo' : 'Me'}</button>
      ) : null}
      {self && tab === 'more' ? (
        <div className="mt-1">
          {dash ? <>
            <NoticeCards notices={data.notices} lang={lang} onTraining={() => go('training')} onRead={readNotice} onAll={() => go('notices')} />
            <MonthsCard data={data} lang={lang} kind={kind} onOpen={() => go('score')} />
            {kind === 'clean' ? <LastCheck data={data} lang={lang} onAll={() => go('inspections')} /> : kind === 'lead' ? <DidChecks data={data} lang={lang} onAll={() => go('inspections')} /> : null}
            <StoryRow data={data} lang={lang} />
            <AboutPrompt data={data} lang={lang} onGo={() => go('profile')} />
          </> : null}
          <H>{lang === 'es' ? 'Más' : 'More'}</H>
          <Card className="divide-y divide-line/70 overflow-hidden">
            {([
              ['notices', <Bell key="n" size={19} />, lang === 'es' ? 'Avisos' : 'Notifications', unread ? (lang === 'es' ? `${unread} por revisar` : `${unread} to check`) : (lang === 'es' ? 'Todo al día' : 'All caught up')],
              ['inspections', <ClipboardCheck key="i" size={19} />, lang === 'es' ? 'Mis reportes' : 'My reports', lang === 'es' ? 'Las inspecciones de tus limpiezas' : 'Inspections of your cleans'],
              ['score', <BarChart3 key="s" size={19} />, lang === 'es' ? 'Mis meses' : 'My months', lang === 'es' ? 'Tus limpiezas y horas, mes a mes' : 'Your cleans and hours, month by month'],
              ['docs', <FileText key="d" size={19} />, lang === 'es' ? 'Documentos' : 'Documents', data.portal.docs.length ? `${data.portal.docs.length} ${lang === 'es' ? 'archivos' : 'files'}` : (lang === 'es' ? 'Sube tus documentos' : 'Upload your documents')],
              ['profile', <UserRound key="p" size={19} />, lang === 'es' ? 'Sobre mí' : 'About me', lang === 'es' ? 'Tu foto, cumpleaños y datos' : 'Your photo, birthday and details'],
            ] as [TabKey, ReactNode, string, string][]).map(([k, icon, title, sub]) => (
              <button key={k} type="button" onClick={() => go(k)} className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-app">
                <span className="w-10 h-10 rounded-full bg-brand-50 text-ink/80 inline-flex items-center justify-center shrink-0">{icon}</span>
                <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold text-ink">{title}</span><span className="block text-[12.5px] text-muted truncate">{sub}</span></span>
                <ChevronRight size={18} className="text-muted/50 shrink-0" />
              </button>
            ))}
          </Card>
        </div>
      ) : null}
      <div className={self ? 'hidden' : 'flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1'}>
        {tabs.map(k => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-semibold ${tab === k ? 'bg-brand-600 text-white' : 'bg-white border border-line text-ink/70'}`}>
            {k === 'score' && mode === 'self' ? (lang === 'es' ? 'Mis meses' : 'My months') : t.tabs[k]}{k === 'record' && s.openIssues ? ` · ${s.openIssues}` : ''}{k === 'docs' && data.portal.docs.length ? ` · ${data.portal.docs.length}` : ''}
          </button>
        ))}
      </div>

      {tab === 'home' ? <>
        {/* A manager reads the numbers and what to notice first; the person reads what to do next first. */}
        {mode === 'manager' ? <>
          <AboutTags data={data} lang={lang} onGo={() => go('profile')} />
          <KpiBoard data={data} lang={lang} /><Signals data={data} lang={lang} />
          <StoryCard data={data} lang={lang} mode={mode} />
          {!data.onboarding.onboardedAt ? <Onboarding data={data} lang={lang} onGo={() => go('training')} /> : null}
          <ScheduleList data={data} lang={lang} compact />
        </> : <>
          {/* Their own page: today first, then the one thing to do next, then the week, their story, the numbers. */}
          {/* v2 (Jon 12-17 approved): once onboarded, Home is one screen: Today (opens Breezeway), To do, This week. */}
          {dash ? <>
            <TodayList data={data} lang={lang} />
            <TodoCard data={data} lang={lang} onTraining={() => go('training')} onNotices={() => go('notices')} />
            <WeekRow data={data} lang={lang} kind={kind} />
          </> : <>
          <TodayCard data={data} lang={lang} />
          <NoticeCards notices={data.notices} lang={lang} onTraining={() => go('training')} onRead={readNotice} onAll={() => go('notices')} />
          <BirthdayLine data={data} lang={lang} />
          {!data.onboarding.onboardedAt ? <div className="mt-3"><NextUp data={data} lang={lang} onGo={() => go('training')} /></div> : null}
          {isNew(data) ? null : <AboutPrompt data={data} lang={lang} onGo={() => go('profile')} />}
          <TaskList title={t.today} rows={data.tasks.today} lang={lang} noDate />
          <ScheduleList data={data} lang={lang} compact />
          {/* Day one has no numbers yet: a first-week checklist instead of a wall of zeros (audit 2026-12-09). */}
          {isNew(data) ? <FirstWeek data={data} lang={lang} go={go} /> : <>
            <StoryCard data={data} lang={lang} mode={mode} />
            <KpiBoard data={data} lang={lang} />
          </>}
          {!data.onboarding.onboardedAt && !isNew(data) ? <Onboarding data={data} lang={lang} onGo={() => go('training')} /> : null}
          </>}
        </>}
      </> : null}

      {tab === 'notices' ? <NoticesTab notices={data.notices} lang={lang} onTraining={() => go('training')} onRead={readNotice} /> : null}
      {tab === 'training' ? <CourseView data={data} lang={lang} mode={mode} act={act} onChanged={onChanged} /> : null}
      {/* Today first (Jon, 2026-12-08: "Today should show first, not 30 days"): what is on their plate now,
          then what is coming, then the last 30 days of cleans, then the rest of their recent work. */}
      {tab === 'cleans' ? <>
        <TaskList title={t.today} rows={data.tasks.today} lang={lang} noDate />
        <TaskList title={t.upcoming} rows={data.tasks.upcoming} lang={lang} />
        <CleansTab data={data} lang={lang} />
        <TaskList title={t.recent} rows={data.tasks.recent} lang={lang} />
      </> : null}
      {tab === 'docs' ? <DocsTab data={data} lang={lang} mode={mode} act={act} onChanged={onChanged} /> : null}
      {tab === 'schedule' ? <ScheduleList data={data} lang={lang} /> : null}
      {tab === 'schedule' ? <>
        <H>{t.hours}</H>
        {!data.hours.ok ? <p className="text-[13px] text-muted px-1">{t.hoursErr}</p> : <>
          <div className="grid grid-cols-2 gap-2"><Stat label={t.thisWeek} value={`${data.hours.thisWeek} h`} /><Stat label={t.lastWeek} value={`${data.hours.lastWeek} h`} /></div>
          {data.hours.days.length ? <Card className="mt-2 divide-y divide-line/70">{data.hours.days.map(d => (
            <div key={d.date + (d.clockIn || '')} className="flex items-center gap-3 px-4 py-2 text-[13.5px]"><span className="w-28 text-ink/80">{day(d.date, lang, true)}</span><span className="flex-1 text-muted">{time(d.clockIn)}{d.clockOut ? ` – ${time(d.clockOut)}` : d.open ? ' – …' : ''}</span><span className="font-semibold tabular-nums">{d.hours} h</span></div>
          ))}</Card> : <p className="text-[13px] text-muted px-1 mt-2">{t.noHours}</p>}
        </>}
      </> : null}
      {tab === 'inspections' ? <><ReportsTab data={data} lang={lang} mode={mode} />{data.inspections.reports.length || data.inspections.rows.length ? <Inspections data={data} lang={lang} mode={mode} /> : null}</> : null}
      {tab === 'profile' ? <><AboutForm data={data} lang={lang} mode={mode} act={act} onChanged={onChanged} /><DetailsCard data={data} lang={lang} mode={mode} act={act} onChanged={onChanged} /></> : null}
      {tab === 'score' ? <div className="mt-4"><ScoreHistory history={data.portal.history || []} mode={mode} lang={lang} /></div> : null}
      {tab === 'record' && mode === 'manager' ? <>{managerSlot}<Record data={data} /></> : null}
    </div>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <Card className="px-4 py-3"><div className="text-[11px] font-semibold text-muted uppercase tracking-wide">{label}</div><div className="text-[22px] font-bold tabular-nums mt-0.5" style={figure}>{value}</div>{sub ? <div className="text-[11.5px] text-muted">{sub}</div> : null}</Card>
}

/** Nothing done yet on the job: no clean, no task and no hours on record. */
const isNew = (d: Profile) => !d.stats.cleans30 && !d.stats.tasks30 && !d.hours.thisWeek && !d.hours.lastWeek && !((d.portal.story as any)?.cleansAll)

/** Their first week, as a checklist: what is done, what is next, and what to expect on their first cleans. */
function FirstWeek({ data, lang, go }: { data: Profile; lang: Lang; go: (k: TabKey) => void }) {
  const es = lang === 'es'
  const need = (data.onboarding.appsNeeded as string[] | undefined) || APPS.map(a => a.key)
  const appsOn = need.filter(k => (data.onboarding.apps as any)[k]).length
  const { trainingDone, trainingTotal } = data.stats
  const about = data.portal.about
  const aboutDone = !!about?.photoUrl && Object.keys(about?.answers || {}).length >= 3
  const shift = data.schedule.flatMap(w => w.days).filter(d => d.date >= data.today && d.status === 'Working').sort((a, b) => a.date.localeCompare(b.date))[0]
  const n = Number(data.onboarding.inspectFirst) || 0
  const rows: { done: boolean; title: string; sub: string; to: TabKey | null }[] = [
    { done: appsOn >= need.length, title: es ? 'Tus apps' : 'Your apps', sub: `${appsOn}/${need.length}`, to: 'training' },
    { done: trainingTotal > 0 && trainingDone >= trainingTotal, title: es ? 'Capacitación y pruebas' : 'Training and quizzes', sub: `${trainingDone}/${trainingTotal}`, to: 'training' },
    { done: !!data.onboarding.ack, title: es ? 'Firma los estándares' : 'Sign the standards', sub: es ? 'Al final del curso' : 'At the end of the course', to: 'training' },
    { done: aboutDone, title: es ? 'Sobre mí y tu foto' : 'About me and your photo', sub: es ? 'Para conocerte' : 'So the team gets to know you', to: 'profile' },
    { done: !!shift, title: es ? 'Tu primer turno' : 'Your first shift', sub: shift ? `${day(shift.date, lang, true)}${shift.shift ? ' · ' + shift.shift : ''}` : (es ? 'Tu supervisor te pondrá en Homebase' : 'Your supervisor adds you in Homebase'), to: shift ? 'schedule' : null },
  ]
  return (
    <>
      <H>{es ? 'Tu primera semana' : 'Your first week'}</H>
      <Card className="divide-y divide-line/70">
        {rows.map(r => (
          <button key={r.title} type="button" disabled={!r.to} onClick={() => r.to && go(r.to)} className="w-full text-left flex items-center gap-3 px-4 py-3">
            <span className={`shrink-0 w-7 h-7 rounded-full inline-flex items-center justify-center ${r.done ? 'bg-emerald-600 text-white' : 'border border-ink/20 text-transparent'}`}><Check size={14} /></span>
            <span className="flex-1 min-w-0"><span className={`block text-[14.5px] font-semibold ${r.done ? 'text-muted' : 'text-ink'}`}>{r.title}</span><span className="block text-[12px] text-muted">{r.sub}</span></span>
            {r.to ? <ChevronRight size={17} className="text-muted/50 shrink-0" /> : null}
          </button>
        ))}
      </Card>
      {n ? <p className="text-[12.5px] text-muted px-1 mt-2 leading-snug">{es
        ? `Tus primeras ${n} limpiezas las revisa un supervisor. Así entrenamos a todos: te mostrará lo que falte.`
        : `A supervisor checks your first ${n} cleans. That is how we train everyone: they will show you anything missed.`}</p> : null}
    </>
  )
}

/** The one next thing to do, in course order: an app not set up, then the first unfinished lesson, then the handbook. */
function NextUp({ data, lang, onGo }: { data: Profile; lang: Lang; onGo: () => void }) {
  const t = T[lang]
  const finished = (i: TrainingRow) => !!i.assignment?.completedAt && (!i.quiz || !!i.quiz.passedAt)
  const order = (data.modules || []).flatMap(m => m.itemIds)
  const rows = data.training.slice().sort((a, b) => { const x = order.indexOf(a.id), y = order.indexOf(b.id); return (x < 0 ? 999 : x) - (y < 0 ? 999 : y) })
  const lesson = rows.find(i => !finished(i))
  const need = data.onboarding.appsNeeded as string[] | undefined
  const app = APPS.filter(a => !need || !need.length || need.indexOf(a.key) >= 0).find(a => !data.onboarding.apps[a.key])
  const modOf = lesson ? (data.modules || []).findIndex(m => m.itemIds.indexOf(lesson.id) >= 0) : -1
  let title = '', sub = ''
  if (app && data.migrated) { title = `${t.apps}: ${app.label}`; sub = app.how[lang] }
  else if (lesson) { title = tx(lesson.title, lang); sub = [modOf >= 0 ? `${t.module} ${modOf + 1} · ${tx(data.modules![modOf].title, lang)}` : null, lesson.quiz && !lesson.quiz.passedAt ? t.quiz : null].filter(Boolean).join(' · ') }
  else if (!data.onboarding.ack && data.migrated) { title = t.handbook; sub = t.signIntro }
  if (!title) {
    if (!data.training.length) return null
    return <div className="mt-4 rounded-2xl bg-emerald-600 text-white px-4 py-4 flex items-center gap-3"><Check size={22} /><span className="text-[18px]" style={serif}>{t.allDone}</span></div>
  }
  return (
    <button type="button" onClick={onGo} className="mt-4 w-full text-left rounded-2xl bg-white border border-line border-l-4 border-l-brand-600 px-4 py-3.5 flex items-center gap-3">
      <span className="flex-1 min-w-0">
        <span className="block text-[10.5px] font-bold uppercase tracking-wider text-brand-600">{t.next}</span>
        <span className="block text-[18px] leading-snug mt-0.5 text-ink" style={serif}>{title}</span>
        {sub ? <span className="block text-[12.5px] text-muted mt-0.5 leading-snug line-clamp-2">{sub}</span> : null}
      </span>
      <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-brand-600 text-white px-3.5 py-2 text-[13px] font-bold">{t.cont}<ChevronRight size={15} /></span>
    </button>
  )
}

function Onboarding({ data, lang, onGo }: { data: Profile; lang: Lang; onGo: () => void }) {
  const t = T[lang]
  return (
    <Card className="mt-4 px-4 py-3">
      <div className="flex items-center gap-2"><GraduationCap size={16} className="text-ink/80" /><span className="font-semibold text-[14px]">{t.onboarding}</span><span className="ml-auto text-[12px] text-muted">{data.onboarding.percent}%</span></div>
      <div className="h-1.5 rounded-full bg-brand-50 mt-2 overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${data.onboarding.percent}%` }} /></div>
      <ol className="mt-3 space-y-1.5">{data.onboarding.steps.map((st, i) => (
        <li key={st.key} className="flex items-center gap-2 text-[13.5px]">{st.done ? <Check size={15} className="text-emerald-600" /> : <Circle size={15} className="text-muted/50" />}<span className={st.done ? 'text-muted' : 'text-ink font-medium'}>{i + 1}. {st.label[lang]}</span></li>
      ))}</ol>
    </Card>
  )
}

function ScheduleList({ data, lang, compact }: { data: Profile; lang: Lang; compact?: boolean }) {
  const t = T[lang]
  // On Home: today and the next two days only (the full two weeks are on the Schedule tab).
  const weeks = compact ? (() => {
    const days = data.schedule.flatMap(w => w.days.map(d => ({ ...d, w }))).filter(d => d.date >= data.today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3)
    return days.length ? [{ ...days[0].w, days: days.map(({ w, ...d }) => d) }] : []
  })() : data.schedule
  return (
    <>
      <H>{t.schedule}</H>
      {!weeks.length ? <p className="text-[13px] text-muted px-1">{t.noSchedule}</p> : weeks.map(w => (
        <Card key={w.weekStart + w.market} className="mb-2 divide-y divide-line/70">
          {w.days.map(d => {
            const off = d.status === 'OFF' || d.status === 'REQ OFF'
            return <div key={d.date} className={`flex items-center gap-3 px-4 py-2 text-[13.5px] ${d.date === data.today ? 'bg-[#F3EADB]' : ''}`}><CalendarDays size={14} className="text-muted/80" /><span className="w-28 text-ink/80">{day(d.date, lang, true)}</span><span className={`flex-1 ${off ? 'text-muted/80' : 'font-semibold text-ink'}`}>{off ? t.off : (d.shift || d.status)}</span></div>
          })}
        </Card>
      ))}
    </>
  )
}

function TaskList({ title, rows, lang, noDate }: { title: string; rows: Task[]; lang: Lang; noDate?: boolean }) {
  const t = T[lang]
  return (
    <>
      <H n={rows.length}>{title}</H>
      {!rows.length ? <p className="text-[13px] text-muted px-1">{t.noTasks}</p> : (
        <Card className="divide-y divide-line/70">{rows.map(r => (
          <div key={r.id} className="flex items-center gap-3 px-4 py-2 text-[13.5px]">
            {noDate ? <span className={`w-2 h-2 rounded-full shrink-0 ${r.status === 'done' ? 'bg-emerald-500' : r.status === 'in progress' ? 'bg-brand-500' : 'bg-[#6D7480]'}`} /> : <span className="w-16 text-muted shrink-0">{day(r.date, lang)}</span>}
            <span className="flex-1 min-w-0"><span className="block font-semibold truncate">{r.unit || '—'}</span><span className="block text-[12px] text-muted truncate">{taskName(r.name, lang)}</span></span>
            <span className={`shrink-0 text-[11px] font-semibold rounded-full px-2 py-0.5 ${r.status === 'done' ? 'bg-emerald-100 text-emerald-700' : r.status === 'in progress' ? 'bg-brand-50 text-brand-600' : 'bg-brand-50 text-ink/70'}`}>{lang === 'es' ? (r.status === 'done' ? 'listo' : r.status === 'in progress' ? 'en curso' : 'programado') : r.status}</span>
          </div>
        ))}</Card>
      )}
    </>
  )
}

function Inspections({ data, lang, mode }: { data: Profile; lang: Lang; mode: 'self' | 'manager' }) {
  const t = T[lang]
  const { reports, rows } = data.inspections
  return (
    <>
      <H n={reports.length}>{t.inspections}</H>
      {!reports.length ? <p className="text-[13px] text-muted px-1">{t.noInsp}</p> : (
        <Card className="divide-y divide-line/70">{reports.map(r => (
          <a key={r.code} href={'/ir/' + r.code} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 px-4 py-2.5 text-[13.5px]">
            <ClipboardCheck size={15} className="text-muted" />
            <span className="flex-1"><span className="block font-semibold">{day(r.createdAt, lang)} · {r.count}</span><span className="block text-[12px] text-muted">{t.score} {r.avgScore ?? '—'} · {t.pass} {pct(r.avgPassRate)}{mode === 'manager' && !r.sentAt ? ' · not sent yet' : ''}</span></span>
            <ExternalLink size={14} className="text-muted/80" />
          </a>
        ))}</Card>
      )}
      {rows.length ? <Card className="mt-2 divide-y divide-line/70">{rows.map(r => (
        <div key={r.taskId} className="flex items-center gap-3 px-4 py-2 text-[13px]"><span className="w-16 text-muted">{day(r.date, lang)}</span><span className="flex-1 truncate">{r.unit || '—'}</span><span className="tabular-nums">{r.score ?? '—'}/5</span><span className={`tabular-nums w-12 text-right ${r.passRate != null && r.passRate < 0.8 ? 'text-rose-600' : 'text-ink/70'}`}>{pct(r.passRate)}</span></div>
      ))}</Card> : null}
    </>
  )
}

const KIND: Record<string, string> = { red_button: 'Red-button', inspection: 'Inspection', guest: 'Guest issue', other: 'Other' }
const ACT: Record<string, string> = { notice: 'Notice sent', notice_read: 'Read a notice', reset: 'Lesson reset (retake)', access: 'Keys + access', training_inspection: 'Training inspection filed', about: 'About me saved', photo: 'Photo added', assigned: 'Lessons assigned', opened: 'Opened their page', watched: 'Watched', completed: 'Finished an item', quiz: 'Took a quiz', signed: 'Signed the standards', details: 'Details updated', document: 'Document added', step: 'App set up', invited: 'Invite emailed', onboard: 'Onboarding started', onboarded: 'Onboarded', issue: 'Issue logged', retrained: 'Retraining finished', schedule: 'Schedule emailed' }
function Record({ data }: { data: Profile }) {
  const titleOf = (id: string) => { const i = data.training.find(x => x.id === id); return i ? i.title.en : 'an item' }
  // Page opens are kept once a day — 30 opens in a sitting is not 30 things they did.
  const seenOpen = new Set<string>()
  const acts = data.activity.filter(a => { if (a.kind !== 'opened') return true; const d = a.at.slice(0, 10); if (seenOpen.has(d)) return false; seenOpen.add(d); return true })
  return (
    <>
      <H n={data.issues.length}>Issues + retraining</H>
      {!data.issues.length ? <p className="text-[13px] text-muted px-1">None logged.</p> : (
        <Card className="divide-y divide-line/70">{data.issues.map(i => (
          <div key={i.id} className="px-4 py-2.5 text-[13px]">
            <div className="flex items-center gap-2"><AlertTriangle size={14} className={i.kind === 'red_button' ? 'text-rose-600' : 'text-brand-500'} /><b>{KIND[i.kind] || i.kind}</b><span className="text-muted">· {day(i.createdAt, 'en')} · {i.createdBy || ''}</span>
              <span className={`ml-auto text-[11px] font-semibold rounded-full px-2 py-0.5 ${i.status === 'retraining' ? 'bg-brand-50 text-brand-600' : 'bg-emerald-100 text-emerald-700'}`}>{i.status === 'retraining' ? 'Retraining' : i.status === 'retrained' ? 'Retrained' : 'Logged'}</span></div>
            {i.note ? <p className="text-ink/80 mt-1">{i.note}</p> : null}
            {i.itemIds.length ? <p className="text-muted mt-1 text-[12px]"><RotateCcw size={11} className="inline mr-1" />{i.itemIds.map(titleOf).join(' · ')}</p> : null}
          </div>
        ))}</Card>
      )}
      <H n={acts.length}>Everything they did</H>
      {!acts.length ? <p className="text-[13px] text-muted px-1">Nothing yet.</p> : (
        <Card className="divide-y divide-line/70">{acts.map((a, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-1.5 text-[12.5px]">
            <span className="w-24 text-muted shrink-0">{day(a.at, 'en')} {time(a.at)}</span>
            <span className="flex-1 min-w-0 truncate">{ACT[a.kind] || a.kind}{a.kind === 'quiz' ? ` · ${a.detail?.score}/${a.detail?.total}${a.detail?.passed ? ' passed' : ''}` : ''}{a.kind === 'step' ? ` · ${a.detail?.app}` : ''}{a.kind === 'access' ? ` · ${a.detail?.returned ? 'returned' : 'given'} · ${a.detail?.kind} · ${a.detail?.place}${a.detail?.label ? ' · ' + a.detail.label : ''}` : ''}{a.kind === 'training_inspection' ? ` · clean ${a.detail?.n}/${a.detail?.of} · ${a.detail?.unit}` : ''}{a.kind === 'reset' ? ` · ${(a.detail?.items || []).map(titleOf).join(', ')}` : ''}{a.detail?.itemId ? ` · ${titleOf(a.detail.itemId)}` : ''}</span>
            <span className="text-muted/80 shrink-0">{a.by || 'them'}</span>
          </div>
        ))}</Card>
      )}
    </>
  )
}

