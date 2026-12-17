'use client'
// A PERSON'S OWN PAGE, ON THEIR PHONE (Jon, 2026-10-26; grown 2026-11-25). /learn/<code>: no login —
// the link they get by email is the key. Onboarding (apps, training + quizzes, the handbook), their
// schedule once it is pushed, hours, tasks, the inspections a supervisor has sent them, and their
// profile. English or Spanish, one tap, remembered.
import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { MemberProfile, type Profile, type Lang } from '@/components/MemberProfile'
import { greetLine } from '@/components/MemberDashboard'
import { ROLES, roleOf } from '@/lib/team-roles'

const BAD = { en: 'This link is not valid. Ask your supervisor for a new one.', es: 'Este enlace no es válido. Pide uno nuevo a tu supervisor.' }
// STAY BRAND (Jon 12-17): titles in the display face (Julius Sans One in the Stay theme), one weight only, never
// faux-bold.

export function LearnPage({ code, preview = false }: { code: string; preview?: boolean }) {
  const [data, setData] = useState<Profile | null>(null)
  const [lang, setLang] = useState<Lang>('en')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const url = '/api/public/training/' + encodeURIComponent(code)

  const act = useCallback(async (body: Record<string, any>) => {
    // PREVIEW (a manager looking): nothing is saved, signed, ticked or logged as this person.
    if (preview) { if (body?.action === 'lang' || body?.action === 'view' || body?.action === 'notice.read') return { ok: true }; throw new Error('Preview only. Nothing is saved from here; they do this on their own phone.') }
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
    return j
  }, [url, preview])

  // FAST OPEN (Jon, 2026-12-07: "need faster loading"): the page they saw last time shows at once from this
  // phone, and the fresh one replaces it a moment later. A manager's preview never reads or leaves a copy.
  const store = 'portal:' + code
  const load = useCallback(async (first = false) => {
    if (first && !preview) {
      try { const hit = JSON.parse(window.localStorage.getItem(store) || 'null'); if (hit?.ok && hit.person) { setData(hit); setLang(hit.person.lang === 'es' ? 'es' : 'en'); setLoading(false) } } catch { /* no saved copy */ }
    }
    try {
      const r = await fetch(url + (preview ? '?preview=1' : ''), { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`)
      setData(j); setErr('')
      if (first) setLang(j.person?.lang === 'es' ? 'es' : 'en')
      if (!preview) { try { window.localStorage.setItem(store, JSON.stringify(j)) } catch { /* storage full or off */ } }
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setLoading(false) }
  }, [url, preview, store])
  useEffect(() => { load(true) }, [load])

  const pickLang = (l: Lang) => { setLang(l); act({ action: 'lang', lang: l }).catch(() => {}) }

  if (loading) return <div className="min-h-[100dvh] bg-app flex items-center justify-center text-muted"><Loader2 className="animate-spin" /></div>
  if (!data) return <div className="min-h-[100dvh] bg-app px-6 py-16 text-center text-[15px] text-ink/80">{BAD.en}<br /><span className="text-muted">{BAD.es}</span></div>

  return (
    <div className="min-h-[100dvh] bg-app text-ink" style={{ fontFamily: "'Montserrat',system-ui,sans-serif" }}>
      {preview ? <div className="sticky top-0 z-20 bg-brand-600 text-white text-center text-[12.5px] font-semibold px-3 py-2">Preview of {data.person.name}'s portal. This is what they see. Nothing you tap here is saved.</div> : null}
      {/* v2 header (Mia 12-17, Jon approved): one 56px navy bar with the logo and EN/ES; the greeting is one line below. */}
      <div className="bg-brand-600">
        <div className="max-w-md mx-auto px-4 h-14 flex items-center justify-between">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/stay-logo-white.png" alt="Stay Hospitality" className="h-7 w-auto" />
          <div className="inline-flex rounded-full bg-white/15 p-0.5 text-[12px] font-bold">
            {(['en', 'es'] as Lang[]).map(l => <button key={l} type="button" onClick={() => pickLang(l)} aria-pressed={lang === l} className={`rounded-full px-3 py-1 ${lang === l ? 'bg-white text-brand-600' : 'text-white/80'}`}>{l === 'en' ? 'EN' : 'ES'}</button>)}
          </div>
        </div>
      </div>
      <div className="max-w-md mx-auto px-4 pt-3.5 pb-16">
        <div className="mb-1">
          <h1 className="text-[22px] font-semibold leading-tight text-brand-600">{lang === 'es' ? 'Hola' : 'Hi'}, {data.portal?.about?.answers?.nickname || data.person.name.split(' ')[0]}</h1>
          <p className="text-[14px] text-ink/70 mt-0.5">{data.onboarding.onboardedAt ? greetLine(data, lang) : ([(lang === 'es' && roleOf(data.onboarding.track) ? ROLES.find(r => r.key === roleOf(data.onboarding.track))?.label.es : null) || data.portal?.details?.title || data.onboarding.trackLabel, data.person.market].filter(Boolean).join(' · ') || 'Stay Hospitality')}</p>
        </div>
        <MemberProfile data={data} lang={lang} mode="self" act={act} onChanged={() => load()} />
      </div>
    </div>
  )
}
