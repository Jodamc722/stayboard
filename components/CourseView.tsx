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
import { Check, Play, FileText, ChevronRight, ChevronLeft, X, Loader2, Clock, Award, RotateCcw, PenLine, Smartphone, Circle, Lock } from 'lucide-react'
import type { Profile, TrainingRow, Lang, Act } from '@/components/MemberProfile'
import { AppLogo, StoreLinks, InstallGuide, InstallSheet, appOfHeading } from '@/components/InstallGuide'

const serif: React.CSSProperties = { fontFamily: "'Playfair Display','Iowan Old Style','Palatino Linotype',Georgia,ui-serif,serif", letterSpacing: '-0.01em' }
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
              {app ? <AppLogo app={app} size={40} /> : s.n ? <span className="shrink-0 w-8 h-8 rounded-full bg-neutral-900 text-white inline-flex items-center justify-center text-[14px] font-semibold" style={serif}>{s.n}</span> : null}
              {app ? <h3 className="leading-tight"><span className="block text-[19px] font-semibold text-neutral-900" style={serif}>{app[0].toUpperCase() + app.slice(1)}</span>{rest ? <span className="block text-[13px] text-neutral-500 mt-0.5">{rest[0].toUpperCase() + rest.slice(1)}</span> : null}</h3>
                : <h3 className="text-[19px] font-semibold text-neutral-900 leading-tight" style={serif}>{s.head}</h3>}
            </div>
          ) : null}
          <div className={`space-y-2.5 text-[16px] leading-[1.6] text-neutral-800 ${app ? 'pl-[52px]' : s.n ? 'pl-11' : ''}`}>
            {s.lines.map((l, li) => !l ? null : /^[•\-]\s/.test(l)
              ? <p key={li} className="flex gap-3"><span className="mt-[0.62em] w-1.5 h-1.5 rounded-full bg-neutral-900 shrink-0" /><span>{l.replace(/^[•\-]\s*/, '')}</span></p>
              : <p key={li} className={!s.head && si === 0 ? 'text-[17px] text-neutral-700' : ''}>{l}</p>)}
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
  const Bar = ({ children }: { children: ReactNode }) => <div className="shrink-0 border-t border-neutral-200 bg-white px-4 py-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}><div className="max-w-xl mx-auto flex gap-2">{children}</div></div>
  const Primary = ({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled?: boolean }) => <button type="button" onClick={onClick} disabled={disabled} className="flex-1 inline-flex items-center justify-center gap-2 rounded-2xl bg-neutral-900 text-white py-3.5 text-[15.5px] font-semibold disabled:opacity-40">{children}</button>
  const Ghost = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button type="button" onClick={onClick} className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-neutral-300 bg-white text-neutral-800 px-4 py-3.5 text-[15px] font-semibold">{children}</button>

  return (
    <div className="fixed inset-0 z-[80] bg-white flex flex-col" style={{ fontFamily: "'Montserrat',system-ui,sans-serif" }}>
      <header className="shrink-0 border-b border-neutral-200">
        <div className="max-w-xl mx-auto px-4 h-14 flex items-center gap-3">
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 -ml-1.5 rounded-full inline-flex items-center justify-center text-neutral-600 hover:bg-neutral-100"><X size={20} /></button>
          <div className="min-w-0 flex-1">
            <div className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-neutral-500 truncate">{moduleTitle}</div>
            <div className="text-[12.5px] text-neutral-700">{t.lessonOf(index + 1, total)}</div>
          </div>
          {finished ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 text-[11.5px] font-semibold px-2.5 py-1"><Check size={12} /> {t.done}</span> : null}
        </div>
        <div className="h-1 bg-neutral-100"><div className="h-full bg-neutral-900 transition-all duration-500" style={{ width: `${(at / steps) * 100}%` }} /></div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-xl mx-auto px-5 py-7">
          {stage === 'read' ? <>
            <div className="flex items-center gap-2 text-[12px] text-neutral-500 font-medium">
              <span className="inline-flex items-center gap-1"><Clock size={13} /> {minutes(item, lang)} {t.min}</span>
              {qs.length ? <span>· {qs.length} {qs.length === 1 ? (lang === 'es' ? 'pregunta' : 'question') : (lang === 'es' ? 'preguntas' : 'questions')}</span> : null}
            </div>
            <h1 className="text-[30px] leading-[1.15] font-semibold text-neutral-900 mt-2" style={serif}>{tx(item.title, lang)}</h1>
            {tx(item.summary, lang) ? <p className="text-[16px] text-neutral-600 mt-2.5 leading-relaxed">{tx(item.summary, lang)}</p> : null}
            <div className="h-px bg-neutral-200 my-6" />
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
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-neutral-500">{t.q(qi + 1, qs.length)}</div>
            <h2 className="text-[24px] leading-snug font-semibold text-neutral-900 mt-2 mb-6" style={serif}>{tx(q.q, lang)}</h2>
            <div className="space-y-2.5">
              {opts.map((o, oi) => {
                const on = answers[qi] === oi
                return (
                  <button key={oi} type="button" onClick={() => { const a = answers.slice(); a[qi] = oi; setAnswers(a) }} className={`w-full text-left rounded-2xl border-2 px-4 py-4 text-[16px] leading-snug flex items-center gap-3 transition ${on ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-200 bg-white text-neutral-900 hover:border-neutral-400'}`}>
                    <span className={`shrink-0 w-7 h-7 rounded-full inline-flex items-center justify-center text-[13px] font-bold ${on ? 'bg-white text-neutral-900' : 'bg-neutral-100 text-neutral-600'}`}>{String.fromCharCode(65 + oi)}</span>
                    <span>{o}</span>
                  </button>
                )
              })}
            </div>
          </> : null}

          {stage === 'pass' ? (
            <div className="text-center py-10">
              <span className="inline-flex w-20 h-20 rounded-full bg-emerald-600 text-white items-center justify-center"><Award size={38} /></span>
              <h2 className="text-[30px] font-semibold text-neutral-900 mt-5" style={serif}>{t.passTitle}</h2>
              <p className="text-[16px] text-neutral-600 mt-2">{qs.length ? t.passSub : tx(item.title, lang)}</p>
            </div>
          ) : null}

          {stage === 'fail' ? <>
            <h2 className="text-[28px] font-semibold text-neutral-900" style={serif}>{t.failTitle}</h2>
            <p className="text-[16px] text-neutral-600 mt-1.5 mb-6">{t.failSub(wrong.length, qs.length)}</p>
            <div className="space-y-2.5">
              {qs.map((qq, i) => {
                const bad = wrong.indexOf(i) >= 0
                const oo = (lang === 'es' && qq.options.es) || qq.options.en
                return (
                  <div key={i} className={`rounded-2xl border px-4 py-3 ${bad ? 'border-rose-200 bg-rose-50' : 'border-emerald-200 bg-emerald-50'}`}>
                    <p className="text-[14.5px] font-semibold text-neutral-900 flex items-start gap-2">{bad ? <X size={16} className="text-rose-600 shrink-0 mt-0.5" /> : <Check size={16} className="text-emerald-600 shrink-0 mt-0.5" />}<span>{tx(qq.q, lang)}</span></p>
                    <p className="text-[13px] text-neutral-600 mt-1 pl-6">{t.yourAnswer}: {oo[answers[i]] ?? '—'}</p>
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
          {!canAct ? <span className="flex-1 text-center text-[13px] text-neutral-500 py-3">{finished ? `${t.finished} ${day(item.assignment?.completedAt || item.quiz?.passedAt || null, lang)}` : t.managerOnly}</span>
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
export function CourseView({ data, lang, mode, act, onChanged }: { data: Profile; lang: Lang; mode: 'self' | 'manager'; act: Act; onChanged: () => void }) {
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
      <button type="button" onClick={() => setOpenId(r.id)} className={`w-full text-left flex items-center gap-3.5 px-4 py-3.5 transition hover:bg-neutral-50 ${current ? 'bg-neutral-50' : ''}`}>
        <span className={`shrink-0 w-9 h-9 rounded-full inline-flex items-center justify-center text-[13px] font-semibold ${fin ? 'bg-emerald-600 text-white' : current ? 'bg-neutral-900 text-white' : 'bg-white border border-neutral-300 text-neutral-500'}`}>{fin ? <Check size={16} /> : n}</span>
        <span className="flex-1 min-w-0">
          <span className={`block text-[15px] font-semibold leading-snug ${fin ? 'text-neutral-500' : 'text-neutral-900'}`}>{tx(r.title, lang)}</span>
          <span className="flex items-center gap-1.5 flex-wrap text-[12px] text-neutral-500 mt-0.5">
            <span className="inline-flex items-center gap-1">{r.kind === 'video' && (r.url.en || r.url.es) ? <Play size={11} /> : <FileText size={11} />}{minutes(r, lang)} {t.min}</span>
            {r.quiz ? <span>· {t.quiz}{r.quiz.passedAt ? ' ✓' : ''}</span> : null}
            {r.assignment?.reason === 'retraining' && !fin ? <span className="rounded-full bg-amber-100 text-amber-800 font-semibold px-1.5">{t.redo}</span> : null}
            {fin ? <span>· {day(r.assignment?.completedAt || r.quiz?.passedAt || null, lang)}</span> : late ? <span className="text-rose-600 font-semibold">· {t.late} {day(r.assignment!.dueOn, lang)}</span> : r.assignment?.dueOn ? <span>· {t.due} {day(r.assignment.dueOn, lang)}</span> : null}
          </span>
        </span>
        {current && canAct ? <span className="shrink-0 rounded-full bg-neutral-900 text-white text-[12px] font-semibold px-3 py-1.5">{doneN ? t.cont : t.start}</span> : <ChevronRight size={18} className="shrink-0 text-neutral-300" />}
      </button>
    )
  }
  let counter = 0

  return (
    <div className="mt-4">
      {/* the course bar */}
      <div className="rounded-3xl bg-neutral-900 text-white px-5 py-5 flex items-center gap-4">
        <span className="relative shrink-0"><Ring pct={total ? doneN / total : 0} /><span className="absolute inset-0 flex items-center justify-center text-[15px] font-semibold">{total ? Math.round(doneN / total * 100) : 0}%</span></span>
        <div className="min-w-0 flex-1">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-white/50">{t.course}</div>
          {nextUp ? <>
            <div className="text-[20px] font-semibold leading-tight mt-0.5 line-clamp-2" style={serif}>{tx(nextUp.row.title, lang)}</div>
            <div className="text-[12.5px] text-white/60 mt-1">{t.lessons(doneN, total)}</div>
          </> : <>
            <div className="text-[20px] font-semibold leading-tight mt-0.5" style={serif}>{t.allDone}</div>
            <div className="text-[12.5px] text-white/60 mt-1">{total ? t.allDoneSub : ''}</div>
          </>}
        </div>
        {nextUp && canAct ? <button type="button" onClick={() => setOpenId(nextUp.row.id)} className="shrink-0 inline-flex items-center gap-1 rounded-full bg-white text-neutral-900 px-4 py-2.5 text-[13.5px] font-semibold">{doneN ? t.cont : t.start} <ChevronRight size={15} /></button> : null}
      </div>

      {/* the four apps */}
      <section className="mt-5 rounded-3xl border border-neutral-200 bg-white overflow-hidden">
        <div className="px-4 pt-4 pb-2 flex items-center gap-3">
          <span className="w-9 h-9 rounded-full bg-neutral-100 inline-flex items-center justify-center text-neutral-700"><Smartphone size={17} /></span>
          <div className="flex-1"><div className="text-[16px] font-semibold text-neutral-900" style={serif}>{t.apps(myApps.length)}</div><div className="text-[12px] text-neutral-500">{appsOn}/{myApps.length} · {t.appsSub}</div></div>
        </div>
        <div className="grid grid-cols-2 gap-2 p-3 pt-1">
          {myApps.map(a => {
            const on = !!data.onboarding.apps[a.key]
            return (
              <button key={a.key} type="button" disabled={!!busy || !data.migrated} onClick={() => run('app:' + a.key, { action: 'app', app: a.key, on: !on })} title={a.how[lang]} className={`text-left rounded-2xl border px-3 py-2.5 transition ${on ? 'border-emerald-200 bg-emerald-50' : 'border-neutral-200 bg-white hover:border-neutral-400'}`}>
                <span className="flex items-center gap-2"><AppLogo app={a.key} size={28} /><span className="text-[14px] font-semibold text-neutral-900 flex-1 min-w-0 truncate">{a.label}</span><span className={`shrink-0 w-5 h-5 rounded-full inline-flex items-center justify-center ${on ? 'bg-emerald-600 text-white' : 'border border-neutral-300 text-transparent'}`}>{busy === 'app:' + a.key ? <Loader2 size={11} className="animate-spin text-neutral-500" /> : <Check size={12} />}</span></span>
                <span className="block text-[11.5px] text-neutral-500 mt-1 leading-snug line-clamp-2">{a.how[lang]}</span>
              </button>
            )
          })}
        </div>
        <button type="button" onClick={() => setGuide(true)} className="w-full border-t border-neutral-100 px-4 py-3 flex items-center gap-3 text-left hover:bg-neutral-50">
          <AppLogo app="lighthouse" size={28} />
          <span className="flex-1 min-w-0"><span className="block text-[14px] font-semibold text-neutral-900">{lang === 'es' ? 'Guarda Lighthouse en tu teléfono' : 'Save Lighthouse to your phone'}</span><span className="block text-[12px] text-neutral-500">{lang === 'es' ? 'Paso a paso, iPhone y Android' : 'Step by step, iPhone and Android'}</span></span>
          <ChevronRight size={18} className="text-neutral-300 shrink-0" />
        </button>
      </section>

      {/* modules */}
      {mods.map((m, mi) => {
        const d = m.rows.filter(finishedRow).length, complete = d === m.rows.length
        return (
          <section key={m.id} className="mt-4 rounded-3xl border border-neutral-200 bg-white overflow-hidden">
            <div className="px-4 pt-4 pb-3 flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-neutral-500">{t.module} {mi + 1}</div>
                <div className="text-[19px] font-semibold text-neutral-900 leading-tight mt-0.5" style={serif}>{tx(m.title, lang)}</div>
                {tx(m.summary, lang) ? <div className="text-[12.5px] text-neutral-500 mt-1 leading-snug">{tx(m.summary, lang)}</div> : null}
              </div>
              <span className={`shrink-0 rounded-full text-[11.5px] font-semibold px-2.5 py-1 ${complete ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-100 text-neutral-600'}`}>{complete ? <span className="inline-flex items-center gap-1"><Check size={12} /> {t.done}</span> : `${d}/${m.rows.length}`}</span>
            </div>
            <div className="divide-y divide-neutral-100 border-t border-neutral-100">{m.rows.map(r => <Row key={r.id} r={r} n={++counter} />)}</div>
          </section>
        )
      })}
      {loose.length ? (
        <section className="mt-4 rounded-3xl border border-neutral-200 bg-white overflow-hidden">
          <div className="px-4 pt-4 pb-3 text-[19px] font-semibold text-neutral-900" style={serif}>{t.other}</div>
          <div className="divide-y divide-neutral-100 border-t border-neutral-100">{loose.map(r => <Row key={r.id} r={r} n={++counter} />)}</div>
        </section>
      ) : null}

      {/* the sign-off */}
      <section className="mt-4 rounded-3xl border border-neutral-200 bg-white px-4 py-4">
        <div className="flex items-center gap-3">
          <span className={`w-9 h-9 rounded-full inline-flex items-center justify-center ${data.onboarding.ack ? 'bg-emerald-600 text-white' : 'bg-neutral-100 text-neutral-700'}`}>{data.onboarding.ack ? <Check size={17} /> : <PenLine size={16} />}</span>
          <div className="flex-1 min-w-0"><div className="text-[16px] font-semibold text-neutral-900" style={serif}>{t.sign}</div>
            {data.onboarding.ack ? <div className="text-[12.5px] text-neutral-500">{t.signed}: <b className="text-neutral-800">{data.onboarding.ack.name}</b> · {day(data.onboarding.ack.at, lang)}</div> : null}</div>
        </div>
        {!data.onboarding.ack ? (canAct && data.migrated ? (
          nextUp ? <p className="mt-3 text-[13px] text-neutral-500 flex items-center gap-2"><Lock size={13} /> {t.signLocked}</p> : (
            <div className="mt-3 space-y-2.5">
              <p className="text-[14px] text-neutral-700 leading-relaxed">{t.signIntro}</p>
              <input value={name} onChange={e => setName(e.target.value)} placeholder={t.typeName} autoComplete="name" className="w-full rounded-2xl border border-neutral-300 px-4 py-3 text-[16px]" style={serif} />
              <button type="button" disabled={!!busy || name.trim().split(/\s+/).length < 2} onClick={() => run('sign', { action: 'sign', name })} className="w-full rounded-2xl bg-neutral-900 text-white py-3.5 text-[15px] font-semibold disabled:opacity-40 inline-flex items-center justify-center gap-2">{busy === 'sign' ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />} {t.signBtn}</button>
            </div>
          )
        ) : <p className="mt-2 text-[13px] text-neutral-500 flex items-center gap-2"><Circle size={12} /> {canAct ? '' : t.managerOnly}</p>) : null}
      </section>
      {err ? <p className="text-[13px] text-rose-600 mt-3 px-1">{err}</p> : null}

      {guide ? <InstallSheet lang={lang} onClose={() => setGuide(false)} /> : null}
      {open ? <Player key={open.row.id} item={open.row} index={at} total={total} moduleTitle={open.module} data={data} lang={lang} canAct={canAct} act={act} onChanged={onChanged}
        onClose={() => setOpenId(null)} onNext={after ? () => setOpenId(after.row.id) : null} /> : null}
    </div>
  )
}
