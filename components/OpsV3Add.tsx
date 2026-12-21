'use client'
// OPS BOARD v3.3 · + Add tasks (build list 5; owner-only preview at /ops). Type, building + several units, day and
// time, person, one note. "Check units" runs the task guard per unit (/api/one-page/guard, read-only) and shows the
// reason for each; the person's KPI day after the change; "Stage" keeps them in desk_staged_creates until Push
// (/api/ops-v3/add; the guard runs again there and again at Push). Nothing reaches Breezeway from this panel.
import { useEffect, useMemo, useState } from 'react'
import { deskBuilding, unitOnly } from '@/lib/segments'
import { addMinutes } from '@/lib/ops-v3-add-rules'
import { NAVY, SLATE, RED, SAND, getJson, Box } from '@/components/ops-v3-ui'

type Preset = { id: string; name: string; department: 'housekeeping' | 'inspection' | 'maintenance'; priority: string }
type Unit = { id: string; unit: string; building: string; state?: string | null }
type Verdict = { id: string; level: 'ok' | 'warn' | 'block'; reason: string }
type StagedRow = { key: string; listingId: string; unit: string; name: string; date: string; time: string | null; assignee: string | null; warn: string | null }
const STATE_WORD: Record<string, string> = { departure: 'departure today', vacant: 'vacant', inhouse: 'guest in house', owner: 'owner stay' }

export function OpsAddTasks({ desks, date, people, kpiNow, shiftMin, idOf, onStaged, onClose, startDept, startPerson }: {
  desks: string[]; date: string; people: string[]; kpiNow: (person: string) => number; shiftMin: number
  /** Open on the first preset of this department (the Board's Maintenance and supervisors card opens on maintenance). */
  startDept?: Preset['department']
  /** Open with this person picked (a cleaner row's "+ Task" on the round 2 Today). */
  startPerson?: string
  idOf: (name: string) => number | 'many' | null; onStaged: () => void; onClose: () => void
}) {
  const [units, setUnits] = useState<Unit[] | null>(null)
  const [presets, setPresets] = useState<Preset[]>([])
  const [preset, setPreset] = useState('')
  const [name, setName] = useState('')
  const [dept, setDept] = useState<Preset['department']>('housekeeping')
  const [bld, setBld] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [day, setDay] = useState(date)
  const [time, setTime] = useState('')
  const [person, setPerson] = useState(startPerson || '')
  const [note, setNote] = useState('')
  const [verdicts, setVerdicts] = useState<Record<string, Verdict> | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [staged, setStaged] = useState<StagedRow[]>([])
  const api = desks.length === 1 ? desks[0] : desks.length === 2 ? 'NorthAll' : 'All'

  const loadStaged = () => getJson('/api/ops-v3/add?market=' + api).then(j => setStaged(j && j.ok ? j.items : []))
  useEffect(() => {
    Promise.all(desks.map(d => getJson(`/api/one-page/units?market=${d}&date=${day}`))).then(rs => {
      const ok = rs.filter(Boolean)
      setUnits(ok.flatMap((j: any) => (j.units || []) as Unit[]).map(u => ({ ...u, building: deskBuilding(u.building, u.unit) })))
      const ps: Preset[] = (ok[0] as any)?.presets || []
      const p0 = (startDept && ps.find(p => p.department === startDept)) || ps[0]
      setPresets(ps); if (!preset && p0) { setPreset(p0.id); setName(p0.name); setDept(p0.department) }
    })
    loadStaged()
  }, [desks.join(','), day]) // eslint-disable-line react-hooks/exhaustive-deps

  const blds = useMemo(() => Array.from(new Set((units || []).map(u => u.building))).sort(), [units])
  const shown = (units || []).filter(u => u.building === bld)
  const dupIds = new Set(staged.filter(r => r.date === day && r.name.trim().toLowerCase() === name.trim().toLowerCase()).map(r => r.listingId))
  const ids = Array.from(picked).filter(id => !dupIds.has(id))
  const blocked = verdicts ? ids.filter(i => verdicts[i]?.level === 'block').length : 0 // 0 after a check (blocked units are unticked)
  // Blocked units never get a task, so they don't count toward the person's day.
  const add = addMinutes(dept, name) * (ids.length - blocked)
  const before = person ? kpiNow(person) : 0
  const h = (m: number) => Math.round(m / 6) / 10
  const ready = !!name.trim() && ids.length > 0 && !!day
  const reset = () => setVerdicts(null)

  const check = async () => {
    setBusy(true); setMsg(null)
    const j = await fetch('/api/one-page/guard', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, date: day, listingIds: ids, presetId: preset || undefined }) }).then(r => r.json()).catch(() => null)
    setBusy(false)
    if (!j?.ok) { setMsg({ text: 'Could not check the units. Try again.', bad: true }); return }
    const vs = j.verdicts as Verdict[]
    setVerdicts(Object.fromEntries(vs.map(v => [v.id, v])))
    // A unit the guard says no to is unticked (and its box locked) so the count on Stage is what will be staged.
    const no = new Set(vs.filter(v => v.level === 'block').map(v => v.id))
    if (no.size) setPicked(p => new Set(Array.from(p).filter(id => !no.has(id))))
  }
  const stage = async () => {
    const pid = person ? idOf(person) : null
    if (person && (pid == null || pid === 'many')) { setMsg({ text: pid === 'many' ? `Two people are named ${person}. Pick in Classic.` : 'No Breezeway id for this person.', bad: true }); return }
    setBusy(true); setMsg(null)
    const res = await fetch('/api/ops-v3/add', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, department: dept, priority: 'normal', presetId: preset || undefined, date: day, time: time || undefined, listingIds: ids, assigneeId: pid || undefined, assignee: person || undefined, note, confirm: true }) }).catch(() => null)
    const j = res ? await res.json().catch(() => null) : null
    setBusy(false)
    if (!j?.ok) { setMsg({ text: String(j?.error || 'Could not stage them. Try again.'), bad: true }); return }
    const n = j.staged.length, b = j.blocked.length
    setMsg({ text: `${n} staged${b ? ` · ${b} not added (the guard said no)` : ''}. Push sends them to Breezeway.` })
    setPicked(new Set()); setVerdicts(null); loadStaged(); onStaged()
  }
  const unstage = async (key: string) => {
    await fetch('/api/ops-v3/add', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) }).catch(() => null)
    loadStaged(); onStaged()
  }
  const field = 'h-9 rounded-lg border border-line bg-white px-2 text-[13px]'

  return (
    <Box title="Add tasks" right={<button onClick={onClose} className="text-[12.5px] font-semibold" style={{ color: SLATE }}>Close</button>}>
      <div className="grid gap-3 md:grid-cols-[1fr_1fr]">
        <div className="flex flex-col gap-2">
          <label className="text-[12.5px] font-semibold" style={{ color: SLATE }}>Type
            <select value={preset} onChange={e => { const p = presets.find(x => x.id === e.target.value); setPreset(e.target.value); if (p) { setName(p.name); setDept(p.department) } reset() }} className={field + ' mt-1 w-full'}>
              {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="">Other…</option>
            </select></label>
          {preset === '' ? <div className="flex gap-2">
            <input value={name} onChange={e => { setName(e.target.value); reset() }} placeholder="Task name" maxLength={120} className={field + ' flex-1'} />
            <select value={dept} onChange={e => setDept(e.target.value as Preset['department'])} className={field}><option value="housekeeping">Housekeeping</option><option value="inspection">Inspection</option><option value="maintenance">Maintenance</option></select>
          </div> : null}
          <label className="text-[12.5px] font-semibold" style={{ color: SLATE }}>Building
            <select value={bld} onChange={e => { setBld(e.target.value); setPicked(new Set()); reset() }} className={field + ' mt-1 w-full'}><option value="">{units ? 'Pick a building' : 'Loading…'}</option>{blds.map(b => <option key={b} value={b}>{b}</option>)}</select></label>
          {bld ? <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-[12px]" style={{ color: SLATE }}>{shown.length} units<button onClick={() => { setPicked(new Set(shown.map(u => u.id))); reset() }} className="font-semibold underline">All</button><button onClick={() => { setPicked(new Set()); reset() }} className="font-semibold underline">None</button></div>
            <div className="grid max-h-[260px] auto-rows-min grid-cols-2 gap-1 overflow-y-auto pb-1">{shown.map(u => {
              const v = verdicts?.[u.id], on = picked.has(u.id)
              // The same task already staged on this unit for this day: locked, so nobody books it twice.
              const dup = staged.find(r => r.listingId === u.id && r.date === day && r.name.trim().toLowerCase() === name.trim().toLowerCase())
              return <label key={u.id} className="flex items-start gap-1.5 rounded-lg border px-2 py-1 text-[12.5px]" style={{ borderColor: on && !dup ? NAVY : v?.level === 'block' ? '#B9BDC7' : '#E3E5EA' }}>
                <input type="checkbox" className="mt-0.5" checked={on && !dup} disabled={v?.level === 'block' || !!dup} onChange={() => { setPicked(p => { const n = new Set(p); if (on) n.delete(u.id); else n.add(u.id); return n }); reset() }} />
                <span className="min-w-0">{dup ? <span className="block text-[11.5px]" style={{ color: SLATE }}>Already staged{dup.assignee ? ' · ' + dup.assignee : ''}</span> : null}<b className="text-ink">{unitOnly(u.unit, u.building)}</b> <span style={{ color: SLATE }}>{u.state ? STATE_WORD[u.state] || u.state : ''}</span>
                  {v && v.level !== 'ok' ? <span className="block text-[11.5px]" style={{ color: v.level === 'block' ? RED : NAVY }}>{v.level === 'block' ? 'Not allowed: ' : 'Check: '}{v.reason}</span> : v ? <span className="block text-[11.5px]" style={{ color: SLATE }}>OK</span> : null}</span>
              </label>
            })}</div>
          </div> : null}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <label className="flex-1 text-[12.5px] font-semibold" style={{ color: SLATE }}>Day<input type="date" value={day} onChange={e => { if (e.target.value) { setDay(e.target.value); reset() } }} className={field + ' mt-1 w-full'} /></label>
            <label className="w-[120px] text-[12.5px] font-semibold" style={{ color: SLATE }}>Time<input type="time" value={time} onChange={e => setTime(e.target.value)} className={field + ' mt-1 w-full'} /></label>
          </div>
          <label className="text-[12.5px] font-semibold" style={{ color: SLATE }}>Person
            <select value={person} onChange={e => setPerson(e.target.value)} className={field + ' mt-1 w-full'}><option value="">Leave unassigned</option>{people.map(p => <option key={p} value={p}>{p}</option>)}</select></label>
          {person && ids.length ? <p className="rounded-lg px-3 py-2 text-[12.5px]" style={{ background: SAND, color: NAVY }}>{person}: {h(before)} h → <b>{h(before + add)} h</b> of {h(shiftMin)} h KPI day{before + add > shiftMin ? <b> · +{h(before + add - shiftMin)} h over</b> : null}</p> : null}
          <label className="text-[12.5px] font-semibold" style={{ color: SLATE }}>Note (one for all)<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={300} rows={2} className="mt-1 w-full rounded-lg border border-line bg-white px-2 py-1 text-[13px]" /></label>
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={!ready || busy} onClick={check} className="h-9 rounded-lg border px-3 text-[13px] font-semibold disabled:opacity-40" style={{ borderColor: NAVY, color: NAVY }}>Check {ids.length || ''} unit{ids.length === 1 ? '' : 's'}</button>
            <button disabled={!ready || busy || !verdicts || blocked === ids.length} onClick={stage} className="h-9 rounded-lg px-3 text-[13px] font-semibold text-white disabled:!bg-[#C4C7CE]" style={{ background: NAVY }}>Stage {verdicts ? ids.length - blocked : ''}</button>
            {verdicts && blocked ? <span className="text-[12px]" style={{ color: RED }}>{blocked} not allowed, left out</span> : null}
          </div>
          {msg ? <p className="text-[12.5px]" style={{ color: msg.bad ? RED : NAVY }}>{msg.text}</p> : null}
        </div>
      </div>
      {staged.length ? <div className="mt-3 border-t border-line pt-2">
        <div className="mb-1 text-[13px] font-semibold" style={{ color: SLATE }}>Staged new tasks · {staged.length} · Push sends them</div>
        <ul className="flex flex-col gap-1">{staged.map(s => <li key={s.key} className="flex items-center gap-2 text-[12.5px]"><span className="min-w-0 flex-1 truncate"><b className="text-ink">{s.unit}</b> · {s.name} · {s.date}{s.time ? ' ' + s.time : ''}{s.assignee ? ' · ' + s.assignee : ''}{s.warn ? <span style={{ color: SLATE }}> · {s.warn}</span> : null}</span><button onClick={() => unstage(s.key)} className="font-semibold" style={{ color: SLATE }}>Remove</button></li>)}</ul>
      </div> : null}
    </Box>
  )
}
