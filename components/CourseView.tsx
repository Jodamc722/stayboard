'use client'
// THE COURSE (Jon, 2026-12-07: "the learning module feels clunky, let's redo them, make it much, much nicer
// and more professional"). One person's training, rebuilt around three ideas:
//
//   1. ONE THING AT A TIME. The list shows where you are; a lesson opens in its own full screen with nothing
//      else on it: read (or watch), then the quiz one question per screen, then a clear result.
//   2. ALWAYS KNOW WHERE YOU ARE. A course bar on top (lessons done, percent, "Continue"), a progress line in
//      every lesson, "Next lesson" when one is finished.
//   3. READS LIKE A PRINTED GUIDE. Numbered sections, short lines, generous spacing, reading time.
//
// Used on the person's own portal (they can act) and in the manager's view of a person (read only).
import { useEffect, useState, type ReactNode } from 'react'
import { Bell, Check, Play, FileText, ChevronRight, ChevronLeft, X, Loader2, Clock, Award, RotateCcw, PenLine, Smartphone, Circle, Lock } from 'lucide-react'
import type { Profile, TrainingRow, Lang, Act } from '@/components/MemberProfile'
import { AppLogo, StoreLinks, InstallGuide, InstallSheet, appOfHeading } from '@/components/InstallGuide'

// STAY BRAND (Jon 12-17): titles in the display face (Julius Sans One in the Stay theme), one weight only, never
// faux-bold; numbers stay in Montserrat (see `figure`).
// v3 (Mia 12-17): Julius only for greetings and page titles; card titles are Montserrat semibold.
const serif: React.CSSProperties = { fontFamily: "'Montserrat', system-ui, sans-serif", fontWeight: 600, letterSpacing: '0' }
const figure: React.CSSProperties = { fontFamily: "'Montserrat', system-ui, sans-serif", fontVariantNumeric: 'tabular-nums lining-nums', letterSpacing: '-0.01em' }
const tx = (o: { en: string | null; es: string | null }, lang: Lang) => (lang === 'es' && o.es ? o.es : o.en) || ''
const day = (ymd: string | null, lang: Lang) => ymd ? new Date(ymd.slice(0, 10) + 'T12:00:00').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric' }) : ''
const finishedRow = (i: TrainingRow) => !!i.assignment?.completedAt && (!i.quiz || !!i.quiz.passedAt)
const minutes = (i: TrainingRow, lang: Lang) => {
  if (i.kind === 'video' && i.durationSec) return Math.max(1, Math.round(i.durationSec / 60))
  const words = tx(i.body, lang).split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(words / 180) + (i.quiz ? 1 : 0))
}

const APPS: { key: string; label: string; how: { en: string; es: string } }[] = [
  { key: 'homebase', label: 'Homebase', how: { en: 'Your schedule and hours. Clock in when you start, clock out when you finish.', es: 'Tu horario y horas. Marca entrada al empezar y salida al terminar.' } },
  { key: 'breezeway', label: 'Breezeway', how: { en: 'Your tasks: every clean, inspection and job.', es: 'Tus tareas: cada limpieza, inspección y trabajo.' } },
  { key: 'slack', label: 'Slack', how: { en: 'How the team talks. Add your photo, role, email and phone.', es: 'Cómo habla el equipo. Agrega tu foto, puesto, correo y teléfono.' } },
  { key: 'lighthouse', label: 'Lighthouse', how: { en: 'This page. Save it to your home screen.', es: 'Esta página. Guárdala en tu pantalla de inicio.' } },
]

const S = {
  en: {
    course: 'Your training', lessons: (d: number, n: number) => `${d} of ${n} lessons done`, cont: 'Continue', start: 'Start', review: 'Review', allDone: 'Training complete', allDoneSub: 'Every lesson and quiz is done. Well done.',
    apps: (n: number) => n === 4 ? 'Your four apps' : n === 3 ? 'Your three apps' : n === 2 ? 'Your two apps' : 'Your apps', appsSub: 'Tap each one once you are set up.', imIn: "I'm in", set: 'Set up',
    module: 'Module', min: 'min', quiz: 'quiz', read: 'Read', watch: 'Watch', due: 'Due', late: 'Late', redo: 'Redo', done: 'Done',
    lessonOf: (a: number, n: number) => `Lesson ${a} of ${n}`, toQuiz: 'Take the quiz', markDone: 'Mark as done', noVideo: 'The video is not ready in this language yet. Read the lesson below.', open: 'Open the video',
    q: (a: number, n: number) => `Question ${a} of ${n}`, next: 'Next', back: 'Back', check: 'Check my answers', passTitle: 'Lesson complete', passSub: 'You got every answer right.', nextLesson: 'Next lesson', backToCourse: 'Back to the course',
    failTitle: 'Almost', failSub: (w: number, n: number) => `${n - w} of ${n} right. Review the lesson and try again.`, reviewLesson: 'Review the lesson', tryAgain: 'Try again', yourAnswer: 'Your answer',
    sign: 'Standards sign-off', signIntro: 'I have read the Stay Hospitality brand standards in this training and I agree to follow them.', typeName: 'Type your full name', signBtn: 'Sign', signed: 'Signed', signLocked: 'Finish every lesson first.',
    other: 'More lessons', managerOnly: 'They do this on their own page.', finished: 'Finished',
  },
  es: {
    course: 'Tu capacitación', lessons: (d: number, n: number) => `${d} de ${n} lecciones listas`, cont: 'Continuar', start: 'Empezar', review: 'Repasar', allDone: 'Capacitación completa', allDoneSub: 'Cada lección y prueba está lista. Bien hecho.',
    apps: (n: number) => n === 4 ? 'Tus cuatro apps' : n === 3 ? 'Tus tres apps' : n === 2 ? 'Tus dos apps' : 'Tus apps', appsSub: 'Toca cada una cuando ya estés dentro.', imIn: 'Ya estoy', set: 'Listo',
    module: 'Módulo', min: 'min', quiz: 'prueba', read: 'Leer', watch: 'Ver', due: 'Para', late: 'Vencida', redo: 'Repetir', done: 'Lista',
    lessonOf: (a: number, n: number) => `Lección ${a} de ${n}`, toQuiz: 'Hacer la prueba', markDone: 'Marcar como lista', noVideo: 'El video aún no está listo en este idioma. Lee la lección abajo.', open: 'Abrir el video',
    q: (a: number, n: number) => `Pregunta ${a} de ${n}`, next: 'Siguiente', back: 'Atrás', check: 'Revisar mis respuestas', passTitle: 'Lección completa', passSub: 'Todas tus respuestas son correctas.', nextLesson: 'Siguiente lección', backToCourse: 'Volver al curso',
    failTitle: 'Casi', failSub: (w: number, n: number) => `${n - w} de ${n} correctas. Repasa la lección e intenta otra vez.`, reviewLesson: 'Repasar la lección', tryAgain: 'Intentar otra vez', yourAnswer: 'Tu respuesta',
    sign: 'Firma de estándares', signIntro: 'He leído los estándares de marca de Stay Hospitality en esta capacitación y acepto seguirlos.', typeName: 'Escribe tu nombre completo', signBtn: 'Firmar', signed: 'Firmado', signLocked: 'Termina primero todas las lecciones.',
    other: 'Más lecciones', managerOnly: 'Esto lo hace en su propia página.', finished: 'Terminada',
  },
}

/** A lesson's words as a printed guide: "1. A HEADING IN CAPITALS" opens a numbered section, "•" lines are points. */
function Prose({ text, lang }: { text: string; lang: Lang }) {
  type Sec = { n: string | null; head: string | null; lines: string[] }
  const secs: Sec[] = [{ n: null, head: null, lines: [] }]
  for (const raw of text.split('\n')) {
    const l = raw.trim()
    if (!l) { secs[secs.length - 1].lines.push(''); continue }
    const letters = l.replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g, '')
    if (letters.length >= 3 && letters === letters.toUpperCase() && l.length < 80) {
      const m = l.match(/^(\d+)[.)]\s*(.*)$/)
      const head = (m ? m[2] : l).toLowerCase().replace(/(^|[.!?]\s+)([a-záéíóúñü])/g, (_, a, b) => a + b.toUpperCase())
      secs.push({ n: m ? m[1] : String(secs.length), head, lines: [] })
    } else secs[secs.length - 1].lines.push(l)
  }
  return (
    <div className="space-y-7">
      {secs.filter(s => s.head || s.lines.some(Boolean)).map((s, si) => {
        // A section about one of the four apps opens with that app's logo, and ends with how to get it.
        const app = s.head ? appOfHeading(s.head) : null
        const rest = app && s.head ? s.head.replace(/^\S+\s*[—–:-]*\s*/, '') : ''
        return (
        <section key={si}>
          {s.head ? (
            <div className="flex items-center gap-3 mb-3">
              {app ? <AppLogo app={app} size={40} /> : s.n ? <span className="shrink-0 w-8 h-8 rounded-full bg-brand-600 text-white inline-flex items-center justify-center text-[14px] font-semibold" style={figure}>{s.n}</span> : null}
              {app ? <h3 className="leading-tight"><span className="block text-[19px] font-semibold text-ink" style={serif}>{app[0].toUpperCase() + app.slice(1)}</span>{rest ? <span className="block text-[13px] text-muted mt-0.5">{rest[0].toUpperCase() + rest.slice(1)}</span> : null}</h3>
                : <h3 className="text-[19px] font-semibold text-ink leading-tight" style={serif}>{s.head}</h3>}
            </div>
          ) : null}
          <div className={`space-y-2.5 text-[16px] leading-[1.6] text-ink ${app ? 'pl-[52px]' : s.n ? 'pl-11' : ''}`}>
            {s.lines.map((l, li) => !l ? null : /^[•\-]\s/.test(l)
              ? <p key={li} className="flex gap-3"><span className="mt-[0.62em] w-1.5 h-1.5 rounded-full bg-brand-600 shrink-0" /><span>{l.replace(/^[•\-]\s*/, '')}</span></p>
              : <p key={li} className={!s.head && si === 0 ? 'text-[17px] text-ink/80' : ''}>{l}</p>)}
            {app && app !== 'lighthouse' ? <StoreLinks app={app} lang={lang} /> : null}
          </div>
          {app === 'lighthouse' ? <div className="mt-4"><InstallGuide lang={lang} /></div> : null}
        </section>
        )
      })}
    </div>
  )
}

function Ring({ pct, size = 64 }: { pct: number; size?: number }) {
  const r = (size - 8) / 2, c = 2 * Math.PI * r
  return (
    <svg width={size} height={size} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="6" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, pct)))} style={{ transition: 'stroke-dashoffset .6s ease' }} />
    </svg>
  )
}

// ---------------------------------------------------------------- the lesson, full screen
function Player({ item, index, total, moduleTitle, data, lang, canAct, act, onChanged, onClose, onNext }: {
  item: TrainingRow; index: number; total: number; moduleTitle: string; data: Profile; lang: Lang; canAct: boolean; act: Act; onChanged: () => void; onClose: () => void; onNext: (() => void) | null
}) {
  const t = S[lang]
  const qs = item.quiz?.questions || []
  const [stage, setStage] = useState<'read' | 'quiz' | 'pass' | 'fail'>('read')
  const [qi, setQi] = useState(0)
  const [answers, setAnswers] = useState<number[]>([])
  const [wrong, setWrong] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const finished = finishedRow(item)
  const url = item.url[lang] || item.url.en || item.url.es
  const external = !!url && !/supabase\.co\/storage/.test(url) && !/\.(mp4|m4v|mov|webm)(\?|$)/i.test(url)
  const body = tx(item.body, lang)
  useEffect(() => { const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = prev } }, [])
  useEffect(() => { if (canAct) act({ action: 'view', itemId: item.id, lang }).catch(() => {}) }, [item.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    setBusy(true); setErr('')
    try {
      const r = await act({ action: 'quiz', itemId: item.id, answers, lang })
      if (r.passed) { setStage('pass'); onChanged() } else { setWrong(r.wrong || []); setStage('fail') }
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(false) }
  }
  const markDone = async () => { setBusy(true); setErr(''); try { await act({ action: 'complete', itemId: item.id, lang }); setStage('pass'); onChanged() } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(false) } }
  const startQuiz = () => { setAnswers([]); setWrong([]); setQi(0); setStage('quiz') }
  const steps = 1 + qs.length
  const at = stage === 'read' ? 1 : stage === 'quiz' ? 2 + qi : steps
  const q = qs[qi]
  const opts = q ? ((lang === 'es' && q.options.es) || q.options.en) : []
  const Bar = ({ children }: { children: ReactNode }) => <div className="shrink-0 border-t border-line bg-white px-4 py-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}><div className="max-w-xl mx-auto flex gap-2">{children}</div></div>
  const Primary = ({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled?: boolean }) => <button type="button" onClick={onClick} disabled={disabled} className="flex-1 inline-flex items-center justify-center gap-2 rounded-2xl bg-brand-600 text-white py-3.5 text-[15.5px] font-semibold disabled:opacity-40">{children}</button>
  const Ghost = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button type="button" onClick={onClick} className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-ink/20 bg-white text-ink px-4 py-3.5 text-[15px] font-semibold">{children}</button>

  return (
    <div className="fixed inset-0 z-[80] bg-white flex flex-col" style={{ fontFamily: "'Montserrat',system-ui,sans-serif" }}>
      <header className="shrink-0 border-b border-line">
        <div className="max-w-xl mx-auto px-4 h-14 flex items-center gap-3">
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 -ml-1.5 rounded-full inline-flex items-center justify-center text-ink/70 hover:bg-brand-50"><X size={20} /></button>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-[#5E6470] truncate">{moduleTitle}</div>
            <div className="text-[12.5px] text-ink/80">{t.lessonOf(index + 1, total)}</div>
          </div>
          {finished ? <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 text-brand-600 text-[11.5px] font-semibold px-2.5 py-1"><Check size={12} /> {t.done}</span> : null}
        </div>
        <div className="h-1 bg-brand-50"><div className="h-full bg-brand-600 transition-all duration-500" style={{ width: `${(at / steps) * 100}%` }} /></div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-xl mx-auto px-5 py-7">
          {stage === 'read' ? <>
            <div className="flex items-center gap-2 text-[12px] text-muted font-medium">
              <span className="inline-flex items-center gap-1"><Clock size={13} /> {minutes(item, lang)} {t.min}</span>
              {qs.length ? <span>· {qs.length} {qs.length === 1 ? (lang === 'es' ? 'pregunta' : 'question') : (lang === 'es' ? 'preguntas' : 'questions')}</span> : null}
            </div>
            <h1 className="text-[30px] leading-[1.15] font-semibold text-ink mt-2" style={serif}>{tx(item.title, lang)}</h1>
            {tx(item.summary, lang) ? <p className="text-[16px] text-ink/70 mt-2.5 leading-relaxed">{tx(item.summary, lang)}</p> : null}
            <div className="h-px bg-brand-100 my-6" />
            {item.kind === 'video' && (url || !body) ? (
              <div className="rounded-2xl overflow-hidden bg-black mb-7">
                {url ? (external
                  ? <a href={url} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 p-8 text-white text-[15px] font-semibold"><Play size={18} /> {t.open}</a>
                  : <video key={url} controls playsInline preload="metadata" className="w-full bg-black" src={url} />)
                  : <div className="p-6 text-center text-white/80 text-[14px]">{t.noVideo}</div>}
              </div>
            ) : null}
            {body ? <Prose text={body} lang={lang} /> : null}
          </> : null}

          {stage === 'quiz' && q ? <>
            <div className="text-[13px] font-semibold text-[#5E6470]">{t.q(qi + 1, qs.length)}</div>
            <h2 className="text-[24px] leading-snug font-semibold text-ink mt-2 mb-6" style={serif}>{tx(q.q, lang)}</h2>
            <div className="space-y-2.5">
              {opts.map((o, oi) => {
                const on = answers[qi] === oi
                return (
                  <button key={oi} type="button" onClick={() => { const a = answers.slice(); a[qi] = oi; setAnswers(a) }} className={`w-full text-left rounded-2xl border-2 px-4 py-4 text-[16px] leading-snug flex items-center gap-3 transition ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink hover:border-brand-300'}`}>
                    <span className={`shrink-0 w-7 h-7 rounded-full inline-flex items-center justify-center text-[13px] font-bold ${on ? 'bg-white text-ink' : 'bg-brand-50 text-ink/70'}`}>{String.fromCharCode(65 + oi)}</span>
                    <span>{o}</span>
                  </button>
                )
              })}
            </div>
          </> : null}

          {stage === 'pass' ? (
            <div className="text-center py-10">
              <span className="inline-flex w-20 h-20 rounded-full bg-brand-600 text-white items-center justify-center"><Award size={38} /></span>
              <h2 className="text-[30px] font-semibold text-ink mt-5" style={serif}>{t.passTitle}</h2>
              <p className="text-[16px] text-ink/70 mt-2">{qs.length ? t.passSub : tx(item.title, lang)}</p>
            </div>
          ) : null}

          {stage === 'fail' ? <>
            <h2 className="text-[28px] font-semibold text-ink" style={serif}>{t.failTitle}</h2>
            <p className="text-[16px] text-ink/70 mt-1.5 mb-6">{t.failSub(wrong.length, qs.length)}</p>
            <div className="space-y-2.5">
              {qs.map((qq, i) => {
                const bad = wrong.indexOf(i) >= 0
                const oo = (lang === 'es' && qq.options.es) || qq.options.en
                return (
                  <div key={i} className={`rounded-2xl border px-4 py-3 ${bad ? 'border-rose-200 bg-rose-50' : 'border-brand-100 bg-brand-50'}`}>
                    <p className="text-[14.5px] font-semibold text-ink flex items-start gap-2">{bad ? <X size={16} className="text-rose-600 shrink-0 mt-0.5" /> : <Check size={16} className="text-brand-600 shrink-0 mt-0.5" />}<span>{tx(qq.q, lang)}</span></p>
                    <p className="text-[13px] text-ink/70 mt-1 pl-6">{t.yourAnswer}: {oo[answers[i]] ?? '—'}</p>
                  </div>
                )
              })}
            </div>
          </> : null}
          {err ? <p className="text-[13.5px] text-rose-600 mt-4">{err}</p> : null}
        </div>
      </div>

      {stage === 'read' ? (
        <Bar>
          {!canAct ? <span className="flex-1 text-center text-[13px] text-muted py-3">{finished ? `${t.finished} ${day(item.assignment?.completedAt || item.quiz?.passedAt || null, lang)}` : t.managerOnly}</span>
            : qs.length && !item.quiz?.passedAt ? <Primary onClick={startQuiz}>{t.toQuiz} <ChevronRight size={17} /></Primary>
            : !finished ? <Primary onClick={markDone} disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={17} />} {t.markDone}</Primary>
            : onNext ? <Primary onClick={onNext}>{t.nextLesson} <ChevronRight size={17} /></Primary>
            : <Primary onClick={onClose}>{t.backToCourse}</Primary>}
        </Bar>
      ) : null}
      {stage === 'quiz' ? (
        <Bar>
          <Ghost onClick={() => qi === 0 ? setStage('read') : setQi(qi - 1)}><ChevronLeft size={16} /> {t.back}</Ghost>
          {qi < qs.length - 1
            ? <Primary onClick={() => setQi(qi + 1)} disabled={answers[qi] == null}>{t.next} <ChevronRight size={17} /></Primary>
            : <Primary onClick={submit} disabled={busy || qs.some((_, i) => answers[i] == null)}>{busy ? <Loader2 size={16} className="animate-spin" /> : null} {t.check}</Primary>}
        </Bar>
      ) : null}
      {stage === 'pass' ? <Bar>{onNext ? <><Ghost onClick={onClose}>{t.backToCourse}</Ghost><Primary onClick={onNext}>{t.nextLesson} <ChevronRight size={17} /></Primary></> : <Primary onClick={onClose}>{t.backToCourse}</Primary>}</Bar> : null}
      {stage === 'fail' ? <Bar><Ghost onClick={() => setStage('read')}>{t.reviewLesson}</Ghost><Primary onClick={startQuiz}><RotateCcw size={16} /> {t.tryAgain}</Primary></Bar> : null}
    </div>
  )
}

// ---------------------------------------------------------------- the course
/** v3 Learn (Mia 12-17): what is due this week on top, then the course as module rows with bars; the lessons of a
 * module show when it is opened, finished ones folded. No navy course bar (the tab header has the ring) and no apps
 * grid (Setup and Me have those). `due` comes from the portal so the badge, Home and this list agree. */
export type DueNotice = { id: string; title: { en: string; es: string | null }; dueOn: string | null; items?: { id: string; title: { en: string; es: string | null }; done: boolean }[] }
export function CourseView({ data, lang, mode, act, onChanged, look = 'classic', due, onNotice }: { data: Profile; lang: Lang; mode: 'self' | 'manager'; act: Act; onChanged: () => void; look?: 'classic' | 'v3'; due?: { training: TrainingRow[]; notices: DueNotice[] }; onNotice?: (id: string) => void }) {
  const t = S[lang]
  const canAct = mode === 'self'
  const [openId, setOpenId] = useState<string | null>(null)
  const [guide, setGuide] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [err, setErr] = useState('')
  const byId: Record<string, TrainingRow> = {}
  for (const r of data.training) byId[r.id] = r
  const mods = (data.modules || []).map(m => ({ ...m, rows: m.itemIds.map(id => byId[id]).filter(Boolean) as TrainingRow[] })).filter(m => m.rows.length)
  const inMods: Record<string, boolean> = {}
  for (const m of mods) for (const r of m.rows) inMods[r.id] = true
  const loose = data.training.filter(i => !inMods[i.id] && (i.assignment || i.onTrack))
  const order: { row: TrainingRow; module: string }[] = []
  for (const m of mods) for (const r of m.rows) order.push({ row: r, module: tx(m.title, lang) })
  for (const r of loose) order.push({ row: r, module: t.other })
  const total = order.length, doneN = order.filter(o => finishedRow(o.row)).length
  const nextUp = order.find(o => !finishedRow(o.row)) || null
  const at = openId ? order.findIndex(o => o.row.id === openId) : -1
  const open = at >= 0 ? order[at] : null
  const after = at >= 0 ? order.slice(at + 1).find(o => !finishedRow(o.row)) || null : null
  const run = async (k: string, body: Record<string, any>) => { setBusy(k); setErr(''); try { await act(body); onChanged() } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(null) } }
  // Their role decides which apps they need (Training → Course → Role paths).
  const need = (data.onboarding as any).appsNeeded as string[] | undefined
  const myApps = need && need.length ? APPS.filter(a => need.indexOf(a.key) >= 0) : APPS
  const appsOn = myApps.filter(a => data.onboarding.apps[a.key]).length

  const Row = ({ r, n }: { r: TrainingRow; n: number }) => {
    const fin = finishedRow(r)
    const late = !!r.assignment?.dueOn && !fin && r.assignment.dueOn < data.today
    const current = nextUp?.row.id === r.id
    return (
      <button type="button" onClick={() => setOpenId(r.id)} className={`w-full text-left flex items-center gap-3.5 px-4 py-3.5 transition hover:bg-app ${current ? 'bg-app' : ''}`}>
        <span className={`shrink-0 w-9 h-9 rounded-full inline-flex items-center justify-center text-[13px] font-semibold ${fin ? 'bg-brand-600 text-white' : current ? 'bg-brand-600 text-white' : 'bg-white border border-ink/20 text-muted'}`}>{fin ? <Check size={16} /> : n}</span>
        <span className="flex-1 min-w-0">
          <span className={`block text-[15px] font-semibold leading-snug ${fin ? 'text-muted' : 'text-ink'}`}>{tx(r.title, lang)}</span>
          <span className="flex items-center gap-1.5 flex-wrap text-[12px] text-muted mt-0.5">
            <span className="inline-flex items-center gap-1">{r.kind === 'video' && (r.url.en || r.url.es) ? <Play size={11} /> : <FileText size={11} />}{minutes(r, lang)} {t.min}</span>
            {r.quiz ? <span>· {t.quiz}{r.quiz.passedAt ? ' ✓' : ''}</span> : null}
            {(r.assignment?.reason === 'retraining' || r.assignment?.reason === 'notice') && !fin ? <span className="rounded-full bg-brand-50 text-brand-600 font-semibold px-1.5">{t.redo}</span> : null}
            {fin ? <span>· {day(r.assignment?.completedAt || r.quiz?.passedAt || null, lang)}</span> : late ? <span className="text-brand-600 font-semibold">· {t.late} {day(r.assignment!.dueOn, lang)}</span> : r.assignment?.dueOn ? <span>· {t.due} {day(r.assignment.dueOn, lang)}</span> : null}
          </span>
        </span>
        {current && canAct ? <span className="shrink-0 rounded-full bg-brand-600 text-white text-[12px] font-semibold px-3 py-1.5">{doneN ? t.cont : t.start}</span> : <ChevronRight size={18} className="shrink-0 text-muted/50" />}
      </button>
    )
  }
  let counter = 0

  if (look === 'v3') return (
    <V3 data={data} lang={lang} canAct={canAct} mods={mods} loose={loose} order={order} nextUp={nextUp} due={due} onNotice={onNotice}
      onOpen={setOpenId} name={name} setName={setName} busy={busy} err={err} sign={() => run('sign', { action: 'sign', name })}
      player={open ? <Player key={open.row.id} item={open.row} index={at} total={total} moduleTitle={open.module} data={data} lang={lang} canAct={canAct} act={act} onChanged={onChanged}
        onClose={() => setOpenId(null)} onNext={after ? () => setOpenId(after.row.id) : null} /> : null} />
  )

  return (
    <div className="mt-4">
      {/* the course bar */}
      <div className="rounded-3xl bg-brand-600 text-white px-5 py-5 flex flex-wrap sm:flex-nowrap items-center gap-4">
        <span className="relative shrink-0"><Ring pct={total ? doneN / total : 0} /><span className="absolute inset-0 flex items-center justify-center text-[15px] font-semibold">{total ? Math.round(doneN / total * 100) : 0}%</span></span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-white/70">{t.course}</div>
          {nextUp ? <>
            <div className="text-[20px] font-semibold leading-tight mt-0.5 line-clamp-2" style={serif}>{tx(nextUp.row.title, lang)}</div>
            <div className="text-[12.5px] text-white/60 mt-1">{t.lessons(doneN, total)}</div>
          </> : <>
            <div className="text-[20px] font-semibold leading-tight mt-0.5" style={serif}>{t.allDone}</div>
            <div className="text-[12.5px] text-white/60 mt-1">{total ? t.allDoneSub : ''}</div>
          </>}
        </div>
        {nextUp && canAct ? <button type="button" onClick={() => setOpenId(nextUp.row.id)} className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-1 rounded-full bg-white text-brand-600 px-4 py-2.5 text-[13.5px] font-semibold">{doneN ? t.cont : t.start} <ChevronRight size={15} /></button> : null}
      </div>

      {/* the four apps */}
      <section className="mt-5 rounded-3xl border border-line bg-white overflow-hidden">
        <div className="px-4 pt-4 pb-2 flex items-center gap-3">
          <span className="w-9 h-9 rounded-full bg-brand-50 inline-flex items-center justify-center text-ink/80"><Smartphone size={17} /></span>
          <div className="flex-1"><div className="text-[16px] font-semibold text-ink">{t.apps(myApps.length)}</div><div className="text-[12px] text-muted">{appsOn}/{myApps.length} · {t.appsSub}</div></div>
        </div>
        <div className="grid grid-cols-2 gap-2 p-3 pt-1">
          {myApps.map(a => {
            const on = !!data.onboarding.apps[a.key]
            return (
              <button key={a.key} type="button" disabled={!!busy || !data.migrated} onClick={() => run('app:' + a.key, { action: 'app', app: a.key, on: !on })} title={a.how[lang]} className={`text-left rounded-2xl border px-3 py-2.5 transition ${on ? 'border-brand-100 bg-brand-50' : 'border-line bg-white hover:border-brand-300'}`}>
                <span className="flex items-center gap-1.5"><AppLogo app={a.key} size={24} /><span className="text-[13px] font-semibold text-ink flex-1 min-w-0 whitespace-nowrap">{a.label}</span><span className={`shrink-0 w-5 h-5 rounded-full inline-flex items-center justify-center ${on ? 'bg-brand-600 text-white' : 'border border-ink/20 text-transparent'}`}>{busy === 'app:' + a.key ? <Loader2 size={11} className="animate-spin text-muted" /> : <Check size={12} />}</span></span>
                <span className="block text-[11.5px] text-muted mt-1 leading-snug line-clamp-2">{a.how[lang]}</span>
              </button>
            )
          })}
        </div>
        <button type="button" onClick={() => setGuide(true)} className="w-full border-t border-line/70 px-4 py-3 flex items-center gap-3 text-left hover:bg-app">
          <AppLogo app="lighthouse" size={28} />
          <span className="flex-1 min-w-0"><span className="block text-[14px] font-semibold text-ink">{lang === 'es' ? 'Guarda Lighthouse en tu teléfono' : 'Save Lighthouse to your phone'}</span><span className="block text-[12px] text-muted">{lang === 'es' ? 'Paso a paso, iPhone y Android' : 'Step by step, iPhone and Android'}</span></span>
          <ChevronRight size={18} className="text-muted/50 shrink-0" />
        </button>
      </section>

      {/* modules */}
      {mods.map((m, mi) => {
        const d = m.rows.filter(finishedRow).length, complete = d === m.rows.length
        return (
          <section key={m.id} className="mt-4 rounded-3xl border border-line bg-white overflow-hidden">
            <div className="px-4 pt-4 pb-3 flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-semibold text-[#5E6470]">{t.module} {mi + 1}</div>
                <div className="text-[19px] font-semibold text-ink leading-tight mt-0.5" style={serif}>{tx(m.title, lang)}</div>
                {tx(m.summary, lang) ? <div className="text-[12.5px] text-muted mt-1 leading-snug">{tx(m.summary, lang)}</div> : null}
              </div>
              <span className={`shrink-0 rounded-full text-[11.5px] font-semibold px-2.5 py-1 ${complete ? 'bg-brand-50 text-brand-600' : 'bg-brand-50 text-ink/70'}`}>{complete ? <span className="inline-flex items-center gap-1"><Check size={12} /> {t.done}</span> : `${d}/${m.rows.length}`}</span>
            </div>
            <div className="divide-y divide-line/70 border-t border-line/70">{m.rows.map(r => <Row key={r.id} r={r} n={++counter} />)}</div>
          </section>
        )
      })}
      {loose.length ? (
        <section className="mt-4 rounded-3xl border border-line bg-white overflow-hidden">
          <div className="px-4 pt-4 pb-3 text-[19px] font-semibold text-ink" style={serif}>{t.other}</div>
          <div className="divide-y divide-line/70 border-t border-line/70">{loose.map(r => <Row key={r.id} r={r} n={++counter} />)}</div>
        </section>
      ) : null}

      {/* the sign-off */}
      <section className="mt-4 rounded-3xl border border-line bg-white px-4 py-4">
        <div className="flex items-center gap-3">
          <span className={`w-9 h-9 rounded-full inline-flex items-center justify-center ${data.onboarding.ack ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink/80'}`}>{data.onboarding.ack ? <Check size={17} /> : <PenLine size={16} />}</span>
          <div className="flex-1 min-w-0"><div className="text-[16px] font-semibold text-ink">{t.sign}</div>
            {data.onboarding.ack ? <div className="text-[12.5px] text-muted">{t.signed}: <b className="text-ink">{data.onboarding.ack.name}</b> · {day(data.onboarding.ack.at, lang)}</div> : null}</div>
        </div>
        {!data.onboarding.ack ? (canAct && data.migrated ? (
          nextUp ? <p className="mt-3 text-[13px] text-muted flex items-center gap-2"><Lock size={13} /> {t.signLocked}</p> : (
            <div className="mt-3 space-y-2.5">
              <p className="text-[14px] text-ink/80 leading-relaxed">{t.signIntro}</p>
              <input value={name} onChange={e => setName(e.target.value)} placeholder={t.typeName} autoComplete="name" className="w-full rounded-2xl border border-ink/20 px-4 py-3 text-[16px]" />
              <button type="button" disabled={!!busy || name.trim().split(/\s+/).length < 2} onClick={() => run('sign', { action: 'sign', name })} className="w-full rounded-2xl bg-brand-600 text-white py-3.5 text-[15px] font-semibold disabled:opacity-40 inline-flex items-center justify-center gap-2">{busy === 'sign' ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />} {t.signBtn}</button>
            </div>
          )
        ) : <p className="mt-2 text-[13px] text-muted flex items-center gap-2"><Circle size={12} /> {canAct ? '' : t.managerOnly}</p>) : null}
      </section>
      {err ? <p className="text-[13px] text-rose-600 mt-3 px-1">{err}</p> : null}

      {guide ? <InstallSheet lang={lang} onClose={() => setGuide(false)} /> : null}
      {open ? <Player key={open.row.id} item={open.row} index={at} total={total} moduleTitle={open.module} data={data} lang={lang} canAct={canAct} act={act} onChanged={onChanged}
        onClose={() => setOpenId(null)} onNext={after ? () => setOpenId(after.row.id) : null} /> : null}
    </div>
  )
}

// ---------------------------------------------------------------- v3 layout (Team portal Learn tab)
const V3T = {
  en: { due: 'Due this week', nothingDue: 'Nothing due this week', course: 'Your course', of: (a: number, n: number) => `${a} of ${n} lessons`, start: 'Start', cont: 'Continue', open: 'Open', notice: 'Notice', dueOn: 'due', late: 'late since', finished: (n: number) => (n === 1 ? 'Show 1 finished lesson' : `Show ${n} finished lessons`), hide: 'Hide finished', sign: 'Sign the standards', after: (n: number) => `After module ${n}`, afterAll: 'After every lesson', ready: 'Ready to sign', signed: 'Signed' },
  es: { due: 'Para esta semana', nothingDue: 'Nada pendiente esta semana', course: 'Tu curso', of: (a: number, n: number) => `${a} de ${n} lecciones`, start: 'Empezar', cont: 'Continuar', open: 'Abrir', notice: 'Aviso', dueOn: 'para el', late: 'vencida desde', finished: (n: number) => (n === 1 ? 'Ver 1 lección terminada' : `Ver ${n} lecciones terminadas`), hide: 'Ocultar terminadas', sign: 'Firmar los estándares', after: (n: number) => `Después del módulo ${n}`, afterAll: 'Después de todas las lecciones', ready: 'Lista para firmar', signed: 'Firmado' },
}
const v3Shadow = 'shadow-[0_1px_3px_rgba(10,23,95,0.08),0_4px_14px_rgba(10,23,95,0.05)]'
const dayLong = (ymd: string, lang: Lang) => new Date(ymd.slice(0, 10) + 'T12:00:00').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric' })

function V3({ data, lang, canAct, mods, loose, order, nextUp, due, onNotice, onOpen, name, setName, busy, err, sign, player }: {
  data: Profile; lang: Lang; canAct: boolean; mods: { id: string; title: { en: string; es: string | null }; summary: { en: string | null; es: string | null }; rows: TrainingRow[] }[]; loose: TrainingRow[]
  order: { row: TrainingRow; module: string }[]; nextUp: { row: TrainingRow; module: string } | null; due?: { training: TrainingRow[]; notices: DueNotice[] }; onNotice?: (id: string) => void
  onOpen: (id: string) => void; name: string; setName: (s: string) => void; busy: string | null; err: string; sign: () => void; player: ReactNode
}) {
  const t = S[lang], w = V3T[lang]
  const groups = [...mods.map(m => ({ id: m.id, title: tx(m.title as any, lang), summary: tx(m.summary as any, lang), rows: m.rows })), ...(loose.length ? [{ id: '_loose', title: t.other, summary: '', rows: loose }] : [])]
  const curGroup = nextUp ? groups.find(g => g.rows.some(r => r.id === nextUp.row.id))?.id || null : null
  const [openG, setOpenG] = useState<string | null>(curGroup)
  const [showDone, setShowDone] = useState<Record<string, boolean>>({})
  const anyStarted = order.some(o => finishedRow(o.row))
  const meta = (r: TrainingRow) => {
    const late = !!r.assignment?.dueOn && r.assignment.dueOn < data.today
    return [`${minutes(r, lang)} ${t.min}`, r.quiz ? t.quiz : '', r.assignment?.dueOn ? `${late ? w.late : w.dueOn} ${dayLong(r.assignment.dueOn, lang)}` : ''].filter(Boolean).join(' · ')
  }
  const dueT = due?.training || [], dueN = due?.notices || []
  const lastMod = groups.length
  return (
    <div>
      <h2 className="text-[18px] font-semibold text-ink mt-6 mb-2.5 px-0.5">{w.due}</h2>
      {dueT.length || dueN.length ? (
        <div className={`rounded-[18px] bg-white ${v3Shadow} overflow-hidden divide-y divide-[#F2ECE2]`}>
          {dueT.map(r => (
            <button key={r.id} type="button" onClick={() => onOpen(r.id)} className="w-full text-left flex items-center gap-3 px-4 py-3.5">
              <span className="w-10 h-10 rounded-xl bg-[#E8EAF4] text-brand-600 inline-flex items-center justify-center shrink-0">{r.kind === 'video' ? <Play size={18} /> : <FileText size={18} />}</span>
              <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold text-ink leading-snug">{tx(r.title, lang)}</span><span className={`block text-[13px] ${r.assignment?.dueOn && r.assignment.dueOn < data.today ? 'text-[#B42318] font-semibold' : 'text-[#5E6470]'}`}>{meta(r)}</span></span>
              {canAct ? <span className="shrink-0 rounded-full bg-brand-600 text-white text-[13px] font-bold px-3.5 py-1.5">{w.start}</span> : <ChevronRight size={18} className="shrink-0 text-[#A4A9B6]" />}
            </button>
          ))}
          {dueN.map(n => (
            <button key={n.id} type="button" onClick={() => onNotice?.(n.id)} className="w-full text-left flex items-center gap-3 px-4 py-3.5">
              <span className="w-10 h-10 rounded-xl bg-[#F3EADB] text-brand-600 inline-flex items-center justify-center shrink-0"><Bell size={18} /></span>
              <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold text-ink leading-snug">{(lang === 'es' && n.title.es) || n.title.en}</span><span className="block text-[13px] text-[#5E6470]">{[w.notice, (n.items || []).filter(i => !i.done).map(i => (lang === 'es' && i.title.es) || i.title.en).join(', '), n.dueOn ? `${w.dueOn} ${dayLong(n.dueOn, lang)}` : ''].filter(Boolean).join(' · ')}</span></span>
              <span className="shrink-0 rounded-full border-[1.5px] border-brand-600 text-brand-600 text-[13px] font-bold px-3.5 py-1">{w.open}</span>
            </button>
          ))}
        </div>
      ) : <div className={`rounded-[18px] bg-white ${v3Shadow} px-4 py-3.5 text-[15px] text-[#5E6470]`}>{w.nothingDue}</div>}

      <h2 className="text-[18px] font-semibold text-ink mt-6 mb-2.5 px-0.5">{w.course}</h2>
      <div className={`rounded-[18px] bg-white ${v3Shadow} overflow-hidden divide-y divide-[#F2ECE2]`}>
        {groups.map((g, gi) => {
          const d = g.rows.filter(finishedRow).length, complete = d === g.rows.length, isOpen = openG === g.id
          const fin = g.rows.filter(finishedRow), left = g.rows.filter(r => !finishedRow(r))
          const rows = showDone[g.id] ? g.rows : left
          return (
            <div key={g.id}>
              <button type="button" onClick={() => setOpenG(isOpen ? null : g.id)} aria-expanded={isOpen} className="w-full text-left flex items-center gap-3 px-4 py-3.5">
                <span className={`w-[30px] h-[30px] rounded-full shrink-0 inline-flex items-center justify-center text-[13px] font-bold border-2 border-brand-600 ${complete ? 'bg-brand-600 text-white' : 'text-brand-600'}`}>{complete ? <Check size={15} /> : gi + 1}</span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-semibold text-ink leading-snug">{g.title}</span>
                  <span className="block text-[13px] text-[#5E6470] truncate">{[w.of(d, g.rows.length), !complete && g.summary ? g.summary : ''].filter(Boolean).join(' · ')}</span>
                  {!complete && d > 0 ? <span className="block h-1.5 rounded-full bg-[#F3EADB] mt-2 overflow-hidden"><span className="block h-full rounded-full bg-brand-600" style={{ width: `${(d / g.rows.length) * 100}%` }} /></span> : null}
                </span>
                <ChevronRight size={18} className={`shrink-0 text-[#A4A9B6] transition ${isOpen ? 'rotate-90' : ''}`} />
              </button>
              {isOpen ? (
                <div className="bg-[#FBF7F4] px-3 pb-3">
                  {rows.map(r => {
                    const f = finishedRow(r), cur = nextUp?.row.id === r.id
                    return (
                      <button key={r.id} type="button" onClick={() => onOpen(r.id)} className="w-full text-left flex items-center gap-3 rounded-xl bg-white px-3 py-3 mt-2">
                        <span className={`w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center ${f ? 'bg-brand-600 text-white' : 'bg-[#E8EAF4] text-brand-600'}`}>{f ? <Check size={14} /> : r.kind === 'video' ? <Play size={13} /> : <FileText size={13} />}</span>
                        <span className="flex-1 min-w-0"><span className={`block text-[14.5px] font-semibold leading-snug ${f ? 'text-[#5E6470]' : 'text-ink'}`}>{tx(r.title, lang)}</span><span className="block text-[12.5px] text-[#5E6470]">{meta(r)}</span></span>
                        {cur && canAct ? <span className="shrink-0 rounded-full bg-brand-600 text-white text-[12.5px] font-bold px-3 py-1.5">{anyStarted ? w.cont : w.start}</span> : <ChevronRight size={16} className="shrink-0 text-[#A4A9B6]" />}
                      </button>
                    )
                  })}
                  {fin.length && left.length ? <button type="button" onClick={() => setShowDone({ ...showDone, [g.id]: !showDone[g.id] })} className="mt-2.5 px-1 text-[13px] font-semibold text-brand-600">{showDone[g.id] ? w.hide : w.finished(fin.length)}</button> : null}
                </div>
              ) : null}
            </div>
          )
        })}
        {/* the sign-off, last; locked until every lesson is done */}
        <div>
          <div className="flex items-center gap-3 px-4 py-3.5">
            <span className={`w-[30px] h-[30px] rounded-full shrink-0 inline-flex items-center justify-center text-[13px] font-bold border-2 ${data.onboarding.ack ? 'bg-brand-600 border-brand-600 text-white' : nextUp ? 'border-[#C5C9D4] text-[#A4A9B6]' : 'border-brand-600 text-brand-600'}`}>{data.onboarding.ack ? <Check size={15} /> : nextUp ? <Lock size={13} /> : <PenLine size={13} />}</span>
            <span className="flex-1 min-w-0"><span className={`block text-[15px] font-semibold ${nextUp && !data.onboarding.ack ? 'text-[#9AA0AE]' : 'text-ink'}`}>{w.sign}</span>
              <span className="block text-[13px] text-[#5E6470]">{data.onboarding.ack ? `${w.signed} · ${day(data.onboarding.ack.at, lang)}` : nextUp ? (lastMod ? w.after(lastMod) : w.afterAll) : w.ready}</span></span>
          </div>
          {!data.onboarding.ack && !nextUp && canAct && data.migrated ? (
            <div className="px-4 pb-4 space-y-2.5">
              <p className="text-[14px] text-ink/80 leading-relaxed">{t.signIntro}</p>
              <input value={name} onChange={e => setName(e.target.value)} placeholder={t.typeName} autoComplete="name" className="w-full rounded-2xl border border-ink/20 px-4 py-3 text-[16px]" />
              <button type="button" disabled={!!busy || name.trim().split(/\s+/).length < 2} onClick={sign} className="w-full rounded-2xl bg-brand-600 text-white py-3.5 text-[15px] font-semibold disabled:opacity-40 inline-flex items-center justify-center gap-2">{busy === 'sign' ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />} {t.signBtn}</button>
            </div>
          ) : null}
        </div>
      </div>
      {err ? <p className="text-[13px] text-[#B42318] mt-3 px-1">{err}</p> : null}
      {player}
    </div>
  )
}
