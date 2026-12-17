'use client'
// THE OPS BOARD'S PROMPT (Jon, 2026-12-17): "you could say something like, can we assign 5 unit checks for Rustic 13,
// Rustic 14, Rustic 15. You should be able to speak into it. And then once it reviews it, it then generates the tasks in
// the column very cleanly and tightly. You can then assign from there, and it's always for the day … once you assign
// them, you can then say push, and then it should populate on the ops board."
// Type or speak → /api/schedule/prompt with the board's `day` (day mode: one day, nothing skipped for being occupied) →
// a tight column of drafts → assign → Push creates each through /api/ops-today/add-task. A unit with a guest in it is
// flagged "Guest in unit — are you sure?" and must be ticked before Push; it goes to Breezeway flagged for PTE, and the
// team is told to confirm PTE with customer service (/api/schedule/pte-notify).
import { useEffect, useRef, useState } from 'react'
import { Sparkles, Loader2, X, Check, Mic, MicOff, AlertTriangle } from 'lucide-react'

type Person = { id: number; name: string; departments: string[] }
type Row = { listingId: string; unit: string; why: string; guest?: string | null; skip: string | null; keep: boolean; sure: boolean; personId: number | null; state?: 'busy' | 'done' | 'fail'; msg?: string; taskId?: string }
type Plan = { ok: true; title: string; department: string; priority: string; templateId: number | null; assignee: { id: number; name: string } | null; rows: any[]; notes: string[] }

const ES: Record<string, string> = {
  'Say or type what to schedule today…': 'Di o escribe qué programar hoy…', 'Go': 'Ir', 'Thinking…': 'Pensando…', 'Push': 'Enviar',
  'Cancel': 'Cancelar', 'Close': 'Cerrar', 'Unassigned': 'Sin asignar', 'Everyone to': 'Todos a', 'Guest in unit — are you sure?': 'Huésped en la unidad — ¿seguro?',
  'Yes, I\u2019m sure': 'Sí, seguro', 'Skipped': 'Omitida', 'Pushed': 'Enviadas', 'Listening…': 'Escuchando…', 'Task': 'Tarea',
  'Team told to confirm PTE with customer service.': 'Se avisó al equipo que confirme el permiso de entrada con servicio al cliente.',
  'Tick the flagged units to push them, or remove them.': 'Marca las unidades señaladas para enviarlas, o quítalas.',
  'vacant': 'vacía', 'checkout today': 'salida hoy', 'arrival today': 'llegada hoy', 'blocked': 'bloqueada', 'same-day turn': 'cambio del mismo día',
}
export function DayPrompt({ day, lang = 'en', onCreated }: { day: string; lang?: 'en' | 'es'; onCreated?: () => void }) {
  const t = (s: string) => (lang === 'es' ? ES[s] || s : s)
  const tw = (why: string) => lang === 'es' ? why.replace(/^(vacant|checkout today|arrival today|blocked|same-day turn)/, m => ES[m] || m).replace('guest staying until', 'huésped hasta').replace('owner staying until', 'dueño hasta').replace('do it before', 'hacerlo antes') : why
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [title, setTitle] = useState('')
  const [roster, setRoster] = useState<Person[]>([])
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState<string>('')
  const [listening, setListening] = useState(false)
  const rec = useRef<any>(null)
  const canSpeak = typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)

  useEffect(() => { fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {}) }, [])
  useEffect(() => { setPlan(null); setRows([]); setDone('') }, [day])

  const speak = () => {
    if (listening) { try { rec.current?.stop() } catch { /* stopped */ } return }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SR) return
    const r = new SR(); rec.current = r
    r.lang = lang === 'es' ? 'es-US' : 'en-US'; r.interimResults = true; r.continuous = false
    r.onresult = (e: any) => { let s = ''; for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript; setText(s) }
    r.onend = () => setListening(false); r.onerror = () => setListening(false)
    setListening(true); r.start()
  }

  const ask = async () => {
    if (text.trim().length < 4 || busy || !day) return
    setBusy(true); setErr(''); setPlan(null); setRows([]); setDone('')
    try {
      const r = await fetch('/api/schedule/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: text.trim(), day }) })
      const j = await r.json().catch(() => null)
      if (!j || !j.ok) throw new Error((j && (j.error || j.message)) || 'Could not read that.')
      setPlan(j); setTitle(j.title)
      setRows((j.rows || []).map((x: any) => ({ listingId: x.listingId, unit: x.unit, why: x.why, guest: x.guest || null, skip: x.skip, keep: !x.skip, sure: false, personId: j.assignee ? j.assignee.id : null })))
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy(false) }
  }
  const setRow = (i: number, p: Partial<Row>) => setRows(rs => rs.map((r, k) => (k === i ? { ...r, ...p } : r)))
  const live = rows.filter(r => r.keep && !r.skip)
  const ready = live.filter(r => !r.guest || r.sure)
  const waiting = live.length - ready.length

  const push = async () => {
    if (!plan || running || !ready.length || !title.trim()) return
    setRunning(true)
    const pte: any[] = []
    let ok = 0
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      if (!r.keep || r.skip || (r.guest && !r.sure) || r.state === 'done') continue
      setRow(i, { state: 'busy' })
      try {
        const res = await fetch('/api/ops-today/add-task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          listingId: r.listingId, title: title.trim(), department: plan.department, priority: plan.priority, date: day,
          assigneeIds: r.personId != null ? [r.personId] : [], ...(plan.templateId ? { templateId: plan.templateId } : {}),
          description: 'From the Ops board prompt — ' + r.why + '.', ...(plan.department === 'maintenance' ? { troubleshoot: '' } : {}),
          ...(r.guest ? { pte: true, pteNote: r.guest } : {}), origin: 'ops-board-prompt' }) })
        const j = await res.json().catch(() => null)
        if (!res.ok || !j || !j.ok) throw new Error((j && (j.error || j.message)) || 'Could not create')
        ok++
        setRow(i, { state: 'done', taskId: String(j.taskId || ''), msg: '#' + j.taskId })
        if (r.guest) pte.push({ listingId: r.listingId, unit: r.unit, task: title.trim(), guest: r.guest, who: roster.find(p => p.id === r.personId)?.name || '', taskId: String(j.taskId || '') })
      } catch (e: any) { setRow(i, { state: 'fail', msg: String(e?.message || e) }) }
    }
    if (pte.length) await fetch('/api/schedule/pte-notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ day, rows: pte }) }).catch(() => null)
    setRunning(false)
    setDone(t('Pushed') + ': ' + ok + (pte.length ? ' · ' + t('Team told to confirm PTE with customer service.') : ''))
    try { window.dispatchEvent(new CustomEvent('task:added')) } catch { /* SSR */ }
    if (onCreated) onCreated()
  }
  const close = () => { setPlan(null); setRows([]); setErr(''); setDone(''); setText('') }

  return (
    <div>
      <div className="flex items-center gap-1.5 rounded-xl border border-line px-2.5 py-1.5 focus-within:border-ink/40">
        <Sparkles size={14} className="text-brand-600 shrink-0" />
        <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ask() }} placeholder={listening ? t('Listening…') : t('Say or type what to schedule today…')}
          className="flex-1 min-w-0 bg-transparent outline-none text-[13px] text-ink placeholder:text-muted" aria-label="Ask the scheduler" />
        {canSpeak && <button onClick={speak} aria-label={listening ? 'Stop' : 'Speak'} className={'h-7 w-7 grid place-items-center rounded-lg ' + (listening ? 'bg-rose-600 text-white' : 'text-muted hover:text-ink')}>{listening ? <MicOff size={14} /> : <Mic size={14} />}</button>}
        <button onClick={ask} disabled={busy || text.trim().length < 4} className="rounded-lg bg-[#0A175F] text-white px-2.5 py-1 text-[12px] font-bold disabled:opacity-40 inline-flex items-center gap-1">{busy && <Loader2 size={11} className="animate-spin" />}{busy ? t('Thinking…') : t('Go')}</button>
      </div>
      {err && <p className="mt-1.5 text-[12px] text-rose-700">{err}</p>}
      {plan && (
        <div className="mt-2">
          <div className="flex items-center gap-1.5 mb-1.5">
            <input value={title} onChange={e => setTitle(e.target.value)} disabled={running || !!done} aria-label={t('Task')} className="flex-1 min-w-0 rounded-lg border border-line px-2 py-1 text-[12.5px] font-semibold" />
            <select disabled={running || !!done} onChange={e => { const id = e.target.value ? Number(e.target.value) : null; setRows(rs => rs.map(r => ({ ...r, personId: id }))) }} value="" className="rounded-lg border border-line bg-white px-1.5 py-1 text-[12px] max-w-[120px]">
              <option value="">{t('Everyone to')}…</option>
              {roster.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          {plan.notes.map((n, i) => <p key={i} className="text-[11px] text-muted">{n}</p>)}
          <div className="flex flex-col gap-1">
            {rows.map((r, i) => r.skip ? (
              <div key={r.listingId} className="flex items-center gap-1.5 rounded-lg bg-app px-2 py-1 text-[11.5px] text-muted"><AlertTriangle size={11} className="text-amber-600" /><b className="text-ink">{r.unit}</b> · {t('Skipped')} — {r.skip}</div>
            ) : (
              <div key={r.listingId} className={'rounded-lg border px-2 py-1 ' + (!r.keep ? 'opacity-40 border-line' : r.guest ? 'border-amber-300 bg-amber-50' : 'border-line')}>
                <div className="flex items-center gap-1.5">
                  <span className="text-[12.5px] font-semibold text-ink truncate flex-1" title={r.unit}>{r.unit}</span>
                  <select value={r.personId ?? ''} disabled={running || r.state === 'done'} onChange={e => setRow(i, { personId: e.target.value ? Number(e.target.value) : null })} className="rounded-md border border-line bg-white px-1 py-0.5 text-[11.5px] max-w-[120px]">
                    <option value="">{t('Unassigned')}</option>
                    {plan.assignee && !roster.some(p => p.id === plan.assignee!.id) && <option value={plan.assignee.id}>{plan.assignee.name}</option>}
                    {roster.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  {r.state === 'busy' ? <Loader2 size={12} className="animate-spin text-muted" /> : r.state === 'done' ? <Check size={13} className="text-emerald-600" /> : <button onClick={() => setRow(i, { keep: !r.keep })} disabled={running} aria-label="Remove" className="text-muted hover:text-rose-600"><X size={12} /></button>}
                </div>
                <div className="text-[10.5px] text-muted">{tw(r.why)}{r.state === 'fail' ? <span className="text-rose-700"> · {r.msg}</span> : null}</div>
                {r.guest && r.keep && r.state !== 'done' && (
                  <label className="mt-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 cursor-pointer">
                    <input type="checkbox" checked={r.sure} onChange={e => setRow(i, { sure: e.target.checked })} disabled={running} />
                    {t('Guest in unit — are you sure?')}
                  </label>
                )}
              </div>
            ))}
          </div>
          {waiting > 0 && !done && <p className="mt-1 text-[11px] text-amber-800">{t('Tick the flagged units to push them, or remove them.')}</p>}
          {done && <p className="mt-1.5 text-[12px] font-semibold text-emerald-700">{done}</p>}
          <div className="mt-2 flex items-center gap-2">
            {!done && <button onClick={push} disabled={running || !ready.length || !title.trim()} className="rounded-lg bg-brand-600 text-white px-3.5 py-1.5 text-[12.5px] font-bold disabled:opacity-40 inline-flex items-center gap-1">{running && <Loader2 size={11} className="animate-spin" />}{t('Push')} {ready.length}</button>}
            <button onClick={close} disabled={running} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-muted hover:text-ink">{done ? t('Close') : t('Cancel')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
