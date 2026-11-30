'use client'
// SUGGEST A SCHEDULE — the sandbox (Jon, 2026-09-23).
//
// "A scheduler suggester option that shows a mock-up schedule in a pop up, we can move things around
// and approve. Select who is working, or who we want to work. That way it's in a pop up, sandbox type
// environment."
//
// Pick a day. Who is working comes in from Homebase (via /api/capacity) and can be changed with a
// tap. lib/schedule-suggest proposes who takes each departure clean. Drag a card to another person
// (or use the small menu on the card on a phone), add or drop people, re-suggest. NOTHING is written
// until Approve, and Approve pushes only the cleans whose person changed, through the same
// /api/schedule/assign the board uses, so the Breezeway description and cleaner notes come along.
//
// ROUND TWO, same day, after Jon tested tomorrow: clean times come from each unit's own Breezeway
// history where it has one (/api/schedule/clean-times); fewer people with fuller days (up to four
// cleans, up to an hour over); supervisors clean only as a last resort, per the Ops presets roster;
// and the board can be looked at one market at a time.
//
// ROUND THREE (Jon, 2026-11-30: "a suggested schedule in the scheduler that will show you the schedule
// based on who's working. You can add or subtract people … if you like the schedule the way it's
// organized, you can push it"). Three things the sandbox did not do: it names the people who USUALLY
// work that weekday (twelve weeks of finished work, Homebase's clocked days over it) so a day Homebase
// has not published starts with them instead of with nobody; each person's cleans are in the order the
// team runs a day (one building at a time, the earliest arrival first) with a start and finish, and a
// same-day turn that would land after its guest is marked; and adding a person is a row of names, not
// a menu. /schedule?suggest=YYYY-MM-DD opens it on that day (Eve's draft links here).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Wand2, X, Loader2, RotateCcw, Check, UserPlus, AlertTriangle } from 'lucide-react'
import { useModal } from '@/components/Modal'
import { matchRoster, personKey } from '@/lib/roster-match'
import { useOpsPresets } from '@/lib/useOpsPresets'
import { suggestSchedule, planStats, isLocked, standardMinutes, loadFor, hubCentres, DEFAULT_CAPACITY_MIN, type SugClean, type SugPerson } from '@/lib/schedule-suggest'
import { orderCleans, dayTimeline, clock } from '@/lib/schedule-study-rules'

type Person = { id: number; name: string; region: string | null }
type Row = SugClean & { raw: any; minSource: 'unit' | 'standard'; minN: number }
const MARKETS = ['All', 'Miami', 'Broward', 'North'] as const
type MarketTab = typeof MARKETS[number]

function etDate(offset = 0): string {
  const d = new Date(Date.now() + offset * 86400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
}
const hm = (m: number) => { const h = Math.floor(m / 60), r = Math.round(m % 60); return h ? `${h}h${r ? String(r).padStart(2, '0') : ''}` : `${r}m` }
const shortUnit = (u: string) => String(u || '').split(' - ')[0]
const first = (n: string) => String(n || '').split(/\s+/)[0]
function marketFromRegion(r: string | null): string | null {
  const s = String(r || '').toLowerCase()
  if (/miami|17\s*west|arya|elser/.test(s)) return 'Miami'
  if (/broward|lauderdale|hollywood/.test(s)) return 'Broward'
  if (/north|palm|lake\s*worth|capri|lucerne/.test(s)) return 'North'
  return null
}
/** "16:00" or "4:00 PM" → minutes past midnight; null when it cannot be read. */
function minutesOfClock(t: any): number | null {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(String(t || '').trim())
  if (!m) return null
  let h = Number(m[1]); const mi = Number(m[2]); const ap = (m[3] || '').toUpperCase()
  if (ap === 'PM' && h < 12) h += 12
  if (ap === 'AM' && h === 12) h = 0
  return h < 24 && mi < 60 ? h * 60 + mi : null
}
type StudyPerson = { name: string; role: string; market: string | null; share: number; buildings: string[]; cleansPerDay: number | null; startsAt: number | null }
type Study = { weekday: string; weeks: number; gaps: { same: number | null; move: number | null }; people: StudyPerson[] }
function descFor(c: any): string {
  return [c.unit, c.rebook ? 'RE-BOOK (same guest)' : '', c.doorCode ? 'Door code: ' + c.doorCode : '', c.guestOut ? 'Guest out: ' + c.guestOut : ''].filter(Boolean).join(' | ')
}

export function ScheduleSuggesterButton() {
  const [open, setOpen] = useState(false)
  const [pushed, setPushed] = useState(false)
  const [startDate, setStartDate] = useState<string | undefined>(undefined)
  // /schedule?suggest=2026-12-01 opens the sandbox on that day (the link Eve's day draft gives).
  useEffect(() => {
    try { const d = new URLSearchParams(window.location.search).get('suggest'); if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) { setStartDate(d); setOpen(true) } } catch { /* no window */ }
  }, [])
  return (
    <>
      <button onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-ink text-white text-[12.5px] font-bold">
        <Wand2 size={14} /> <span>Suggest<span className="hidden sm:inline"> a schedule</span></span>
      </button>
      {open && typeof document !== 'undefined' ? createPortal(
        <ScheduleSuggester initialDate={startDate} onClose={() => { setOpen(false); if (pushed) window.location.reload() }} onPushed={() => setPushed(true)} />,
        document.body) : null}
    </>
  )
}

export function ScheduleSuggester({ onClose, onPushed, initialDate }: { onClose: () => void; onPushed?: () => void; initialDate?: string }) {
  const [date, setDate] = useState(initialDate || etDate(1))
  // WHO USUALLY WORKS THIS WEEKDAY (/api/schedule/study), and the shift starts Homebase has.
  const [study, setStudy] = useState<Study | null>(null)
  const [startBy, setStartBy] = useState<Record<number, number>>({})
  const [showAll, setShowAll] = useState(false)
  const [seeded, setSeeded] = useState<string[]>([])
  const seededFor = useRef('')
  useEffect(() => {
    let dead = false
    setStudy(null)
    fetch('/api/schedule/study?date=' + date, { cache: 'no-store' }).then(r => r.json()).then(j => { if (!dead && j?.ok) setStudy(j) }).catch(() => {})
    return () => { dead = true }
  }, [date])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [skipped, setSkipped] = useState(0)
  const [roster, setRoster] = useState<Person[]>([])
  const [capBy, setCapBy] = useState<Record<number, number>>({})
  const [working, setWorking] = useState<number[]>([])
  const [keepCurrent, setKeepCurrent] = useState(true)
  const [assign, setAssign] = useState<Record<string, number | null>>({})
  const [why, setWhy] = useState<Record<string, string>>({})
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ pushed: number; failed: number; errors: string[] } | null>(null)
  const [target, setTarget] = useState(4)
  const [overtime, setOvertime] = useState(60)
  const [tab, setTab] = useState<MarketTab>('All')
  const presets = useOpsPresets()
  const [bzRoles, setBzRoles] = useState<Record<string, string>>({})
  // EVE'S READ OF THE LAST 30 DAYS (Jon, 2026-09-28: "the schedule recommended should live in the
  // scheduler tab in Suggest a schedule … go back 30 days to learn how we schedule"). Who usually
  // works where, and how her shadow plans have scored. The habits feed the suggester as an affinity.
  const [habits, setHabits] = useState<any | null>(null)
  const [shadow, setShadow] = useState<any | null>(null)
  const [showRead, setShowRead] = useState(false)
  useEffect(() => {
    fetch('/api/schedule/habits?days=30', { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (j?.ok) { setHabits(j.habits || null); setShadow(j.shadow || null) } }).catch(() => {})
  }, [])
  const affinity = useMemo(() => {
    const out: Record<number, Record<string, number>> = {}
    if (!habits?.people) return out
    for (const r of roster) { const h = habits.people[personKey(r.name)]; if (h) out[r.id] = h.hubs || {} }
    return out
  }, [habits, roster])
  // HOME MARKET (Jon, 2026-10-05: "putting Broward staff in Miami"). Where a person has cleaned over
  // the last 30 days decides their market; the Breezeway region (nearly always "Broward") only
  // stands in for someone with no history. The suggester treats it as a wall, not a nudge.
  // Keyed by name, not roster id, so it is right the moment the day loads (the roster state lands
  // in the same tick as the first suggestion).
  const homeMarket = useMemo(() => {
    const out: Record<string, string> = {}
    for (const [k, h] of Object.entries<any>(habits?.people || {})) if (h?.market) out[k] = String(h.market)
    return out
  }, [habits])
  const marketOfPerson = useCallback((p: Person | undefined) => (p && homeMarket[personKey(p.name)]) || marketFromRegion(p?.region || null), [homeMarket])
  useEffect(() => {
    fetch('/api/breezeway/people?department=housekeeping', { cache: 'no-store' }).then(r => r.json())
      .then(j => { const m: Record<string, string> = {}; for (const p of (j?.people || [])) m[personKey(p.name)] = String(p.role || ''); setBzRoles(m) }).catch(() => {})
  }, [])
  // Roles: the Ops presets roster first, by first name ("Yoslenis": "supervisor"); otherwise an
  // administrator or manager in Breezeway counts as a supervisor, who cleans only as a last resort.
  const roleOf = useCallback((name: string): 'cleaner' | 'supervisor' | 'other' => {
    const nc = presets?.roster?.nonCleaners || {}
    const f = personKey(first(name))
    for (const [k, v] of Object.entries(nc)) if (personKey(k) === f) return /supervis/i.test(String(v)) ? 'supervisor' : 'other'
    if (/admin|manager|supervis/i.test(bzRoles[personKey(name)] || '')) return 'supervisor'
    return 'cleaner'
  }, [presets, bzRoles])
  const { panelProps } = useModal(onClose, { closeOnEscape: !busy })

  const people: SugPerson[] = useMemo(() => working.map(id => {
    const p = roster.find(r => r.id === id)
    return { id, name: p?.name || String(id), market: marketOfPerson(p), capacityMin: capBy[id] || DEFAULT_CAPACITY_MIN, role: roleOf(p?.name || '') }
  }), [working, roster, capBy, roleOf, marketOfPerson])

  const runSuggest = useCallback((rs: Row[], ps: SugPerson[], keep: boolean, t = target, ot = overtime) => {
    const s = suggestSchedule(rs, ps, { keepCurrent: keep, targetCleans: t, overtimeMin: ot, affinity })
    setAssign(s.assign); setWhy(s.why)
  }, [target, overtime, affinity])

  // Load the day: cleans + roster from the schedule, who is on from capacity.
  useEffect(() => {
    let dead = false
    setLoading(true); setErr(''); setResult(null)
    ;(async () => {
      try {
        const [sch, cap] = await Promise.all([
          fetch(`/api/schedule?view=day&date=${date}`, { cache: 'no-store' }).then(r => r.json()),
          fetch(`/api/capacity?date=${date}`, { cache: 'no-store' }).then(r => r.json()).catch(() => null),
        ])
        if (dead) return
        if (!sch?.ok) { setErr(sch?.error || 'Could not load the schedule.'); setLoading(false); return }
        const day = (sch.days || [])[0]
        const all: any[] = day ? Object.values(day.markets || {}).flat() as any[] : []
        // Only cleans our team does, that exist in Breezeway, on this day for real.
        const usable = all.filter(c => !c.movedTo && !c.ghost && !c.vendor && !c.guestyOnly && !c.blocked)
        setSkipped(all.filter(c => !c.movedTo && !c.ghost).length - usable.length)
        // Each unit's own median clean time where it has one; the bedroom standard where it does not.
        const ids = Array.from(new Set(usable.map(c => String(c.listingId))))
        const ct = ids.length ? await fetch(`/api/schedule/clean-times?ids=${encodeURIComponent(ids.join(','))}`, { cache: 'no-store' }).then(r => r.json()).catch(() => null) : null
        if (dead) return
        const times: Record<string, { minutes: number; n: number }> = ct?.times || {}
        const rs: Row[] = usable.map(c => {
          const t = times[String(c.listingId)]
          return {
            key: `${c.listingId}__${c.date}`, listingId: c.listingId, unit: c.unit, market: c.market, hub: c.hub || 'Other',
            lat: c.lat ?? null, lng: c.lng ?? null, bedrooms: c.bedrooms ?? null, sameDayTurn: !!c.sameDayTurn,
            minutes: t ? t.minutes : standardMinutes(c.bedrooms, c.market), minSource: t ? 'unit' : 'standard', minN: t ? t.n : 0,
            currentIds: Array.isArray(c.assignedIds) ? c.assignedIds : [], raw: c,
            taskStatus: c.taskStatus === 'in_progress' || c.taskStatus === 'completed' ? c.taskStatus : 'created',
          }
        })
        const hk: Person[] = Array.isArray(sch.housekeepers) ? sch.housekeepers : []
        // Who is on: Homebase shifts and anyone already holding a task that day (capacity), matched
        // to Breezeway people by the one strict matcher. Plus anyone already assigned a clean here.
        const caps: Record<number, number> = {}
        const starts: Record<number, number> = {}
        const on = new Set<number>()
        for (const p of (cap?.people || [])) {
          const m = matchRoster(hk, String(p.person || ''))
          if (!m.ok) continue
          on.add(m.id)
          if (Number(p.capacityMinutes) > 0) caps[m.id] = Math.round(Number(p.capacityMinutes))
          if (Number(p.shiftStartMin) > 0) starts[m.id] = Number(p.shiftStartMin)
        }
        setStartBy(starts); setSeeded([]); setShowAll(false)
        for (const r of rs) for (const id of r.currentIds) if (hk.some(h => h.id === id)) on.add(id)
        const ws = Array.from(on)
        setRows(rs); setRoster(hk); setCapBy(caps); setWorking(ws)
        const ps = ws.map(id => { const p = hk.find(h => h.id === id); return { id, name: p?.name || '', market: marketOfPerson(p), capacityMin: caps[id] || DEFAULT_CAPACITY_MIN, role: roleOf(p?.name || '') } })
        runSuggest(rs, ps, keepCurrent)
        setLoading(false)
      } catch (e: any) { if (!dead) { setErr(String(e?.message || e)); setLoading(false) } }
    })()
    return () => { dead = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date])

  const resuggest = (ps = people, keep = keepCurrent, t = target, ot = overtime) => runSuggest(rows, ps, keep, t, ot)
  // Breezeway roles arrive after the first suggestion; once they do, suggest again so an
  // administrator is not handed cleans before we knew who they were.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (rows.length && Object.keys(bzRoles).length) resuggest() }, [bzRoles])
  // The 30-day habits (home markets + affinity) also arrive after the first pass; suggest again
  // with them, or a Broward cleaner is placed in Miami before we knew where she works.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  // Also when the DAY lands after the habits did (the usual order on a slow day load): the load above
  // ran with the markets it had when the pop-up opened — the Breezeway region, "Broward" for nearly
  // everyone — so Miami's own cleaners read as crossing over (seen 2026-11-30 on Wed 12/2).
  useEffect(() => { if (!loading && rows.length && habits) resuggest() }, [habits, loading])
  const toggleWorking = (id: number) => {
    const next = working.includes(id) ? working.filter(x => x !== id) : working.concat(id)
    setWorking(next)
    const ps = next.map(pid => { const p = roster.find(r => r.id === pid); return { id: pid, name: p?.name || '', market: marketOfPerson(p), capacityMin: capBy[pid] || DEFAULT_CAPACITY_MIN, role: roleOf(p?.name || '') } })
    // Keep what is on the board now (including hand moves) for everyone still working; only the
    // cleans that lost their person get placed again. "Re-suggest" is the full reshuffle.
    const sandbox = rows.map(r => { const to = assign[r.key]; return { ...r, currentIds: to != null && next.includes(to) ? [to] : [] } })
    const s = suggestSchedule(sandbox, ps, { keepCurrent: true, targetCleans: target, overtimeMin: overtime, affinity })
    setAssign(s.assign); setWhy(w => { const o = { ...s.why }; for (const k of Object.keys(o)) if (o[k] === 'already assigned' && w[k]) o[k] = w[k]; return o })
  }
  // The study's people matched to the Breezeway roster, most usual for this weekday first.
  const usual = useMemo(() => {
    const out: { id: number; name: string; share: number; buildings: string[]; role: string; market: string | null }[] = []
    for (const sp of (study?.people || [])) {
      const m = matchRoster(roster, sp.name)
      if (!m.ok || out.some(o => o.id === m.id)) continue
      out.push({ id: m.id, name: sp.name, share: sp.share, buildings: sp.buildings, role: sp.role, market: sp.market })
    }
    return out.sort((a, b) => b.share - a.share)
  }, [study, roster])
  const usualOff = usual.filter(u => u.role === 'cleaner' && u.share >= 0.5 && !working.includes(u.id))
  // A DAY NOBODY HAS PUBLISHED starts with the people who usually work it, said plainly — once per day,
  // and only when Homebase and Breezeway gave nobody. Anyone can be taken off with a tap.
  useEffect(() => {
    if (loading || !study || !rows.length || working.length || seededFor.current === date) return
    const add = usual.filter(u => u.role === 'cleaner' && u.share >= 0.5 && (!u.market || rows.some(r => r.market === u.market)))
    if (!add.length) return
    seededFor.current = date
    const next = add.map(u => u.id)
    setWorking(next); setSeeded(add.map(u => first(u.name)))
    const ps = next.map(pid => { const p = roster.find(r => r.id === pid); return { id: pid, name: p?.name || '', market: marketOfPerson(p), capacityMin: capBy[pid] || DEFAULT_CAPACITY_MIN, role: roleOf(p?.name || '') } })
    runSuggest(rows, ps, keepCurrent)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, study, rows, working.length, usual, date])
  const move = (key: string, to: number | null) => { const r = rows.find(x => x.key === key); if (r && isLocked(r)) return; setAssign(a => ({ ...a, [key]: to })); setWhy(w => ({ ...w, [key]: 'moved by hand' })) }

  const centres = useMemo(() => hubCentres(rows), [rows])
  const cols = useMemo(() => {
    const byP: Record<string, Row[]> = { none: [] }
    for (const p of people) byP[p.id] = []
    for (const r of rows) { const to = assign[r.key]; (to != null && byP[to] ? byP[to] : byP.none).push(r) }
    // THE ORDER THE TEAM RUNS A DAY (lib/schedule-study-rules): one building at a time, the building with
    // the earliest arrival first, same-day turns first inside it.
    for (const k of Object.keys(byP)) {
      const ordered = orderCleans(byP[k].map(r => ({ key: r.key, unit: r.unit, building: r.hub, turn: !!r.sameDayTurn, minutes: r.minutes, due: r.sameDayTurn ? (minutesOfClock(r.raw?.checkInTime) ?? 960) : null })))
      const at: Record<string, number> = {}
      ordered.forEach((c, i) => { at[c.key] = i })
      byP[k].sort((a, b) => at[a.key] - at[b.key])
    }
    return byP
  }, [rows, people, assign])
  // WHEN EACH CLEAN WOULD START AND END: from the shift start Homebase has (cleans never before 11:00),
  // each unit's minutes, and the learned time between cleans. A turn landing after its guest is late.
  const timed = useMemo(() => {
    const out: Record<string, { start: number; end: number; late: boolean; due: number | null }> = {}
    for (const p of people) {
      const list = (cols[p.id] || []).map(r => ({ key: r.key, unit: r.unit, building: r.hub, turn: !!r.sameDayTurn, minutes: r.minutes, due: r.sameDayTurn ? (minutesOfClock(r.raw?.checkInTime) ?? 960) : null }))
      for (const t of dayTimeline(list, { startMin: startBy[p.id] ?? null, gapSame: study?.gaps.same ?? null, gapMove: study?.gaps.move ?? null })) out[t.key] = { start: t.start, end: t.end, late: t.late, due: t.due ?? null }
    }
    return out
  }, [cols, people, startBy, study])
  const lateTurns = rows.filter(r => timed[r.key]?.late)
  const changed = rows.filter(r => { if (isLocked(r)) return false; const to = assign[r.key]; return to != null && !(r.currentIds.length === 1 && r.currentIds[0] === to) })

  const approve = async () => {
    if (!changed.length) return
    setBusy(true); setResult(null)
    let pushed = 0, failed = 0
    const errors: string[] = []
    const items = changed.map(r => ({ listingId: r.listingId, date: r.raw.date, assigneeIds: [assign[r.key] as number], description: descFor(r.raw), taskId: r.raw.breezewayTaskId || null, sameDayTurn: !!r.sameDayTurn }))
    for (let i = 0; i < items.length; i += 40) {
      try {
        const j = await fetch('/api/schedule/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: items.slice(i, i + 40) }) }).then(r => r.json())
        if (!j?.ok) { failed += items.slice(i, i + 40).length; errors.push(j?.message || j?.error || 'Push failed.'); continue }
        pushed += Number(j.pushed) || 0; failed += Number(j.failed) || 0
        for (const r of (j.results || [])) if (!r.ok) errors.push(`${shortUnit(rows.find(x => x.listingId === r.listingId)?.unit || r.listingId)}: ${r.error || 'failed'}`)
      } catch (e: any) { failed += items.slice(i, i + 40).length; errors.push(String(e?.message || e)) }
    }
    setBusy(false); setResult({ pushed, failed, errors: errors.slice(0, 6) })
    if (pushed) {
      onPushed?.()
      // What was pushed is now the current assignment, so it stops counting as a change.
      setRows(rs => rs.map(r => changed.some(c => c.key === r.key) && assign[r.key] != null ? { ...r, currentIds: [assign[r.key] as number] } : r))
    }
  }

  // THE MARKET VIEW (Jon: "divvy it up by market"). A person belongs to the market most of their
  // cleans are in, else their Breezeway region. A person with nothing yet shows under every market
  // they could serve, so they can be dragged work in any of them.
  // Their cleans decide first: Breezeway has nearly everyone's region as "Broward".
  const personMarket = (p: SugPerson): string | null => {
    const theirs = (cols[p.id] || []).map(r => r.market)
    if (!theirs.length) return p.market || null
    const n: Record<string, number> = {}
    for (const m of theirs) n[m] = (n[m] || 0) + 1
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0]
  }
  const inTab = (m: string | null) => tab === 'All' || m == null || m === tab
  const shownPeople = people.filter(p => inTab(personMarket(p)))
  const shownRows = (list: Row[]) => tab === 'All' ? list : list.filter(r => r.market === tab)
  const countBy = (m: MarketTab) => m === 'All' ? rows.length : rows.filter(r => r.market === m).length
  const unassigned = shownRows(cols.none || [])
  const others = roster.filter(r => !working.includes(r.id))

  // Plain render functions, not components: a component defined in here would remount on every
  // render, and a card that remounts mid-drag cancels the drag.
  const card = (r: Row) => {
    const to = assign[r.key]
    const isChange = to != null && !(r.currentIds.length === 1 && r.currentIds[0] === to)
    // Started or finished in Breezeway: shown, and locked where it is (Jon, 2026-10-05).
    const locked = isLocked(r)
    return (
      <div key={r.key} draggable={!busy && !locked} onDragStart={() => setDragKey(r.key)} onDragEnd={() => setDragKey(null)}
        title={locked ? (r.taskStatus === 'completed' ? 'Finished in Breezeway — it stays where it is' : 'Started in Breezeway — it stays with whoever is doing it') : undefined}
        className={'rounded-lg border px-2 py-1.5 text-[12px] ' + (locked ? (r.taskStatus === 'completed' ? 'bg-emerald-50/50 border-emerald-200 cursor-default' : 'bg-sky-50/60 border-sky-300 cursor-default') : 'bg-white cursor-grab active:cursor-grabbing ' + (isChange ? 'border-brand-400 ring-1 ring-brand-200' : 'border-line'))}>
        <div className="flex items-center gap-1">
          <span className="font-bold text-ink truncate flex-1">{shortUnit(r.unit)}</span>
          {r.taskStatus === 'in_progress' ? <span className="text-[9.5px] font-bold text-sky-800 bg-sky-100 border border-sky-300 rounded px-1">IN PROGRESS</span> : null}
          {r.taskStatus === 'completed' ? <span className="text-[9.5px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 rounded px-1">DONE</span> : null}
          {r.sameDayTurn ? <span className="text-[9.5px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded px-1">SAME-DAY</span> : null}
        </div>
        <div className="text-[11px] text-muted flex items-center gap-1 mt-0.5">
          <span title={r.minSource === 'unit' ? `This unit's median over its last ${r.minN} timed cleans` : 'No timing history yet: the bedroom standard'}>
            {r.bedrooms == null ? '?' : r.bedrooms === 0 ? 'Studio' : r.bedrooms + 'BR'} · ~{hm(r.minutes)}{r.minSource === 'unit' ? '' : '*'}
          </span>
          <select value={to == null ? '' : String(to)} disabled={busy || locked} onChange={e => move(r.key, e.target.value ? Number(e.target.value) : null)}
            className="ml-auto text-[10.5px] border border-line rounded px-0.5 py-0 bg-white max-w-[92px]" title="Move to…">
            <option value="">Unassigned</option>
            {people.map(p => <option key={p.id} value={p.id}>{first(p.name)}</option>)}
          </select>
        </div>
        {timed[r.key] && !locked ? (
          <div className={'text-[10.5px] mt-0.5 tabular-nums ' + (timed[r.key].late ? 'text-rose-700 font-semibold' : 'text-muted')} title={timed[r.key].late ? 'This same-day turn would finish after the guest is due — move it earlier or to someone else' : 'When this clean would start and finish in this order'}>
            {clock(timed[r.key].start)} – {clock(timed[r.key].end)}{timed[r.key].late ? ` · guest ${clock(timed[r.key].due)}` : ''}
          </div>
        ) : null}
        {why[r.key] ? <div className="text-[10px] text-faint mt-0.5">{why[r.key]}</div> : null}
      </div>
    )
  }

  const column = (id: number | null, title: string, list: Row[], cap?: number) => {
    const load = loadFor(list, centres)
    const pct = cap ? Math.round((load.minutes / cap) * 100) : 0
    const tone = !cap ? 'bg-line' : pct > 100 ? 'bg-rose-500' : pct > 85 ? 'bg-amber-500' : 'bg-emerald-500'
    return (
      <div key={id == null ? 'none' : id} onDragOver={e => e.preventDefault()} onDrop={() => { if (dragKey) move(dragKey, id); setDragKey(null) }}
        className={'w-[210px] shrink-0 rounded-xl border p-2 flex flex-col gap-1.5 ' + (id == null ? 'border-amber-300 bg-amber-50/60' : 'border-line bg-app/60') + (dragKey ? ' outline-dashed outline-1 outline-brand-300' : '')}>
        <div>
          <div className="flex items-center gap-1">
            <p className="text-[12.5px] font-bold text-ink truncate flex-1">{title}</p>
            {id != null && roleOf(title) !== 'cleaner' ? <span className="text-[9.5px] font-bold text-violet-800 bg-violet-50 border border-violet-200 rounded px-1">{roleOf(title) === 'supervisor' ? 'SUPERVISOR' : 'NOT A CLEANER'}</span> : null}
            {id != null && !list.length ? <span className="text-[9.5px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1">NOT NEEDED</span> : null}
            {id != null ? <button onClick={() => toggleWorking(id)} disabled={busy} title="Not working" className="text-faint hover:text-rose-700"><X size={12} /></button> : null}
          </div>
          {id != null ? (
            <>
              <p className="text-[11px] text-muted">{load.cleans} clean{load.cleans === 1 ? '' : 's'} · {hm(load.minutes)} of {hm(cap || 0)}{load.hubs.length > 1 ? ` · ${load.hubs.length} bldgs` : ''}</p>
              {list.length && timed[list[0].key] ? <p className="text-[11px] text-ink tabular-nums">{clock(timed[list[0].key].start)} to {clock(timed[list[list.length - 1].key]?.end)}</p> : null}
              <div className="h-1.5 rounded bg-line mt-1 overflow-hidden"><div className={'h-full ' + tone} style={{ width: Math.min(100, pct) + '%' }} /></div>
            </>
          ) : <p className="text-[11px] text-amber-800">{list.length ? 'Drag onto someone, or add a person' : 'Everything is placed'}</p>}
        </div>
        {list.map(r => card(r))}
      </div>
    )
  }

  return (
    <>
      <div className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-[1px]" onClick={busy ? undefined : onClose} />
      <div {...panelProps} aria-label="Suggest a schedule"
        className="fixed z-50 inset-x-0 bottom-0 sm:inset-0 sm:m-auto w-full sm:max-w-[1180px] sm:h-fit sm:max-h-[90vh] max-h-[94vh]
                   rounded-t-2xl sm:rounded-2xl border border-line bg-white shadow-2xl flex flex-col overflow-hidden outline-none">
        <div className="px-4 py-3 border-b border-line flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-bold text-ink inline-flex items-center gap-1.5"><Wand2 size={14} className="text-brand-500" /> Suggest a schedule</p>
            <p className="text-[12px] text-muted mt-0.5">A sandbox. Move cleans, change who is working, re-suggest. Nothing reaches Breezeway until you approve.</p>
          </div>
          <input type="date" value={date} disabled={busy} onChange={e => e.target.value && setDate(e.target.value)} className="text-[12.5px] border border-line rounded-lg px-2 h-8" />
          <button onClick={onClose} disabled={busy} title="Close" className="text-muted hover:text-ink disabled:opacity-40 mt-1"><X size={16} /></button>
        </div>

        {loading ? (
          <div className="p-8 text-[13px] text-muted inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Building the day…</div>
        ) : err ? (
          <div className="p-6 text-[13px] text-rose-700">{err}</div>
        ) : (
          <>
            <div className="px-4 py-2 border-b border-line bg-app/60 flex items-center gap-2 flex-wrap text-[12px]">
              <span className="font-semibold text-ink">Working ({people.length}):</span>
              {people.map(p => (
                <button key={p.id} onClick={() => toggleWorking(p.id)} disabled={busy}
                  className="px-2 py-0.5 rounded-full bg-ink text-white text-[11.5px] inline-flex items-center gap-1">{first(p.name)} <X size={10} /></button>
              ))}
              {others.length ? (
                <button onClick={() => setShowAll(v => !v)} disabled={busy} className="inline-flex items-center gap-1 px-2 h-7 rounded-lg border border-line bg-white font-semibold text-ink"><UserPlus size={13} /> {showAll ? 'Hide the list' : 'Add someone'}</button>
              ) : null}
              <span className="flex-1" />
              <label className="inline-flex items-center gap-1 text-muted cursor-pointer">
                <input type="checkbox" checked={keepCurrent} disabled={busy} onChange={e => { setKeepCurrent(e.target.checked); resuggest(people, e.target.checked) }} />
                Keep current assignments
              </label>
              <button onClick={() => resuggest()} disabled={busy} className="inline-flex items-center gap-1 px-2 h-7 rounded-lg border border-line bg-white font-semibold"><RotateCcw size={12} /> Re-suggest</button>
            </div>

            {/* WHO USUALLY WORKS THIS WEEKDAY and is not on yet — one tap adds them and the day is drafted again. */}
            {(usualOff.length || seeded.length || showAll) ? (
              <div className="px-4 py-1.5 border-b border-line text-[12px] flex items-center gap-1.5 flex-wrap">
                {seeded.length ? <span className="text-amber-800">Nobody is published for this day yet, so it starts with the people who usually work a {study?.weekday}: {seeded.join(', ')}.</span> : null}
                {usualOff.length ? <span className="font-semibold text-ink">Usually works {study?.weekday}, not on:</span> : null}
                {usualOff.map(u => (
                  <button key={u.id} onClick={() => toggleWorking(u.id)} disabled={busy} title={`Works ${Math.round(u.share * 100)}% of ${study?.weekday}s over the last ${study?.weeks} weeks${u.buildings.length ? ' · ' + u.buildings.join(', ') : ''}`}
                    className="px-2 py-0.5 rounded-full border border-line bg-white text-ink text-[11.5px] inline-flex items-center gap-1 hover:border-ink/40">+ {first(u.name)} <span className="text-muted tabular-nums">{Math.round(u.share * 100)}%</span></button>
                ))}
                {showAll ? (
                  <span className="w-full flex items-center gap-1.5 flex-wrap pt-0.5">
                    <span className="text-muted">Everyone else:</span>
                    {others.filter(o => !usualOff.some(u => u.id === o.id)).map(o => (
                      <button key={o.id} onClick={() => toggleWorking(o.id)} disabled={busy} className="px-2 py-0.5 rounded-full border border-line bg-white text-muted text-[11.5px] hover:text-ink">+ {o.name}</button>
                    ))}
                  </span>
                ) : null}
              </div>
            ) : null}
            {habits ? (
              <div className="px-4 py-1.5 border-b border-line text-[12px] flex items-center gap-2 flex-wrap bg-violet-50/40">
                <span className="font-semibold text-violet-900">Eve's read of the last {habits.days} days</span>
                <span className="text-muted">{habits.totalCleans} cleans · {Object.keys(habits.people || {}).length} people{habits.perDay ? ' · ' + Object.entries(habits.perDay).map(([m, n]) => `${m} ${n}/person-day`).join(' · ') : ''}</span>
                {shadow ? <span className="text-muted" title="Her nightly projection scored against what actually happened: fewer people, no more travel, nothing left unassigned">· shadow plans beat reality {shadow.wins} of {shadow.scored} days{shadow.ready ? ' — ready' : ` (needs ${shadow.needed} of ${shadow.window})`}</span> : null}
                <button onClick={() => setShowRead(v => !v)} className="ml-auto underline decoration-dotted text-violet-900">{showRead ? 'Hide' : 'Who usually works where'}</button>
                {showRead ? (
                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-0.5 text-[11.5px] pt-1">
                    {people.map(p => {
                      const h = habits.people?.[personKey(p.name)]
                      if (!h) return <div key={p.id} className="text-muted">{first(p.name)} — no cleans in the window</div>
                      const hubs = Object.entries(h.hubs as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')
                      return <div key={p.id}><span className="font-semibold text-ink">{first(p.name)}</span> <span className="text-muted">— {hubs} · {h.avgCleansPerDay}/day over {h.daysWorked} days</span></div>
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="px-4 py-2 border-b border-line flex items-center gap-2 flex-wrap text-[12px]">
              <div className="inline-flex rounded-lg border border-line overflow-hidden">
                {MARKETS.map(m => (
                  <button key={m} onClick={() => setTab(m)} className={'px-2.5 h-7 font-semibold ' + (tab === m ? 'bg-ink text-white' : 'bg-white text-muted')}>
                    {m} <span className="opacity-70">{countBy(m)}</span>
                  </button>
                ))}
              </div>
              <span className="flex-1" />
              <label className="inline-flex items-center gap-1 text-muted">Up to
                <input type="number" min={1} max={10} value={target} disabled={busy} onChange={e => { const n = Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1))); setTarget(n); resuggest(people, keepCurrent, n, overtime) }}
                  className="w-[44px] border border-line rounded px-1 py-0.5 text-ink font-semibold" /> cleans each, up to
                <input type="number" min={0} max={180} step={15} value={overtime} disabled={busy} onChange={e => { const n = Math.max(0, Math.min(180, Math.round(Number(e.target.value) || 0))); setOvertime(n); resuggest(people, keepCurrent, target, n) }}
                  className="w-[52px] border border-line rounded px-1 py-0.5 text-ink font-semibold" /> min over the shift
              </label>
            </div>

            <div className="px-4 py-1.5 text-[11.5px] text-muted border-b border-line">
              {rows.length} departure clean{rows.length === 1 ? '' : 's'} on {date}
              {rows.filter(r => r.sameDayTurn).length ? ` · ${rows.filter(r => r.sameDayTurn).length} same-day` : ''}
              {skipped ? ` · ${skipped} left out (vendor-cleaned, blocked, or not in Breezeway)` : ''}
              {unassigned.length ? <span className="text-amber-800 font-semibold"> · {unassigned.length} unassigned</span> : null}
              {lateTurns.length ? <span className="text-rose-700 font-semibold"> · {lateTurns.length} same-day turn{lateTurns.length === 1 ? '' : 's'} would finish after the guest ({lateTurns.slice(0, 3).map(r => shortUnit(r.unit)).join(', ')})</span> : null}
              {people.filter(p => !(cols[p.id] || []).length).length ? ` · ${people.filter(p => !(cols[p.id] || []).length).length} not needed` : ''}
              {' · '}* no timing history yet, bedroom standard used
            </div>
            {/* HOW EFFICIENT IS THIS DAY (Jon, 2026-10-05: "the goal is to optimize efficiency"). The plan on
                screen — including hand moves — against what Breezeway has right now, on the same yardstick
                the optimizer uses: people out, cleans each, driving, overtime, split buildings. */}
            {rows.length > 0 && (() => {
              const plan = planStats(rows, people, assign)
              const nowAssign: Record<string, number | null> = {}
              for (const r of rows) nowAssign[r.key] = r.currentIds.find(id => people.some(p => p.id === id)) ?? null
              const now = planStats(rows, people, nowAssign)
              const fmt = (x: typeof plan) => `${x.people} out · ${x.perPerson} cleans each · ${hm(x.driveMin)} driving · ${x.overMin ? hm(x.overMin) + ' over shift' : 'no overtime'}${x.splitBuildings ? ' · ' + x.splitBuildings + ' split bldg' + (x.splitBuildings === 1 ? '' : 's') : ''}${x.unplaced ? ' · ' + x.unplaced + ' unplaced' : ''}`
              const better = plan.cost < now.cost - 0.5
              return (
                <div className="px-4 py-1.5 text-[12px] border-b border-line flex flex-wrap gap-x-4 gap-y-0.5" title="Driving is the modelled drive between buildings; overtime is minutes past each person's shift. Same model as the cards.">
                  <span><b className="text-ink">This plan:</b> <span className="text-muted">{fmt(plan)}</span></span>
                  <span><b className="text-ink">Breezeway now:</b> <span className="text-muted">{fmt(now)}</span></span>
                  {better && <span className="text-emerald-700 font-semibold">{[now.people - plan.people > 0 ? (now.people - plan.people) + ' fewer out' : '', now.driveMin - plan.driveMin > 4 ? hm(now.driveMin - plan.driveMin) + ' less driving' : '', now.overMin - plan.overMin > 4 ? hm(now.overMin - plan.overMin) + ' less overtime' : '', now.unplaced - plan.unplaced > 0 ? (now.unplaced - plan.unplaced) + ' more placed' : ''].filter(Boolean).join(' · ') || 'more efficient'}</span>}
                </div>
              )
            })()}

            <div className="flex-1 overflow-auto p-3">
              {rows.length === 0 ? <p className="text-[13px] text-muted p-4">No departure cleans for our team on this day.</p> : (
                <div className="flex gap-2 items-start min-w-fit">
                  {unassigned.length ? column(null, `Unassigned (${unassigned.length})`, unassigned) : null}
                  {shownPeople.map(p => column(p.id, p.name, shownRows(cols[p.id] || []), p.capacityMin))}
                </div>
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-line flex items-center gap-2 flex-wrap">
              {result ? (
                <p className={'text-[12px] font-semibold ' + (result.failed ? 'text-amber-800' : 'text-emerald-700')}>
                  {result.failed ? <AlertTriangle size={13} className="inline -mt-0.5 mr-1" /> : <Check size={13} className="inline -mt-0.5 mr-1" />}
                  Pushed {result.pushed} to Breezeway{result.failed ? `, ${result.failed} failed: ${result.errors.join('; ')}` : '.'}
                </p>
              ) : <p className="text-[12px] text-muted">{changed.length ? `${changed.length} change${changed.length === 1 ? '' : 's'} from what Breezeway has now.` : 'Matches what Breezeway has now.'} Moving a clean to Unassigned does not remove anyone.</p>}
              <span className="flex-1" />
              <button onClick={onClose} disabled={busy} className="text-[12.5px] font-semibold px-3 h-9 rounded-xl border border-line">Close</button>
              <button onClick={approve} disabled={busy || !changed.length}
                className="text-[12.5px] font-bold px-3 h-9 rounded-xl bg-ink text-white disabled:bg-line disabled:text-faint inline-flex items-center gap-1.5">
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Approve & push {changed.length || ''}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  )
}
