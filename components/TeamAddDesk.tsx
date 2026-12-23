'use client'
// ADD TEAM MEMBER (2026-12-17): market heads add a housekeeper, handyman or supervisor in their own
// market and send them the Team portal. Adding them starts onboarding (training assigned for the role, the portal
// invite emailed); the manager then ticks each app once the person has access. Phone-first, English / Spanish.
// Server: app/api/team-add (scoped to the caller's markets).
import { useLang } from '@/lib/lang'
import { useCallback, useEffect, useState } from 'react'
import { Loader2, UserPlus, Send, Check, ChevronDown } from 'lucide-react'

type Member = { key: string; name: string; role: string | null; market: string | null; lang: 'en' | 'es'; email: boolean; phone: boolean; invitedAt: string | null; onboardedAt: string | null; startDate: string | null; apps: Record<string, string | null>; training: { done: number; total: number } }
type L = 'en' | 'es'
const APPS = ['homebase', 'breezeway', 'slack', 'lighthouse'] as const
const APP_LABEL: Record<string, string> = { homebase: 'Homebase', breezeway: 'Breezeway', slack: 'Slack', lighthouse: 'Lighthouse' }
const T = {
  en: { title: 'New team member', sub: 'They get their Team portal by email, with their training for the role. Tick each app once they have access.', name: 'First and last name', role: 'Role', market: 'Market', lang: 'Language', email: 'Email', phone: 'Phone', start: 'Start date', invite: 'Email their portal link now', add: 'Add and send', team: 'Your team', onboarding: 'Onboarding', done: 'Onboarded', invited: 'Invited', notInvited: 'Not invited', resend: 'Resend invite', training: 'Training', apps: 'Apps set up', none: 'No one yet.', roles: { housekeeper: 'Housekeeper', maintenance: 'Handyman', supervisor: 'Supervisor' } as Record<string, string>, added: (n: string, e: boolean) => `${n} added.${e ? ' Portal link emailed.' : ''}`, sent: 'Invite sent.' },
  es: { title: 'Nuevo miembro', sub: 'Recibe su portal del equipo por correo, con la capacitación de su puesto. Marca cada app cuando ya tenga acceso.', name: 'Nombre y apellido', role: 'Puesto', market: 'Mercado', lang: 'Idioma', email: 'Correo', phone: 'Teléfono', start: 'Fecha de inicio', invite: 'Enviar el enlace del portal ahora', add: 'Agregar y enviar', team: 'Tu equipo', onboarding: 'En incorporación', done: 'Incorporado', invited: 'Invitado', notInvited: 'Sin invitar', resend: 'Reenviar invitación', training: 'Capacitación', apps: 'Apps listas', none: 'Nadie todavía.', roles: { housekeeper: 'Limpieza', maintenance: 'Mantenimiento', supervisor: 'Supervisor' } as Record<string, string>, added: (n: string, e: boolean) => `${n} agregado.${e ? ' Enlace del portal enviado.' : ''}`, sent: 'Invitación enviada.' },
}
const input = 'w-full rounded-xl border border-line bg-white px-3 py-2.5 text-[15px] text-ink placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-brand-200'
const chip = (on: boolean) => `rounded-full px-3.5 py-2 text-[13.5px] font-semibold border ${on ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-line text-ink/80'}`
const Label = ({ children }: { children: React.ReactNode }) => <div className="text-[11.5px] font-semibold uppercase tracking-wider text-muted mb-1">{children}</div>

export function TeamAddDesk() {
  const [lang, setLang] = useLang()
  const t = T[lang]
  const [d, setD] = useState<{ markets: string[]; people: Member[] } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const empty = { name: '', role: 'housekeeper', market: '', lang: 'es' as L, email: '', phone: '', startDate: '', invite: true }
  const [f, setF] = useState(empty)

  const load = useCallback(async () => {
    const r = await fetch('/api/team-add', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ ok: false, error: 'Could not load.' }))
    if (!r.ok) { setErr(r.error || 'No access.'); return }
    setD(r); setF(x => ({ ...x, market: x.market || r.markets[0] || '' }))
  }, [])
  useEffect(() => { load() }, [load])
  const post = (body: any) => fetch('/api/team-add', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())

  const add = async () => {
    setBusy(true); setMsg(null)
    try {
      const r = await post({ action: 'add', person: { ...f, startDate: f.startDate || null } })
      if (!r.ok) { setMsg(r.error || 'Not added.'); return }
      setMsg(t.added(f.name, !!r.emailed)); setF({ ...empty, market: f.market }); load()
    } finally { setBusy(false) }
  }
  const act = async (body: any, ok?: string) => { const r = await post(body); setMsg(r.ok ? (ok || null) : (r.error || 'Error')); load() }

  if (err) return <div className="max-w-xl mx-auto p-6 text-[14px] text-muted">{err}</div>
  if (!d) return <div className="p-10 text-center text-muted"><Loader2 className="animate-spin inline" size={20} /></div>
  return (
    <div className="max-w-xl mx-auto px-4 py-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[22px] text-ink" style={{ fontFamily: 'var(--font-display)', fontWeight: 400 }}>{t.title}</h1>
        <div className="inline-flex rounded-full border border-line bg-white p-0.5">{(['en', 'es'] as L[]).map(l => <button key={l} type="button" onClick={() => setLang(l)} className={`rounded-full px-3 py-1 text-[12.5px] font-bold ${lang === l ? 'bg-brand-600 text-white' : 'text-muted'}`}>{l.toUpperCase()}</button>)}</div>
      </div>
      <p className="text-[13px] text-muted mt-1">{t.sub}</p>

      <section className="mt-4 rounded-2xl border border-line bg-white p-4 space-y-3">
        <div><Label>{t.name}</Label><input className={input} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoComplete="off" /></div>
        <div><Label>{t.role}</Label><div className="flex flex-wrap gap-1.5">{['housekeeper', 'maintenance', 'supervisor'].map(r => <button key={r} type="button" className={chip(f.role === r)} onClick={() => setF({ ...f, role: r })}>{t.roles[r]}</button>)}</div></div>
        {d.markets.length > 1 ? <div><Label>{t.market}</Label><div className="flex flex-wrap gap-1.5">{d.markets.map(m => <button key={m} type="button" className={chip(f.market === m)} onClick={() => setF({ ...f, market: m })}>{m}</button>)}</div></div> : null}
        <div><Label>{t.lang}</Label><div className="flex gap-1.5">{(['es', 'en'] as L[]).map(l => <button key={l} type="button" className={chip(f.lang === l)} onClick={() => setF({ ...f, lang: l })}>{l === 'es' ? 'Español' : 'English'}</button>)}</div></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><Label>{t.email}</Label><input className={input} type="email" inputMode="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></div>
          <div><Label>{t.phone}</Label><input className={input} type="tel" inputMode="tel" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></div>
        </div>
        <div className="max-w-[220px]"><Label>{t.start}</Label><input className={input} type="date" value={f.startDate} onChange={e => setF({ ...f, startDate: e.target.value })} /></div>
        <label className="flex items-center gap-2 text-[14px] text-ink"><input type="checkbox" checked={f.invite} onChange={e => setF({ ...f, invite: e.target.checked })} />{t.invite}</label>
        <button type="button" onClick={add} disabled={busy || !f.name.trim()} className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-brand-600 text-white py-3 text-[15px] font-bold disabled:bg-[#6D7480] disabled:opacity-100">{busy ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={17} />}{t.add}</button>
        {msg ? <p className="text-[13.5px] text-ink bg-[#F3EADB] rounded-xl px-3 py-2">{msg}</p> : null}
      </section>

      <h2 className="mt-6 mb-2 px-1 text-[11.5px] font-semibold uppercase tracking-wider text-muted">{t.team} · {d.people.length}</h2>
      <div className="rounded-2xl border border-line bg-white divide-y divide-line/70">
        {!d.people.length ? <p className="px-4 py-3 text-[13.5px] text-muted">{t.none}</p> : d.people.slice().sort((a, b) => (a.onboardedAt ? 1 : 0) - (b.onboardedAt ? 1 : 0) || a.name.localeCompare(b.name)).map(p => {
          const appsDone = APPS.filter(a => p.apps[a]).length
          const isOpen = open === p.key
          return (
            <div key={p.key}>
              <button type="button" onClick={() => setOpen(isOpen ? null : p.key)} className="w-full flex items-center gap-3 px-4 py-3 text-left">
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-semibold text-ink truncate">{p.name}</span>
                  <span className="block text-[12.5px] text-muted truncate">{t.roles[p.role || ''] || p.role || '—'} · {p.market}</span>
                  {p.onboardedAt ? null : <span className="block text-[12px] text-muted">{t.apps} {appsDone}/4 · {t.training} {p.training.done}/{p.training.total}</span>}
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-bold ${p.onboardedAt ? 'bg-emerald-50 text-emerald-700' : p.invitedAt ? 'bg-brand-50 text-brand-600' : 'bg-[#F3EADB] text-ink'}`}>{p.onboardedAt ? t.done : p.invitedAt ? t.onboarding : t.notInvited}</span>
                <ChevronDown size={16} className={`text-muted shrink-0 transition ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen ? (
                <div className="px-4 pb-3 space-y-2.5">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">{t.apps}</div>
                  <div className="grid grid-cols-2 gap-1.5">{APPS.map(a => {
                    const on = !!p.apps[a]
                    return <button key={a} type="button" onClick={() => act({ action: 'app', key: p.key, app: a, on: !on })} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[13.5px] font-semibold ${on ? 'border-brand-600 bg-brand-50 text-brand-600' : 'border-line text-ink/80'}`}><span className={`w-4 h-4 rounded-full border inline-flex items-center justify-center ${on ? 'bg-brand-600 border-brand-600 text-white' : 'border-line'}`}>{on ? <Check size={11} /> : null}</span>{APP_LABEL[a]}</button>
                  })}</div>
                  <div className="flex items-center justify-between text-[13px] text-muted"><span>{t.training}: <b className="text-ink">{p.training.done}/{p.training.total}</b></span>{p.email ? <button type="button" onClick={() => act({ action: 'invite', key: p.key }, t.sent)} className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-[13px] font-semibold text-ink"><Send size={14} />{t.resend}</button> : null}</div>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
