'use client'
// /facts/<code> — the short form a Breezeway "Unit facts check" links to (Jon, 2026-12-09: "send a Breezeway task
// with a link to fill out"). One unit, only its open questions, a photo per question. Sending it fills the
// Property FAQ and completes the task. Works on a phone; nothing here shows a code or password.
import { useEffect, useState } from 'react'
import { shrinkPhoto, TOO_BIG } from '@/lib/shrink-photo'
import { Loader2, Camera, Check } from 'lucide-react'

type Form = { building: string; unit: string; questions: { key: string; question: string; photo: boolean }[]; submitted: boolean }

export function FactsForm({ code }: { code: string }) {
  const [f, setF] = useState<Form | null>(null)
  const [err, setErr] = useState('')
  const [name, setName] = useState('')
  const [ans, setAns] = useState<Record<string, string>>({})
  const [photos, setPhotos] = useState<Record<string, string[]>>({})
  const [busy, setBusy] = useState('')
  const [done, setDone] = useState(false)
  const api = '/api/public/unit-facts?code=' + encodeURIComponent(code)
  useEffect(() => { fetch(api, { cache: 'no-store' }).then(r => r.json()).then(j => (j.ok ? setF(j.form) : setErr(j.error || 'This link is not valid.'))).catch(() => setErr('Could not load. Check your signal and try again.')) }, [api])
  const upload = async (key: string, file: File | null) => {
    if (!file) return
    setBusy(key); setErr('')
    const blob = await shrinkPhoto(file)
    if (blob.size > TOO_BIG) { setErr('That photo is too large. Try a screenshot of it instead.'); setBusy(''); return }
    const fd = new FormData(); fd.append('file', blob, 'photo.jpg')
    try { const j = await fetch(api + '&photo=1', { method: 'POST', body: fd }).then(r => r.json()); if (j.ok) setPhotos(p => ({ ...p, [key]: (p[key] || []).concat(j.path) })); else setErr(j.error || 'Upload failed') } catch { setErr('Upload failed') } finally { setBusy('') }
  }
  const submit = async () => {
    setBusy('send'); setErr('')
    try { const j = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, answers: ans, photos }) }).then(r => r.json()); if (j.ok) setDone(true); else setErr(j.error || 'Could not send') } catch { setErr('Could not send. Try again.') } finally { setBusy('') }
  }
  const wrap = (c: React.ReactNode) => <main className="min-h-screen bg-app px-4 py-6 px-safe"><div className="mx-auto max-w-lg">{c}</div></main>
  if (err && !f) return wrap(<div className="rounded-2xl bg-white border border-line px-4 py-6 text-[14px] text-ink">{err}</div>)
  if (!f) return wrap(<div className="text-[14px] text-muted flex items-center gap-2"><Loader2 size={16} className="animate-spin" /> Loading…</div>)
  if (done || f.submitted) return wrap(<div className="rounded-2xl bg-white border border-line px-4 py-6 text-center"><Check className="mx-auto text-emerald-600" size={28} /><div className="mt-2 text-[16px] font-bold text-ink">Thank you!</div><div className="text-[13.5px] text-muted mt-1">The answers are in the Property FAQ and the Breezeway task is done.</div></div>)
  const any = f.questions.some(q => (ans[q.key] || '').trim() || (photos[q.key] || []).length)
  return wrap(
    <div className="space-y-3">
      <div>
        <div className="text-[12px] font-semibold uppercase tracking-wider text-muted">Unit facts check</div>
        <h1 className="text-[22px] font-bold text-ink">{f.building} {f.unit}</h1>
        <p className="text-[13.5px] text-muted">A few facts so the team can fix guest problems fast. Skip anything you can’t check. “Same as 1204” works if another unit has the same layout.</p>
      </div>
      {f.questions.map((q, i) => (
        <div key={q.key} className="rounded-2xl bg-white border border-line px-4 py-3">
          <div className="text-[14px] font-semibold text-ink">{i + 1}. {q.question}</div>
          <textarea value={ans[q.key] || ''} onChange={e => setAns(a => ({ ...a, [q.key]: e.target.value }))} rows={2} className="mt-2 w-full rounded-xl border border-line px-3 py-2 text-[15px]" placeholder="Answer" />
          {q.photo ? (
            <div className="mt-2 flex items-center gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-[13.5px] font-semibold text-ink cursor-pointer">{busy === q.key ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />} Add photo<input type="file" accept="image/*" capture="environment" className="hidden" onChange={e => upload(q.key, e.target.files?.[0] || null)} /></label>
              {(photos[q.key] || []).length ? <span className="text-[12.5px] text-emerald-700">{photos[q.key].length} photo{photos[q.key].length > 1 ? 's' : ''} added</span> : null}
            </div>
          ) : null}
          {q.key === 'u_wifi' ? <div className="text-[12px] text-muted mt-1">The password is stored privately, not shown in the FAQ.</div> : null}
        </div>
      ))}
      <div className="rounded-2xl bg-white border border-line px-4 py-3">
        <label className="text-[13.5px] font-semibold text-ink">Your name<input value={name} onChange={e => setName(e.target.value)} className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-[15px]" /></label>
      </div>
      {err ? <div className="text-[13px] text-rose-700">{err}</div> : null}
      <button disabled={!!busy || !name.trim() || !any} onClick={submit} className="w-full rounded-2xl bg-ink text-white py-3 text-[15px] font-bold disabled:opacity-50">{busy === 'send' ? 'Sending…' : 'Send'}</button>
    </div>
  )
}
