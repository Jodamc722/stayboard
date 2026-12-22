'use client'
// /ops PIECE 2 (ops desk audit 12-22; brief ops-desk-audit/2026-12-22/piece2-today-needs-vip.md). The top of the owner
// preview's Today: "Needs you" (the /plan desk's own rule, lib/one-page-today-rules needsYou + fieldIssues: at most 5, the rest
// behind "Show N more"; red ONLY for a same-day turn at risk / running late and a lock, AC or water issue not started with the
// guest in the unit, PR 575; everything else navy) and "VIP and big arrivals" for the day and the next (/api/ops-v3/vip).
// Every change STAGES (the desk's guarded move, task guard; Push sends it). Nothing here writes to Breezeway.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { TaskSheet } from '@/components/TaskSheet'
import { NAVY, SLATE, RED, getJson, Box, type useDay, type useStage } from '@/components/ops-v3-ui'
import { urgentIssue, deskTitle } from '@/lib/segments'
import { workByBuilding, needsYou, fieldIssues, type TodayExtra } from '@/lib/one-page-today-rules'
import { INSP_WORD, CLEAN_WORD, vipAtRisk, type InspState, type CleanState } from '@/lib/ops-today-rules'
import type { CcTask } from '@/lib/command-center-rules'
import type { RosterPerson } from '@/lib/dispatch-rules'

type Day = ReturnType<typeof useDay>
type Stage = ReturnType<typeof useStage>
const first = (n: string) => n.split(/\s+/)[0]
const EMPTY: TodayExtra = { arrivals: {}, issues: [], openClose: { opened: false, closed: false, openedBy: null, closedBy: null }, occupied: [] }

/** Today's extras (arrival times, open field issues, units with a guest in) for each desk market, merged. */
function useExtras(desks: string[], on: boolean): TodayExtra | null | false {
  const [ex, setEx] = useState<TodayExtra | null | false>(null)
  const key = desks.join(',')
  useEffect(() => {
    if (!on) { setEx(EMPTY); return }
    setEx(null)
    Promise.all(desks.map(d => getJson('/api/one-page/today?market=' + d))).then(parts => {
      if (parts.some(p => !p || !p.ok)) { setEx(false); return }
      const out: TodayExtra = { ...EMPTY, arrivals: {}, issues: [], occupied: [] }
      for (const p of parts) { Object.assign(out.arrivals, p.arrivals || {}); out.issues.push(...(p.issues || [])); out.occupied!.push(...(p.occupied || [])) }
      setEx(out)
    })
  }, [key, on]) // eslint-disable-line react-hooks/exhaustive-deps
  return ex
}

export function NeedsYouCard({ day, desks, date, stage, claimsOpen, onStaged }: { day: Day; desks: string[]; date: string; stage: Pick<Stage, 'staged' | 'give'> & { note: (id: string) => React.ReactNode }; claimsOpen: number | null; onStaged: () => void }) {
  const { cc, tasks, roster, nowMin, isToday } = day
  const ex = useExtras(desks, isToday)
  const [all, setAll] = useState(false)
  const [sheet, setSheet] = useState<CcTask | null>(null)
  const [toast, setToast] = useState('')
  const need = useMemo(() => {
    if (!cc || !ex || !isToday) return []
    // The day's tasks ARE command-center's (useDay keeps every field), so the desk's rules read them as they are.
    // Clean titles as the /plan desk shows them (deskTitle: "Guest Reported / Glitch - TV" -> "TV"); ids stay raw.
    const work = workByBuilding((tasks as unknown as CcTask[]).map(t => ({ ...t, name: deskTitle(t.name, t.unit, t.building) })), ex, nowMin, Date.now())
    return needsYou(work, { onShift: cc.onShift, issues: fieldIssues(ex), arrivals: ex.arrivals, nowMin, occupied: ex.occupied, urgent: r => urgentIssue(r.task.kind, r.task.name, r.state, r.task.guestReported) })
  }, [cc, ex, tasks, nowMin, isToday])
  if (!isToday) return null
  const onShift = cc ? Object.keys(cc.onShift).sort() : []
  const shown = all ? need : need.slice(0, 5)
  const claims = claimsOpen ? <Link href="/claims" className="text-[12.5px] font-semibold hover:underline" style={{ color: NAVY }}>{claimsOpen} open {claimsOpen === 1 ? 'claim' : 'claims'}</Link> : null
  return (
    <section className="rounded-2xl border border-line bg-white p-4" aria-label="Needs you">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-[16px] font-bold" style={{ color: NAVY }}>Needs you</h2>
        <span className="text-[13px]" style={{ color: SLATE }}>{ex === null ? 'Loading…' : ex === false ? '' : need.length}</span>
        <span className="ml-auto">{claims}</span>
      </div>
      {ex === false ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>Arrival times and field issues did not load, so this list may be short. Try again in a minute.</p> : null}
      {ex && !need.length ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>Nothing needs you right now. Every job has someone and nothing is running late.</p> : null}
      {shown.length ? <ul className="mt-2 flex flex-col divide-y divide-line">{shown.map(n => {
        const t = n.row?.task, st = t ? stage.staged[t.id] : undefined
        return <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
          <span className="min-w-[200px] flex-1"><b className="text-ink">{n.unit}</b>{n.row ? <span style={{ color: SLATE }}> · {n.row.what.replace(/ · guest at .*/, '')}</span> : null}
            <span className="block font-semibold sm:inline" style={{ color: n.late ? RED : NAVY }}><span className="hidden sm:inline"> · </span>{n.why}</span></span>
          {!t ? <Link href="/glitches" className="shrink-0 text-[12.5px] font-semibold hover:underline" style={{ color: NAVY }}>Open issues</Link>
            : st ? stage.note(t.id)
            : <span className="flex shrink-0 items-center gap-2">
              {!n.row!.who ? <select aria-label={`Assign ${n.unit}`} defaultValue="" onChange={e => { if (e.target.value) stage.give(t.id, e.target.value) }} className="h-8 rounded-lg border bg-white px-2 text-[12.5px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>
                <option value="">Assign…</option>{onShift.map(p => <option key={p} value={p}>{p}</option>)}
              </select> : null}
              <button onClick={() => setSheet(t)} className="h-8 rounded-lg border border-line px-3 text-[12.5px] font-semibold" style={{ color: NAVY }}>Open</button>
            </span>}
        </li>
      })}</ul> : null}
      {need.length > 5 ? <button onClick={() => setAll(v => !v)} className="mt-1 text-[12.5px] font-semibold" style={{ color: NAVY }}>{all ? 'Show fewer' : `Show ${need.length - 5} more`}</button> : null}
      {sheet && cc ? <TaskSheet task={{ id: sheet.id, unit: sheet.unit, name: sheet.name, kind: sheet.kind, date, done: sheet.done, started: sheet.started, listingId: sheet.listingId, assigneeIds: sheet.assigneeIds || [], assignees: sheet.assignees, note: sheet.note }}
        roster={roster as unknown as RosterPerson[]} onShift={onShift} today={date} onClose={() => setSheet(null)}
        onSaved={text => { setSheet(null); setToast(text); setTimeout(() => setToast(''), 4000); onStaged() }} /> : null}
      {toast ? <div role="status" className="fixed bottom-4 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-xl px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg" style={{ background: NAVY }}>{toast}</div> : null}
    </section>)
}

export type VipRow = { resId: string; listingId: string; unit: string; building: string; checkIn: string; time: string; arriveMin: number; guest: string; why: string; insp: InspState; inspTaskId: string | null; inspWho: string[]; clean: CleanState }
export function useVip(api: string, date: string): { rows: VipRow[] | null | false; claimsOpen: number | null } {
  const [v, setV] = useState<{ rows: VipRow[] | null | false; claimsOpen: number | null }>({ rows: null, claimsOpen: null })
  useEffect(() => { setV({ rows: null, claimsOpen: null }); getJson(`/api/ops-v3/vip?market=${api}&date=${date}`).then(j => setV(j && j.ok ? { rows: j.rows, claimsOpen: j.claimsOpen ?? null } : { rows: false, claimsOpen: null })) }, [api, date])
  return v
}

/** VIP and big arrivals, the day and the next, by building. A missing or unmanned inspection offers the inspector. */
export function VipCard({ rows, date, nowMin, inspector, stage }: { rows: VipRow[] | null | false; date: string; nowMin: number; inspector: string | null; stage: Pick<Stage, 'staged' | 'give'> & { note: (id: string) => React.ReactNode } }) {
  const [all, setAll] = useState(false)
  if (rows === null) return <Box title="VIP and big arrivals"><p className="text-[12.5px]" style={{ color: SLATE }}>Loading…</p></Box>
  if (rows === false) return <Box title="VIP and big arrivals"><p className="text-[12.5px]" style={{ color: SLATE }}>Arrivals did not load. Try again in a minute.</p></Box>
  const days = Array.from(new Set(rows.map(r => r.checkIn)))
  const word = (d: string) => (d === date ? 'Today' : 'Tomorrow')
  const list = all ? rows : rows.slice(0, 8)
  return (
    <section className="rounded-2xl border border-line bg-white p-4" aria-label="VIP and big arrivals">
      <div className="flex flex-wrap items-baseline gap-2"><h2 className="text-[16px] font-bold text-ink">VIP and big arrivals</h2>
        <span className="text-[12px]" style={{ color: SLATE }}>Today and tomorrow · VIP guests and bookings of $1,000 or more</span></div>
      {!rows.length ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>No VIP or big arrivals today or tomorrow.</p> : null}
      {days.map(d => { const mine = list.filter(r => r.checkIn === d); return mine.length ? <div key={d} className="mt-2">
        <h3 className="text-[12.5px] font-bold" style={{ color: NAVY }}>{word(d)} · {rows.filter(r => r.checkIn === d).length}</h3>
        <ul className="flex flex-col divide-y divide-line">{mine.map(r => {
          const red = vipAtRisk(date, r.checkIn, r.clean, r.insp, nowMin, r.arriveMin)
          const st = r.inspTaskId ? stage.staged[r.inspTaskId] : undefined
          const good = (s: string) => s === 'passed' || s === 'done' || s === 'in progress'
          return <li key={r.resId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
            <span className="min-w-[200px] flex-1"><b className="text-ink">{r.unit}</b><span style={{ color: SLATE }}> · {r.why} · {r.guest} · in {r.time}</span>
              <span className="block text-[12px]">
                <span style={{ color: red && (r.clean === 'nobody' || r.clean === 'none') ? RED : r.clean === 'done' ? SLATE : NAVY, fontWeight: r.clean === 'done' ? 400 : 600 }}>{CLEAN_WORD[r.clean]}</span>
                <span style={{ color: SLATE }}> · </span>
                <span style={{ color: red && (r.insp === 'nobody' || r.insp === 'none') ? RED : good(r.insp) ? SLATE : NAVY, fontWeight: good(r.insp) ? 400 : 600 }}>{r.insp === 'passed' ? '✓ ' : ''}{INSP_WORD[r.insp]}{r.insp === 'assigned' && r.inspWho.length ? ' · ' + r.inspWho.join(' + ') : ''}</span>
              </span></span>
            {r.insp === 'nobody' && r.inspTaskId ? (st ? stage.note(r.inspTaskId) : inspector ? <button onClick={() => stage.give(r.inspTaskId!, inspector)} className="h-7 shrink-0 rounded-md border px-2 text-[12.5px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Give {first(inspector)}</button> : null) : null}
          </li>
        })}</ul></div> : null })}
      {rows.length > 8 ? <button onClick={() => setAll(v => !v)} className="mt-1 text-[12.5px] font-semibold" style={{ color: NAVY }}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button> : null}
      {rows.some(r => r.insp === 'none') ? <p className="mt-2 text-[12px]" style={{ color: SLATE }}>No inspection on the board for some of these. Add one from the unit&apos;s row on Schedule (+ Task).</p> : null}
    </section>)
}
