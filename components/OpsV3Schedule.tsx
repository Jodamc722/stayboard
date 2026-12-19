'use client'
// OPS BOARD v3.3 · Schedule · Day (build list 4; owner-only preview at /ops). Every selected task type on its
// assignee's row through the day, each person's KPI day bar, the tray of unassigned work (drag onto a row, or tick
// several and Assign to), and same-building fill suggestions (Apply / Ignore). Everything stages through the desk's
// guarded move; Push sends it. Rules: lib/ops-v3-rules (layLane, suggestFill, smartOrder).
import { useState, type CSSProperties } from 'react'
import { layLane, suggestFill, unitState, groupUnits, arrivalWord, clock, isClean, typeOf, leadOf, smartOrder, type TypeKey, type UnitState, type Block } from '@/lib/ops-v3-rules'
import { OpsAddTasks } from '@/components/OpsV3Add'
import { NAVY, SAND, SLATE, RED, STATE, borderOf, Box, useDay, useStage, type LTask } from '@/components/ops-v3-ui'

const TYPES: { k: TypeKey; label: string }[] = [{ k: 'clean', label: 'Departures' }, { k: 'inspection', label: 'Inspections' }, { k: 'maintenance', label: 'Maintenance' }, { k: 'other', label: 'Other tasks' }]
const TAG: Record<TypeKey, string> = { clean: '', inspection: 'Insp · ', maintenance: 'Maint · ', other: 'Task · ' }
const T0 = 8 * 60

export function OpsScheduleDay({ api, markets, desks, date, onStaged }: { api: string; markets: string[] | null; desks: string[]; date: string; onStaged: () => void }) {
  const { cc, stays, roster, tasks, people, nowMin, isToday, shiftMin } = useDay(api, markets, date)
  const { staged, give, idOf } = useStage(roster, tasks, onStaged)
  const [types, setTypes] = useState<Set<TypeKey>>(new Set<TypeKey>(['clean']))
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [to, setTo] = useState('')
  const [ignored, setIgnored] = useState<Set<string>>(new Set())
  const [over, setOver] = useState<string | null>(null)
  if (cc === false || stays === false) return <Box><p className="text-[13px] text-slate-600">Could not read the day. Try again in a minute.</p></Box>
  if (!cc || !stays) return <Box><p className="text-[13px] text-slate-400">Loading the day…</p></Box>

  const label = (t: { unit: string }) => t.unit
  const shown = tasks.filter(t => types.has(typeOf(t.kind)))
  const tray = smartOrder(shown.filter(t => !t.assignees.length && !t.done), stays)
  const byUnit = groupUnits(tasks)
  const helpersOf = (t: LTask) => t.assignees.slice(1)
  const names = Array.from(new Set([...people, ...shown.map(leadOf).filter(Boolean), ...shown.flatMap(helpersOf)])).sort()
  const lanes = new Map(names.map(p => [p, layLane(shown.filter(t => leadOf(t) === p), stays, nowMin)] as const))
  const rows = names.map(p => {
    const blocks = lanes.get(p) || []
    // Paired cleans: the helper's row shows the lead's block faded ("with <lead>"), and the hours count for both.
    const ghosts = shown.filter(t => helpersOf(t).includes(p)).map(t => ({ b: (lanes.get(leadOf(t)) || []).find(x => x.task.id === t.id), lead: leadOf(t) })).filter((g): g is { b: Block; lead: string } => !!g.b)
    const cleans = tasks.filter(t => isClean(t.kind) && (leadOf(t) === p || helpersOf(t).includes(p)))
    const kpi = cleans.reduce((a, t) => a + (t.kpiMin || 120), 0)
    const busy = [...blocks, ...ghosts.map(g => g.b)].reduce((a, b) => a + (b.end - b.start), 0)
    const sug = isToday ? suggestFill(p, layLane(cleans.filter(t => leadOf(t) === p), stays, nowMin), tasks.filter(t => isClean(t.kind) && !t.assignees.length && !t.done), stays, nowMin, label) : null
    // Double-booked time: the later block drops to a second thin lane and the row gets a red "Overlap" chip.
    const lane: Record<string, 0 | 1> = {}; let end0 = -1, overlap = false
    for (const it of [...blocks.map(b => ({ k: b.task.id, b })), ...ghosts.map(g => ({ k: 'g' + g.b.task.id, b: g.b }))].sort((x, y) => x.b.start - y.b.start)) {
      if (it.b.start >= end0) { lane[it.k] = 0; end0 = it.b.end } else { lane[it.k] = 1; overlap = true }
    }
    return { p, blocks, ghosts, kpi, busy, lane: overlap ? lane : null, sug: sug && !ignored.has(p + sug.taskId) && !staged[sug.taskId] ? sug : null }
  }).filter(r => r.blocks.length || r.ghosts.length || people.includes(r.p))
  const T1 = Math.max(19 * 60, Math.ceil((Math.max(0, ...rows.flatMap(r => [...r.blocks, ...r.ghosts.map(g => g.b)].map(b => b.end))) + 30) / 60) * 60)
  const pos = (min: number) => `${Math.max(0, Math.min(100, 100 * (min - T0) / (T1 - T0)))}%`
  const hours = Array.from({ length: (T1 - T0) / 60 + 1 }, (_, i) => T0 + i * 60)
  const stateOf = (b: Block): UnitState => {
    const t = b.task
    if (!isClean(t.kind)) return t.done ? 'clean' : t.started ? 'cleaning' : 'toClean'
    return t.done ? (unitState(byUnit.get(t.listingId || '') || [t], undefined, nowMin) === 'inspected' ? 'inspected' : 'clean') : t.started ? 'cleaning' : b.late ? 'atRisk' : 'toClean'
  }
  const sugs = rows.filter(r => r.sug)
  /** Short blocks: the unit number without its "/2" suffix; a job with no number gets its initials ("Common area" → "CA"). */
  function tiny(short: string) { const x = String(short || '').replace(/\/.*$/, '').trim(); return /\d/.test(x) ? x.replace(/^.*?(\d[\w-]*)$/, '$1') : x.split(/\s+/).map(w => w[0] || '').join('').slice(0, 3).toUpperCase() }
  function hrs(min: number) { return String(Math.round(min / 6) / 10) }
  const assignPicked = async () => { for (const id of Array.from(picked)) await give(id, to); setPicked(new Set()) }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex flex-wrap gap-1" role="group" aria-label="Task types">
          {TYPES.map(x => { const on = types.has(x.k); return <button key={x.k} aria-pressed={on} onClick={() => setTypes(s => { const n = new Set(s); if (on && n.size > 1) n.delete(x.k); else n.add(x.k); return n })} className="h-8 rounded-full border px-3 text-[12.5px] font-semibold" style={on ? { background: NAVY, color: '#fff', borderColor: NAVY } : { background: '#fff', color: SLATE, borderColor: '#D5D8E0' }}>{x.label} <span className="opacity-70">{tasks.filter(t => typeOf(t.kind) === x.k).length}</span></button> })}
        </div>
        <span className="ml-auto hidden md:inline text-[12px]" style={{ color: SLATE }}>Earliest arrival first · one building per cleaner · striped = waiting for checkout</span>
      </div>

      {sugs.length ? <section className="rounded-2xl p-3" style={{ background: SAND }}>
        <div className="mb-1.5 text-[13px] font-bold" style={{ color: NAVY }}>Suggestions</div>
        <ul className="flex flex-col gap-1.5">{sugs.slice(0, 4).map(r => (
          <li key={r.p} className="flex flex-wrap items-center gap-2 text-[12.5px]" style={{ color: NAVY }}>
            <span className="min-w-0 flex-1"><b>{r.p.split(/\s+/)[0]}</b> has {r.sug!.why}: add <b>{r.sug!.unit}</b> at {clock(r.sug!.start)}</span>
            <button onClick={() => give(r.sug!.taskId, r.p)} className="rounded-lg px-3 py-1 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Apply</button>
            <button onClick={() => setIgnored(s => new Set(s).add(r.p + r.sug!.taskId))} className="rounded-lg border px-3 py-1 text-[12px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Ignore</button>
          </li>))}</ul>
      </section> : null}

      <Box title={`Not assigned · ${tray.length}`} right={tray.length ? <div className="flex items-center gap-2">
        <select value={to} onChange={e => setTo(e.target.value)} aria-label="Assign to" className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px]"><option value="">Assign to…</option>{names.map(n => <option key={n} value={n}>{n}</option>)}</select>
        <button disabled={!to || !picked.size} onClick={assignPicked} className="h-8 rounded-lg px-3 text-[12.5px] font-semibold text-white disabled:!bg-[#C4C7CE]" style={{ background: NAVY }}>Assign {picked.size || ''}</button>
      </div> : null}>
        {tray.length ? <div className="flex flex-wrap gap-1.5">{tray.map(t => {
          const s = t.listingId ? stays[t.listingId] : undefined, st = staged[t.id], on = picked.has(t.id)
          return <label key={t.id} draggable onDragStart={e => e.dataTransfer.setData('text/plain', t.id)} className="flex cursor-grab items-center gap-1.5 rounded-lg border bg-white px-2 py-1 text-[12px]" style={{ borderColor: on ? NAVY : '#D5D8E0', borderStyle: isClean(t.kind) ? 'dashed' : 'solid' }}>
            <input type="checkbox" checked={on} onChange={() => setPicked(p => { const n = new Set(p); if (on) n.delete(t.id); else n.add(t.id); return n })} />
            <b className="text-ink">{TAG[typeOf(t.kind)]}{t.unit}</b><span style={{ color: SLATE }}>· {arrivalWord(s)}</span>
            {st ? <span className="font-semibold" style={{ color: st.state === 'error' ? RED : NAVY }}>{st.state === 'staged' ? `→ ${st.person.split(/\s+/)[0]}` : st.state === 'busy' ? '…' : st.msg}</span> : null}
          </label>
        })}</div> : <p className="text-[12.5px] text-slate-600">Everything shown is assigned.</p>}
        {tray.length ? <p className="mt-2 text-[11.5px]" style={{ color: SLATE }}>Drag a job onto a person, or tick several and Assign. Changes wait for Push.</p> : null}
      </Box>

      <Box title="Day">
        <div className="overflow-x-auto"><div className="min-w-[820px]">
          <div className="relative ml-[172px] h-5 text-[10.5px]" style={{ color: SLATE }}>{hours.map(h => <span key={h} className="absolute -translate-x-1/2" style={{ left: pos(h) }}>{clock(h).replace(' ', '')}</span>)}</div>
          {rows.length ? <ul className="flex flex-col">{rows.map(({ p, blocks, ghosts, kpi, busy, lane, sug }) => {
            const vpos = (k: string): CSSProperties => !lane ? { top: 4, bottom: 4 } : lane[k] ? { top: '52%', bottom: 2 } : { top: 2, bottom: '52%' }
            const pct = Math.min(100, Math.round(100 * kpi / (shiftMin || 480)))
            return (
              <li key={p} className="flex items-center gap-2 border-t border-line py-1.5" onDragOver={e => { e.preventDefault(); setOver(p) }} onDragLeave={() => setOver(o => (o === p ? null : o))} onDrop={e => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); if (id) give(id, p) }} style={over === p ? { background: '#FBF7F4' } : undefined}>
                <div className="w-[164px] shrink-0">
                  <div className="flex items-center gap-1.5"><span className="truncate text-[12.5px] font-bold text-ink">{p}</span>{lane ? <span className="shrink-0 rounded px-1 text-[10.5px] font-bold text-white" style={{ background: RED }}>Overlap</span> : null}</div>
                  <div className="text-[11px] leading-[1.3]" style={{ color: SLATE }}>{hrs(kpi)} of {hrs(shiftMin || 480)} KPI h · {blocks.length + ghosts.length} task{blocks.length + ghosts.length === 1 ? '' : 's'} · {hrs(busy)} h</div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <div className="h-1.5 w-[120px] rounded-full" style={{ background: '#EEF0F4' }}><div className="h-1.5 rounded-full" style={{ width: pct + '%', background: NAVY }} /></div>
                    {kpi > (shiftMin || 480) ? <span className="text-[11px] font-bold" style={{ color: NAVY }}>+{hrs(kpi - (shiftMin || 480))} h</span> : null}
                  </div>
                </div>
                <div className="relative h-12 flex-1 rounded-md" style={{ background: '#F7F8FA' }}>
                  {isToday ? <div className="absolute inset-y-0 w-px" style={{ left: pos(nowMin), background: RED }} aria-hidden /> : null}
                  {blocks.map(b => {
                    const t = b.task as LTask, s = t.listingId ? stays[t.listingId] : undefined, bs = stateOf(b), st = STATE[bs], ty = typeOf(t.kind)
                    const more = t.assignees.slice(1).map(x => x.split(/\s+/)[0])
                    return <div key={t.id}>
                      {b.waitFrom != null ? <div className="absolute inset-y-1 rounded" title="Waiting for checkout" style={{ left: pos(b.waitFrom), width: `calc(${pos(b.start)} - ${pos(b.waitFrom)})`, background: 'repeating-linear-gradient(135deg,#E7E9EF 0 4px,#F7F8FA 4px 8px)' }} /> : null}
                      <div className={`absolute overflow-hidden rounded py-0.5 text-[11px] leading-[1.25] ${b.end - b.start < 45 ? 'px-1' : 'px-1.5'}`} title={`${TAG[ty]}${t.unit} · ${clock(b.start)}–${clock(b.end)} · ${arrivalWord(s)}`}
                        style={{ ...vpos(t.id), left: pos(b.start), width: `calc(${pos(b.end)} - ${pos(b.start)})`, background: ty === 'clean' ? st.bg : bs === 'cleaning' ? SAND : '#EEF0F6', color: ty === 'clean' ? st.fg : NAVY, border: ty === 'clean' ? borderOf(bs, b.late) : `1.5px solid ${b.late ? RED : '#EEF0F6'}`, borderLeft: ty === 'clean' ? undefined : `4px solid ${ty === 'inspection' ? NAVY : SLATE}` }}>
                        {b.end - b.start < 45 ? <div className="truncate font-bold">{tiny(t.short)}</div> : ty === 'clean' ? <>
                          <div className="truncate font-bold">{t.unit}{more.length ? ` + ${more.join(', ')}` : ''}</div>
                          <div className="truncate" style={{ opacity: 0.8 }}>{arrivalWord(s)}</div>
                        </> : <>
                          {/* Short blocks (30-60 min): the type and the unit's own number, so they stay readable. */}
                          <div className="truncate font-bold">{TAG[ty].replace(' · ', '')}</div>
                          <div className="truncate">{t.short}</div>
                        </>}
                      </div>
                    </div>
                  })}
                  {ghosts.map(({ b, lead }) => (
                    <div key={'g' + b.task.id} className="absolute overflow-hidden rounded px-1.5 py-0.5 text-[11px] leading-[1.25]" title={`${(b.task as LTask).unit} · ${clock(b.start)}–${clock(b.end)} · with ${lead} · ${arrivalWord((b.task as LTask).listingId ? stays[(b.task as LTask).listingId!] : undefined)}`}
                      style={{ ...vpos('g' + b.task.id), left: pos(b.start), width: `calc(${pos(b.end)} - ${pos(b.start)})`, background: 'rgba(255,255,255,0.75)', color: SLATE, border: '1.5px dashed #B9BDC7' }}>
                      <div className="truncate font-bold">{b.end - b.start < 45 ? tiny((b.task as LTask).short) : (b.task as LTask).unit}</div>
                      {b.end - b.start < 45 ? null : <div className="truncate">with {lead.split(/\s+/)[0]}</div>}
                    </div>))}
                  {sug ? <div className="absolute inset-y-1 rounded px-1.5 py-0.5 text-[11px]" title="Suggested" style={{ left: pos(sug.start), width: `calc(${pos(sug.start + (tasks.find(x => x.id === sug.taskId)?.kpiMin || 120))} - ${pos(sug.start)})`, border: `1.5px dashed ${NAVY}`, color: NAVY, background: 'rgba(255,255,255,0.7)' }}><b className="block truncate">{sug.unit}</b><span className="block truncate opacity-80">suggested</span></div> : null}
                </div>
              </li>)
          })}</ul> : <p className="text-[12.5px] text-slate-600">No one on shift or assigned for this day.</p>}
        </div></div>
      </Box>
    </div>
  )
}

/** "+ Add tasks" for every Schedule view (Day, Classic, Week, By property): Jon 12-19 "I should be able to add
 *  inspections, etc." from the Schedule tab whichever view is open. Same panel, guard and staging as before. */
export function ScheduleAdd({ api, markets, desks, date, onStaged, onClose }: { api: string; markets: string[] | null; desks: string[]; date: string; onStaged: () => void; onClose: () => void }) {
  const { roster, tasks, people, shiftMin } = useDay(api, markets, date)
  const { idOf } = useStage(roster, tasks, onStaged)
  const names = Array.from(new Set([...people, ...tasks.flatMap(t => t.assignees)])).sort()
  const kpiNow = (p: string) => tasks.filter(t => isClean(t.kind) && t.assignees.includes(p)).reduce((a, t) => a + (t.kpiMin || 120), 0)
  return <OpsAddTasks desks={desks} date={date} people={names} shiftMin={shiftMin} idOf={idOf} onStaged={onStaged} onClose={onClose} kpiNow={kpiNow} />
}
