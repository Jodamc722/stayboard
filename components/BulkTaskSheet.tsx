'use client'
// ADD TASKS TO MANY UNITS AT ONCE (Jon, 2026-12-17: "Should be able to add bulk task, for example if you want to add strip
// units to multiple properties and assign them, should be able to do it at one time"). Pick the units (search, or a whole
// building), one task, one date, the people; each unit is created through the same /api/ops-today/add-task as the single
// sheet, one after another, so every guard there (never-assign, inspection dates, duplicates) still applies per unit.
import { useEffect, useMemo, useState } from 'react'
import { X, Check, Loader2 } from 'lucide-react'

type Unit = { id: string; nickname?: string | null; title?: string | null; building?: string | null }
type Person = { id: number; name: string; departments: string[] }
const PRESETS: { k: string; title: string; dept: string }[] = [
  { k: 'strip', title: 'Strip unit', dept: 'housekeeping' },
  { k: 'deep', title: 'Deep clean', dept: 'housekeeping' },
  { k: 'touch', title: 'Touch-up clean', dept: 'housekeeping' },
  { k: 'insp', title: 'Inspection', dept: 'inspection' },
  { k: 'maint', title: 'Maintenance check', dept: 'maintenance' },
]
const DEPTS = ['housekeeping', 'inspection', 'maintenance', 'safety']
const nameOf = (u: Unit) => u.nickname || u.title || u.id

/** `departures`: the board's departure cleans for the day (Jon, 2026-12-17: "it should have today's departure cleans there,
 *  where you can add multiple cleans very quickly from what's currently on the board"). They open as the list. */
export function BulkTaskSheet({ date: date0, departures = [], onClose, onDone }: { date?: string; departures?: { listingId: string; unit: string; who?: string }[]; onClose: () => void; onDone: () => void }) {
  const [onlyDep, setOnlyDep] = useState(departures.length > 0)
  const [units, setUnits] = useState<Unit[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string[]>([])
  const [preset, setPreset] = useState('strip')
  const [title, setTitle] = useState('Strip unit')
  const [dept, setDept] = useState('housekeeping')
  const [date, setDate] = useState(date0 || '')
  const [who, setWho] = useState<number[]>([])
  const [desc, setDesc] = useState('')
  const [run, setRun] = useState<Record<string, 'wait' | 'ok' | string> | null>(null)
  const busy = !!run && Object.values(run).some(v => v === 'wait')

  useEffect(() => {
    fetch('/api/breezeway/units', { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (Array.isArray(j.units) && j.units.length) setUnits(j.units)
      else return fetch('/api/listings?slim=1', { cache: 'no-store' }).then(r => r.json()).then(k => setUnits(Array.isArray(k.results) ? k.results : []))
    }).catch(() => {})
    fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setPeople(Array.isArray(j.people) ? j.people : [])).catch(() => {})
  }, [])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (onlyDep) {
      const dep: Unit[] = departures.map(d => units.find(u => u.id === d.listingId) || { id: d.listingId, nickname: d.unit })
      return (s ? dep.filter(u => (nameOf(u) + ' ' + (u.building || '')).toLowerCase().includes(s)) : dep).sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
    }
    const list = s ? units.filter(u => (nameOf(u) + ' ' + (u.building || '')).toLowerCase().includes(s)) : units
    return list.slice().sort((a, b) => nameOf(a).localeCompare(nameOf(b))).slice(0, 120)
  }, [units, q, onlyDep, departures])
  const toggle = (id: string) => setSel(s => s.includes(id) ? s.filter(x => x !== id) : s.concat(id))
  const allShown = shown.length > 0 && shown.every(u => sel.includes(u.id))
  const pickPreset = (k: string) => { const p = PRESETS.find(x => x.k === k); setPreset(k); if (p) { setTitle(p.title); setDept(p.dept) } }
  const crew = people.filter(p => !p.departments?.length || p.departments.some(d => d.toLowerCase().includes(dept.slice(0, 5)))).slice(0, 60)

  const create = async () => {
    if (!sel.length || !title.trim() || busy) return
    const st: Record<string, 'wait' | 'ok' | string> = {}
    for (const id of sel) st[id] = 'wait'
    setRun({ ...st })
    for (const id of sel) {
      try {
        const r = await fetch('/api/ops-today/add-task', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ listingId: id, title: title.trim(), department: dept, priority: 'normal', description: desc, date: date || undefined, assigneeIds: who }) })
        const j = await r.json().catch(() => ({}))
        st[id] = r.ok && j.ok ? 'ok' : String(j.error || 'failed')
      } catch (e: any) { st[id] = String(e?.message || 'failed') }
      setRun({ ...st })
    }
  }
  const done = run && !busy
  const okN = run ? Object.values(run).filter(v => v === 'ok').length : 0
  const cap = 'text-[10.5px] font-bold uppercase tracking-wider text-muted'
  const fld = 'rounded-xl border border-line px-2.5 py-2 text-[12.5px] bg-white'

  return (
    <div className="fixed inset-0 z-[60] bg-ink/40 flex items-start justify-center p-0 sm:p-4 sm:pt-[5vh] overflow-y-auto" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-label="Add tasks to many units" className="bg-white rounded-none sm:rounded-2xl w-full max-w-2xl min-h-dvh sm:min-h-0 p-4 sm:p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 mb-3">
          <h2 className="text-[16px] font-bold text-ink flex-1">Add tasks to many units</h2>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="text-muted hover:text-ink p-1"><X size={16} /></button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <div className={cap}>Units · {sel.length} picked</div>
            {departures.length > 0 && (
              <div className="inline-flex self-start rounded-lg border border-line overflow-hidden text-[12px] font-semibold">
                <button onClick={() => setOnlyDep(true)} aria-pressed={onlyDep} className={'px-2.5 py-1 ' + (onlyDep ? 'bg-ink text-white' : 'bg-white text-muted')}>Today's departures · {departures.length}</button>
                <button onClick={() => setOnlyDep(false)} aria-pressed={!onlyDep} className={'px-2.5 py-1 border-l border-line ' + (!onlyDep ? 'bg-ink text-white' : 'bg-white text-muted')}>All units</button>
              </div>
            )}
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a unit or building (e.g. Elser)" className={fld} />
            <div className="flex items-center justify-between text-[11.5px]">
              <button onClick={() => setSel(s => allShown ? s.filter(id => !shown.some(u => u.id === id)) : Array.from(new Set(s.concat(shown.map(u => u.id)))))} className="font-semibold text-brand-700 hover:underline">{allShown ? 'Unpick these' : 'Pick all ' + shown.length + ' shown'}</button>
              {sel.length > 0 && <button onClick={() => setSel([])} className="text-muted hover:text-ink">Clear</button>}
            </div>
            <div className="h-64 overflow-auto rounded-xl border border-line divide-y divide-line/60">
              {!units.length && <div className="p-3 text-[12px] text-muted">Loading units…</div>}
              {shown.map(u => (
                <label key={u.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] cursor-pointer hover:bg-app">
                  <input type="checkbox" checked={sel.includes(u.id)} onChange={() => toggle(u.id)} />
                  <span className="flex-1 truncate">{nameOf(u)}{onlyDep ? (() => { const d = departures.find(x => x.listingId === u.id); return d && d.who ? <span className="text-muted"> · {d.who}</span> : null })() : null}</span>
                  {run && run[u.id] && (run[u.id] === 'wait' ? <Loader2 size={13} className="animate-spin text-muted" /> : run[u.id] === 'ok' ? <Check size={13} className="text-emerald-600" /> : <span className="text-[10.5px] text-rose-700 truncate max-w-[120px]" title={run[u.id]}>{run[u.id]}</span>)}
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className={cap}>Task</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map(p => <button key={p.k} onClick={() => pickPreset(p.k)} aria-pressed={preset === p.k} className={'px-2.5 py-1 rounded-full text-[12px] font-semibold border ' + (preset === p.k ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink')}>{p.title}</button>)}
            </div>
            <input value={title} onChange={e => { setTitle(e.target.value); setPreset('') }} placeholder="Task name" className={fld} />
            <div className="flex gap-2">
              <select value={dept} onChange={e => setDept(e.target.value)} className={fld + ' flex-1 capitalize'}>{DEPTS.map(d => <option key={d} value={d}>{d}</option>)}</select>
              <input type="date" value={date} onChange={e => setDate(e.target.value)} className={fld} />
            </div>
            <textarea value={desc} onChange={e => setDesc(e.target.value)} placeholder="Notes for the team (optional)" rows={2} className={fld} />
            <div className={cap + ' mt-1'}>Assign to · {who.length || 'nobody yet'}</div>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-auto">
              {crew.map(p => <button key={p.id} onClick={() => setWho(w => w.includes(p.id) ? w.filter(x => x !== p.id) : w.concat(p.id))} aria-pressed={who.includes(p.id)} className={'px-2 py-0.5 rounded-full text-[11.5px] border ' + (who.includes(p.id) ? 'bg-brand-600 text-white border-brand-600' : 'bg-white border-line text-ink')}>{p.name}</button>)}
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <span className="text-[12px] text-muted">{done ? okN + ' of ' + sel.length + ' created' + (okN < sel.length ? ' · the rest show why' : '') : sel.length ? sel.length + ' task' + (sel.length === 1 ? '' : 's') + ' will be created in Breezeway' : 'Pick at least one unit'}</span>
          {done
            ? <button onClick={onDone} className="px-4 py-2 rounded-xl bg-ink text-white text-[13px] font-semibold">Done</button>
            : <button onClick={create} disabled={!sel.length || !title.trim() || busy} className="px-4 py-2 rounded-xl bg-brand-600 text-white text-[13px] font-semibold disabled:opacity-40">{busy ? 'Creating…' : 'Create ' + (sel.length || '') + ' task' + (sel.length === 1 ? '' : 's')}</button>}
        </div>
      </div>
    </div>
  )
}
