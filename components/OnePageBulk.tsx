'use client'
// ONE-PAGE DESK BULK BAR (Jon, 2026-12-17). Pick units by building, unit or person, tick them, then one sticky navy
// bar: Add task (presets first, "+ New task", "Ask AI") · Add strip · Assign · Clear. Nothing is created until the
// guard has checked every unit against its bookings that day ("12 OK · 3 skipped: guest in house (…)"); blocked
// units are unticked, Confirm creates only the rest, and Undo is open for 15 minutes. Behind market_dash_v2.
import { useEffect, useMemo, useState } from 'react'
import { Loader2, Sparkles, Plus, X, Undo2 } from 'lucide-react'
import { guardSummary, guardDetail } from '@/lib/task-guard-rules'
import type { BulkPreset } from '@/lib/one-page-rules'

const NAVY = '#0A175F', SAND = '#F3EADB'
const BULK_MAX = 40 // same cap as /api/one-page/bulk-create
type Unit = { id: string; unit: string; building: string; people: string[] }
type Verdict = { id: string; level: 'ok' | 'warn' | 'block'; reason: string }
type Person = { id: number; name: string }
const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
async function j(url: string, init?: RequestInit) {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json' } })
  const b = await r.json().catch(() => ({}))
  if (!r.ok || b.ok === false) throw new Error(b.error || 'Something went wrong.')
  return b
}

/** `onStaged` (the /ops preview, ops desk audit 12-22): Confirm STAGES the tasks (/api/ops-v3/add, Push sends them)
 *  instead of creating them in Breezeway at once. /plan passes nothing and keeps the direct create with its Undo. */
export function OnePageBulk({ market, onSwitchMarket, preselect, date, onStaged }: { market: string; onSwitchMarket?: (boardMarket: string) => void; preselect?: string[]; date?: string; onStaged?: () => void }) {
  const [units, setUnits] = useState<Unit[] | null>(null)
  const [presets, setPresets] = useState<BulkPreset[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [mode, setMode] = useState<'building' | 'unit' | 'people'>('building')
  const [pick, setPick] = useState('')
  const [sel, setSel] = useState<Record<string, boolean>>({})
  const [task, setTask] = useState<{ name: string; department: BulkPreset['department']; date: string; assigneeId: number | null; presetId?: string } | null>(null)
  const [panel, setPanel] = useState<'' | 'task' | 'ai'>('')
  const [showWhy, setShowWhy] = useState(false)
  // The AI's picks are marked until a person changes that tick; units it left out say why (Mia 2026-12-17).
  const [aiPicked, setAiPicked] = useState<Record<string, boolean>>({})
  const [aiWhy, setAiWhy] = useState<Record<string, string>>({})
  // A preset picked with nothing ticked: the guard reads every unit in view and offers the eligible ones.
  const [eligible, setEligible] = useState<Verdict[] | null>(null)
  const [switchTo, setSwitchTo] = useState<string | null>(null)
  const [ai, setAi] = useState(''), [aiNote, setAiNote] = useState('')
  const [checks, setChecks] = useState<Verdict[] | null>(null)
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [done, setDone] = useState<{ text: string; runId: string | null } | null>(null)

  useEffect(() => {
    setUnits(null); setSel({}); setChecks(null); setDone(null)
    j('/api/one-page/units?market=' + encodeURIComponent(market)).then(b => { setUnits(b.units || []); setPresets(b.presets || []) }).catch(() => setUnits([]))
  }, [market])
  // From the Schedule "By property" view: the units ticked there come in ticked here.
  const preKey = (preselect || []).join(',')
  useEffect(() => { if (preselect?.length) { setSel(Object.fromEntries(preselect.map(id => [id, true]))); setChecks(null); setDone(null) } }, [preKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { j('/api/breezeway/people').then(b => setPeople(Array.isArray(b.people) ? b.people : [])).catch(() => {}) }, [])

  const options = useMemo(() => {
    const u = units || []
    if (mode === 'building') return Array.from(new Set(u.map(x => x.building))).sort()
    if (mode === 'people') return Array.from(new Set(u.flatMap(x => x.people))).sort()
    return []
  }, [units, mode])
  const shown = useMemo(() => {
    const u = units || [], q = pick.trim().toLowerCase()
    if (!q) return u
    if (mode === 'building') return u.filter(x => x.building.toLowerCase() === q)
    if (mode === 'people') return u.filter(x => x.people.some(p => p.toLowerCase() === q))
    return u.filter(x => x.unit.toLowerCase().includes(q))
  }, [units, mode, pick])
  const chosen = (units || []).filter(u => sel[u.id])
  const verdictOf = (id: string) => checks?.find(c => c.id === id)
  const ready = checks ? checks.filter(c => c.level !== 'block' && sel[c.id]).length : 0
  const nameOf = (id: string) => (units || []).find(u => u.id === id)?.unit || id
  const allOn = shown.length > 0 && shown.every(u => sel[u.id])

  const startTask = (t: { name: string; department: BulkPreset['department']; date?: string; assigneeId?: number | null; id?: string }) => {
    const next = { name: t.name, department: t.department, date: t.date || date || ymdET(new Date()), assigneeId: t.assigneeId ?? task?.assigneeId ?? null, presetId: t.id }
    setTask(next); setPanel('task'); setChecks(null); setErr(''); setShowWhy(false); setEligible(null)
    if (!chosen.length && t.name && t.id) findEligible(next)
  }
  const findEligible = async (t: { name: string; date: string; presetId?: string }) => {
    if (!shown.length) return
    setBusy('eligible')
    try {
      const b = await j('/api/one-page/guard', { method: 'POST', body: JSON.stringify({ name: t.name, date: t.date, presetId: t.presetId, listingIds: shown.slice(0, 300).map(u => u.id) }) })
      setEligible(b.verdicts || [])
    } catch (e: any) { setErr(e.message) }
    setBusy('')
  }
  const takeEligible = () => {
    if (!eligible) return
    const n: Record<string, boolean> = {}
    for (const v of eligible) if (v.level !== 'block') n[v.id] = true
    setSel(n); setChecks(eligible); setEligible(null)
  }
  const askAi = async () => {
    setBusy('ai'); setErr(''); setAiNote(''); setSwitchTo(null)
    try {
      const r = await fetch('/api/one-page/bulk-draft', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: ai, market }) })
      const b = await r.json().catch(() => ({}))
      if (!r.ok || b.ok === false) { if (b.switchMarket) setSwitchTo(String(b.switchMarket)); throw new Error(b.error || 'Something went wrong.') }
      const who = b.draft.person ? people.find(p => p.name.toLowerCase() === String(b.draft.person).toLowerCase()) || people.find(p => p.name.toLowerCase().startsWith(String(b.draft.person).toLowerCase().split(/\s+/)[0])) : null
      startTask({ name: b.draft.name, department: b.draft.department, date: b.draft.date, assigneeId: who ? who.id : null })
      // The AI picked units from the day: tick them (blocked ones stay unticked), and show the guard's verdicts.
      const ids: string[] = Array.isArray(b.draft.unitIds) ? b.draft.unitIds : []
      if (ids.length) {
        const v: Verdict[] = b.verdicts || []
        const n: Record<string, boolean> = {}
        for (const id of ids) if (!v.some(x => x.id === id && x.level === 'block')) n[id] = true
        setSel(n); setAiPicked(n)
        // Show the building the AI worked in, so the skipped units and their reasons sit beside the picks.
        const blds = Array.from(new Set((units || []).filter(u => ids.includes(u.id)).map(u => u.building)))
        if (blds.length === 1) { setMode('building'); setPick(blds[0]) } else setPick('')
        setChecks(v.length ? v : null)
      }
      setAiWhy(b.why && typeof b.why === 'object' ? b.why : {})
      setAiNote([b.draft.reason, b.note, b.draft.person && !who ? 'Could not match "' + b.draft.person + '" to a Breezeway person.' : '', 'Draft only: check it, then Confirm.'].filter(Boolean).join(' '))
    } catch (e: any) { setErr(e.message) }
    setBusy('')
  }
  const check = async () => {
    if (!task || !chosen.length) return
    if (chosen.length > BULK_MAX) { setErr('At most ' + BULK_MAX + ' units at a time. Untick ' + (chosen.length - BULK_MAX) + '.'); return }
    setBusy('check'); setErr('')
    try {
      const b = await j('/api/one-page/guard', { method: 'POST', body: JSON.stringify({ name: task.name, date: task.date, presetId: task.presetId, listingIds: chosen.map(u => u.id) }) })
      const v: Verdict[] = b.verdicts || []
      setChecks(v)
      // blocked units are unticked, so Confirm only creates the ones that passed
      setSel(s => { const n = { ...s }; for (const x of v) if (x.level === 'block') delete n[x.id]; return n })
    } catch (e: any) { setErr(e.message) }
    setBusy('')
  }
  const confirm = async () => {
    if (!task || !checks) return
    const ids = checks.filter(c => c.level !== 'block' && sel[c.id]).map(c => c.id)
    if (!ids.length) return
    setBusy('confirm'); setErr('')
    try {
      if (onStaged) {
        // The guard check above was shown and confirmed, so its "check" units go in with confirm. Push sends them.
        const who = task.assigneeId ? people.find(x => x.id === task.assigneeId)?.name || '' : ''
        const b = await j('/api/ops-v3/add', { method: 'POST', body: JSON.stringify({ ...task, priority: 'normal', listingIds: ids, assignee: who, confirm: true }) })
        const st: any[] = b.staged || [], bl: any[] = b.blocked || []
        setDone({ text: st.length + ' staged · Push to send' + (bl.length ? ' · ' + bl.length + ' not staged (' + bl.slice(0, 3).map(f => f.unit + ': ' + f.reason).join(', ') + ')' : ''), runId: null })
        setChecks(null); setPanel(''); setSel({})
        if (st.length) onStaged()
        setBusy(''); return
      }
      const b = await j('/api/one-page/bulk-create', { method: 'POST', body: JSON.stringify({ ...task, priority: 'normal', listingIds: ids }) })
      const res: any[] = b.results || []
      const made = res.filter(r => r.ok).length, skipped = res.filter(r => r.skipped).length, failed = res.filter(r => r.error)
      setDone({ text: made + ' created' + (skipped ? ' · ' + skipped + ' skipped by the guard' : '') + (failed.length ? ' · ' + failed.length + ' failed (' + failed.slice(0, 3).map(f => nameOf(f.id) + ': ' + f.error).join(', ') + ')' : ''), runId: b.runId })
      setChecks(null); setPanel(''); setSel({})
    } catch (e: any) { setErr(e.message) }
    setBusy('')
  }
  const undo = async () => {
    if (!done?.runId) return
    setBusy('undo')
    try { const b = await j('/api/one-page/bulk-create', { method: 'DELETE', body: JSON.stringify({ runId: done.runId }) }); setDone({ text: 'Undone: ' + b.removed + ' removed' + (b.kept ? ' · ' + b.kept + ' kept (already started)' : ''), runId: null }) } catch (e: any) { setErr(e.message) }
    setBusy('')
  }
  const rowsChecked = checks ? checks.map(c => ({ unit: nameOf(c.id), v: c })) : []
  const summary = checks ? guardSummary(rowsChecked) : ''
  const why = checks ? guardDetail(rowsChecked) : []
  const btn = 'h-8 rounded-lg px-3 text-[12.5px] font-semibold'

  return (
    <section className="rounded-2xl border border-line bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="mr-2 text-[14px] font-bold text-ink">Pick units</h2>
        <div className="inline-flex rounded-lg border border-line p-0.5" role="group" aria-label="Filter by">
          {(['building', 'unit', 'people'] as const).map(m => <button key={m} onClick={() => { setMode(m); setPick('') }} aria-pressed={mode === m} className={'h-7 rounded-md px-2.5 text-[12px] font-semibold ' + (mode === m ? 'text-white' : 'text-slate-600')} style={mode === m ? { background: NAVY } : undefined}>{m === 'people' ? 'By people' : m === 'building' ? 'By building' : 'By unit'}</button>)}
        </div>
        {mode === 'unit'
          ? <input value={pick} onChange={e => setPick(e.target.value)} placeholder="Type a unit" className="h-8 w-44 rounded-lg border border-line px-2.5 text-[12.5px]" />
          : <select value={pick} onChange={e => setPick(e.target.value)} className="h-8 rounded-lg border border-line px-2 text-[12.5px]"><option value="">{mode === 'people' ? 'Anyone working today' : 'Every building'}</option>{options.map(o => <option key={o} value={o}>{o}</option>)}</select>}
        {chosen.length === 0 ? <button onClick={() => { setPanel('ai'); setErr('') }} className="ml-auto inline-flex items-center gap-1 text-[12.5px] font-semibold hover:underline" style={{ color: NAVY }} title="Say what you want; the AI looks at the day and picks the units"><Sparkles size={13} />Ask AI</button> : null}
        <button onClick={() => setSel(s => { const n = { ...s }; for (const u of shown) { if (allOn) delete n[u.id]; else n[u.id] = true } return n })} className={(chosen.length === 0 ? 'ml-3' : 'ml-auto') + ' text-[12.5px] font-semibold hover:underline'} style={{ color: NAVY }} disabled={!shown.length}>{allOn ? 'Clear these' : 'Select all ' + shown.length}</button>
      </div>
      <div className="max-h-[360px] overflow-auto px-2 py-2">
        {units === null ? <p className="px-2 py-3 text-[12.5px] text-slate-500"><Loader2 size={13} className="mr-1 inline animate-spin" />Loading units…</p>
          : !shown.length ? <p className="px-2 py-3 text-[12.5px] text-slate-500">No units match.</p>
            : <div className="grid gap-x-3 sm:grid-cols-2 lg:grid-cols-3">{shown.map(u => {
              const v = verdictOf(u.id)
              const blocked = v?.level === 'block'
              return (
                <label key={u.id} className={'flex min-h-[36px] items-center gap-2 rounded-lg px-2 text-[12.5px] ' + (blocked ? 'cursor-not-allowed' : 'hover:bg-slate-50')} title={v && v.level !== 'ok' ? v.reason : undefined}>
                  <input type="checkbox" disabled={blocked} checked={!!sel[u.id] && !blocked} onChange={() => { setAiPicked(a => { if (!a[u.id]) return a; const n = { ...a }; delete n[u.id]; return n }); setSel(s => { const n = { ...s }; if (n[u.id]) delete n[u.id]; else n[u.id] = true; return n }) }} className="h-4 w-4 shrink-0 accent-[#0A175F] disabled:opacity-40" />
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className={'truncate ' + (blocked ? 'text-slate-400' : 'text-ink')}>{u.unit}</span>
                    {blocked ? <span className="shrink-0 text-[11px] text-slate-500">· {v!.reason.split(':')[0]}</span>
                      : v?.level === 'warn' ? <span className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-[#0A175F]" style={{ background: SAND }}>Check</span> : null}
                    {aiPicked[u.id] && sel[u.id] ? <span className="inline-flex shrink-0 items-center gap-0.5 text-[10.5px] font-semibold text-[#6D7480]" title="Picked by Ask AI: check it before Confirm"><Sparkles size={10} />AI</span> : null}
                    {!sel[u.id] && !blocked && aiWhy[u.id] ? <span className="shrink-0 text-[11px] text-[#6D7480]">· {aiWhy[u.id]}</span> : null}
                  </span>
                </label>)
            })}</div>}
      </div>

      {err && !chosen.length ? <p className="border-t border-line px-4 py-2 text-[12px] font-semibold text-rose-700">{err}</p> : null}
      {done ? <p className="border-t border-line px-4 py-2 text-[12.5px] text-ink flex items-center gap-3">{done.text}{done.runId ? <button onClick={undo} disabled={!!busy} className="inline-flex items-center gap-1 font-semibold hover:underline" style={{ color: NAVY }}><Undo2 size={13} />Undo</button> : null}</p> : null}

      {/* ONE FLOW (Mia 2026-12-17): the navy bar, presets first; a preset opens the form row under it; one Confirm. */}
      {(units || []).length > 0 ? (
        <div className="sticky bottom-3 z-20 mx-3 mb-3 overflow-hidden rounded-xl border border-line bg-white shadow-lg">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-white" style={{ background: NAVY }}>
            <span className="mr-2 text-[13px] font-semibold">{chosen.length ? chosen.length + ' unit' + (chosen.length === 1 ? '' : 's') + ' selected' : 'Pick a task, or tick units'}</span>
            {presets.map(p => <button key={p.id} onClick={() => startTask(p)} aria-pressed={task?.presetId === p.id && panel === 'task'} className="h-7 rounded-full px-2.5 text-[12px] font-semibold" style={{ background: SAND, color: NAVY }}>{p.name}</button>)}
            <button onClick={() => startTask({ name: '', department: 'maintenance' })} className="inline-flex h-7 items-center gap-1 rounded-full border border-white/40 px-2.5 text-[12px] font-semibold"><Plus size={12} />New task</button>
            {chosen.length > 0 ? <button onClick={() => { setPanel('ai'); setErr('') }} className="inline-flex h-7 items-center gap-1 rounded-full border border-white/40 px-2.5 text-[12px] font-semibold"><Sparkles size={12} />Ask AI</button> : null}
            <button onClick={() => { setSel({}); setChecks(null); setPanel(''); setAiPicked({}); setAiWhy({}) }} className="ml-auto inline-flex h-7 items-center gap-1 text-[12px] font-semibold text-white/85 hover:text-white"><X size={12} />Clear</button>
          </div>
          {panel === 'ai' ? (
            <div className="px-4 py-3 flex flex-wrap items-center gap-2">
              <input value={ai} onChange={e => setAi(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && ai.trim()) askAi() }} placeholder="e.g. strip these units Friday, Guillermo" className="h-8 min-w-[260px] flex-1 rounded-lg border border-line px-2.5 text-[12.5px]" />
              <button onClick={askAi} disabled={!ai.trim() || !!busy} className={btn + ' text-white disabled:opacity-50'} style={{ background: NAVY }}>{busy === 'ai' ? 'Reading…' : 'Draft it'}</button>
              {switchTo && onSwitchMarket ? <button onClick={() => { onSwitchMarket(switchTo); setSwitchTo(null); setErr('') }} className={btn + ' border border-line'} style={{ color: NAVY }}>Switch to {switchTo === 'North' ? 'Palm Beach' : switchTo}</button> : null}
              <p className="basis-full text-[11.5px] text-slate-600">The AI only drafts. You check the units and press Confirm.</p>
            </div>) : null}
          {panel === 'task' && task ? (
            <div className="px-4 py-3 flex flex-wrap items-end gap-2">
              <label className="text-[11.5px] text-slate-600">Task<input value={task.name} onChange={e => { setTask({ ...task, name: e.target.value }); setChecks(null) }} className="mt-0.5 block h-8 w-56 rounded-lg border border-line px-2.5 text-[12.5px] text-ink" /></label>
              <label className="text-[11.5px] text-slate-600">Team<select value={task.department} onChange={e => setTask({ ...task, department: e.target.value as any })} className="mt-0.5 block h-8 rounded-lg border border-line px-2 text-[12.5px] text-ink"><option value="housekeeping">Housekeeping</option><option value="inspection">Inspection</option><option value="maintenance">Maintenance</option></select></label>
              <label className="text-[11.5px] text-slate-600">Day<input type="date" value={task.date} onChange={e => { setTask({ ...task, date: e.target.value }); setChecks(null) }} className="mt-0.5 block h-8 rounded-lg border border-line px-2 text-[12.5px] text-ink" /></label>
              <label className="text-[11.5px] text-slate-600">Person<select value={task.assigneeId ?? ''} onChange={e => setTask({ ...task, assigneeId: e.target.value ? Number(e.target.value) : null })} className="mt-0.5 block h-8 max-w-[180px] rounded-lg border border-line px-2 text-[12.5px] text-ink"><option value="">Nobody yet</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              {!chosen.length
                ? (busy === 'eligible' ? <span className="h-8 inline-flex items-center text-[12.5px] text-[#6D7480]"><Loader2 size={13} className="mr-1 animate-spin" />Finding eligible units…</span>
                  : eligible ? <button onClick={takeEligible} disabled={!eligible.some(v => v.level !== 'block')} className={btn + ' text-white disabled:opacity-50'} style={{ background: NAVY }}>Select the {eligible.filter(v => v.level !== 'block').length} eligible units</button>
                  : <button onClick={() => findEligible(task)} disabled={!task.name.trim()} className={btn + ' border border-line disabled:opacity-50'} style={{ color: NAVY }}>Find eligible units</button>)
                : !checks
                ? <button onClick={check} disabled={!task.name.trim() || !!busy} className={btn + ' text-white disabled:opacity-50'} style={{ background: NAVY }}>{busy === 'check' ? 'Checking…' : 'Check ' + chosen.length + ' unit' + (chosen.length === 1 ? '' : 's')}</button>
                : <button onClick={confirm} disabled={!!busy || !ready} className={btn + ' text-white disabled:opacity-50'} style={{ background: NAVY }}>{busy === 'confirm' ? (onStaged ? 'Staging…' : 'Creating…') : (onStaged ? 'Stage ' : 'Confirm ') + ready}</button>}
              <button onClick={() => { setPanel(''); setChecks(null) }} className={btn + ' border border-line text-slate-600'}>Cancel</button>
              {aiNote ? <p className="basis-full text-[11.5px] text-slate-600">{aiNote}</p> : null}
              {summary ? <p className="basis-full text-[12px] text-slate-600" aria-live="polite">{summary}{why.length ? <> · <button onClick={() => setShowWhy(v => !v)} className="font-semibold hover:underline" style={{ color: NAVY }} title={why.join('\n')}>{showWhy ? 'Hide units' : 'Which units'}</button></> : null}</p> : null}
              {showWhy && why.length ? <ul className="basis-full text-[11.5px] text-slate-600">{why.map(w => <li key={w}>{w}</li>)}</ul> : null}
            </div>) : null}
          {err ? <p className="px-4 pb-2 text-[12px] font-semibold text-rose-700">{err}</p> : null}
        </div>) : null}
    </section>
  )
}
