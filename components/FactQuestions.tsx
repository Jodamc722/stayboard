'use client'
// PROPERTY FAQ — MISSING FACTS (Jon, 2026-12-09; lib/fact-asks). Two pieces for /faq → Unit facts:
//   QuestionsForYou  the questions put to me (supervisor, CCS, Bernadette, Karla; Jon sees everyone's). Answer,
//                    add a photo, "Same as 1204", or Don't know. Each answer lands in the FAQ with my name.
//   AskingPanel      (owner) Jon's switch: asking on/off, Breezeway tasks on/off, send hour, per-person cap,
//                    weekly task cap; today's batch exactly as it would go out, and the Breezeway candidates.
import { useCallback, useEffect, useState } from 'react'
import { shrinkPhoto, TOO_BIG } from '@/lib/shrink-photo'
import { Loader2, MessageSquareText, Camera, Send, RefreshCw } from 'lucide-react'

const ghost = 'inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:bg-app disabled:opacity-50'
const input = 'rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px]'
const post = (body: any) => fetch('/api/faq/facts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())

function Ask({ q, onDone }: { q: any; onDone: () => void }) {
  const [text, setText] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const upload = async (f: File | null) => {
    if (!f) return
    setBusy(true); setErr('')
    const blob = await shrinkPhoto(f)
    if (blob.size > TOO_BIG) { setErr('That photo is too large. Try a screenshot of it instead.'); setBusy(false); return }
    const fd = new FormData(); fd.append('file', blob, 'photo.jpg'); fd.append('askId', q.id)
    try { const j = await fetch('/api/faq/facts/photo', { method: 'POST', body: fd }).then(r => r.json()); if (j.ok) setPhotos(p => p.concat(j.path)); else setErr(j.error || 'Upload failed') } catch (e: any) { setErr(e?.message || 'Upload failed') } finally { setBusy(false) }
  }
  const send = async (dontKnow = false) => {
    setBusy(true); setErr('')
    try { const j = await post({ action: 'answer', askId: q.id, answer: text, photos, dontKnow }); if (j.ok) onDone(); else setErr(j.error || 'Could not save') } catch (e: any) { setErr(e?.message || 'Could not save') } finally { setBusy(false) }
  }
  return (
    <li className="rounded-xl border border-line bg-white px-3 py-2">
      <div className="text-[11.5px] text-muted">{q.building}{q.unit ? ' · ' + q.unit : ' · whole building'}{q.why && q.why !== 'backlog' ? ' · ' + q.why : ''}{q.status === 'expired' ? ' · asked again' : ''}{q.responder_name ? ' · to ' + q.responder_name : ''}</div>
      <div className="text-[13.5px] text-ink font-medium mt-0.5">{q.question}</div>
      <div className="mt-1.5 flex gap-1.5 flex-wrap items-center">
        <input value={text} onChange={e => setText(e.target.value)} placeholder={q.level === 'unit' ? 'Your answer, or "Same as 1204"' : 'Your answer'} className={input + ' flex-1 min-w-[12rem]'} />
        {q.photo ? <label className={ghost + ' cursor-pointer'}><Camera size={13} /> {photos.length ? photos.length + ' photo' + (photos.length > 1 ? 's' : '') : 'Photo'}<input type="file" accept="image/*" capture="environment" className="hidden" onChange={e => upload(e.target.files?.[0] || null)} /></label> : null}
        <button disabled={busy || (!text.trim() && !photos.length)} onClick={() => send(false)} className={ghost + ' bg-ink text-white border-ink hover:bg-ink/90'}>{busy ? <Loader2 size={13} className="animate-spin" /> : null}Save</button>
        <button disabled={busy} onClick={() => send(true)} className={ghost}>Don’t know</button>
      </div>
      {q.key === 'u_wifi' ? <div className="text-[11px] text-muted mt-1">The password is saved apart from the FAQ text, behind the vault PIN.</div> : null}
      {err ? <div className="text-[12px] text-rose-700 mt-1">{err}</div> : null}
    </li>
  )
}

export function QuestionsForYou({ owner }: { owner: boolean }) {
  const [rows, setRows] = useState<any[] | null>(null)
  const [all, setAll] = useState(false)
  const load = useCallback(() => { fetch('/api/faq/facts?view=questions', { cache: 'no-store' }).then(r => r.json()).then(j => setRows(j.ok ? j.rows || [] : [])).catch(() => setRows([])) }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get('view') === 'questions') document.getElementById('faq-questions')?.scrollIntoView() } catch { /* fine */ } }, [rows])
  if (!rows || !rows.length) return null
  const shown = all ? rows : rows.slice(0, 5)
  return (
    <section id="faq-questions" className="rounded-2xl border border-brand-200 bg-brand-50/40 px-4 py-3 max-w-3xl">
      <div className="flex items-center gap-2"><MessageSquareText size={15} className="text-brand-700" /><h2 className="text-[15px] font-bold text-ink">Questions for you</h2><span className="text-[12px] text-muted">{rows.length} open{owner ? ' (everyone’s)' : ''}</span></div>
      <p className="text-[12px] text-muted mt-0.5">Each answer goes straight into the FAQ with your name and today’s date. Don’t know is a fine answer: the unit then gets a quick Breezeway check.</p>
      <ul className="mt-2 space-y-2">{shown.map(q => <Ask key={q.id} q={q} onDone={() => setRows(rs => (rs || []).filter(x => x.id !== q.id))} />)}</ul>
      {rows.length > 5 ? <button onClick={() => setAll(!all)} className="mt-2 text-[12px] font-semibold text-muted hover:text-ink">{all ? 'Show fewer' : `Show all ${rows.length}`}</button> : null}
    </section>
  )
}

export function AskingPanel() {
  const [d, setD] = useState<any>(null)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(() => { setD(null); fetch('/api/faq/facts?view=asking', { cache: 'no-store' }).then(r => r.json()).then(setD).catch(e => setD({ ok: false, error: String(e) })) }, [])
  useEffect(() => { load() }, [load])
  const save = async (patch: any) => { setBusy('save'); const j = await post({ action: 'ask.settings', ...patch }).catch(() => ({ ok: false })); setBusy(''); if (j.ok) setD((x: any) => ({ ...x, settings: j.settings })); else setMsg(j.error || 'Could not save') }
  const act = async (action: string, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(action); setMsg('')
    const j = await post({ action, confirm: true }).catch(e => ({ ok: false, error: String(e) }))
    setBusy('')
    setMsg(j.skipped || (j.ok ? (action === 'ask.send' ? `Sent ${j.questions} question(s) to ${j.sent} people.` : action === 'ask.read' ? `Read ${j.read} thread(s): ${j.answered} answered, ${j.dontKnow} don't know.` : `Created ${j.created} Breezeway check(s).`) : (j.errors || []).join(' · ') || j.error || 'Failed'))
    load()
  }
  if (!d) return <div className="rounded-2xl border border-line bg-white px-4 py-3 text-[13px] text-muted flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading asking…</div>
  if (!d.ok) return <div className="rounded-2xl border border-line bg-white px-4 py-3 text-[13px] text-rose-700">{d.error || 'Could not load'}</div>
  const s = d.settings || {}
  const Toggle = ({ k, label, hint }: { k: 'asking' | 'tasks'; label: string; hint: string }) => (
    <label className="flex items-start gap-2 py-1">
      <input type="checkbox" checked={!!s[k]} disabled={!!busy} onChange={e => save({ [k]: e.target.checked })} className="mt-1" />
      <span><span className="text-[13px] font-semibold text-ink">{label}</span><span className="block text-[11.5px] text-muted">{hint}</span></span>
    </label>
  )
  return (
    <div className="rounded-2xl border border-line bg-white px-4 py-3 lg:col-span-2">
      <div className="flex items-center gap-2"><h2 className="text-[15px] font-bold text-ink">Asking for missing facts</h2><button onClick={load} className={ghost + ' ml-auto'}><RefreshCw size={13} /> Refresh</button></div>
      <p className="text-[12px] text-muted mt-0.5">Ten core questions: four per building (asked once) and six per unit. Supervisors, CCS, Bernadette and Karla get at most {s.perDay} a day each, in one batch, by Slack and the Lighthouse inbox. A “don’t know”, or two batches with no answer, sends the unit a Breezeway “Unit facts check” with a link to a short form.</p>
      {!d.ready ? <div className="mt-2 text-[12.5px] text-amber-800">{d.error || 'Run migration 192 first.'}</div> : null}
      <div className="mt-2 grid sm:grid-cols-2 gap-x-4">
        <Toggle k="asking" label="Ask people (Slack + inbox)" hint={`Off until you turn it on. Sends once a day at ${s.sendHour}:00 ET.`} />
        <Toggle k="tasks" label="Create Breezeway checks" hint={`Off until you turn it on. At most ${s.weeklyTasks} new a week, one per unit at a time.`} />
      </div>
      <div className="flex gap-3 flex-wrap text-[12.5px] mt-1">
        <label>Send at <select value={s.sendHour} onChange={e => save({ sendHour: Number(e.target.value) })} className={input}>{Array.from({ length: 15 }, (_, i) => i + 6).map(h => <option key={h} value={h}>{h > 12 ? h - 12 + ' PM' : h === 12 ? '12 PM' : h + ' AM'}</option>)}</select></label>
        <label>Per person a day <input type="number" min={1} max={10} value={s.perDay} onChange={e => save({ perDay: Number(e.target.value) })} className={input + ' w-16'} /></label>
        <label>Breezeway checks a week <input type="number" min={0} max={50} value={s.weeklyTasks} onChange={e => save({ weeklyTasks: Number(e.target.value) })} className={input + ' w-16'} /></label>
      </div>
      <div className="mt-3 text-[12.5px] text-muted">{d.open} core questions open{d.busy ? ` · ${d.busy} already asked or in a check` : ''}. Today’s batch, exactly as it would go out (nothing is sent from this preview):</div>
      <div className="mt-1.5 grid md:grid-cols-2 gap-2">
        {(d.batches || []).map((b: any) => (
          <details key={b.responder} className="rounded-xl border border-line px-3 py-2">
            <summary className="cursor-pointer text-[13px] font-semibold text-ink">{b.name} · {b.count} question{b.count === 1 ? '' : 's'} <span className="font-normal text-muted">· {b.channel}</span></summary>
            <pre className="mt-1.5 whitespace-pre-wrap text-[12px] text-ink/90 font-sans">{b.text}</pre>
          </details>
        ))}
        {!(d.batches || []).length ? <div className="text-[12.5px] text-muted">Nothing to ask today.</div> : null}
      </div>
      <div className="mt-3 text-[12.5px] text-muted">Breezeway checks that would be created now ({d.escalate?.thisWeek || 0} of {d.escalate?.cap} used this week):</div>
      <ul className="mt-1 text-[12.5px] space-y-0.5">{(d.escalate?.candidates || []).map((c: any) => <li key={c.listingId}>{c.building} {c.unit} · {c.questions.length} question{c.questions.length === 1 ? '' : 's'}</li>)}{!(d.escalate?.candidates || []).length ? <li className="text-muted">None yet: only after a “don’t know” or two unanswered batches.</li> : null}</ul>
      <div className="mt-3 flex gap-2 flex-wrap">
        <button disabled={!!busy || !(d.batches || []).length} onClick={() => act('ask.send', 'Send today’s batch now, in Slack and the Lighthouse inbox?')} className={ghost}>{busy === 'ask.send' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send today’s batch now</button>
        <button disabled={!!busy} onClick={() => act('ask.read')} className={ghost}>{busy === 'ask.read' ? <Loader2 size={13} className="animate-spin" /> : null}Read Slack replies</button>
        <button disabled={!!busy || !s.tasks || !(d.escalate?.candidates || []).length} onClick={() => act('ask.escalate', 'Create these Breezeway checks now?')} className={ghost}>{busy === 'ask.escalate' ? <Loader2 size={13} className="animate-spin" /> : null}Create Breezeway checks</button>
      </div>
      {msg ? <div className="mt-2 text-[12.5px] text-ink">{msg}</div> : null}
    </div>
  )
}
