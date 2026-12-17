'use client'
// THE PORTAL PARTS OF ONE PERSON'S PAGE (Jon, 2026-12-07): "a robust system / portal … amazing, easy to
// use and easy to read … should be smart." Used by components/MemberProfile in both views:
//
//   PersonHeader   who this is at a glance: initials, title, agency, market, time with us
//   KpiBoard       the numbers, each with the line that explains it
//   Signals        (managers) plain sentences worth acting on
//   CleansTab      every departure clean finished in 30 days, with the inspection done after it
//   DocsTab        their files: upload, open, share with them, take off
//   DetailsCard    their details; a manager edits in place
//
// English / Spanish; buttons, never a drop-down.
import { useRef, useState, type ReactNode } from 'react'
import { CalendarDays, Clock, ListChecks, Check, Loader2, FileText, Upload, ExternalLink, Eye, EyeOff, X, AlertTriangle, Info, ThumbsUp, ClipboardCheck, Pencil } from 'lucide-react'
import type { Profile, Lang, Act, ReportRow } from '@/components/MemberProfile'
import { BirthdayPicker, birthdayLong } from '@/components/MemberAbout'

// STAY BRAND (Jon 12-17): titles in the display face (Julius Sans One in the Stay theme), one weight only, never
// faux-bold; numbers stay in Montserrat (see `figure`).
const serif: React.CSSProperties = { fontFamily: "var(--font-display, 'Julius Sans One'), 'Montserrat', sans-serif", fontWeight: 400, letterSpacing: '0.01em' }
const figure: React.CSSProperties = { fontFamily: "'Montserrat', system-ui, sans-serif", fontVariantNumeric: 'tabular-nums lining-nums', letterSpacing: '-0.01em' }
const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-2xl bg-white border border-line ${className}`}>{children}</div>
const H = ({ children, n }: { children: ReactNode; n?: number }) => <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted mb-2 mt-5 px-1">{children}{n != null ? ` · ${n}` : ''}</h2>
const day = (ymd: string | null, lang: Lang, wd = false) => ymd ? new Date(ymd.slice(0, 10) + 'T12:00:00').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', wd ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' }) : ''
const time = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
const pct = (n: number | null) => n == null ? '—' : `${Math.round(n * 100)}%`

// Breezeway task names are English; on the Spanish page the common ones read in Spanish (Mia 12-17, Joy to confirm).
const TASK_ES: [RegExp, string][] = [
  [/departure\s*clean(ing)?/i, 'Limpieza de salida'], [/mid[\s-]*stay\s*(clean|refresh)(ing)?/i, 'Repaso a mitad de estadía'],
  [/deep\s*clean(ing)?/i, 'Limpieza profunda'], [/touch[\s-]*up/i, 'Retoque'], [/inspection/i, 'Inspección'], [/maintenance/i, 'Mantenimiento'],
]
export const taskName = (name: string, lang: Lang) => lang === 'es' ? TASK_ES.reduce((n, [re, es]) => n.replace(re, es), name) : name

const L = {
  en: {
    cleans: 'Departure cleans', d30: 'last 30 days', onTime: 'Ready by 4 pm', lateN: (n: number) => `${n} after 4 pm`, turnsN: (n: number) => `${n} same-day arrivals`, noTurns: 'no same-day arrivals', arr: 'arrival that day', tasks: 'Tasks finished', insp: 'Inspection pass', inspN: (n: number) => `${n} inspected by a supervisor`, noInsp: 'none inspected yet',
    hours: 'Hours this week', lastWk: (n: number | null) => `last week ${n ?? '—'} h`, days: 'Days worked', d14: 'last 14 days', training: 'Training', late: (n: number) => `${n} past due`, allDone: 'all done',
    notice: 'Worth noticing', cleansTitle: 'Departure cleans · 30 days', noCleans: 'No departure cleans finished in the last 30 days.', inspected: 'Inspected', notInspected: 'Not inspected', lateTag: 'after 4 pm', missed: 'Missed', by: 'by',
    docs: 'Documents', noDocs: 'No documents yet.', upload: 'Upload a file', docName: 'What is it? (e.g. Photo ID)', shareOn: 'They can see it', shareOff: 'Only managers', add: 'Save', takeOff: 'Take off', sure: 'Take it off?', yes: 'Yes', expires: 'Expires', yours: 'You uploaded this', fileRule: 'PDF, photo or Word, up to 25 MB.',
    kinds: { id: 'ID', agreement: 'Agreement', tax: 'Tax form', certification: 'Certificate', agency: 'Agency', writeup: 'Write-up', other: 'Other' } as Record<string, string>,
    details: 'Details', edit: 'Edit', save: 'Save', cancel: 'Cancel', since: 'With us since', topMiss: 'Missed most on inspection',
    f: { name: 'Name', title: 'Job title', agency: 'Agency', type: 'Employed as', email: 'Email', phone: 'Phone', market: 'Market', hired: 'Hire date', start: 'Onboarding start', bday: 'Birthday', lang: 'Language', notes: 'Manager notes', track: 'Role track' },
    types: { w2: 'Employee (W-2)', agency: 'Agency', vendor: 'Vendor', contractor: 'Contractor' } as Record<string, string>,
  },
  es: {
    cleans: 'Limpiezas de salida', d30: 'últimos 30 días', onTime: 'Listas antes de las 4 pm', lateN: (n: number) => `${n} después de las 4 pm`, turnsN: (n: number) => `${n} llegadas el mismo día`, noTurns: 'sin llegadas el mismo día', arr: 'llegada ese día', tasks: 'Tareas terminadas', insp: 'Inspección aprobada', inspN: (n: number) => `${n} inspeccionadas por un supervisor`, noInsp: 'ninguna inspeccionada aún',
    hours: 'Horas esta semana', lastWk: (n: number | null) => `semana pasada ${n ?? '—'} h`, days: 'Días trabajados', d14: 'últimos 14 días', training: 'Capacitación', late: (n: number) => `${n} vencidas`, allDone: 'todo listo',
    notice: 'Para notar', cleansTitle: 'Limpiezas de salida · 30 días', noCleans: 'No hay limpiezas de salida terminadas en los últimos 30 días.', inspected: 'Inspeccionada', notInspected: 'Sin inspección', lateTag: 'después de las 4 pm', missed: 'Faltó', by: 'por',
    docs: 'Documentos', noDocs: 'Aún no hay documentos.', upload: 'Subir un archivo', docName: '¿Qué es? (ej. Identificación)', shareOn: 'Lo puede ver', shareOff: 'Solo gerentes', add: 'Guardar', takeOff: 'Quitar', sure: '¿Quitarlo?', yes: 'Sí', expires: 'Vence', yours: 'Tú lo subiste', fileRule: 'PDF, foto o Word, hasta 25 MB.',
    kinds: { id: 'Identificación', agreement: 'Acuerdo', tax: 'Formulario de impuestos', certification: 'Certificado', agency: 'Agencia', writeup: 'Amonestación', other: 'Otro' } as Record<string, string>,
    details: 'Datos', edit: 'Editar', save: 'Guardar', cancel: 'Cancelar', since: 'Con nosotros desde', topMiss: 'Lo que más faltó en inspección',
    f: { name: 'Nombre', title: 'Puesto', agency: 'Agencia', type: 'Contratación', email: 'Correo', phone: 'Teléfono', market: 'Mercado', hired: 'Fecha de ingreso', start: 'Inicio de incorporación', bday: 'Cumpleaños', lang: 'Idioma', notes: 'Notas del gerente', track: 'Área' },
    types: { w2: 'Empleado (W-2)', agency: 'Agencia', vendor: 'Proveedor', contractor: 'Contratista' } as Record<string, string>,
  },
}

/** "1 yr 3 mo" from a date; empty when there is none. */
function tenure(from: string | null, today: string, lang: Lang): string {
  if (!from) return ''
  const a = new Date(from + 'T12:00:00'), b = new Date(today + 'T12:00:00')
  let m = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) - (b.getDate() < a.getDate() ? 1 : 0)
  if (m < 0) return ''
  const y = Math.floor(m / 12); m = m % 12
  if (lang === 'es') return [y ? `${y} año${y === 1 ? '' : 's'}` : '', m || !y ? `${m} mes${m === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' ')
  return [y ? `${y} yr` : '', m || !y ? `${m} mo` : ''].filter(Boolean).join(' ')
}

export function PersonHeader({ data, lang }: { data: Profile; lang: Lang }) {
  const d = data.portal.details
  const ini = data.person.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase()
  const ten = tenure(d.hiredOn, data.today, lang)
  const bits = [d.title || data.onboarding.trackLabel, data.person.market, d.agency].filter(Boolean)
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-brand-600 text-white px-4 py-3.5 mb-3">
      <span className="shrink-0 w-12 h-12 rounded-full bg-white text-ink inline-flex items-center justify-center text-[17px] font-bold" style={figure}>{ini}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[20px] font-semibold leading-tight truncate" style={serif}>{data.person.name}</span>
        <span className="block text-[12.5px] text-white/70 truncate">{bits.join(' · ') || 'Stay Hospitality'}</span>
      </span>
      {ten ? <span className="shrink-0 text-right"><span className="block text-[10px] uppercase tracking-wider text-white/50 font-bold">{L[lang].since}</span><span className="block text-[13px] font-semibold">{day(d.hiredOn, lang)} · {ten}</span></span> : null}
    </div>
  )
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'bad' | 'good' }) {
  return (
    <Card className="px-4 py-3">
      <div className="text-[11px] font-semibold text-muted uppercase tracking-wide">{label}</div>
      <div className={`text-[24px] font-semibold tabular-nums mt-0.5 leading-none ${tone === 'bad' ? 'text-ink' : tone === 'good' ? 'text-emerald-700' : 'text-ink'}`} style={figure}>{value}</div>
      {sub ? <div className="text-[11.5px] text-muted mt-1 leading-snug">{sub}</div> : null}
    </Card>
  )
}
export function KpiBoard({ data, lang }: { data: Profile; lang: Lang }) {
  const k = data.portal.kpis, t = L[lang]
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-4">
      <Kpi label={t.cleans} value={String(k.cleans30)} sub={t.d30} />
      <Kpi label={t.onTime} value={pct(k.onTime)} sub={k.turns ? `${t.turnsN(k.turns)}${k.lateCleans ? ' · ' + t.lateN(k.lateCleans) : ''}` : t.noTurns} tone={k.onTime == null ? undefined : k.onTime < 0.9 ? 'bad' : k.onTime === 1 ? 'good' : undefined} />
      <Kpi label={t.insp} value={pct(k.inspPass)} sub={k.inspected ? t.inspN(k.inspected) : t.noInsp} tone={k.inspPass == null ? undefined : k.inspPass < 0.85 ? 'bad' : k.inspPass >= 0.95 ? 'good' : undefined} />
      <Kpi label={t.hours} value={k.hoursThisWeek == null ? '—' : `${k.hoursThisWeek} h`} sub={t.lastWk(k.hoursLastWeek)} />
      <Kpi label={t.tasks} value={String(k.tasks30)} sub={t.d30} />
      <Kpi label={t.training} value={`${k.trainingDone} / ${k.trainingTotal}`} sub={k.trainingLate ? t.late(k.trainingLate) : k.trainingTotal && k.trainingDone === k.trainingTotal ? t.allDone : undefined} tone={k.trainingLate ? 'bad' : undefined} />
    </div>
  )
}

const TONE: Record<string, { cls: string; icon: ReactNode }> = {
  bad: { cls: 'bg-rose-50 border-rose-200 text-rose-900', icon: <AlertTriangle size={14} className="text-rose-600 shrink-0 mt-0.5" /> },
  warn: { cls: 'bg-brand-50 border-brand-100 text-brand-700', icon: <AlertTriangle size={14} className="text-brand-500 shrink-0 mt-0.5" /> },
  good: { cls: 'bg-emerald-50 border-emerald-200 text-emerald-900', icon: <ThumbsUp size={14} className="text-emerald-600 shrink-0 mt-0.5" /> },
  info: { cls: 'bg-white border-line text-ink/80', icon: <Info size={14} className="text-muted/80 shrink-0 mt-0.5" /> },
}
export function Signals({ data, lang }: { data: Profile; lang: Lang }) {
  const s = data.portal.signals
  if (!s.length) return null
  return (
    <>
      <H n={s.length}>{L[lang].notice}</H>
      <ul className="space-y-1.5">{s.map((x, i) => <li key={i} className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[13px] leading-snug ${TONE[x.tone].cls}`}>{TONE[x.tone].icon}<span>{x.text}</span></li>)}</ul>
    </>
  )
}

function groupByDay<T extends { date: string }>(rows: T[]): { day: string; rows: T[] }[] {
  const out: { day: string; rows: T[] }[] = []
  for (const r of rows) { const d = String(r.date || '').slice(0, 10); const last = out[out.length - 1]; if (last && last.day === d) last.rows.push(r); else out.push({ day: d, rows: [r] }) }
  return out
}

export function CleansTab({ data, lang }: { data: Profile; lang: Lang }) {
  const t = L[lang], rows = data.portal.cleans, k = data.portal.kpis
  const [open, setOpen] = useState<string | null>(null)
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-4">
        <Kpi label={t.cleans} value={String(k.cleans30)} sub={t.d30} />
        <Kpi label={t.onTime} value={pct(k.onTime)} sub={k.turns ? `${t.turnsN(k.turns)}${k.lateCleans ? ' · ' + t.lateN(k.lateCleans) : ''}` : t.noTurns} tone={k.onTime != null && k.onTime < 0.9 ? 'bad' : undefined} />
        <Kpi label={t.insp} value={pct(k.inspPass)} sub={k.inspected ? `${k.inspected} · ${k.inspScore ?? '—'}/5` : t.noInsp} tone={k.inspPass != null && k.inspPass < 0.85 ? 'bad' : undefined} />
      </div>
      {k.topMisses.length ? <>
        <H>{t.topMiss}</H>
        <Card className="divide-y divide-line/70">{k.topMisses.map((m, i) => <div key={i} className="flex items-center gap-3 px-4 py-2 text-[13px]"><span className="flex-1">{lang === 'es' && m.es ? m.es : m.en}</span><span className="shrink-0 rounded-full bg-brand-50 text-brand-600 text-[11px] font-bold px-2 py-0.5">×{m.n}</span></div>)}</Card>
      </> : null}
      <H n={rows.length}>{t.cleansTitle}</H>
      {!rows.length ? <p className="text-[13px] text-muted px-1">{t.noCleans}</p> : (
        // One heading per day, the cleans under it (2026-12-08: the date beside every row wrapped on a phone).
        <div className="space-y-3">{groupByDay(rows).map(g => (
        <div key={g.day}>
        <div className="flex items-baseline justify-between px-1 mb-1"><span className="text-[12.5px] font-bold text-ink">{(d => d.charAt(0).toUpperCase() + d.slice(1))(day(g.day, lang, true))}</span><span className="text-[11.5px] text-muted">{g.rows.length}</span></div>
        <Card className="divide-y divide-line/70">
          {g.rows.map(c => {
            const i = c.inspection, isOpen = open === c.id
            return (
              <div key={c.id}>
                <button type="button" onClick={() => i && setOpen(isOpen ? null : c.id)} className={`w-full text-left flex items-center gap-2.5 px-4 py-2.5 text-[13.5px] ${i ? '' : 'cursor-default'}`}>
                  <span className="flex-1 min-w-0"><span className="block truncate font-medium text-ink">{c.unit || '—'}</span><span className="block text-[11.5px] text-muted">{c.finishedAt ? time(c.finishedAt) : ''}{c.arrival ? ` · ${t.arr}` : ''}</span></span>
                  {c.late ? <span className="shrink-0 rounded-full border border-line bg-white text-ink/80 text-[11px] font-semibold px-2 py-0.5">{t.lateTag}</span> : null}
                  {i ? <span className={`shrink-0 inline-flex items-center gap-1 rounded-full text-[11px] font-semibold px-2 py-0.5 ${i.misses.length ? 'bg-brand-50 text-brand-600' : 'bg-emerald-100 text-emerald-700'}`}><ClipboardCheck size={11} />{i.passRate != null ? pct(i.passRate) : i.score != null ? `${i.score}/5` : t.inspected}</span>
                    : <span className="shrink-0 rounded-full bg-brand-50 text-muted text-[11px] font-semibold px-2 py-0.5">{t.notInspected}</span>}
                </button>
                {i && isOpen ? (
                  <div className="px-4 pb-3 -mt-1 text-[12.5px] text-ink/80">
                    <p className="text-muted">{t.inspected} {day(i.at, lang)} {time(i.at)}{i.inspector ? ` · ${t.by} ${i.inspector}` : ''}{i.score != null ? ` · ${i.score}/5` : ''}</p>
                    {i.misses.length ? <ul className="mt-1.5 space-y-1">{i.misses.map((m, j) => <li key={j} className="flex items-start gap-1.5"><X size={13} className="text-rose-500 shrink-0 mt-0.5" /><span><b>{t.missed}:</b> {lang === 'es' && m.es ? m.es : m.en}</span></li>)}</ul> : <p className="mt-1 flex items-center gap-1.5 text-emerald-700"><Check size={13} /> 100%</p>}
                  </div>
                ) : null}
              </div>
            )
          })}
        </Card>
        </div>
        ))}</div>
      )}
    </>
  )
}

const KIND_ORDER = ['id', 'agreement', 'tax', 'certification', 'agency', 'writeup', 'other']
export function DocsTab({ data, lang, mode, act, onChanged }: { data: Profile; lang: Lang; mode: 'self' | 'manager'; act: Act; onChanged: () => void }) {
  const t = L[lang], docs = data.portal.docs
  const input = useRef<HTMLInputElement>(null)
  const [fileState, setFile] = useState<File | null>(null)
  const file = fileState
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('other')
  const [shared, setShared] = useState(false)
  const [expires, setExpires] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [arm, setArm] = useState<string | null>(null)
  const kinds = mode === 'manager' ? KIND_ORDER : KIND_ORDER.filter(k => k !== 'writeup' && k !== 'agency')
  const upload = async (picked?: File) => {
    const file = picked || fileState
    if (!file) return
    setBusy('up'); setErr('')
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error(t.fileRule)
      const s = await act({ action: 'doc.sign', filename: file.name })
      const r = await fetch(s.signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream', 'x-upsert': 'true' }, body: file })
      if (!r.ok) throw new Error(`Upload failed (${r.status}).`)
      await act({ action: 'doc.add', doc: { path: s.path, title: title.trim() || (mode === 'self' && kind !== 'other' ? t.kinds[kind] : file.name.replace(/\.[a-z0-9]+$/i, '')), kind, shared, expiresOn: expires || null, mime: file.type, size: file.size } })
      setFile(null); setTitle(''); setKind('other'); setShared(false); setExpires(''); onChanged()
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(null) }
  }
  const run = async (k: string, body: Record<string, any>) => { setBusy(k); setErr(''); try { await act(body); onChanged() } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(null); setArm(null) } }
  return (
    <>
      <H n={docs.length}>{t.docs}</H>
      {!docs.length ? <p className="text-[13px] text-muted px-1">{t.noDocs}</p> : (
        <Card className="divide-y divide-line/70">{docs.map(d => (
          <div key={d.id} className="flex items-center gap-2.5 px-4 py-2.5 text-[13.5px] flex-wrap">
            <FileText size={16} className="text-muted shrink-0" />
            <span className="flex-1 min-w-[9rem]">
              <span className="block font-medium text-ink break-words">{d.title}</span>
              <span className="block text-[11.5px] text-muted">{t.kinds[d.kind] || d.kind} · {day(d.createdAt, lang)}{d.expiresOn ? ` · ${t.expires} ${day(d.expiresOn, lang)}` : ''}{mode === 'manager' ? (d.bySelf ? ' · uploaded by them' : d.uploadedBy ? ` · ${d.uploadedBy}` : '') : d.bySelf ? ` · ${t.yours}` : ''}</span>
            </span>
            {d.expiresOn && d.expiresOn < data.today ? <span className="rounded-full bg-rose-100 text-rose-700 text-[11px] font-semibold px-2 py-0.5">expired</span> : null}
            {mode === 'manager' && !d.bySelf ? <button type="button" disabled={!!busy} onClick={() => run('sh' + d.id, { action: 'doc.share', id: d.id, shared: !d.shared })} title={d.shared ? 'They can see this on their portal. Tap to make it managers only.' : 'Only managers see this. Tap to show it on their portal.'} className={`shrink-0 inline-flex items-center gap-1 rounded-full text-[11px] font-semibold px-2.5 py-1 border ${d.shared ? 'bg-brand-50 border-brand-100 text-brand-700' : 'bg-white border-line text-muted'}`}>{d.shared ? <Eye size={12} /> : <EyeOff size={12} />}{d.shared ? t.shareOn : t.shareOff}</button> : null}
            {d.url ? <a href={d.url} target="_blank" rel="noopener noreferrer" className="shrink-0 inline-flex items-center gap-1 rounded-xl bg-brand-600 text-white text-[12px] font-semibold px-3 py-1.5"><ExternalLink size={12} /> Open</a> : null}
            {mode === 'manager' ? (arm === d.id
              ? <span className="inline-flex items-center gap-1.5 text-[12px]"><b className="text-rose-700">{t.sure}</b><button type="button" onClick={() => run('rm' + d.id, { action: 'doc.remove', id: d.id })} className="rounded-lg bg-rose-600 text-white font-semibold px-2 py-1">{t.yes}</button><button type="button" onClick={() => setArm(null)} className="rounded-lg border border-line px-2 py-1">No</button></span>
              : <button type="button" onClick={() => setArm(d.id)} className="shrink-0 text-[12px] font-semibold text-muted/80 hover:text-rose-600">{t.takeOff}</button>) : null}
          </div>
        ))}</Card>
      )}
      <Card className="mt-3 px-4 py-3 space-y-2.5">
        <input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.webp,.doc,.docx,image/*,application/pdf" className="hidden" onChange={e => { const f = e.target.files?.[0] || null; e.target.value = ''; if (!f) return; if (mode === 'self') { upload(f); return } setFile(f); if (!title) setTitle(f.name.replace(/\.[a-z0-9]+$/i, '')) }} />
        {mode === 'self' ? <>
          {/* Their own page: say what it is, then pick the file — picking it saves it. */}
          <p className="text-[12.5px] font-semibold text-ink/80">{lang === 'es' ? '¿Qué vas a subir?' : 'What are you adding?'}</p>
          <div className="flex flex-wrap gap-1.5">{kinds.map(k => <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-full border px-2.5 py-1 text-[12px] font-semibold ${kind === k ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-line text-ink/70'}`}>{t.kinds[k]}</button>)}</div>
          <button type="button" disabled={busy === 'up'} onClick={() => input.current?.click()} className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 text-white py-3 text-[13.5px] font-semibold disabled:opacity-50">{busy === 'up' ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} {busy === 'up' ? (lang === 'es' ? 'Subiendo…' : 'Uploading…') : t.upload}</button>
          <p className="text-[11.5px] text-muted text-center">{t.fileRule}</p>
        </> : !file ? <>
          <button type="button" onClick={() => input.current?.click()} className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-dashed border-ink/20 py-3 text-[13.5px] font-semibold text-ink/80 hover:bg-app"><Upload size={15} /> {t.upload}</button>
          <p className="text-[11.5px] text-muted text-center">{t.fileRule}</p>
        </> : <>
          <p className="text-[12.5px] text-muted truncate">{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</p>
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder={t.docName} className="w-full rounded-xl border border-ink/20 px-3 py-2 text-[14px]" />
          <div className="flex flex-wrap gap-1.5">{kinds.map(k => <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-full border px-2.5 py-1 text-[12px] font-semibold ${kind === k ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-line text-ink/70'}`}>{t.kinds[k]}</button>)}</div>
          {mode === 'manager' ? <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex rounded-xl border border-ink/20 overflow-hidden text-[12.5px] font-semibold">{[false, true].map(v => <button key={String(v)} type="button" onClick={() => setShared(v)} className={`px-3 py-1.5 ${shared === v ? 'bg-brand-600 text-white' : 'bg-white text-muted'}`}>{v ? t.shareOn : t.shareOff}</button>)}</div>
            <label className="text-[12px] text-muted inline-flex items-center gap-1.5">{t.expires} <input type="date" value={expires} onChange={e => setExpires(e.target.value)} className="rounded-lg border border-ink/20 px-2 py-1 text-[12.5px]" /></label>
          </div> : null}
          <div className="flex gap-2"><button type="button" onClick={() => setFile(null)} className="rounded-xl border border-line px-3 py-2 text-[13px] font-semibold text-ink/70">{t.cancel}</button><button type="button" disabled={!!busy} onClick={() => upload()} className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 text-white py-2 text-[13.5px] font-semibold disabled:opacity-50">{busy === 'up' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {t.add}</button></div>
        </>}
        {err ? <p className="text-[12.5px] text-rose-600">{err}</p> : null}
      </Card>
    </>
  )
}

const MARKETS = ['Miami', 'Broward', 'North']
export function DetailsCard({ data, lang, mode, act, onChanged }: { data: Profile; lang: Lang; mode: 'self' | 'manager'; act: Act; onChanged: () => void }) {
  const t = L[lang], d = data.portal.details, p = data.person
  const [edit, setEdit] = useState(false)
  const blank = () => ({ title: d.title || '', agency: d.agency || '', employmentType: d.employmentType || '', email: p.email || '', phone: p.phone || '', market: p.market || '', hiredOn: d.hiredOn || '', birthday: d.birthday || '', lang: p.lang, notes: d.notes || '' })
  const [f, setF] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k: string, v: any) => setF(s => ({ ...s, [k]: v }))
  const save = async () => { setBusy(true); setErr(''); try { await act({ action: 'details.save', details: f }); setEdit(false); onChanged() } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(false) } }
  const rows: [string, string | null][] = [
    [t.f.name, p.name], [t.f.title, d.title], [t.f.track, data.onboarding.trackLabel], [t.f.market, p.market], [t.f.agency, d.agency], [t.f.type, d.employmentType ? t.types[d.employmentType] || d.employmentType : null],
    [t.f.email, p.email], [t.f.phone, p.phone], [t.f.hired, d.hiredOn ? day(d.hiredOn, lang) + ' ' + d.hiredOn.slice(0, 4) : null], [t.f.start, day(data.onboarding.startDate, lang)], [t.f.bday, d.birthday ? birthdayLong(d.birthday, lang) : null], [t.f.lang, p.lang === 'es' ? 'Español' : 'English'],
  ]
  if (mode === 'manager') rows.push([t.f.notes, d.notes])
  const inp = 'w-full rounded-xl border border-ink/20 px-3 py-2 text-[13.5px] bg-white'
  const Pick = ({ k, opts }: { k: string; opts: { v: string; label: string }[] }) => <div className="flex flex-wrap gap-1.5">{opts.map(o => <button key={o.v} type="button" onClick={() => set(k, (f as any)[k] === o.v && k !== 'lang' ? '' : o.v)} className={`rounded-full border px-2.5 py-1 text-[12px] font-semibold ${(f as any)[k] === o.v ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-line text-ink/70'}`}>{o.label}</button>)}</div>
  const Lb = ({ children }: { children: ReactNode }) => <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">{children}</span>
  return (
    <>
      <div className="flex items-center mt-5 mb-2 px-1"><h2 className="text-[11px] font-bold uppercase tracking-wider text-muted">{t.details}</h2>{mode === 'manager' && !edit ? <button type="button" onClick={() => { setF(blank()); setEdit(true) }} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-ink/80"><Pencil size={12} /> {t.edit}</button> : null}</div>
      {!edit ? (
        <Card className="divide-y divide-line/70">{rows.map(([k, v]) => (
          <div key={k} className="flex items-start gap-3 px-4 py-2.5 text-[13.5px]"><span className="w-36 shrink-0 text-muted">{k}</span><span className={`flex-1 break-words ${v ? 'text-ink' : 'text-muted/50'}`}>{v || '—'}</span></div>
        ))}</Card>
      ) : (
        <Card className="px-4 py-3 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <label><Lb>{t.f.title}</Lb><input value={f.title} onChange={e => set('title', e.target.value)} className={inp} /></label>
            <label><Lb>{t.f.agency}</Lb><input value={f.agency} onChange={e => set('agency', e.target.value)} className={inp} /></label>
            <label><Lb>{t.f.email}</Lb><input type="email" value={f.email} onChange={e => set('email', e.target.value)} className={inp} /></label>
            <label><Lb>{t.f.phone}</Lb><input value={f.phone} onChange={e => set('phone', e.target.value)} className={inp} /></label>
            <label><Lb>{t.f.hired}</Lb><input type="date" value={f.hiredOn} onChange={e => set('hiredOn', e.target.value)} className={inp} /></label>
            <div className="sm:col-span-2"><Lb>{t.f.bday}</Lb><BirthdayPicker value={f.birthday} onChange={v => set('birthday', v)} lang={lang} /></div>
          </div>
          <div><Lb>{t.f.type}</Lb><Pick k="employmentType" opts={Object.keys(t.types).map(v => ({ v, label: t.types[v] }))} /></div>
          <div className="flex gap-6 flex-wrap">
            <div><Lb>{t.f.market}</Lb><Pick k="market" opts={MARKETS.map(m => ({ v: m, label: m }))} /></div>
            <div><Lb>{t.f.lang}</Lb><Pick k="lang" opts={[{ v: 'es', label: 'Español' }, { v: 'en', label: 'English' }]} /></div>
          </div>
          <label className="block"><Lb>{t.f.notes}</Lb><textarea value={f.notes} onChange={e => set('notes', e.target.value)} rows={3} className={inp} /></label>
          {err ? <p className="text-[12.5px] text-rose-600">{err}</p> : null}
          <div className="flex gap-2 justify-end"><button type="button" onClick={() => setEdit(false)} className="rounded-xl border border-line px-3 py-2 text-[13px] font-semibold text-ink/70">{t.cancel}</button><button type="button" disabled={busy} onClick={save} className="inline-flex items-center gap-2 rounded-xl bg-brand-600 text-white px-4 py-2 text-[13.5px] font-semibold disabled:opacity-50">{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {t.save}</button></div>
        </Card>
      )}
    </>
  )
}

// ---------------------------------------------------------------- every inspection report
const RL = {
  en: { rule: 'Inspections by supervisors and managers only. A housekeeper’s own unit checks are not counted.', ofCleans: 'Inspections after their cleans', did: 'Inspections they did', d90: 'last 90 days', none: 'None in the last 90 days.', open: 'Report', cleaned: 'cleaned', by: 'by', more: 'Show all', selfNote: 'You see an inspection of your clean once your supervisor sends it to you.', misses: (n: number) => `${n} missed` },
  es: { rule: 'Solo inspecciones de supervisores y gerentes. Las revisiones de las propias limpiadoras no se cuentan.', ofCleans: 'Inspecciones después de sus limpiezas', did: 'Inspecciones que hizo', d90: 'últimos 90 días', none: 'Ninguna en los últimos 90 días.', open: 'Reporte', cleaned: 'limpió', by: 'por', more: 'Ver todas', selfNote: 'Ves la inspección de tu limpieza cuando tu supervisor te la envía.', misses: (n: number) => `${n} faltas` },
}
function ReportList({ title, rows, lang, showCleaner }: { title: string; rows: ReportRow[]; lang: Lang; showCleaner: boolean }) {
  const t = RL[lang]
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, 25)
  return (
    <>
      <H n={rows.length}>{title} · {t.d90}</H>
      {!rows.length ? <p className="text-[13px] text-muted px-1">{t.none}</p> : (
        <Card className="divide-y divide-line/70">
          {shown.map(r => (
            <div key={r.id} className="flex items-center gap-2.5 px-4 py-2 text-[13.5px]">
              <span className="w-14 shrink-0 text-muted">{day(r.at, lang)}</span>
              <span className="flex-1 min-w-0">
                <span className="block truncate font-medium text-ink">{r.unit || '—'}</span>
                <span className="block truncate text-[11.5px] text-muted">{taskName(r.name, lang)}{showCleaner ? (r.cleaner ? ` · ${t.cleaned} ${r.cleaner}` : '') : (r.inspector ? ` · ${t.by} ${r.inspector}` : '')}</span>
              </span>
              {r.passRate != null ? <span className={`shrink-0 rounded-full text-[11px] font-semibold px-2 py-0.5 ${r.misses ? 'bg-brand-50 text-brand-600' : 'bg-emerald-100 text-emerald-700'}`}>{pct(r.passRate)}{r.misses ? ` · ${t.misses(r.misses)}` : ''}</span> : null}
              {r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer" aria-label={t.open} className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line bg-white text-ink text-[12px] font-semibold px-2 py-1.5 hover:bg-app"><ExternalLink size={12} /><span className="hidden sm:inline">{t.open}</span></a> : null}
            </div>
          ))}
          {!all && rows.length > shown.length ? <button type="button" onClick={() => setAll(true)} className="w-full py-2 text-[12.5px] font-semibold text-ink/70 hover:bg-app">{t.more} ({rows.length})</button> : null}
        </Card>
      )}
    </>
  )
}
export function ReportsTab({ data, lang, mode }: { data: Profile; lang: Lang; mode: 'self' | 'manager' }) {
  const t = RL[lang], r = data.portal.reports
  return (
    <>
      <ReportList title={t.ofCleans} rows={r.ofTheirCleans} lang={lang} showCleaner={false} />
      {mode === 'self' && !r.ofTheirCleans.length ? <p className="text-[12px] text-muted px-1 mt-1">{t.selfNote}</p> : null}
      {r.theyDid.length ? <ReportList title={t.did} rows={r.theyDid} lang={lang} showCleaner /> : null}
      <p className="text-[11.5px] text-muted px-1 mt-2">{t.rule}</p>
    </>
  )
}

// ---------------------------------------------------------------- today, for the person
// The first thing they see on their own portal: am I working today and when, what is on my list, my hours
// this week, and my next shift if today is off.
export function TodayCard({ data, lang }: { data: Profile; lang: Lang }) {
  const es = lang === 'es'
  const days = data.schedule.reduce((a, w) => a.concat(w.days), [] as Profile['schedule'][number]['days']).sort((a, b) => a.date.localeCompare(b.date))
  const today = days.find(d => d.date === data.today)
  const working = !!today && today.status === 'Working'
  const next = days.find(d => d.date > data.today && d.status === 'Working')
  const tasks = data.tasks.today.length
  const first = data.person.name.split(/\s+/)[0]
  return (
    <div className="rounded-2xl bg-brand-600 text-white px-5 py-4">
      <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/50">{new Date(data.today + 'T12:00:00').toLocaleDateString(es ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</div>
      <div className="text-[24px] font-semibold leading-tight mt-1" style={serif}>
        {!days.length ? (es ? `Hola, ${first}` : `Hi, ${first}`) : working ? (es ? 'Trabajas hoy' : 'You work today') : (es ? 'Hoy descansas' : 'You are off today')}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-[12.5px]">
        <div className="rounded-xl bg-white/10 px-3 py-2"><CalendarDays size={14} className="text-white/60" /><div className="font-semibold mt-1 leading-snug">{working ? today!.shift : next ? `${day(next.date, lang, true)}` : '—'}</div><div className="text-white/55 text-[11px]">{working ? (es ? 'tu turno' : 'your shift') : (es ? 'próximo turno' : 'next shift')}{!working && next?.shift ? ` · ${next.shift}` : ''}</div></div>
        <div className="rounded-xl bg-white/10 px-3 py-2"><ListChecks size={14} className="text-white/60" /><div className="font-semibold mt-1">{tasks}</div><div className="text-white/55 text-[11px]">{es ? 'tareas hoy' : tasks === 1 ? 'task today' : 'tasks today'}</div></div>
        <div className="rounded-xl bg-white/10 px-3 py-2"><Clock size={14} className="text-white/60" /><div className="font-semibold mt-1">{data.hours.ok ? `${data.hours.thisWeek} h` : '—'}</div><div className="text-white/55 text-[11px]">{es ? 'esta semana' : 'this week'}</div></div>
      </div>
    </div>
  )
}
