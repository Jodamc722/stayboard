'use client'
// ABOUT ME, THE PHOTO AND THE STORY (Jon, 2026-12-07): "add a questionnaire, like favorite snacks, birthday,
// hire date, allow to add a photo, we can use this info. Also have overall stats on homepage, like history.
// Make it super cool."
//
//   Avatar        their photo, or their initials until there is one
//   PhotoButton   pick a photo; it is cropped square and shrunk on the phone before it is sent
//   AboutForm     the questionnaire. The person fills it in on their portal; a manager can fill it in for them
//   AboutPrompt   (their home) one tap to the questionnaire until it is answered
//   AboutTags     (manager) the answers as one-line tags: what to bring them, when to celebrate them
//   StoryCard     their numbers since day one, the next milestone, and the whole team's year
import { useRef, useState, type ReactNode } from 'react'
import { Camera, Loader2, Check, Cake, Sparkles, ChevronRight, Trophy } from 'lucide-react'
import type { Profile, Lang, Act } from '@/components/MemberProfile'

// STAY BRAND (Jon 12-17): titles in the display face (Julius Sans One in the Stay theme), one weight only, never
// faux-bold; numbers stay in Montserrat (see `figure`).
const serif: React.CSSProperties = { fontFamily: "var(--font-display, 'Julius Sans One'), 'Montserrat', sans-serif", fontWeight: 400, letterSpacing: '0.01em' }
const figure: React.CSSProperties = { fontFamily: "'Montserrat', system-ui, sans-serif", fontVariantNumeric: 'tabular-nums lining-nums', letterSpacing: '-0.01em' }
const H = ({ children }: { children: ReactNode }) => <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted mb-2 mt-5 px-1">{children}</h2>
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase()
const MONTHS = { en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], es: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'] }
const SHIRTS = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL']
const num = (n: number) => n.toLocaleString('en-US')
export const birthdayText = (mmdd: string | null, lang: Lang) => { const m = (mmdd || '').match(/^(\d{2})-(\d{2})$/); return m ? `${MONTHS[lang][Number(m[1]) - 1]} ${Number(m[2])}` : '' }

const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const MONTHS_LONG = { en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'] }
/** "December 8" / "8 de diciembre" from MM-DD. */
export const birthdayLong = (mmdd: string | null, lang: Lang) => { const m = (mmdd || '').match(/^(\d{2})-(\d{2})$/); return m ? (lang === 'es' ? `${Number(m[2])} de ${MONTHS_LONG.es[Number(m[1]) - 1]}` : `${MONTHS_LONG.en[Number(m[1]) - 1]} ${Number(m[2])}`) : '' }

/** BIRTHDAY PICKER (Jon, 2026-12-08: "the birthday should have a date selector, don't need actual age or
 *  year"). Tap the month, then the day — a calendar of that month's days, no year anywhere. Value: MM-DD or ''. */
export function BirthdayPicker({ value, onChange, lang, compact = false }: { value: string; onChange: (v: string) => void; lang: Lang; compact?: boolean }) {
  const m0 = (value || '').match(/^(\d{2})-(\d{2})$/)
  const [month, setMonth] = useState<number | null>(m0 ? Number(m0[1]) : null)
  const dayOn = m0 && month === Number(m0[1]) ? Number(m0[2]) : null
  const es = lang === 'es'
  if (compact) {
    // Two selects on one line (Mia 12-17: the grids pushed the next field off the screen in Setup).
    const sel = 'flex-1 min-w-0 rounded-2xl border border-line bg-white px-3 py-3 text-[16px] text-ink'
    const pick = (m: number | null, d: number | null) => { setMonth(m); if (m && d && d <= DAYS_IN[m - 1]) onChange(`${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`); else if (!m || !d) onChange('') }
    return (
      <div className="flex gap-2">
        <select aria-label={es ? 'Mes' : 'Month'} value={month ?? ''} onChange={e => pick(e.target.value ? Number(e.target.value) : null, dayOn)} className={sel}>
          <option value="">{es ? 'Mes' : 'Month'}</option>
          {MONTHS_LONG[lang].map((mm, i) => <option key={mm} value={i + 1}>{mm[0].toUpperCase() + mm.slice(1)}</option>)}
        </select>
        <select aria-label={es ? 'Día' : 'Day'} value={dayOn ?? ''} disabled={!month} onChange={e => pick(month, e.target.value ? Number(e.target.value) : null)} className={`${sel} max-w-[110px] disabled:opacity-50`}>
          <option value="">{es ? 'Día' : 'Day'}</option>
          {Array.from({ length: month ? DAYS_IN[month - 1] : 31 }, (_, i) => i + 1).map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>
    )
  }
  return (
    <div className="rounded-2xl border border-line bg-app p-2.5">
      <div className="flex items-center justify-between px-1 mb-2">
        <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-ink"><Cake size={15} className="text-brand-500" />{value ? birthdayLong(value, lang) : (es ? 'Elige el mes y el día' : 'Pick the month, then the day')}</span>
        {value ? <button type="button" onClick={() => { onChange(''); setMonth(null) }} className="text-[12px] font-semibold text-muted underline underline-offset-2">{es ? 'Borrar' : 'Clear'}</button> : null}
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {MONTHS[lang].map((mm, i) => (
          <button key={mm} type="button" onClick={() => setMonth(i + 1)} className={`rounded-xl py-2 text-[13px] font-semibold border ${month === i + 1 ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-line text-ink/80'}`}>{mm}</button>
        ))}
      </div>
      {month ? (
        <div className="grid grid-cols-7 gap-1.5 mt-2.5">
          {Array.from({ length: DAYS_IN[month - 1] }, (_, i) => i + 1).map(d => (
            <button key={d} type="button" onClick={() => onChange(`${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`)} className={`aspect-square rounded-full text-[14px] font-semibold tabular-nums ${dayOn === d ? 'bg-brand-600 text-white' : 'bg-white border border-line text-ink'}`}>{d}</button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function Avatar({ url, name, size = 44, dark = false }: { url: string | null | undefined; name: string; size?: number; dark?: boolean }) {
  const [broken, setBroken] = useState(false)
  if (url && !broken) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={name} onError={() => setBroken(true)} className="rounded-full object-cover shrink-0 bg-brand-100" style={{ width: size, height: size }} />
  }
  return <span className={`rounded-full inline-flex items-center justify-center shrink-0 font-semibold ${dark ? 'bg-brand-600 text-white' : 'bg-[#F3EADB] text-brand-600'}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.36), ...serif }}>{initials(name)}</span>
}

/** Square-crop the middle of the picture and shrink it to 640 px, as a JPEG. Runs on the phone. */
async function squareJpeg(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That file is not a photo this phone can read. Try a JPG or PNG.')); i.src = url })
    const side = Math.min(img.naturalWidth, img.naturalHeight), out = Math.min(640, side)
    const c = document.createElement('canvas'); c.width = out; c.height = out
    const g = c.getContext('2d'); if (!g) throw new Error('This browser cannot prepare the photo.')
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out)
    return await new Promise<Blob>((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Could not prepare the photo.')), 'image/jpeg', 0.86))
  } finally { URL.revokeObjectURL(url) }
}

export function PhotoButton({ data, lang, act, onChanged, size = 76 }: { data: Profile; lang: Lang; act: Act; onChanged: () => void; size?: number }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [local, setLocal] = useState<string | null>(null)
  const pick = async (file: File | undefined) => {
    if (!file) return
    setBusy(true); setErr('')
    try {
      const blob = await squareJpeg(file)
      const s = await act({ action: 'photo.sign' })
      const r = await fetch(s.signedUrl, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: blob })
      if (!r.ok) throw new Error(`Upload failed (${r.status}).`)
      await act({ action: 'photo.done', path: s.path })
      setLocal(URL.createObjectURL(blob)); onChanged()
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(false); if (input.current) input.current.value = '' }
  }
  const url = local || data.portal.about?.photoUrl
  return (
    <span className="inline-flex flex-col items-center gap-1">
      <button type="button" onClick={() => input.current?.click()} disabled={busy} className="relative rounded-full" aria-label={lang === 'es' ? 'Cambiar foto' : 'Change photo'}>
        <Avatar url={url} name={data.person.name} size={size} />
        <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-brand-600 text-white border-2 border-white inline-flex items-center justify-center">{busy ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}</span>
      </button>
      <input ref={input} type="file" accept="image/*" className="hidden" onChange={e => pick(e.target.files?.[0])} />
      {err ? <span className="text-[11.5px] text-rose-600 max-w-[12rem] text-center">{err}</span> : null}
    </span>
  )
}

const Q: { k: string; en: string; es: string; ph: { en: string; es: string } }[] = [
  { k: 'nickname', en: 'What should we call you?', es: '¿Cómo te gusta que te llamen?', ph: { en: 'The name you go by', es: 'El nombre que usas' } },
  { k: 'snack', en: 'Favorite snack', es: 'Snack favorito', ph: { en: 'Takis, plantain chips…', es: 'Takis, mariquitas…' } },
  { k: 'drink', en: 'Favorite drink or coffee order', es: 'Bebida o café favorito', ph: { en: 'Cafecito, iced latte, Coke Zero…', es: 'Cafecito, latte frío, Coca Zero…' } },
  { k: 'candy', en: 'Favorite candy or sweet', es: 'Dulce favorito', ph: { en: 'Chocolate, gummies…', es: 'Chocolate, gomitas…' } },
  { k: 'food', en: 'Favorite restaurant or meal', es: 'Restaurante o comida favorita', ph: { en: 'Where would you pick for lunch?', es: '¿Dónde escogerías almorzar?' } },
  { k: 'hobbies', en: 'What do you like to do outside work?', es: '¿Qué te gusta hacer fuera del trabajo?', ph: { en: 'Family, beach, music…', es: 'Familia, playa, música…' } },
  { k: 'recognize', en: 'How do you like to be thanked?', es: '¿Cómo te gusta que te agradezcan?', ph: { en: 'A shout-out, a note, lunch…', es: 'En público, una nota, un almuerzo…' } },
  { k: 'funFact', en: 'One thing the team should know about you', es: 'Algo que el equipo debería saber de ti', ph: { en: 'Anything you want to share', es: 'Lo que quieras compartir' } },
]

export function AboutForm({ data, lang, mode, act, onChanged }: { data: Profile; lang: Lang; mode: 'self' | 'manager'; act: Act; onChanged: () => void }) {
  const es = lang === 'es'
  const a = data.portal.about?.answers || {}
  const bd = (data.portal.details.birthday || '').match(/^(\d{2})-(\d{2})$/)
  const [ans, setAns] = useState<Record<string, string>>({ ...a })
  const [bday, setBday] = useState(bd ? bd[0] : '')
  const hiredLocked = mode === 'self' && !!data.portal.details.hiredOn
  const [hired, setHired] = useState(data.portal.details.hiredOn || '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (k: string, v: string) => { setAns(o => ({ ...o, [k]: v })); setMsg(null) }
  const save = async () => {
    setBusy(true); setMsg(null)
    try {
      const answers: Record<string, string> = {}
      for (const q of Q) answers[q.k] = ans[q.k] || ''
      answers.shirt = ans.shirt || ''
      const body: Record<string, any> = { action: 'about.save', answers, birthday: bday }
      if (!hiredLocked) body.hiredOn = hired
      await act(body)
      setMsg({ ok: true, text: es ? 'Guardado. ¡Gracias!' : 'Saved. Thank you!' }); onChanged()
    } catch (e: any) { setMsg({ ok: false, text: e?.message || String(e) }) } finally { setBusy(false) }
  }
  const label = 'block text-[12.5px] font-semibold text-ink/80 mb-1.5'
  const field = 'w-full rounded-xl border border-ink/20 bg-white px-3.5 py-2.5 text-[16px] text-ink placeholder:text-muted/70'
  return (
    <>
      <H>{es ? 'Sobre mí' : mode === 'manager' ? 'About them' : 'About me'}</H>
      <div className="rounded-3xl bg-white border border-line px-4 py-5">
        <div className="flex items-center gap-4">
          <span className="inline-flex flex-col items-center gap-1.5">
            <PhotoButton data={data} lang={lang} act={act} onChanged={onChanged} />
            {mode === 'manager' ? <HidePhoto data={data} act={act} onChanged={onChanged} /> : null}
          </span>
          <div className="min-w-0">
            <div className="text-[19px] font-semibold text-ink leading-tight" style={serif}>{es ? 'Cuéntanos de ti' : mode === 'manager' ? data.person.name : 'Tell us about you'}</div>
            <p className="text-[12.5px] text-muted mt-1 leading-snug">{es ? 'Dos minutos. Así sabemos cómo celebrarte. Toca la cámara para poner tu foto.' : mode === 'manager' ? 'Fill this in for them, or they can from their own portal. Tap the camera to add a photo.' : 'Two minutes. It is how we know what to bring you and when to celebrate you. Tap the camera to add your photo.'}</p>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <span className={label}>{es ? 'Cumpleaños' : 'Birthday'}</span>
            <BirthdayPicker value={bday} onChange={v => { setBday(v); setMsg(null) }} lang={lang} />
          </div>
          <div>
            <span className={label}>{es ? '¿Cuándo empezaste con Stay?' : mode === 'manager' ? 'Hire date' : 'When did you start with Stay?'}</span>
            {hiredLocked
              ? <p className="text-[14.5px] text-ink">{new Date(hired + 'T12:00:00').toLocaleDateString(es ? 'es-US' : 'en-US', { month: 'long', day: 'numeric', year: 'numeric' })} <span className="text-muted text-[12.5px]">· {es ? 'si no es correcto, dile a tu supervisor' : 'tell your supervisor if this is wrong'}</span></p>
              : <input type="date" value={hired} max={data.today} onChange={e => { setHired(e.target.value); setMsg(null) }} className={field} />}
          </div>
          {Q.map(q => (
            <label key={q.k} className="block">
              <span className={label}>{es ? q.es : q.en}</span>
              <input value={ans[q.k] || ''} onChange={e => set(q.k, e.target.value)} maxLength={160} placeholder={q.ph[lang]} className={field} />
            </label>
          ))}
          <div>
            <span className={label}>{es ? 'Talla de camiseta' : 'T-shirt size'}</span>
            <div className="flex gap-1.5 flex-wrap">{SHIRTS.map(sz => <button key={sz} type="button" onClick={() => set('shirt', ans.shirt === sz ? '' : sz)} className={`rounded-lg px-3.5 py-2 text-[13px] font-semibold border ${ans.shirt === sz ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-line text-ink/70'}`}>{sz}</button>)}</div>
          </div>
        </div>
        <button type="button" onClick={save} disabled={busy} className="mt-5 w-full rounded-2xl bg-brand-600 text-white py-3.5 text-[15px] font-semibold disabled:opacity-40 inline-flex items-center justify-center gap-2">{busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={16} />} {es ? 'Guardar' : 'Save'}</button>
        {msg ? <p className={`text-[13px] mt-2 text-center ${msg.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{msg.text}</p> : null}
      </div>
    </>
  )
}

/** MANAGER: HIDE A PHOTO (Jon, 2026-12-17: "give me the ability to hide a photo"). Hidden = initials for everyone;
 *  only a manager can show it again. Also says when the person switched their own photo off. */
function HidePhoto({ data, act, onChanged }: { data: Profile; act: Act; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const a = data.portal.about
  if (!a?.photoUrl && !a?.blocked) return null
  const flip = async () => { setBusy(true); try { await act({ action: 'photo.hide', hide: !a?.blocked }); onChanged() } catch { /* stays as is */ } finally { setBusy(false) } }
  return (
    <span className="flex flex-col items-center gap-0.5">
      <button type="button" onClick={flip} disabled={busy} className="text-[12px] font-semibold text-brand-600 underline underline-offset-2 disabled:opacity-50">{a?.blocked ? 'Show photo' : 'Hide photo'}</button>
      {a?.blocked ? <span className="text-[11px] text-muted">Hidden: initials show</span> : a?.hidden ? <span className="text-[11px] text-muted">They turned it off</span> : null}
    </span>
  )
}

const answered = (data: Profile) => Object.keys(data.portal.about?.answers || {}).length + (data.portal.details.birthday ? 1 : 0) + (data.portal.about?.photoUrl ? 1 : 0)

/** Their home, until the questionnaire has a few answers: one tap to it. */
export function AboutPrompt({ data, lang, onGo }: { data: Profile; lang: Lang; onGo: () => void }) {
  if (answered(data) >= 4) return null
  const es = lang === 'es'
  return (
    <button type="button" onClick={onGo} className="mt-3 w-full text-left rounded-2xl bg-white border border-line px-4 py-3.5 flex items-center gap-3">
      <span className="w-10 h-10 rounded-full bg-brand-50 text-brand-600 inline-flex items-center justify-center shrink-0"><Sparkles size={18} /></span>
      <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold text-ink">{es ? 'Cuéntanos de ti' : 'Tell us about you'}</span><span className="block text-[12.5px] text-muted leading-snug">{es ? 'Tu foto, tu cumpleaños, tu snack favorito. Dos minutos.' : 'Your photo, your birthday, your favorite snack. Two minutes.'}</span></span>
      <ChevronRight size={18} className="text-muted/50 shrink-0" />
    </button>
  )
}

/** A manager's glance: the photo and the answers as tags. */
export function AboutTags({ data, lang, onGo }: { data: Profile; lang: Lang; onGo: () => void }) {
  const a = data.portal.about?.answers || {}, d = data.portal.details
  const tags: [string, string][] = []
  if (d.birthday) tags.push(['Birthday', birthdayText(d.birthday, lang)])
  if (a.snack) tags.push(['Snack', a.snack]); if (a.drink) tags.push(['Drink', a.drink]); if (a.candy) tags.push(['Sweet', a.candy]); if (a.food) tags.push(['Food', a.food])
  if (a.shirt) tags.push(['Shirt', a.shirt]); if (a.recognize) tags.push(['Thank them with', a.recognize]); if (a.hobbies) tags.push(['Outside work', a.hobbies]); if (a.funFact) tags.push(['Good to know', a.funFact])
  return (
    <div className="mt-3 rounded-2xl bg-white border border-line px-4 py-3.5 flex items-start gap-3.5">
      <Avatar url={data.portal.about?.photoUrl} name={data.person.name} size={56} dark />
      <div className="min-w-0 flex-1">
        <div className="text-[17px] font-semibold text-ink leading-tight">{a.nickname ? `${data.person.name} · “${a.nickname}”` : data.person.name}</div>
        {tags.length ? <div className="flex gap-1.5 flex-wrap mt-2">{tags.map(([k, v]) => <span key={k} className="rounded-full bg-brand-50 text-ink text-[12px] px-2.5 py-1 max-w-full"><b className="font-semibold text-muted">{k}</b> {v}</span>)}</div>
          : <p className="text-[12.5px] text-muted mt-1">They have not answered the “about me” questions yet.</p>}
        <button type="button" onClick={onGo} className="mt-2 text-[12.5px] font-semibold text-ink underline underline-offset-2">{tags.length ? 'Edit' : 'Fill it in for them'}</button>
      </div>
    </div>
  )
}

const MILESTONES = [25, 50, 100, 250, 500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10000]
function tenure(from: string, today: string, lang: Lang): string {
  const a = new Date(from + 'T12:00:00'), b = new Date(today + 'T12:00:00')
  let m = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()); if (b.getDate() < a.getDate()) m--
  if (m < 1) return lang === 'es' ? 'recién llegado' : 'just joined'
  const y = Math.floor(m / 12), r = m % 12
  return lang === 'es' ? [y ? `${y} ${y === 1 ? 'año' : 'años'}` : '', r ? `${r} ${r === 1 ? 'mes' : 'meses'}` : ''].filter(Boolean).join(' y ') : [y ? `${y} yr` : '', r ? `${r} mo` : ''].filter(Boolean).join(' ')
}

/** Their numbers since day one, the next milestone, and the whole team's year. */
export function StoryCard({ data, lang, mode }: { data: Profile; lang: Lang; mode: 'self' | 'manager' }) {
  const st = data.portal.story, co = data.portal.company
  if (!st && !co) return null
  const es = lang === 'es'
  // Cleaners count cleans; everyone else (maintenance, supervisors) counts finished tasks.
  const cleaner = !!st && st.cleansAll >= 10
  const total = st ? (cleaner ? st.cleansAll : st.tasksAll) : 0
  const next = MILESTONES.find(m => m > total) || null
  const prev = next ? (MILESTONES[MILESTONES.indexOf(next) - 1] || 0) : 0
  const unit = cleaner ? (es ? 'limpiezas' : 'cleans') : (es ? 'tareas' : 'tasks')
  const Big = ({ v, l }: { v: string; l: string }) => <div><div className="text-[30px] leading-none font-semibold tabular-nums" style={figure}>{v}</div><div className="text-[11.5px] text-white/60 mt-1.5 leading-snug">{l}</div></div>
  const Small = ({ v, l }: { v: string; l: string }) => <div className="rounded-xl bg-app border border-line/70 px-3 py-2.5"><div className="text-[19px] font-semibold tabular-nums text-ink leading-none" style={figure}>{v}</div><div className="text-[11px] text-muted mt-1 leading-snug">{l}</div></div>
  const share = st && co && co.cleans && cleaner && st.cleansYear ? st.cleansYear / co.cleans : null
  return (
    <>
      <H>{mode === 'manager' ? 'Their story at Stay' : es ? 'Tu historia en Stay' : 'Your story at Stay'}</H>
      {st && (st.tasksAll > 0 || st.since) ? (
        <div className="rounded-3xl bg-brand-600 text-white px-5 py-5 overflow-hidden relative">
          <div className="absolute -right-8 -top-8 w-36 h-36 rounded-full bg-white/5" /><div className="absolute -right-2 top-16 w-20 h-20 rounded-full bg-white/5" />
          {st.since ? <div className="relative text-[10.5px] font-bold uppercase tracking-[0.16em] text-white/50">{es ? 'Con nosotros desde' : 'With us since'} {new Date(st.since + 'T12:00:00').toLocaleDateString(es ? 'es-US' : 'en-US', { month: 'long', year: 'numeric' })} · {tenure(st.since, data.today, lang)}{!st.sinceIsHire && mode === 'manager' ? ' · first Breezeway task' : ''}</div> : null}
          <div className="relative grid grid-cols-3 gap-3 mt-4">
            <Big v={num(st.cleansAll)} l={es ? 'limpiezas de salida, en total' : 'departure cleans, all time'} />
            <Big v={num(st.cleansYear)} l={es ? `limpiezas en ${st.year}` : `cleans in ${st.year}`} />
            <Big v={num(st.tasksAll)} l={es ? 'tareas terminadas, en total' : 'tasks finished, all time'} />
          </div>
          {next && total > 0 ? (
            <div className="relative mt-5">
              <div className="flex items-center gap-2 text-[12.5px] text-white/80"><Trophy size={14} className="text-white" /><span><b className="text-white">{num(next - total)}</b> {es ? `${unit} más para llegar a` : `more ${unit} to reach`} <b className="text-white">{num(next)}</b></span></div>
              <div className="h-1.5 rounded-full bg-white/15 mt-2 overflow-hidden"><div className="h-full rounded-full bg-white" style={{ width: `${Math.max(4, Math.min(100, (total - prev) / (next - prev) * 100))}%` }} /></div>
            </div>
          ) : null}
        </div>
      ) : null}
      {co ? (
        <div className="mt-2 rounded-3xl bg-white border border-line px-4 py-4">
          <div className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-muted">{es ? `Nuestro equipo en ${co.year}` : `Our team in ${co.year}`}</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2.5">
            {co.stays != null ? <Small v={num(co.stays)} l={es ? 'estadías de huéspedes' : 'guest stays'} /> : null}
            {co.nights != null ? <Small v={num(co.nights)} l={es ? 'noches hospedadas' : 'nights hosted'} /> : null}
            {co.cleans != null ? <Small v={num(co.cleans)} l={es ? 'limpiezas de salida' : 'departure cleans'} /> : null}
            {co.reviews != null ? <Small v={num(co.reviews)} l={es ? 'reseñas de huéspedes' : 'guest reviews'} /> : null}
          </div>
          {share != null && share >= 0.005 ? <p className="text-[13px] text-ink/80 mt-3 leading-snug">{mode === 'manager' ? `${data.person.name.split(' ')[0]} did` : es ? 'Tú hiciste' : 'You did'} <b>{num(st!.cleansYear)}</b> {es ? 'de esas limpiezas' : 'of those cleans'}: <b>{(share * 100).toFixed(share < 0.1 ? 1 : 0)}%</b> {es ? 'de todo el año.' : 'of the whole year.'}</p> : null}
        </div>
      ) : null}
    </>
  )
}

/** A birthday line for the person's own home, in the month it falls. */
export function BirthdayLine({ data, lang }: { data: Profile; lang: Lang }) {
  const b = data.portal.details.birthday
  if (!b || b.slice(0, 2) !== data.today.slice(5, 7)) return null
  const today = b === data.today.slice(5)
  return <div className="mt-3 rounded-2xl bg-[#F3EADB] border border-line text-brand-600 px-4 py-3 text-[14px] flex items-center gap-2.5"><Cake size={18} className="shrink-0" /><span>{today ? (lang === 'es' ? '¡Feliz cumpleaños de parte de todo el equipo!' : 'Happy birthday from the whole team!') : (lang === 'es' ? `Tu cumpleaños es este mes: ${birthdayText(b, lang)}.` : `Your birthday is this month: ${birthdayText(b, lang)}.`)}</span></div>
}
