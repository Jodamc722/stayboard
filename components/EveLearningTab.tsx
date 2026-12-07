'use client'
// TEACH EVE, ON TODAY (Jon, 2026-11-30: "add Eve learning tab on Today page. This will be a KPI where the
// team will be required to teach Eve" · then the same day: "The learning process is weird and doesn't feel
// intuitive enough … fix the learning tab").
//
// ONE THING AT A TIME. The first build put four lists on one screen (ten near-identical questions, 489
// overheard lines, a box, a board) with four buttons a row, and the count was added up twice. Now:
//   the week       five dots and "2 of 5 this week", and one line saying what counts
//   a sitting      five questions, then a choice to go on to ten (Jon, 2026-12-07: "they have to answer
//                  between five and 10 questions"); the card says which question of how many
//   one card       handed to you · she asks · a line from a written SOP · something heard in your team's room
//                  True / Not true / Don't know (Don't know hands it to a colleague by name)
//   what happened  one line after every tap, with Undo on a check
//   teach          one sentence she should know, with a few ways to start it
//   what she did   the last thing you taught her, and whether she has used it
// Five cards a sitting, ten at most. The count is the server's and only the server's.
// English or Spanish for the words around the cards (the field writes Spanish first).
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2, GraduationCap, Check } from 'lucide-react'
import { invalidateCache } from '@/lib/swr'
import { TrainEve } from '@/components/TrainEve'

type Team = 'ccs' | 'ops' | 'admin'
type Card = { key: string; id: string; type: 'q' | 'sop' | 'heard'; text: string; note: string | null; quote: string | null; other: string | null; yesNo?: boolean; from: string | null }
type Me = { name: string; team: Team | null; teamLabel: string; total: number; answers: number; lessons: number; checks: number; met: boolean }
type Resp = {
  ok: boolean; can: boolean; admin?: boolean; week?: string; target?: number; me?: Me
  team?: { team: Team; label: string; people: number; met: number; taught: number; target: number } | null
  cards?: Card[]; more?: number
  mates?: { email: string; name: string; team: Team }[]
  last?: { text: string; used: number; tested: 'pass' | 'fail' | null } | null
  desk?: { playbook: boolean; overheard: number; sops: number } | null
}

export const LEARN_URL = '/api/eve/learning-tab'
export const LEARN_LIGHT_URL = '/api/eve/learning-tab?light=1'
const LANG_KEY = 'eve.learn.lang'
const SITTING = 5, SITTING_MAX = 10

const BTN = 'inline-flex items-center justify-center gap-1.5 rounded-xl px-4 min-h-[44px] text-[13.5px] font-semibold whitespace-nowrap disabled:opacity-50'
const DARK = BTN + ' bg-ink text-white'
const LIGHT = BTN + ' border border-line bg-white text-ink hover:bg-app/60'
const QUIET = 'text-[13px] font-medium text-muted hover:text-ink underline-offset-2 hover:underline min-h-[44px] px-1 disabled:opacity-50'
const INPUT = 'w-full rounded-xl border border-line bg-white px-3 py-2.5 text-[14px] text-ink placeholder:text-muted'
const CARD = 'rounded-2xl border border-line bg-white'

type Lang = 'en' | 'es'
const T = {
  en: {
    title: 'Teach Eve', week: (n: number, of: number) => `${n} of ${of} this week`,
    rule: 'An answer, a lesson, or a check counts once. Teaching her in the Eve chat counts too.',
    kind: { q: 'Eve is asking', sop: 'From a written SOP. Is this still how we work?', heard: 'Heard in Slack. Is it right?' },
    passed: (who: string) => `${who} passed this to you`,
    of: (i: number, n: number) => `Question ${i} of ${n}`,
    yes: 'True', no: 'Not true', dunno: 'Don’t know', qYes: 'Yes', qNo: 'No', send: 'Send', answer: 'Your answer',
    other: 'She has been working on:', said: 'What was said:',
    right: 'What is true instead? Leave it empty if you only know this is wrong.', saveNo: 'Save', back: 'Back',
    who: 'Who would know?', nobody: 'Not sure who',
    okTrue: 'Saved. She now treats this as a rule.', okFalse: 'Saved. She will stop saying this.', okFixed: 'Saved with your wording.',
    okAnswer: 'Saved. She has your answer.', okPass: (who: string) => `Sent to ${who}.`, okSkip: 'Left for someone who knows.', undo: 'Undo', undone: 'Taken back.',
    sat: (n: number) => `That is ${n}. Thank you.`, moreBtn: (n: number) => `Keep going: ${n} more`, done: 'Done for now', full: (n: number) => `That is ${n} for today. That is plenty; the rest will be here tomorrow.`, closedLine: 'Thank you. Come back any time for more.', kindReply: 'How your team answers guests. Is this the rule?', empty: 'You are all caught up. Nothing is waiting for your team.',
    safety: 'Safety calls she is not sure of',
    teachHead: 'Teach her one thing', teachPh: 'One sentence she should know. For example: At Elser, building security cannot enter a private unit.',
    starts: ['At [building], ', 'When a guest asks ', 'Always ', 'Never '], teach: 'Teach', taught: 'Saved with your name. She is tested on it later.', known: 'She already knew that one, so it is not counted.',
    last: 'The last thing you taught her', used: (n: number) => (n ? `She has used it ${n} ${n === 1 ? 'time' : 'times'}.` : 'She has not needed it yet.'), pass: 'She passed her check on it.', fail: 'She got it wrong when checked. Say it again in other words.',
    team: (label: string, met: number, people: number, of: number) => `${label}: ${met} of ${people} ${people === 1 ? 'person' : 'people'} at ${of} this week`, board: 'Scorecards',
    playbook: 'The channel playbook has blanks to fill', open: 'Open', backlog: (h: number, s: number) => `Waiting in all: ${s} from the SOPs, ${h} overheard`, backlogLink: 'Review in bulk',
    loading: 'Opening what she needs to learn…', failed: 'This could not load. Try again in a minute.', closed: 'Teaching Eve is for Customer Care, Ops and Admin.',
  },
  es: {
    title: 'Enseña a Eve', week: (n: number, of: number) => `${n} de ${of} esta semana`,
    rule: 'Una respuesta, una lección o una revisión cuenta una vez. Enseñarle en el chat de Eve también cuenta.',
    kind: { q: 'Ella pregunta', sop: 'De un SOP escrito. ¿Todavía trabajamos así?', heard: 'Lo escuchó en Slack. ¿Es correcto?' },
    passed: (who: string) => `${who} te pasó esto`,
    of: (i: number, n: number) => `Pregunta ${i} de ${n}`,
    yes: 'Cierto', no: 'No es cierto', dunno: 'No sé', qYes: 'Sí', qNo: 'No', send: 'Enviar', answer: 'Tu respuesta',
    other: 'Ella ha estado trabajando con:', said: 'Lo que se dijo:',
    right: '¿Qué es lo correcto? Déjalo vacío si solo sabes que esto está mal.', saveNo: 'Guardar', back: 'Atrás',
    who: '¿Quién lo sabría?', nobody: 'No sé quién',
    okTrue: 'Guardado. Ahora lo trata como regla.', okFalse: 'Guardado. Dejará de decirlo.', okFixed: 'Guardado con tus palabras.',
    okAnswer: 'Guardado. Ya tiene tu respuesta.', okPass: (who: string) => `Enviado a ${who}.`, okSkip: 'Queda para alguien que lo sepa.', undo: 'Deshacer', undone: 'Deshecho.',
    sat: (n: number) => `Van ${n}. Gracias.`, moreBtn: (n: number) => `Seguir: ${n} más`, done: 'Listo por ahora', full: (n: number) => `Van ${n} hoy. Es suficiente; lo demás estará aquí mañana.`, closedLine: 'Gracias. Vuelve cuando quieras por más.', kindReply: 'Cómo responde tu equipo a los huéspedes. ¿Es la regla?', empty: 'Estás al día. No hay nada esperando a tu equipo.',
    safety: 'Alertas de seguridad de las que no está segura',
    teachHead: 'Enséñale una cosa', teachPh: 'Una frase que ella debe saber. Por ejemplo: En Elser, la seguridad del edificio no puede entrar a una unidad privada.',
    starts: ['En [edificio], ', 'Cuando un huésped pregunta ', 'Siempre ', 'Nunca '], teach: 'Enseñar', taught: 'Guardado con tu nombre. Después se le pregunta.', known: 'Ya lo sabía, así que no cuenta.',
    last: 'Lo último que le enseñaste', used: (n: number) => (n ? `Lo ha usado ${n} ${n === 1 ? 'vez' : 'veces'}.` : 'Todavía no lo ha necesitado.'), pass: 'Lo respondió bien cuando se le preguntó.', fail: 'Se equivocó cuando se le preguntó. Dilo otra vez con otras palabras.',
    team: (label: string, met: number, people: number, of: number) => `${label}: ${met} de ${people} ${people === 1 ? 'persona' : 'personas'} con ${of} esta semana`, board: 'Puntajes',
    playbook: 'El manual de canales tiene espacios por llenar', open: 'Abrir', backlog: (h: number, s: number) => `En espera en total: ${s} de los SOP, ${h} escuchados`, backlogLink: 'Revisar en grupo',
    loading: 'Abriendo lo que necesita aprender…', failed: 'No se pudo cargar. Intenta de nuevo en un minuto.', closed: 'Enseñar a Eve es para Atención al Cliente, Operaciones y Administración.',
  },
} as const

async function call(body: any): Promise<{ ok: boolean; error?: string; note?: string }> {
  try {
    const r = await fetch(LEARN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    return { ok: !!j?.ok, error: j?.error || (r.ok ? undefined : 'Could not save.'), note: j?.note }
  } catch { return { ok: false, error: 'Could not reach the server.' } }
}

export function EveLearningTab({ onCount }: { onCount?: () => void } = {}) {
  const [data, setData] = useState<Resp | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [failed, setFailed] = useState(false)
  const [lang, setLangState] = useState<Lang>('en')
  const [at, setAt] = useState(0)            // the card on screen
  const [sat, setSat] = useState(0)          // cards dealt this sitting; at SITTING the deal pauses
  const [goal, setGoal] = useState(SITTING)  // five, then ten for someone who keeps going
  const [closed, setClosed] = useState(false)
  const [mode, setMode] = useState<'' | 'no' | 'who'>('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [said, setSaid] = useState<{ line: string; undo?: string } | null>(null)
  const [teach, setTeach] = useState('')
  const [taught, setTaught] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => { try { if (localStorage.getItem(LANG_KEY) === 'es') setLangState('es') } catch { /* English */ } }, [])
  const setLang = (l: Lang) => { setLangState(l); try { localStorage.setItem(LANG_KEY, l) } catch { /* this visit only */ } }
  const load = useCallback(async () => {
    try {
      const r = await fetch(LEARN_URL, { cache: 'no-store' })
      const j: Resp = await r.json()
      if (!j?.ok) { setFailed(true); return }
      setData(j); setMe(j.me || null); setAt(0); setFailed(false)
    } catch { setFailed(true) }
  }, [])
  useEffect(() => { load() }, [load])
  // THE COUNT IS THE SERVER'S. After anything that could count, the number is read again; nothing is added up here.
  const recount = useCallback(async () => {
    try {
      const j: Resp = await (await fetch(LEARN_LIGHT_URL, { cache: 'no-store' })).json()
      if (j?.ok && j.me) setMe(j.me)
    } catch { /* the number stays as it was until the next read */ }
    invalidateCache(LEARN_LIGHT_URL); onCount?.()
  }, [onCount])

  const t = T[lang]
  if (failed) return <div className={CARD + ' p-4 mb-2 text-[13px] text-muted'}>{t.failed}</div>
  if (!data) return <div className={CARD + ' p-4 mb-2 text-[13px] text-muted inline-flex items-center gap-2 w-full'}><Loader2 size={14} className="animate-spin" /> {t.loading}</div>
  if (!data.can || !me) return <div className={CARD + ' p-4 mb-2 text-[13px] text-muted'}>{t.closed}</div>

  const target = data.target || 5
  const cards = data.cards || []
  const card = at < cards.length ? cards[at] : null
  const paused = sat >= goal && !!card
  const left = cards.length - at + (data.more || 0)
  const mates = data.mates || []
  const act = async (body: any, line: string, opts: { counts?: boolean; undo?: string } = {}) => {
    if (!card || busy) return
    setBusy(body.op); setErr(''); setSaid(null)
    const r = await call(body)
    setBusy('')
    if (!r.ok) { setErr(r.error || 'Could not save.'); return }
    setSaid({ line, undo: opts.undo })
    setSat(n => n + 1); setMode(''); setText('')
    // The pile on hand ran out and more are waiting: deal them. Otherwise the next card on hand.
    if (at + 1 >= cards.length && (data.more || 0) > 0) await load(); else setAt(i => i + 1)
    if (opts.counts !== false) recount()
  }
  const undo = async () => {
    if (!said?.undo || busy) return
    setBusy('undo'); setErr('')
    const r = await call({ op: 'undo', id: said.undo })
    setBusy('')
    if (!r.ok) { setErr(r.error || 'Could not undo.'); return }
    setSaid({ line: t.undone }); setSat(n => Math.max(0, n - 1))
    // The card is waiting again: read the pile fresh so it comes back.
    await load(); recount()
  }
  const doTeach = async () => {
    const v = teach.trim()
    if (v.length < 12 || busy) return
    setBusy('teach'); setErr(''); setTaught('')
    const r = await call({ op: 'teach', text: v })
    setBusy('')
    if (!r.ok) { setErr(r.error || 'Could not save.'); return }
    setTeach(''); setTaught(r.note === 'known' ? t.known : t.taught)
    if (r.note !== 'known') recount()
  }
  const start = (s: string) => { setTeach(s); setTaught(''); requestAnimationFrame(() => { const el = box.current; if (el) { el.focus(); el.setSelectionRange(s.length, s.length) } }) }
  const isFact = card?.type === 'sop' || card?.type === 'heard'
  const passKind = card?.type === 'q' ? 'q' : 'f'
  const total = me.total, met = total >= target
  const noLine = text.trim().length >= 12 ? t.okFixed : t.okFalse

  // THE LOOK (Jon, 2026-12-07: "the Eve learning / agent teaching in Today page looks so stupid, can we
  // improve this"). What he saw: a narrow form pinned to the left with five things stacked on it (a row
  // of dots, a rule, a small card, a teaching box, a list of safety calls), the count shown three times,
  // and the first question was "Where is the referenced 'SOP: HERE' document?". Now it is one thing:
  // a quiz card in the middle of the page, the question in large type, three large answers, a bar that
  // fills as you go. Everything else is folded underneath.
  const shown = Math.max(1, Math.min(goal, sat + left))
  const kindLabel = card ? (card.from ? t.passed(card.from) : card.type === 'heard' && /replies your team sent|a reply the team sent/.test(card.note || '') ? t.kindReply : t.kind[card.type]) : ''
  const BIG = 'inline-flex items-center justify-center gap-2 rounded-2xl min-h-[56px] px-4 text-[15px] font-semibold disabled:opacity-50 transition-colors'
  const BIG_YES = BIG + ' bg-emerald-600 text-white hover:bg-emerald-700'
  const BIG_NO = BIG + ' bg-white text-rose-700 border border-rose-200 hover:bg-rose-50'
  const BIG_SKIP = BIG + ' bg-white text-muted border border-line hover:text-ink hover:bg-app/60'
  const FOLD = 'rounded-2xl border border-line bg-white'
  const SUM = 'cursor-pointer select-none list-none px-4 min-h-[48px] flex items-center gap-2 text-[13.5px] font-semibold text-ink [&::-webkit-details-marker]:hidden'

  return (
    <div className="mb-4" id="eve-learning">
      <div className="mx-auto max-w-[720px] space-y-3">
        {/* THE WEEK, ONCE */}
        <div className="flex items-center gap-3 px-1">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-muted"><GraduationCap size={14} className="text-brand-500" /> {t.title}</span>
          <span className={'text-[12.5px] font-semibold tabular-nums ' + (met ? 'text-emerald-700' : 'text-ink')}>{met ? <Check size={13} className="inline -mt-0.5 mr-1" /> : null}{t.week(total, target)}</span>
          <span className="ml-auto inline-flex rounded-lg border border-line overflow-hidden text-[12px] font-semibold">
            {(['en', 'es'] as Lang[]).map(l => <button key={l} onClick={() => setLang(l)} aria-pressed={lang === l} className={'px-2.5 min-h-[32px] ' + (lang === l ? 'bg-ink text-white' : 'bg-white text-muted hover:text-ink')}>{l.toUpperCase()}</button>)}
          </span>
        </div>

        {/* THE CARD */}
        <div className="rounded-3xl border border-line bg-white shadow-sm overflow-hidden">
          <div className="flex gap-1.5 px-5 sm:px-8 pt-5" aria-hidden>
            {Array.from({ length: paused || !card ? Math.max(1, Math.min(goal, sat || 1)) : shown }).map((_, i) => <span key={i} className={'h-1.5 flex-1 rounded-full ' + (i < sat ? 'bg-emerald-600' : i === sat && card && !paused ? 'bg-ink' : 'bg-line')} />)}
          </div>
          {paused ? (
            <div className="px-5 sm:px-8 py-10 text-center">
              <span className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-700"><Check size={28} /></span>
              <p className="mt-4 font-serif text-[24px] leading-snug text-ink">{closed ? t.closedLine : goal >= SITTING_MAX ? t.full(sat) : t.sat(sat)}</p>
              <p className="mt-1 text-[13.5px] text-muted">{t.week(total, target)}</p>
              {!closed && goal < SITTING_MAX ? (
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  <button className={BIG + ' bg-ink text-white'} onClick={() => { setGoal(SITTING_MAX); setSaid(null) }}>{t.moreBtn(Math.min(SITTING_MAX - sat, left))}</button>
                  <button className={BIG_SKIP} onClick={() => setClosed(true)}>{t.done}</button>
                </div>
              ) : null}
            </div>
          ) : card ? (
            <div className="px-5 sm:px-8 pt-5 pb-6">
              <p className="text-[12px] font-bold uppercase tracking-wide text-muted">
                <span className="tabular-nums text-ink">{t.of(sat + 1, shown)}</span> <span aria-hidden className="mx-1">·</span> {kindLabel}
              </p>
              <p className="mt-3 font-serif text-[22px] sm:text-[26px] leading-[1.25] text-ink">{card.text}</p>
              {card.note ? <p className="mt-3 text-[13px] text-muted">{card.note}</p> : null}
              {card.quote ? <p className="mt-2 border-l-2 border-line pl-3 text-[13px] text-muted">{t.said} “{card.quote}”</p> : null}
              {card.other ? <p className="mt-3 rounded-xl bg-app/60 px-3 py-2 text-[13px] text-ink"><span className="text-muted">{t.other}</span> {card.other}</p> : null}

              {mode === 'who' ? (
                <div className="mt-6">
                  <p className="text-[12.5px] font-semibold text-muted mb-2">{t.who}</p>
                  <div className="flex flex-wrap gap-2">
                    {mates.map(m => <button key={m.email} className={LIGHT} disabled={!!busy} onClick={() => act({ op: 'pass', kind: passKind, id: card.id, to: m.email }, t.okPass(m.name), { counts: false })}>{m.name}</button>)}
                    <button className={LIGHT} disabled={!!busy} onClick={() => act({ op: 'pass', kind: passKind, id: card.id }, t.okSkip, { counts: false })}>{t.nobody}</button>
                    <button className={QUIET} disabled={!!busy} onClick={() => setMode('')}>{t.back}</button>
                  </div>
                </div>
              ) : mode === 'no' && isFact ? (
                <div className="mt-6 space-y-2">
                  <input autoFocus className={INPUT + ' min-h-[52px] text-[15px]'} placeholder={t.right} value={text} onChange={e => setText(e.target.value)} aria-label={t.right}
                    onKeyDown={e => { if (e.key === 'Enter') act({ op: 'reject', id: card.id, right: text }, noLine, { undo: card.id }) }} />
                  <div className="flex flex-wrap items-center gap-2">
                    <button className={BIG + ' bg-ink text-white'} disabled={!!busy} onClick={() => act({ op: 'reject', id: card.id, right: text }, noLine, { undo: card.id })}>{busy === 'reject' ? <Loader2 size={15} className="animate-spin" /> : null}{t.saveNo}</button>
                    <button className={QUIET} disabled={!!busy} onClick={() => { setMode(''); setText('') }}>{t.back}</button>
                  </div>
                </div>
              ) : isFact ? (
                <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button className={BIG_YES} disabled={!!busy} onClick={() => act({ op: 'confirm', id: card.id }, t.okTrue, { undo: card.id })}>{busy === 'confirm' ? <Loader2 size={15} className="animate-spin" /> : <Check size={17} />}{t.yes}</button>
                  <button className={BIG_NO} disabled={!!busy} onClick={() => setMode('no')}>{t.no}</button>
                  <button className={BIG_SKIP} disabled={!!busy} onClick={() => setMode('who')}>{t.dunno}</button>
                </div>
              ) : (
                <div className="mt-6 space-y-2">
                  {card.yesNo ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button className={BIG_YES} disabled={!!busy} onClick={() => act({ op: 'answer', id: card.id, answer: 'Yes' }, t.okAnswer)}>{t.qYes}</button>
                      <button className={BIG_NO} disabled={!!busy} onClick={() => act({ op: 'answer', id: card.id, answer: 'No' }, t.okAnswer)}>{t.qNo}</button>
                      <button className={BIG_SKIP} disabled={!!busy} onClick={() => setMode('who')}>{t.dunno}</button>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <input className={INPUT + ' flex-1 min-w-[220px] min-h-[52px] text-[15px]'} placeholder={t.answer} value={text} onChange={e => setText(e.target.value)} aria-label={t.answer}
                      onKeyDown={e => { if (e.key === 'Enter' && text.trim().length >= 3) act({ op: 'answer', id: card.id, answer: text }, t.okAnswer) }} />
                    <button className={BIG + (card.yesNo ? ' bg-white text-ink border border-line' : ' bg-ink text-white')} disabled={!!busy || text.trim().length < 3} onClick={() => act({ op: 'answer', id: card.id, answer: text }, t.okAnswer)}>{busy === 'answer' ? <Loader2 size={15} className="animate-spin" /> : null}{t.send}</button>
                    {!card.yesNo ? <button className={BIG_SKIP} disabled={!!busy} onClick={() => setMode('who')}>{t.dunno}</button> : null}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="px-5 sm:px-8 py-10 text-center">
              <span className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-700"><Check size={28} /></span>
              <p className="mt-4 font-serif text-[22px] leading-snug text-ink">{t.empty}</p>
            </div>
          )}
        </div>

        {/* WHAT JUST HAPPENED */}
        <div className="min-h-[24px] px-1">
          {said ? (
            <p className="text-[13px] text-emerald-800 flex items-center gap-2 flex-wrap" role="status">
              <Check size={14} /> {said.line}
              {said.undo ? <button className="font-semibold underline underline-offset-2 text-ink disabled:opacity-50" disabled={busy === 'undo'} onClick={undo}>{t.undo}</button> : null}
            </p>
          ) : null}
          {err ? <p className="text-[13px] text-rose-700" role="alert">{err}</p> : null}
        </div>

        {/* FOLDED: teach her one thing */}
        <details className={FOLD}>
          <summary className={SUM}><span className="text-brand-500">+</span> {t.teachHead}</summary>
          <div className="px-4 pb-4">
            <div className="flex flex-wrap gap-1.5">
              {t.starts.map(s => <button key={s} className="rounded-lg border border-line px-2.5 min-h-[32px] text-[12.5px] text-ink hover:bg-app/60" onClick={() => start(s)}>{s.trim()}…</button>)}
            </div>
            <textarea ref={box} className={INPUT + ' mt-2 min-h-[72px] resize-y'} placeholder={t.teachPh} value={teach} onChange={e => { setTeach(e.target.value); setTaught('') }} aria-label={t.teachHead} />
            <div className="mt-2 flex items-center gap-3 flex-wrap">
              <button className={DARK} disabled={!!busy || teach.trim().length < 12} onClick={doTeach}>{busy === 'teach' ? <Loader2 size={13} className="animate-spin" /> : null}{t.teach}</button>
              {taught ? <span className="text-[12.5px] text-emerald-800 inline-flex items-center gap-1"><Check size={13} /> {taught}</span> : null}
            </div>
            {data.last ? <p className="mt-3 text-[12.5px] text-muted"><span className="font-semibold text-ink">{t.last}:</span> “{data.last.text}” {t.used(data.last.used)}{data.last.tested ? ' ' + (data.last.tested === 'pass' ? t.pass : t.fail) : ''}</p> : null}
          </div>
        </details>

        {/* THE TEAM, AND FOR ADMINS THE PILE */}
        <div className="px-1 space-y-1 text-[12.5px] text-muted">
          <p>{t.rule}</p>
          {data.team && data.team.people ? <p>{t.team(data.team.label, data.team.met, data.team.people, target)} · <Link href="/scoreboard?team=learning&period=week" className="font-semibold text-ink hover:underline">{t.board}</Link></p> : null}
          {data.desk ? (
            <p>
              {data.desk.playbook ? <>{t.playbook} · <Link href="/users?tab=settings&panel=eve&section=ota" className="font-semibold text-ink hover:underline">{t.open}</Link> · </> : null}
              {t.backlog(data.desk.overheard, data.desk.sops)} · <Link href="/users?tab=settings&panel=eve&section=memory" className="font-semibold text-ink hover:underline">{t.backlogLink}</Link>
            </p>
          ) : null}
        </div>

        {/* The safety calls she is unsure of: admins, managers and the named trainers only (the route decides). Folded. */}
        <details className={FOLD}>
          <summary className={SUM}><span className="text-brand-500">+</span> {t.safety}</summary>
          <div className="px-2 pb-2"><TrainEve checksOnly /></div>
        </details>
      </div>
    </div>
  )
}
