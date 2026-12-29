'use client'
// Shared pieces of the ops board v3.3 preview (/ops): brand colours, state fills, the day's data and the one-tap stage.
import { useEffect, useMemo, useState } from 'react'
import { deskUnit, deskBuilding, unitOnly } from '@/lib/segments'
import { toMin, DAY_START, type V3Task, type V3Stay, type UnitState } from '@/lib/ops-v3-rules'
import { idsAfterDrop } from '@/lib/one-page-move-rules'

export const NAVY = '#0A175F', SAND = '#F3EADB', SLATE = '#6D7480', RED = '#B42318'
export const getJson = (u: string) => fetch(u, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)
export const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
export const nowMinET = () => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()); return Number(p.find(x => x.type === 'hour')?.value || 0) * 60 + Number(p.find(x => x.type === 'minute')?.value || 0) }

// Mia 12-19: one fill per state, the same on tiles and timeline blocks. To clean = dashed slate; bar = strip segment.
export const STATE: Record<UnitState, { label: string; bg: string; fg: string; border: string; bar: string; dashed?: boolean }> = {
  atRisk: { label: 'At risk', bg: '#FFFFFF', fg: NAVY, border: RED, bar: RED },
  toClean: { label: 'To clean', bg: '#FFFFFF', fg: NAVY, border: SLATE, bar: '#C4C8D0', dashed: true },
  cleaning: { label: 'Cleaning', bg: SAND, fg: NAVY, border: SAND, bar: '#E2CFAE' },
  clean: { label: 'Clean', bg: '#FFFFFF', fg: NAVY, border: NAVY, bar: '#9DA2BF' },
  inspected: { label: 'Inspected ✓', bg: NAVY, fg: '#FFFFFF', border: NAVY, bar: NAVY },
  noWork: { label: 'No work', bg: '#F4F5F7', fg: SLATE, border: '#F4F5F7', bar: '#F4F5F7' },
}
export const borderOf = (st: UnitState, late = false) => `1.5px ${STATE[st].dashed && !late ? 'dashed' : 'solid'} ${late ? RED : STATE[st].border}`
export const LABEL = 'text-[14px] font-semibold'
export const STATE_ORDER: UnitState[] = ['atRisk', 'toClean', 'cleaning', 'clean', 'inspected', 'noWork']

export function Box({ title, right, children }: { title?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return <section className="rounded-2xl border border-line bg-white p-4">{title ? <div className="mb-2 flex items-center gap-2"><h2 className="text-[14px] font-bold text-ink">{title}</h2><div className="ml-auto">{right}</div></div> : null}{children}</section>
}

/** A task with the labels people read (PR 517 helpers): unit "17 West 405", building "Pompano 906", tile "4". */
export type LTask = V3Task & { market: string; short: string }
type CcResp = { ok: boolean; tasks: (V3Task & { market: string })[]; onShift: Record<string, { label: string }>; shiftMin: number; shiftsKnown: boolean }

const DAY_TTL = 30_000
const dayCache = new Map<string, { at: number; p: Promise<any> }>()
/** One read per URL for 30 s, shared by every tab; a failed read is not kept. `reload` (after a Push) skips the cache. */
export function dayJson(url: string, reload = 0): Promise<any> {
  const k = url + '#' + reload, hit = dayCache.get(k)
  if (hit && Date.now() - hit.at < DAY_TTL) return hit.p
  const p = getJson(url).then(j => { if (!j || j.ok === false) dayCache.delete(k); return j })
  dayCache.set(k, { at: Date.now(), p }); return p
}

/** The day on screen: tasks (labelled, market-scoped), unit stays, people on shift, roster ids, and "now". */
export function useDay(api: string, markets: string[] | null, date: string, reload = 0) {
  const [cc, setCc] = useState<CcResp | null | false>(null)
  const [stays, setStays] = useState<Record<string, V3Stay> | null | false>(null)
  const [roster, setRoster] = useState<{ id: number; name: string }[]>([])
  const [now, setNow] = useState(nowMinET())
  // SPEED (audit 12-21, A): the day's tasks don't depend on the market (it filters on the client), so a market switch reads
  // only the stays again; every tab shares one read per URL for 30 s (dayJson), so changing tabs doesn't refetch the day.
  // lite=1: /ops doesn't use command-center's Slack items or translations.
  useEffect(() => { setCc(null); dayJson(`/api/command-center?date=${date}&lite=1`, reload).then(j => setCc(j && j.ok ? j : false)) }, [date, reload])
  useEffect(() => { setStays(null); dayJson(`/api/ops-v3/stays?market=${api}&date=${date}`, reload).then(j => setStays(j && j.ok ? j.stays : false)) }, [api, date, reload])
  useEffect(() => { const t = setInterval(() => setNow(nowMinET()), 60_000); return () => clearInterval(t) }, [])
  useEffect(() => { dayJson('/api/breezeway/people').then(j => setRoster(j && Array.isArray(j.people) ? j.people : [])) }, [])
  const isToday = date === todayET()
  // A past day reads as all happened, a future day as nothing yet; the done flags carry the rest.
  const nowMin = isToday ? now : date < todayET() ? 24 * 60 : toMin(DAY_START)!
  const tasks: LTask[] = useMemo(() => (cc ? cc.tasks.filter(t => !markets || markets.includes(t.market)).map(t => ({ ...t, name: t.shortName && t.shortName !== t.name ? t.shortName : t.name, unit: deskUnit(t.unit, t.building), building: deskBuilding(t.building, t.unit), short: unitOnly(t.unit, t.building) })) : []), [cc, markets])
  const people = cc ? Object.keys(cc.onShift).filter(p => !markets || tasks.some(t => t.assignees.includes(p))) : []
  return { cc, stays, roster, tasks, people, nowMin, isToday, shiftMin: cc ? cc.shiftMin : 480 }
}

export type Staged = Record<string, { state: 'busy' | 'staged' | 'check' | 'error'; person: string; msg?: string }>
/** Stage one task to one person through the desk's guarded move (task guard, schedule:edit; Push sends it).
 *  The Breezeway id comes from the task's own assignee ids first, else the roster by exact name; two roster
 *  matches is an error, never a guess (Vic 12-19). */
export function useStage(roster: { id: number; name: string }[], tasks: V3Task[], onStaged: () => void) {
  const [staged, setStaged] = useState<Staged>({})
  // The last change that staged, with the move's own undo (piece 1: an Undo toast on every change, like Week).
  const [last, setLast] = useState<{ taskId: string; person: string; undo: { taskId: string; date: string; assigneeIds: number[]; time?: string } | null; at: number } | null>(null)
  const idOf = (name: string): number | 'many' | null => {
    for (const t of tasks) { const i = t.assignees.indexOf(name); if (i >= 0 && t.assigneeIds?.[i]) return t.assigneeIds[i] }
    const k = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
    const hits = roster.filter(p => k(p.name) === k(name))
    return hits.length === 1 ? hits[0].id : hits.length > 1 ? 'many' : null
  }
  /** Give `taskId` to `person`. HELPERS STAY (ops desk audit 12-22: it sent [id] only, so a reassign dropped the
   *  helpers): the person it moves FROM (`from`, else the task's lead) is swapped for the new one, the rest are kept. */
  const give = async (taskId: string, person: string, confirm = false, from?: string | null): Promise<boolean> => {
    const id = idOf(person)
    if (id === 'many' || id == null) { setStaged(s => ({ ...s, [taskId]: { state: 'error', person, msg: id === 'many' ? `Two people are named ${person}. Assign in Classic.` : 'No Breezeway id for this person.' } })); return false }
    const t = tasks.find(x => x.id === taskId)
    const prev = (t?.assigneeIds || []).filter((n): n is number => typeof n === 'number' && n > 0)
    const fromName = from === undefined ? t?.assignees[0] ?? null : from
    const fromIdx = fromName ? (t?.assignees || []).indexOf(fromName) : -1
    const fromId = fromIdx >= 0 ? t?.assigneeIds?.[fromIdx] ?? null : null
    // Ids missing for some assignees (an older mirror row): send just the new person rather than guess the rest.
    const ids = t && prev.length === t.assignees.length ? idsAfterDrop(prev, fromId ?? null, id) : [id]
    setStaged(s => ({ ...s, [taskId]: { state: 'busy', person } }))
    const res = await fetch('/api/one-page/move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ taskId, assigneeIds: ids, confirm }) }).catch(() => null)
    const j = res ? await res.json().catch(() => null) : null
    if (res?.ok && j?.ok) { setStaged(s => ({ ...s, [taskId]: { state: 'staged', person } })); setLast({ taskId, person, undo: j.undo || null, at: Date.now() }); onStaged(); return true }
    if (res?.status === 409 && j?.needsConfirm) { setStaged(s => ({ ...s, [taskId]: { state: 'check', person, msg: String(j.reason || 'Check this day first.') } })); return false }
    setStaged(s => ({ ...s, [taskId]: { state: 'error', person, msg: res?.status === 409 ? String(j?.reason || 'The task guard blocked it.') : 'Could not stage it. Try again.' } }))
    return false
  }
  return { staged, give, idOf, last, setStaged }
}

/** The one line under a staged change: staged, staging, the guard's check with "Give anyway", or why it failed. */
export function StageNote({ st, onAnyway }: { st?: Staged[string]; onAnyway: () => void }) {
  if (!st) return null
  const first = (n: string) => n.split(/\s+/)[0]
  if (st.state === 'staged') return <span className="text-[12px] font-semibold" style={{ color: NAVY }}>Staged for {first(st.person)} · Push to send</span>
  if (st.state === 'check') return <span className="flex flex-wrap items-center gap-2 text-[12px]" style={{ color: SLATE }}>{st.msg}<button onClick={onAnyway} className="rounded-lg px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Give anyway</button></span>
  if (st.state === 'error') return <span className="text-[12px]" style={{ color: RED }}>{st.msg}</span>
  return <span className="text-[12px]" style={{ color: SLATE }}>Staging…</span>
}
