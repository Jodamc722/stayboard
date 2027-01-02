'use client'
// Turnover schedule board — a staging PLAYGROUND. DAY view = ONE continuous table organized by building
// (Building column), so the whole day is visible at once and a cleaner can be followed across buildings
// (sort by Cleaner). Row checkboxes + bulk assign; each picker is pre-filled with whoever is already on the
// Breezeway task. Botanica is hotel-staff (vendor) so its rows are tagged. NOTHING writes to Breezeway until
// you click Push. The schedule is cached and only re-pulls on the morning/noon cron or when you hit Sync.
import { descFor } from '@/lib/schedule-desc'
import { splitSelection } from '@/lib/schedule-select'
import { useEffect, useMemo, useState, useRef, Fragment, type ReactNode } from 'react'
import { HomebaseWeek } from '@/components/HomebaseWeek'
import { createPortal } from 'react-dom'
import { useOpsPresets } from '@/lib/useOpsPresets'
import { benchmarkMinutes, DEFAULT_TIMING, type Timing } from '@/lib/ops-presets'
import { priceClean, type CleanRates } from '@/lib/clean-rates'
import { CleanRatesEditor } from './CleanRatesEditor'
import { MARKETS } from '@/lib/segments'
import { CalendarRange, ChevronLeft, ChevronRight, RefreshCw, AlertTriangle, UploadCloud, Check, Search, User, Repeat, ArrowDownUp, Users, Download, MessageSquare } from 'lucide-react'
import { Tip } from '@/components/lean'
import CommentThread from './CommentThread'
import RowMenu, { type RowAction } from './RowMenu'
import ListingOpsPanel from './ListingOpsPanel'
import { ForecastBoard } from './ForecastBoard'
import { ScheduleNextWeek } from './ScheduleNextWeek'
import CleanerPicker, { sameRosterPerson, rosterMatch, tidyName } from './CleanerPicker'
import WeekAssign from './WeekAssign'
import { hoursByPerson } from '@/lib/schedule-week-assign'
import GeLog from './GeLog'
import dynamic from 'next/dynamic'
import { ScheduleCrewPill } from './ScheduleCrewPill'
import { nextForUnassigned } from '@/lib/schedule-next'
// The capacity plan opens only on a click of the crew pill: loaded then, not with the board.
const CapacityPanel = dynamic(() => import('./OpsV2').then(m => m.CapacityPanel), { ssr: false })
import { nameMatches } from '@/lib/person-name'
import { withAllow, round15, hm, turnsFirst } from '@/lib/expected-hours-rules'

// Order cleans by LOCATION: group by city, then nearest-neighbour within each city (lat/lng).
function schedDist2(a: Clean, b: Clean) { const dx = Number(a.lat) - Number(b.lat); const dy = Number(a.lng) - Number(b.lng); return dx * dx + dy * dy }
function sortByArea(list: Clean[]): Clean[] {
  const byCity: Record<string, Clean[]> = {}
  for (const c of list) { const k = c.city || 'Other'; if (!byCity[k]) byCity[k] = []; byCity[k].push(c) }
  const cities = Object.keys(byCity).sort()
  const out: Clean[] = []
  for (const ct of cities) {
    const geo = byCity[ct].filter(c => c.lat != null && c.lng != null)
    const rest = byCity[ct].filter(c => c.lat == null || c.lng == null)
    if (geo.length) {
      const ordered: Clean[] = [geo[0]]
      const rem = geo.slice(1)
      while (rem.length) { const last = ordered[ordered.length - 1]; let bi = 0, bd = Infinity; for (let i = 0; i < rem.length; i++) { const dd = schedDist2(last, rem[i]); if (dd < bd) { bd = dd; bi = i } } ordered.push(rem.splice(bi, 1)[0]) }
      for (const c of ordered) out.push(c)
    }
    for (const c of rest) out.push(c)
  }
  return out
}

// A reservation made in the last 36h for a date in the next two days (lib/schedule-build.ts).
type NewBooking = { id: string; bookedAt: string; kind: 'checkout' | 'arrival'; arrival: string | null; arrivalTime: string | null; guest: string | null }
type NewArrival = { id: string; listingId: string; unit: string; market: string; date: string; guest: string | null; nights: number | null; bookedAt: string; arrivalTime: string | null; vendor: string | null }
type Clean = { rebook?: boolean; nextNights?: number | null; nextGuest?: string | null; nextArrival?: string | null; extended?: boolean; extendedFrom?: string | null; listingId: string; unit: string; market: string; hub: string; date: string; guestOut: string | null; nights: number | null; bedrooms: number | null; checkOutTime: string | null; sameDayTurn: boolean; doorCode: string | null; vendor?: string | null; assignedIds?: number[]; assignedNames?: string[] ; syncStatus?: string; breezewayTaskId?: string | null; breezewayReportUrl?: string | null; taskStatus?: string; manual?: boolean; bzOnly?: boolean; taskDate?: string | null; movedTo?: string | null; movedFrom?: string | null; blocked?: boolean; blockedFrom?: string | null; missing?: boolean; walkInRisk?: boolean; guestyOnly?: boolean; cleanMinutes?: number | null; cleaningFee?: number | null; feeSource?: 'guest' | 'listing' | null; city?: string | null; lat?: number | null; lng?: number | null; reservationId?: string | null; staged?: boolean; newBooking?: NewBooking | null }
type Day = { date: string; dow: string; count: number; markets: Record<string, Clean[]> }
type Person = { id: number; name: string; region: string | null }
type Data = { longStayNights?: number; ok: boolean; view: string; today: string; weekStart: string; weekEnd: string; prev: string; next: string; totals: { cleans: number; feeTotal?: number; byMarket: { market: string; count: number; fee?: number }[] }; days: Day[]; housekeepers: Person[]; multiAssign?: boolean; units?: { id: string; name: string }[]; newArrivals?: NewArrival[]; breezeway: boolean; syncedAt?: string; error?: string }

// ---- One-pager helpers: weekly roster + forecast strip (mirrors ForecastBoard) ----
type TeamDoc = { members: string[]; cells: Record<string, string>; rate?: number; locked?: boolean }
/** The week as Homebase has it, with the doc's overrides applied — see lib/team-roster. */
type RosterCell = { status: string; source: 'override' | 'homebase' | 'empty'; shift: string | null; role: string | null }
type Roster = {
  weekStart: string; dates: string[]
  people: { name: string; area: string; dept: string; manual: boolean; days: Record<string, RosterCell> }[]
  unplaced: { name: string; dates: string[] }[]
  homebaseOk: boolean; homebaseError: string | null
}
type FcDay = { date: string; dow: number; day: string; actual: Record<string, number>; vendor: Record<string, number>; hours?: Record<string, number>; unassigned?: Record<string, number>; isToday?: boolean; isPast?: boolean }
type Fc = { ok: boolean; today: string; weekStart: string; week: FcDay[]; avgByMarketDow?: Record<string, number[]>; avgHoursPerClean?: Record<string, number>; shiftHours?: number; newBookings?: Record<string, string[]> }
// ── THE ONE STAFFING MODEL (Jon, 2026-11-09: "make sure the KPI tracker makes sense. This is the
// most important KPI") ─────────────────────────────────────────────────────────────────────────
// The day strip, the rail and the table used to answer "do we have enough people" three different
// ways (per-market round-ups summed, on-call counted in one place and not another, moved-off cleans
// still in the hours). Everything now reads staffingFor() in the component:
//   KPI hours   = each clean's expected labor cost ÷ pay per hour (the P&L number), summed
//   Scheduled   = cleaners working that day × one shift
//   Target      = KPI hours + not-yet-booked projection + the growth buffer (% of those two)
//   Needed      = Target ÷ one shift, rounded up ONCE (15 minutes of slack)
//   Over/short  = Scheduled − Target   (so "short" and "working < needed" are always the same fact)
// A person is counted once, on the first market that lists them; on-call is shown but not counted.
// Somebody on the day's schedule who is NOT in the working count, and why.
type CrewSkip = { name: string; market: string; why: string }
type CrewPerson = { name: string; market: string; status: 'Working' | 'On Call'; shift: string | null }
type MarketLine = { market: string; cleans: number; kpiH: number; cost: number; projCleans: number; projH: number; working: number; onCall: number; schedH: number }
type Staffing = { lines: MarketLine[]; cleans: number; kpiH: number; cost: number; projCleans: number; projH: number; hours: number; bufferH: number; targetH: number; working: number; onCall: number; schedH: number; need: number }
type CleanerLoad = { people: { name: string; hours: number; cleans: number; expMin?: number | null }[]; unassigned: { hours: number; cleans: number; expMin?: number | null }; expDate?: string }
// EXPECTED HOURS (Jon 12-30): Eric's DRR unit minutes per listing + the allowance, from /api/expected-hours.
type ExpSrc = { date: string; allow: number; unitMin: Record<string, number>; unitMinEst?: Record<string, number>; skip: string[]; cleansFirst?: boolean }
// CLEANS FIRST (Jon 12-30; Hazel's rules): one staffing line per market, from /api/expected-hours/staffing.
type StaffLine = { en: string; short: boolean }
// Homebase departments that are not cleaning capacity. Somebody put on the rota by hand, or set
// Working by hand for the day, is counted whatever their department says.
const NOT_CLEANER_DEPT = /^(maintenance|ccs|inspection|supervision)$/
// "Seen" for new bookings is PER LOGIN, kept server-side in app_settings (/api/schedule/seen,
// key schedule_seen_bookings:<email>) with this localStorage entry as the instant cache, keyed by
// reservation id. If the server copy cannot be read or written the browser's own list still works.
const SEEN_KEY = 'lh:schedule:seen-bookings:v1'
/** "16:00" → "4 PM". */
function fmtClock(t: string | null | undefined): string { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); if (!m) return ''; const h = Number(m[1]); return (h % 12 || 12) + (m[2] === '00' ? '' : ':' + m[2]) + ' ' + (h >= 12 ? 'PM' : 'AM') }
/** Hours to the minute, so a column of them adds up to its total exactly as printed. */
const r60 = (h: number) => Math.round(h * 60) / 60
const TEAM_STATUSES = ['Working', 'On Call', 'OFF', 'REQ OFF']
// Roster roles, staffing ratio and the growth buffer are operator-editable (/users -> Ops presets);
// these components read them via useOpsPresets() and fall back to today's values.
const shortTeamName = (n: string) => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : (p[0] || '') }
const statusChip = (v: string) => { const s = String(v || '').toLowerCase(); if (/req\s*off/.test(s)) return 'bg-rose-100 text-rose-700'; if (/on\s*call/.test(s)) return 'bg-amber-100 text-amber-800'; if (/off/.test(s)) return 'bg-neutral-100 text-neutral-500'; if (/work/.test(s)) return 'bg-emerald-100 text-emerald-700'; return 'bg-white text-neutral-500' }
const sunOf = (s: string) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() - d.getDay()); return d.toISOString().slice(0, 10) }
const ET_HOUR_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hour12: false }) // hoisted: constructing per row was expensive
/** 3.25 → "3h 15m". */
function fmtH(h: number): string { return fmtMins(Math.round(h * 60)) }
function fmtMins(m: number): string { const h = Math.floor(m / 60); const mm = m % 60; return h > 0 ? h + 'h' + (mm ? ' ' + mm + 'm' : '') : mm + 'm' }
// Benchmark clean minutes by bedroom count (studio 45-90, 1BR 60-90, 2BR 90-120, 3BR+ 120-180).
// VISIBILITY ONLY — this is task duration from the Breezeway timer, NOT labor cost.
// Over budget = longer than the paid hours the clean carries (expected labor cost ÷ $20) when its building has a
// rate for that size; otherwise the bedroom-count benchmark.
function cleanTimeCls(bedrooms: number | null | undefined, mins: number, timing: Timing = DEFAULT_TIMING, unit?: string, rates?: CleanRates | null): string { const p = rates && unit ? priceClean(rates, { name: unit, bedrooms }) : null; const max = p && p.source === 'building' && p.hours > 0 ? p.hours * 60 : benchmarkMinutes(timing, bedrooms); return mins > max ? 'text-amber-700 bg-amber-50 border-amber-200' : 'text-emerald-700 bg-emerald-50 border-emerald-200' }
const keyOf = (c: { listingId: string; date: string }) => `${c.listingId}__${c.date}`
function fmtDate(iso: string) { const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }
// THE OPERATIONAL HEADER ONLY — the facts about getting into this unit today that nothing else
// knows. /api/schedule/assign attaches lib/listingIntel's cleaner block underneath this, which
// already carries the deadline, the length of the stay that just ended, pets, the unit's standing
// complaint pattern and the last inspection — in English and Spanish. Anything said there does not
// belong here.
//
// SAME-DAY TURN LEFT THIS LINE (2026-09-14). It was being told three times: appended to the task
// NAME as "⚠ SAME-DAY TURN" by the assign route, spelled out here, and stated again by the intel
// block's opening line ("DEADLINE: next guest arrives TODAY at 4pm"). The name carries it at a
// glance and the deadline line carries the detail, so the middle copy was pure repetition — and a
// description whose first half repeats the title is how people learn to skip descriptions.

// EMBEDDED (Open & Close, 2026-10-19): the same board — same table, same cleaner picker, same
// Staged → Pushed, same bulk assign and push — drawn inside another page for ONE day, filtered to
// the cleans that need a person. Jon: "assigning a clean should look like the scheduler." It does,
// because it IS the scheduler: none of the chrome (week strip, roster rail, day sheet) and nothing
// that reads the URL, but every row and every write is this component's own.
export type ScheduleEmbed = { date: string; only: 'needs-person' | 'nobody' | 'active' | 'all'; market?: 'all' | 'Miami' | 'Broward' | 'North' | 'vendor' }

// ONE TAB ROW (Jon, 2026-11-20: "organized and easy to use"). The Scheduler page had two rows of tabs — Board /
// Multi-calendar from the page, then Day board / GE Log / Weekly planner from this component. The page now owns one
// strip of four and hands it in as `tabs` with the chosen `tab`; this component draws that strip where its own
// three-tab bar used to sit. Without the props (the Open & Close embed) nothing changes.
// SPEED (Lighthouse revamp PR 3, 2026-12-10): the board waited ~3.9 s for /api/schedule before the first row.
// The last good day board is kept on this device (the same 'swr:' store and same-ET-day rule as lib/swr,
// cleared when the person signs out) and painted at once, read-only, while the fresh copy loads behind it.
// Door codes and Breezeway report links (public URLs) are never written to the device copy.
const DEVICE_PREFIX = 'swr:schedule-board:'
const etDayOf = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms))
function readBoardCopy(v: string, d: string): { data: any; at: number } | null {
  try {
    const raw = window.localStorage.getItem(DEVICE_PREFIX + v + ':' + d); if (!raw) return null
    const o = JSON.parse(raw); const at = Number(o?.at) || 0
    if (!o?.data || etDayOf(at) !== etDayOf(Date.now())) { window.localStorage.removeItem(DEVICE_PREFIX + v + ':' + d); return null }
    return { data: o.data, at }
  } catch { return null }
}
function writeBoardCopy(v: string, d: string, data: any) {
  try {
    const days = Array.isArray(data?.days) ? data.days.map((day: any) => {
      const markets: Record<string, any[]> = {}
      for (const mk of Object.keys(day?.markets || {})) markets[mk] = (day.markets[mk] || []).map((c: any) => ({ ...c, doorCode: null, breezewayReportUrl: null }))
      return { ...day, markets }
    }) : data?.days
    const raw = JSON.stringify({ at: Date.now(), data: { ...data, days } })
    if (raw.length > 400_000) return
    for (let i = window.localStorage.length - 1; i >= 0; i--) { const k = window.localStorage.key(i); if (k && k.startsWith(DEVICE_PREFIX)) window.localStorage.removeItem(k) }
    window.localStorage.setItem(DEVICE_PREFIX + v + ':' + d, raw)
  } catch { /* quota or private mode */ }
}

// LOCKED MARKET (ops desk round 2, Jon 12-18: "the scheduler should look like the actual scheduler we have"): the desk's
// Schedule tab is this whole board, held on the desk's market, with the market chips hidden. Everything else is unchanged.
export function ScheduleBoard({ embedded, tab: tabProp, tabs: tabsSlot, lockMarket }: { embedded?: ScheduleEmbed; tab?: 'board' | 'gelog' | 'planner'; tabs?: ReactNode; lockMarket?: 'Miami' | 'Broward' | 'North' } = {}) {
  const presets = useOpsPresets()
  const NON_CLEANERS = presets.roster.nonCleaners
  const DEFAULT_RATE = presets.roster.rate
  const GROWTH = presets.roster.growth
  // Expected labor cost per clean from the P&L (hours per clean = cost ÷ $20). Non-admins receive them already in hours.
  const [cleanRates, setCleanRates] = useState<CleanRates | null>(null)
  const [rateDollars, setRateDollars] = useState(false)
  // Estimated cleaning time for one clean: expected labor cost ÷ pay per hour. Vendor cleans and
  // owner-cleaned units have none.
  const estHours = (c: Clean): number | null => { if (!cleanRates || c.vendor) return null; const p = priceClean(cleanRates, { name: c.unit, bedrooms: c.bedrooms, market: c.market }); return p.hours > 0 ? p.hours : null }
  const [view, setView] = useState<'week' | 'day'>('day') // day (by building) first — the team's morning view
  const [date, setDate] = useState<string>('')
  const [opsFor, setOpsFor] = useState<{ listingId: string; unit: string; date?: string } | null>(null)
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(true)
  /** Set while the board shows the device copy: read-only until the fresh read lands. */
  const [copyAt, setCopyAt] = useState<number | null>(null)
  // SECOND IN LINE (PR 3): clean rates, seen bookings, the forecast and the team rosters wait until the board has
  // something on screen, so they do not compete with /api/schedule for the first paint. `ready` only turns on.
  const ready = data != null
  useEffect(() => { if (!ready) return; fetch('/api/settings/clean-rates', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => { if (j && j.config) { setCleanRates(j.config); setRateDollars(!!j.dollars) } }).catch(() => {}) }, [ready])
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // DRAG A CLEAN ONTO A PERSON (Jon 2026-12-17: "the cards on the scheduler can be moved and dragged"). Drop a day-view
  // row on a name in the working rail = the same pick as the cleaner dropdown (staged, then Push), with Undo.
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [dropNote, setDropNote] = useState<{ id: number; text: string; undo: () => void } | null>(null)
  const [market, setMarket] = useState<'all' | 'vendor' | typeof MARKETS[number]>('all')
  const [sortBy, setSortBy] = useState<'turns' | 'building' | 'area' | 'unit' | 'checkout' | 'nights' | 'cleaner'>('building')
  const [overrides, setOverrides] = useState<Record<string, Person>>({})
  // HELPERS (Jon 12-15: more than one person on a clean). Extra people beyond the main cleaner, per clean; set only
  // once someone edits the crew on this board. Unset = whatever Breezeway / the staged pick already says.
  const [helpers, setHelpers] = useState<Record<string, Person[]>>({})
  const [tabOwn, setTab] = useState<'board' | 'gelog' | 'planner'>('board')
  const tab = tabProp || tabOwn
  const [fc, setFc] = useState<Fc | null>(null)
  const [teamDocs, setTeamDocs] = useState<Record<string, TeamDoc>>({})
  const [rosters, setRosters] = useState<Record<string, Roster>>({})
  const [teamSave, setTeamSave] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const teamDirty = useRef<Record<string, boolean>>({})
  const [moreOpen, setMoreOpen] = useState(false)
  // Bumped after a sync / push / move / add so the day strip re-reads its counts.
  const [refreshTick, setRefreshTick] = useState(0)
  // New last-minute bookings this browser has already acknowledged (see SEEN_KEY).
  const [seen, setSeen] = useState<Record<string, number>>({})
  const [onlyUnassigned, setOnlyUnassigned] = useState(false)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SEEN_KEY)
      const j = raw ? JSON.parse(raw) : null
      if (j && typeof j === 'object') {
        const out: Record<string, number> = {}
        const cutoff = Date.now() - 7 * 86400_000
        for (const k of Object.keys(j)) { const t = Number(j[k]); if (Number.isFinite(t) && t > cutoff) out[k] = t }
        setSeen(out)
      }
    } catch { /* private mode / blocked storage: everything simply reads as unseen */ }
  }, [])
  useEffect(() => {
    if (!ready) return
    // The per-login copy (app_settings via /api/schedule/seen) is the one that follows a person
    // across devices; localStorage above is only the instant cache. Merged, newest stamp wins.
    let dead = false
    fetch('/api/schedule/seen', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => {
      if (dead || !j || !j.seen || typeof j.seen !== 'object') return
      setSeen(prev => {
        const n: Record<string, number> = { ...prev }
        for (const k of Object.keys(j.seen)) { const t = Number(j.seen[k]); if (Number.isFinite(t) && t > (n[k] || 0)) n[k] = t }
        try { window.localStorage.setItem(SEEN_KEY, JSON.stringify(n)) } catch { /* cache only */ }
        return n
      })
    }).catch(() => { /* offline or refused: this device's own list still works */ })
    return () => { dead = true }
  }, [ready])
  function markSeen(ids: string[]) {
    const list = ids.filter(Boolean)
    if (!list.length) return
    fetch('/api/schedule/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: list }) }).catch(() => { /* kept locally either way */ })
    setSeen(prev => {
      const n: Record<string, number> = { ...prev }
      const t = Date.now()
      for (const id of list) n[id] = t
      try { window.localStorage.setItem(SEEN_KEY, JSON.stringify(n)) } catch { /* not persisted; still seen for this visit */ }
      return n
    })
  }
  // ---- One-pager: forecast strip + weekly roster for the board's week ----
  // Keyed by the WEEK, not the day: stepping Mon -> Tue used to refetch the forecast and all three
  // market rosters again (7 roster calls per page load). Same week = same data, so it stays put.
  const weekKey = useMemo(() => sunOf(date && date.length >= 10 ? date.slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())), [date])
  useEffect(() => {
    if (!ready) return
    let dead = false
    fetch('/api/schedule/forecast?weekStart=' + weekKey).then(r => r.json()).then(j => { if (!dead && j && j.ok) setFc(j) }).catch(() => {})
    return () => { dead = true }
  }, [weekKey, refreshTick, ready])
  useEffect(() => {
    if (!ready) return
    const ws = weekKey
    let dead = false
    ;(async () => {
      const next: Record<string, TeamDoc> = {}
      const rost: Record<string, Roster> = {}
      const toDoc = (dd: any): TeamDoc => { const d0 = dd && typeof dd === 'object' ? dd : {}; return { members: Array.isArray(d0.members) ? d0.members : [], cells: d0.cells && typeof d0.cells === 'object' ? d0.cells : {}, rate: typeof d0.rate === 'number' ? d0.rate : undefined, locked: !!d0.locked } }
      let gotAll = false
      // One call for the three markets (market=all); an older deploy of the route answers without
      // `markets`, and then the three per-market calls below still work.
      try {
        const r = await fetch('/api/schedule/team?weekStart=' + ws + '&market=all')
        const j = await r.json()
        if (j && j.ok && j.markets && typeof j.markets === 'object') {
          for (const mk of MARKETS) { const e = j.markets[mk] || {}; next[mk] = toDoc(e.doc); if (e.roster) rost[mk] = e.roster as Roster }
          gotAll = true
        }
      } catch { gotAll = false }
      if (!gotAll) {
        await Promise.all(MARKETS.map(async mk => {
          try {
            const r = await fetch('/api/schedule/team?weekStart=' + ws + '&market=' + mk)
            const j = await r.json()
            next[mk] = toDoc(j && j.doc)
            if (j && j.roster) rost[mk] = j.roster as Roster
          } catch { next[mk] = { members: [], cells: {} } }
        }))
      }
      if (!dead) { teamDirty.current = {}; setTeamDocs(next); setRosters(rost) }
    })()
    return () => { dead = true }
  }, [weekKey, ready])

  function mutateTeam(mk: string, fn: (doc: TeamDoc) => TeamDoc) {
    teamDirty.current[mk] = true
    setTeamDocs(prev => { const cur = prev[mk] || { members: [], cells: {} }; const upd: Record<string, TeamDoc> = { ...prev }; upd[mk] = fn(cur); return upd })
  }
  function setTeamCell(mk: string, mem: string, d: string, val: string) {
    mutateTeam(mk, doc => { const cells: Record<string, string> = { ...doc.cells }; cells[mem + '__' + d] = val; return { ...doc, cells } })
  }
  function addTeamMember(mk: string, name: string) {
    const n = String(name || '').trim(); if (!n) return
    mutateTeam(mk, doc => doc.members.indexOf(n) >= 0 ? doc : { ...doc, members: [...doc.members, n] })
  }
  function removeTeamMember(mk: string, name: string) {
    mutateTeam(mk, doc => {
      const cells: Record<string, string> = {}
      const ks = Object.keys(doc.cells)
      for (let i = 0; i < ks.length; i++) { if (ks[i].indexOf(name + '__') !== 0) cells[ks[i]] = doc.cells[ks[i]] }
      return { ...doc, members: doc.members.filter(m => m !== name), cells }
    })
  }
  useEffect(() => {
    const dirtyMk = Object.keys(teamDirty.current).filter(k => teamDirty.current[k])
    if (dirtyMk.length === 0 || !date) return
    setTeamSave('saving')
    const ws = sunOf(date)
    const t = setTimeout(async () => {
      try {
        for (const mk of dirtyMk) {
          const doc = teamDocs[mk]; if (!doc) continue
          const r = await fetch('/api/schedule/team', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weekStart: ws, market: mk, doc: { members: doc.members, cells: doc.cells, rate: typeof doc.rate === 'number' ? doc.rate : (DEFAULT_RATE[mk] || 4), locked: !!doc.locked } }) })
          if (!r.ok) throw new Error('save failed')
          teamDirty.current[mk] = false
        }
        setTeamSave('saved')
      } catch { setTeamSave('error') }
    }, 700)
    return () => clearTimeout(t)
  }, [teamDocs, date])

  const [cleared, setCleared] = useState<Record<string, boolean>>({})
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [pushing, setPushing] = useState(false)
  const [pushMsg, setPushMsg] = useState<string | null>(null)
  // Why a row did not push, by listingId__date — shown on the row, not lost in a banner.
  const [pushErrors, setPushErrors] = useState<Record<string, string>>({})
  const [pushWarn, setPushWarn] = useState(false)
  // ── THE DAY SHEET (Jon, 2026-09-14: "a button where we can push the schedule to Slack in a JPEG
  // format so that a team can see where they're cleaning each day") ──────────────────────────────
  // `offerSheet` is set after a successful push. Jon asked whether it could just send itself once
  // the schedule is pushed; it offers instead. A push is often the first of several — three markets,
  // a late reassignment — and a sheet that posts itself on each one puts three contradictory
  // pictures in the crew's channel within a minute. The offer costs one click and posts the version
  // you meant.
  const [sheetBusy, setSheetBusy] = useState<'' | 'download' | 'slack'>('')
  // WHICH AREA THE SHEET IS FOR (Jon, 2026-09-14: "can we export by market area"). The board shows
  // every market grouped; a crew in Broward does not want to scroll past Miami to find their four
  // units, and a sheet posted to a market channel that carries another market's work is worse than
  // no sheet. Defaults to all so the office still gets the whole day in one picture.
  const [sheetMkt, setSheetMkt] = useState<string>('all')
  const [offerSheet, setOfferSheet] = useState(false)
  // Push to Slack by market: the first press shows where each sheet goes; Confirm sends (no browser pop-up).
  const [slackAsk, setSlackAsk] = useState(false)
  // WHICH SCHEDULES GO (Jon, 2026-12-18: "You should also be able to select which schedule you're sending").
  // Ticked by default: the market you are looking at (or the desk's locked market), otherwise all three.
  const [slackPick, setSlackPick] = useState<string[]>(['miami', 'broward', 'north'])
  const [blocking, setBlocking] = useState<Record<string, boolean>>({})
  const [blockStaged, setBlockStaged] = useState<Record<string, boolean>>({})
const [taskAct, setTaskAct] = useState<Record<string, boolean>>({})
// Comment thread per clean (keyed by the Breezeway task id) + unread-free counts for the chip.
const [cmtFor, setCmtFor] = useState('')
const [cmtCounts, setCmtCounts] = useState<Record<string, number>>({})
const [adding, setAdding] = useState(false)
// The Add clean picker's list of units — loaded the first time the picker opens (it used to ride
// on every schedule response).
const [unitList, setUnitList] = useState<{ id: string; name: string }[] | null>(null)
useEffect(() => {
  if (!adding || unitList) return
  let dead = false
  fetch('/api/listings?slim=1', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => {
    if (dead) return
    const list: { id: string; name: string }[] = []
    for (const l of ((j && Array.isArray(j.results) ? j.results : []) as any[])) {
      if (!l || l.id == null || /inactive|disabled|archived|deleted/i.test(String(l.status || ''))) continue
      list.push({ id: String(l.id), name: String(l.nickname || l.title || 'Unit') })
    }
    list.sort((a, b) => a.name.localeCompare(b.name))
    if (list.length) setUnitList(list); else setError('Could not load the list of units — close Add clean and try again.')
  }).catch(() => { if (!dead) setError('Could not load the list of units — close Add clean and try again.') })
  return () => { dead = true }
}, [adding, unitList])
const [addUnit, setAddUnit] = useState('')
const [sug, setSug] = useState<any[] | null>(null)
const [sugBusy, setSugBusy] = useState<Record<string, boolean>>({})
const [sugAdded, setSugAdded] = useState<Record<string, string | null>>({})

  // What is in flight right now — read by the background refresh, which must never land on top of
  // a push, an unsaved pick or a load the person asked for.
  const busyRef = useRef<{ push: boolean; stage: number; load: number }>({ push: false, stage: 0, load: 0 })
  const loadSeq = useRef(0)
  // `silent` = a background refresh: no spinner, and it leaves the picks on screen alone. Only the
  // newest request is allowed to land (tapping › three times used to show whichever day answered last).
  async function load(v = view, d = date, opts: { silent?: boolean } = {}) {
    const my = ++loadSeq.current
    const silent = !!opts.silent
    if (!silent) { busyRef.current.load++; setLoading(true); setError(null) }
    try {
      const qs = new URLSearchParams({ view: v }); if (d) qs.set('date', d)
      // The week grid draws four fields per clean; ask for only those (see /api/schedule).
      if (v === 'week' && !embedded) qs.set('slim', '1')
      const r = await fetch(`/api/schedule?${qs.toString()}`)
      const raw = await r.text(); let j: any = null; try { j = raw ? JSON.parse(raw) : null } catch { j = null }
      if (my !== loadSeq.current) return
      // A 200 without the board shape (e.g. {ok:false}) is an error, not data: the render reads data.totals/days directly.
      if (!r.ok || !j || !j.totals || !Array.isArray(j.days)) throw new Error((j && j.error) || 'Could not load the schedule.')
      setData(j); setDate(prev => (d || j.weekStart) === prev ? prev : (d || j.weekStart)); setCopyAt(null)
      if (v === 'day' && !embedded && d) writeBoardCopy(v, d, j)
      // Keep row selections across day nav (they're keyed by listingId__date so only matching rows light up); overrides/cleared re-derive from the server staged overlay.
      if (!silent) { setOverrides({}); setHelpers({}); setCleared({}); setPushMsg(null); setPushErrors({}) }
    } catch (e: any) { if (my === loadSeq.current && !silent) setError(e.message || String(e)) } finally {
      if (!silent) busyRef.current.load = Math.max(0, busyRef.current.load - 1)
      if (my === loadSeq.current) setLoading(false)
    }
  }
  // Two people planning the same day used to work from whatever each had loaded. Refresh in the
  // background every 5 minutes — only when the tab is visible and nothing is mid-flight, and
  // silently, so a pick made a second ago is not wiped by it.
  useEffect(() => {
    const t = setInterval(() => {
      const b = busyRef.current
      if (document.visibilityState === 'visible' && !b.push && b.stage === 0 && b.load === 0) load(view, date, { silent: true })
    }, 5 * 60 * 1000)
    return () => clearInterval(t)
  }, [view, date])
  useEffect(() => {
    if (embedded) { setView('day'); setDate(embedded.date); load('day', embedded.date); return }
    const _sp = new URLSearchParams(window.location.search); const _d = _sp.get('date') || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()); const _t = _sp.get('tab'); if (_t === 'weekly' || _t === 'planner') setTab('planner'); else if (_t === 'gelog' || _t === 'ge') setTab('gelog'); setView('day'); setDate(_d)
    const copy = readBoardCopy('day', _d)
    if (copy) { setData(copy.data); setCopyAt(copy.at) }
    load('day', _d)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedded?.date])
  useEffect(() => { if (embedded && embedded.market) setMarket(embedded.market) }, [embedded?.market])
  useEffect(() => { if (lockMarket) setMarket(lockMarket) }, [lockMarket])

  async function sync() {
    setSyncing(true); setError(null)
    try {
      const r = await fetch('/api/schedule/sync', { method: 'POST' })
      const raw = await r.text(); let j: any = null; try { j = raw ? JSON.parse(raw) : null } catch { j = null }
      if (!r.ok || !j) throw new Error((j && j.error) || 'Sync failed.')
      await load(view, date)
      setRefreshTick(t => t + 1)
      // A leg that did not refresh is said out loud (after the load, which clears the error line).
      const probs: string[] = []
      if (j.guesty && j.guesty.ok === false) probs.push('Guesty reservations did not refresh' + (j.guesty.error ? ' (' + j.guesty.error + ')' : ''))
      if (j.breezeway && j.breezeway.ok === false) probs.push('Breezeway tasks did not fully refresh' + (j.breezeway.error ? ' (' + j.breezeway.error + ')' : ''))
      if (probs.length) setError(probs.join(' · ') + ' — showing the last copy we have. Try Sync again in a minute.')
    } catch (e: any) { setError(e.message || String(e)) } finally { setSyncing(false) }
  }

  const people = data?.housekeepers || []
  const cleanByKey = useMemo(() => { const m: Record<string, Clean> = {}; (data?.days || []).forEach(d => MARKETS.forEach(mk => (d.markets[mk] || []).forEach(c => { m[keyOf(c)] = c }))); return m }, [data])

  function baseEffective(c: Clean): { ids: number[]; label: string; source: 'override' | 'existing' | 'none' } {
    const k = keyOf(c)
    if (overrides[k]) return { ids: [overrides[k].id], label: overrides[k].name, source: 'override' }
    if (cleared[k]) return { ids: [], label: '', source: 'none' }
    if (c.assignedIds && c.assignedIds.length) return { ids: c.assignedIds, label: (c.assignedNames || []).join(', '), source: 'existing' }
    return { ids: [], label: '', source: 'none' }
  }
  // The main cleaner (override, else the first on the clean) and the helpers after them.
  function mainOf(c: Clean): Person | null {
    const k = keyOf(c)
    if (overrides[k]) return overrides[k]
    if (cleared[k] || !(c.assignedIds && c.assignedIds.length)) return null
    return { id: c.assignedIds[0], name: (c.assignedNames || [])[0] || '', region: null }
  }
  function helpersOf(c: Clean): Person[] {
    const k = keyOf(c)
    if (helpers[k]) return helpers[k]
    if (overrides[k] || cleared[k] || !(c.assignedIds && c.assignedIds.length > 1)) return []
    return c.assignedIds.slice(1, 3).map((id, i) => ({ id, name: (c.assignedNames || [])[i + 1] || '', region: null }))
  }
  function effective(c: Clean): { ids: number[]; label: string; source: 'override' | 'existing' | 'none' } {
    const k = keyOf(c)
    const base = baseEffective(c)
    if (!helpers[k]) return base
    const main = mainOf(c)
    if (!main) return base
    const crew = [main, ...helpers[k].filter(h => h.id !== main.id)].slice(0, 3)
    return { ids: crew.map(p => p.id), label: crew.map(p => p.name).filter(Boolean).join(', '), source: 'override' }
  }
  // A pick is only "Staged" if the server took it. This used to be fire-and-forget: a refused save
  // (never-assign list, no edit access, a dropped connection) left the name on screen until the
  // next refresh quietly removed it. Now the row goes back and the reason is shown.
  async function stageSave(listingId: string, date: string, p: Person | null, unit?: string, crewHelpers?: Person[]) {
    const k = `${listingId}__${date}`
    busyRef.current.stage++
    try {
      const body: any = { listingId, date, cleanerId: p ? p.id : null, cleanerName: p ? p.name : null }
      if (crewHelpers && data?.multiAssign) body.helpers = crewHelpers.map(h => ({ id: h.id, name: h.name }))
      const r = await fetch('/api/schedule/stage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!r.ok) { const j = await r.json().catch(() => null); throw new Error((j && j.error) || ('error ' + r.status)) }
    } catch (e: any) {
      if (p) setOverrides(prev => { if (!prev[k] || prev[k].id !== p.id) return prev; const n = { ...prev }; delete n[k]; return n })
      else setCleared(prev => { if (!prev[k]) return prev; const n = { ...prev }; delete n[k]; return n })
      setError('Could not save ' + (p ? p.name + ' on ' : 'the change on ') + (unit || 'that clean') + ' — ' + (e?.message || String(e)) + '. It is not staged; pick again.')
    } finally { busyRef.current.stage = Math.max(0, busyRef.current.stage - 1) }
  }
  function setPerson(c: Clean, p: Person | null) {
    const k = keyOf(c)
    setOverrides(prev => { const n = { ...prev }; if (p) n[k] = p; else delete n[k]; return n })
    setCleared(prev => { const n = { ...prev }; if (p) delete n[k]; else n[k] = true; return n })
    if (p) setSelected(prev => ({ ...prev, [k]: true }))
    setPushErrors(prev => { if (!prev[k]) return prev; const n = { ...prev }; delete n[k]; return n })
    // Acting on a clean is seeing its booking.
    if (c.newBooking) markSeen([c.newBooking.id])
    // Changing the main cleaner keeps the helpers already on the clean (none, when the clean is cleared).
    const hs = p ? helpersOf(c).filter(h => h.id !== p.id) : []
    if (data?.multiAssign && (helpers[k] || hs.length)) setHelpers(prev => ({ ...prev, [k]: hs }))
    stageSave(c.listingId, c.date, p, c.unit, data?.multiAssign ? hs : undefined)
  }
  // Add or take off a helper on one clean. Needs a main cleaner first; at most two helpers (three people).
  function setCrew(c: Clean, next: Person[]) {
    const k = keyOf(c)
    const main = mainOf(c)
    if (!main) return
    const hs = next.filter((h, i, a) => h.id !== main.id && a.findIndex(x => x.id === h.id) === i).slice(0, 2)
    setHelpers(prev => ({ ...prev, [k]: hs }))
    setSelected(prev => ({ ...prev, [k]: true }))
    setPushErrors(prev => { if (!prev[k]) return prev; const n = { ...prev }; delete n[k]; return n })
    stageSave(c.listingId, c.date, main, c.unit, hs)
  }
  function dropOnPerson(mem: string) {
    const k = dragKey; setDragKey(null)
    const c = k ? (data?.days || []).flatMap(d => Object.values(d.markets || {}).flat()).find(x => keyOf(x) === k) : null
    if (!c || c.movedTo || c.vendor || !data?.breezeway) return
    const p = rosterMatch(people, mem)
    if (!p) { setError(tidyName(mem) + " isn't on Breezeway's cleaner list, so the clean can't go to them from here."); return }
    const before = mainOf(c)
    if (before && before.id === p.id) return
    setPerson(c, p)
    const id = Date.now()
    setDropNote({ id, text: shortTeamName(tidyName(p.name)) + ' on ' + c.unit + ' (staged, Push to send)', undo: () => { setPerson(c, before); setDropNote(null) } })
    setTimeout(() => setDropNote(n => (n && n.id === id ? null : n)), 8000)
  }
  function toggleSelect(c: Clean, on?: boolean) { const k = keyOf(c); setSelected(prev => { const n = { ...prev }; const v = on === undefined ? !n[k] : on; if (v) n[k] = true; else delete n[k]; return n }) }
  // Vendor rows never join a bulk selection: there is nobody of ours to assign and no Breezeway
  // task behind them, so including them only ever meant a push that silently did nothing.
  function setSelectMany(cleans: Clean[], on: boolean) { setSelected(prev => { const n = { ...prev }; for (const c of cleans) { if (c.vendor || c.movedTo) continue; const k = keyOf(c); if (on) n[k] = true; else delete n[k] } return n }) }
  function bulkAssign(p: Person | null) {
    // Only the cleans on the tab being looked at (lib/schedule-select: the 906-on-Miami push).
    const keys = selectedKeys
    setOverrides(prev => { const n = { ...prev }; for (const k of keys) { if (p) n[k] = p; else delete n[k] } return n })
    setCleared(prev => { const n = { ...prev }; for (const k of keys) { if (p) delete n[k]; else n[k] = true } return n })
    for (const bk of keys) { const bx = bk.lastIndexOf('__'); stageSave(bk.slice(0, bx), bk.slice(bx + 2), p, cleanByKey[bk] ? cleanByKey[bk].unit : undefined) }
  }

  const visibleMarkets = (market === 'all' || market === 'vendor') ? [...MARKETS] : [market]
  const dayCleans = useMemo(() => { const all: Clean[] = []; const _seen = new Set<string>(); visibleMarkets.forEach(m => (data?.days?.[0]?.markets[m] || []).forEach(c => { const _k = keyOf(c); if (_seen.has(_k)) return; _seen.add(_k); all.push(c) })); return market === 'vendor' ? all.filter((c) => c.vendor) : (market === 'all' ? all : all.filter((c) => !c.vendor)) }, [data, market])

  // MOVED-OFF CLEANS ARE NOT TODAY'S WORK. A checkout whose Breezeway task now sits on another day
  // stays on this day as a pointer ("Moved → Nov 10") but carries no hours, no assignee and cannot be
  // selected or pushed from here — the work is on the day it moved to. (The server's own day count
  // already left them out; the KPI hours and the cleaner hours did not.)
  const activeCleans = useMemo(() => dayCleans.filter(c => !c.movedTo), [dayCleans])
  // THE PUSH BAR ACTS ON THIS TAB ONLY (Jon, 2026-12-17: the Miami push carried a 906 clean picked on
  // another tab). Picks on other tabs stay ticked and are counted, never pushed from here.
  const visibleKeys = useMemo(() => new Set(dayCleans.map(c => keyOf(c))), [dayCleans])
  const { shown: selectedKeys, hidden: hiddenSelected } = splitSelection(selected, k => !!cleanByKey[k], visibleKeys)
  const boardDate = (data && data.weekStart) || date
  const [expSrc, setExpSrc] = useState<ExpSrc | null>(null)
  useEffect(() => {
    if (view !== 'day' || !/^\d{4}-\d{2}-\d{2}$/.test(boardDate)) return
    let dead = false
    fetch('/api/expected-hours?market=All&date=' + boardDate, { cache: 'no-store' }).then(r => r.json()).then(j => { if (!dead && j?.ok) setExpSrc({ date: j.date, allow: Number.isFinite(Number(j.allow)) && j.allow != null ? Number(j.allow) : 0.2, unitMin: j.unitMin || {}, unitMinEst: j.unitMinEst || {}, skip: Array.isArray(j.skip) ? j.skip.map(String) : [], cleansFirst: j.cleansFirst === true }) }).catch(() => { /* the label just stays off */ })
    return () => { dead = true }
  // Re-read when picks change, so a newly picked supervisor is still left out (the server says who, by name).
  }, [view, boardDate, Object.keys(overrides).length, Object.keys(helpers).length])
  // CLEANS FIRST: on when the setting expected_hours.cleansFirst is on, or for a preview with ?cleansFirst=1 in the URL.
  const cfPreview = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('cleansFirst') === '1'
  const cleansOn = cfPreview || !!(expSrc && expSrc.cleansFirst)
  const [staffLines, setStaffLines] = useState<{ date: string; markets: Record<string, StaffLine> } | null>(null)
  const sortTouched = useRef(false)
  useEffect(() => { if (cleansOn && !sortTouched.current) setSortBy('turns') }, [cleansOn])
  // Jon 12-30 21:22Z ("same day turns, all of those features should be there"): the staffing line and the "Same-day
  // turns first" sort are always offered on the day view. The setting only decides whether that sort is the default.
  useEffect(() => {
    if (view !== 'day' || !/^\d{4}-\d{2}-\d{2}$/.test(boardDate)) return
    let dead = false
    fetch('/api/expected-hours/staffing?date=' + boardDate, { cache: 'no-store' }).then(r => r.json()).then(j => { if (!dead && j?.ok && j.markets) setStaffLines({ date: j.date, markets: j.markets }) }).catch(() => { /* the line just stays off */ })
    return () => { dead = true }
  }, [view, boardDate])
  // Non-admins receive the rates already in hours (payPerHour = 1 there), so dollars only for admins.
  const PAY = (cleanRates && rateDollars && cleanRates.payPerHour) || 20
  const SHIFT_H = (fc && fc.shiftHours) || 8
  const stripDays = fc && fc.week ? fc.week : []
  const stripMarkets: string[] = market === 'all' || market === 'vendor' ? MARKETS.slice() : [market]
  const projFor = (d: FcDay, mk: string) => { const b = (d.actual && d.actual[mk]) || 0; if (d.isPast || d.isToday) return b; const avg = (fc && fc.avgByMarketDow && fc.avgByMarketDow[mk] && fc.avgByMarketDow[mk][d.dow]) || 0; return Math.max(b, Math.round(avg)) }
  const vendorOn = (d: FcDay) => { let n = 0; for (const mk of MARKETS) n += (d.vendor && d.vendor[mk]) || 0; return n }

  // WHO IS ON, one rule for the whole page: a status set by hand wins, otherwise Homebase. Cleaners
  // only (see NOT_CLEANER_DEPT), each person once — on the first market that lists them — and every
  // market is read, so filtering the board to Broward never makes a Miami cleaner "not scheduled".
  const crewCache = useMemo(() => new Map<string, CrewPerson[]>(), [teamDocs, rosters, NON_CLEANERS])
  const skipCache = useMemo(() => new Map<string, CrewSkip[]>(), [teamDocs, rosters, NON_CLEANERS])
  const crewFor = (d: string): CrewPerson[] => {
    const hit = crewCache.get(d); if (hit) return hit
    const out: CrewPerson[] = []
    // WHO IS LEFT OUT, BY NAME — the rail lists them so "8 working" can be checked against the rota.
    const skipped: CrewSkip[] = []
    const skipSeen: Record<string, boolean> = {}
    const skip = (name: string, mk: string, why: string) => { const id = name.trim().toLowerCase(); if (skipSeen[id]) return; skipSeen[id] = true; skipped.push({ name, market: mk, why }) }
    const taken: Record<string, boolean> = {}
    for (const mk of MARKETS) {
      const doc = teamDocs[mk] || { members: [], cells: {} }
      const ros = rosters[mk]
      const list: { name: string; dept: string; manual: boolean; cell: RosterCell | null }[] = ros
        ? ros.people.map(p => ({ name: p.name, dept: String(p.dept || ''), manual: !!p.manual, cell: p.days[d] || null }))
        : doc.members.map(m => ({ name: m, dept: '', manual: true, cell: null }))
      for (const p of list) {
        const set = String(doc.cells[p.name + '__' + d] || '')
        const eff = set || (p.cell && p.cell.source === 'homebase' ? String(p.cell.status || '') : '')
        const status: 'Working' | 'On Call' | null = /on.?call/i.test(eff) ? 'On Call' : /work/i.test(eff) ? 'Working' : null
        if (NON_CLEANERS[p.name]) { if (status) skip(p.name, mk, String(NON_CLEANERS[p.name] || 'not a cleaner') + ' (Ops presets)'); continue }
        if (!status) continue
        if (!set && !p.manual && NOT_CLEANER_DEPT.test(p.dept)) { skip(p.name, mk, p.dept === 'ccs' ? 'CCS' : p.dept); continue }
        const id = p.name.trim().toLowerCase()
        if (taken[id]) continue
        taken[id] = true
        out.push({ name: p.name, market: mk, status, shift: p.cell ? p.cell.shift : null })
      }
    }
    // Somebody counted on one market's list is not "left out" because another list also names them.
    crewCache.set(d, out)
    skipCache.set(d, skipped.filter(x => !taken[x.name.trim().toLowerCase()]))
    return out
  }
  // OFF TODAY, AND ONLY THAT (Jon, 2026-11-20: "some data is noisy and unclean"). "not scheduled today" sat in
  // amber under nearly every clean. It tested the assignee against the CLEANER COUNT above, which leaves
  // supervisors, maintenance and CCS out on purpose — so a supervisor on shift and holding fourteen of the day's
  // cleans read as not scheduled on all fourteen, and so did agency accounts Homebase never lists. The flag now
  // asks the rota itself, every department: on it today, or clocked in today = nothing to say; on this week's rota
  // and off today (no Homebase shift and no clock-in, or set OFF by hand) = "off today"; unknown to the rota =
  // nothing, because we do not know.
  const [punched, setPunched] = useState<{ date: string; list: { name: string }[] }>({ date: '', list: [] })
  const rotaCache = useMemo(() => new Map<string, { on: { name: string }[]; off: { name: string }[] }>(), [teamDocs, rosters])
  const rotaFor = (d: string) => {
    const hit = rotaCache.get(d); if (hit) return hit
    const on: { name: string }[] = [], off: { name: string }[] = []
    const onSeen: Record<string, boolean> = {}, offSeen: Record<string, boolean> = {}
    const put = (isOn: boolean, name: string) => { const id = name.trim().toLowerCase(); const seenIn = isOn ? onSeen : offSeen; if (!id || seenIn[id]) return; seenIn[id] = true; (isOn ? on : off).push({ name }) }
    for (const mk of MARKETS) {
      const doc = teamDocs[mk] || { members: [], cells: {} }
      const ros = rosters[mk]
      const list: { name: string; cell: RosterCell | null }[] = ros ? ros.people.map(p => ({ name: p.name, cell: p.days[d] || null })) : doc.members.map(m => ({ name: m, cell: null }))
      for (const p of list) {
        // Same reading as crewFor: a status set by hand wins, otherwise Homebase. A cell Homebase could not answer says nothing.
        const eff = String(doc.cells[p.name + '__' + d] || '') || (p.cell && p.cell.source === 'homebase' ? String(p.cell.status || '') : '')
        if (/on.?call|work/i.test(eff)) put(true, p.name); else if (/off/i.test(eff)) put(false, p.name)
      }
      // In Homebase this week but filed on no market tab: on shift on the days listed, off on the others.
      for (const u of ((ros && ros.unplaced) || [])) put(u.dates.indexOf(d) >= 0, u.name)
    }
    const out = { on, off }
    rotaCache.set(d, out)
    return out
  }

  // The board's own cleans for the day it is showing, priced at the P&L's expected labor cost.
  const boardByMarket = useMemo(() => {
    if (!cleanRates || view !== 'day') return null
    const by: Record<string, { cleans: number; hours: number; cost: number }> = {}
    for (const c of activeCleans) {
      if (c.vendor) continue
      const mk = (MARKETS as string[]).includes(String(c.market)) ? String(c.market) : 'Miami'
      const r = (by[mk] = by[mk] || { cleans: 0, hours: 0, cost: 0 })
      r.cleans++
      const p = priceClean(cleanRates, { name: c.unit, bedrooms: c.bedrooms, market: c.market })
      if (p.hours > 0) { r.hours += p.hours; r.cost += p.rate }
    }
    return by
  }, [activeCleans, cleanRates, view])

  // THE STAFFING MODEL (see the note above the Staffing type). For the day on the board the cleans
  // are the board's own rows; for the other days of the strip they are the forecast's. A future
  // day also carries the cleans history says are still to be booked ("projected"), kept on their
  // own line so the booked number stays the booked number.
  const staffingFor = (dateStr: string, d: FcDay | null): Staffing => {
    const useBoard = !!boardByMarket && !!data && dateStr === boardDate
    const crew = crewFor(dateStr)
    const lines: MarketLine[] = stripMarkets.map(mk => {
      const fcBooked = d ? ((d.actual && d.actual[mk]) || 0) : 0
      const fcH = d && d.hours ? (d.hours[mk] || 0) : 0
      const avgH = (fc && fc.avgHoursPerClean && fc.avgHoursPerClean[mk]) || (fcBooked > 0 && fcH > 0 ? fcH / fcBooked : 2.5)
      const b = useBoard && boardByMarket ? (boardByMarket[mk] || { cleans: 0, hours: 0, cost: 0 }) : null
      const cleans = b ? b.cleans : fcBooked
      const kpiH = r60(b ? b.hours : (d && d.hours ? fcH : fcBooked * avgH))
      const cost = b ? b.cost : kpiH * PAY
      const projCleans = d ? Math.max(0, projFor(d, mk) - Math.max(cleans, fcBooked)) : 0
      const working = crew.filter(p => p.market === mk && p.status === 'Working').length
      const onCall = crew.filter(p => p.market === mk && p.status === 'On Call').length
      return { market: mk, cleans, kpiH, cost, projCleans, projH: r60(projCleans * avgH), working, onCall, schedH: working * SHIFT_H }
    })
    const t = lines.reduce((a, l) => ({ cleans: a.cleans + l.cleans, kpiH: a.kpiH + l.kpiH, cost: a.cost + l.cost, projCleans: a.projCleans + l.projCleans, projH: a.projH + l.projH, working: a.working + l.working, onCall: a.onCall + l.onCall, schedH: a.schedH + l.schedH }), { cleans: 0, kpiH: 0, cost: 0, projCleans: 0, projH: 0, working: 0, onCall: 0, schedH: 0 })
    const hours = t.kpiH + t.projH
    // ONE round-up, on the pooled hours. Rounding each market up and adding them asked for up to
    // two people more than the same hours need.
    const bufferH = r60(hours * (Number(GROWTH) || 0) / 100)
    const targetH = hours + bufferH
    // A quarter-hour of slack: 32h 05m of work is four shifts, not five.
    const need = targetH > 0 ? Math.max(1, Math.ceil((targetH - 0.25) / SHIFT_H)) : 0
    return { lines, ...t, hours, bufferH, targetH, need }
  }
  const boardFcDay = stripDays.find(x => x.date === boardDate) || null
  const boardStaff = staffingFor(boardDate, boardFcDay)
  const boardCrew = crewFor(boardDate)
  const boardSkipped = skipCache.get(boardDate) || []
  const boardIsPast = !!data && !!boardDate && boardDate < data.today
  // Tell the page header which day is open, so its capacity pill describes this day and not
  // always today (app/schedule/ScheduleHead.tsx listens). Not when embedded in another page.
  const todayForHead = (data && data.today) || ''
  // How many cleaners short the open day is, once the roster is known (an empty roster is "not loaded", not "13 short").
  const headShort = view === 'day' && !boardIsPast && boardCrew.length > 0 && boardStaff.need > 0 ? Math.max(0, boardStaff.need - boardStaff.working) : 0
  useEffect(() => {
    if (embedded || !boardDate || !todayForHead || typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent('lh:schedule-day', { detail: { date: view === 'day' ? boardDate : todayForHead, today: todayForHead, short: headShort, syncedAt: data?.syncedAt || '' } }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardDate, todayForHead, view, headShort, data?.syncedAt])
  // The capacity plan (was under the page header) opens from the crew pill in the Team panel.
  const [capOpen, setCapOpen] = useState(false)
  // WHERE CLEANS COULD GO when the day is short: the first later day of this week whose schedule
  // has room for the whole shortfall, else the one with the most room. Same staffingFor() numbers
  // as the strip; null when the day is not short or no later day has spare hours.
  const moveTo: { label: string; spare: number } | null = (() => {
    if (boardIsPast || !(boardStaff.need > boardStaff.working)) return null
    const shortH = boardStaff.targetH - boardStaff.schedH
    let best: { label: string; spare: number } | null = null
    for (const d of stripDays) {
      if (d.date <= boardDate || d.isPast) continue
      const st = staffingFor(d.date, d)
      const spare = st.schedH - st.targetH
      if (spare <= 0) continue
      if (spare >= shortH) return { label: d.day, spare }
      if (!best || spare > best.spare) best = { label: d.day, spare }
    }
    return best
  })()
  // Stable identity for the pickers ("Scheduled today" at the top of the list).
  const scheduledSet = useMemo(() => new Set(crewFor(boardDate).map(p => p.name)), [crewCache, boardDate])
  const offHit: Record<string, boolean> = {}
  // …and somebody with a Homebase clock-in on the day is plainly working it, shift or no shift (the team rail
  // reads the day's punches and hands the names up).
  const punchedHere = punched.date === boardDate ? punched.list : []
  const isOffToday = (name: string): boolean => { const k = name.trim().toLowerCase(); if (!(k in offHit)) { const r = rotaFor(boardDate); offHit[k] = !rosterMatch(r.on, name) && !rosterMatch(punchedHere, name) && !!rosterMatch(r.off, name) } return offHit[k] }

  // EXPECTED HOURS BY CLEANER (Jon, 2026-11-02: "show a chart with cleaner name and expected hours").
  // Every clean that is actually on the day, at its estimated time (expected labor cost ÷ pay per
  // hour), summed onto whoever is on it — staged or already in Breezeway. Two people on one clean
  // split it. Vendor cleans and moved-off cleans skip. Shown on each person's line in the rail.
  const cleanerLoad: CleanerLoad = useMemo(() => {
    const by: Record<string, { name: string; hours: number; cleans: number; exp: number }> = {}
    let unH = 0, unN = 0, unExp = 0
    const ex = expSrc && expSrc.date === boardDate && view === 'day' ? expSrc : null
    const skip = (n: string) => !!ex && ex.skip.some(x => x === n || nameMatches(n, x) && n.trim().split(/\s+/).length > 1 && x.trim().split(/\s+/).length > 1)
    for (const c of activeCleans) {
      if (c.vendor) continue
      const k = keyOf(c)
      const names = helpers[k] ? effective(c).label.split(', ').filter(Boolean) : overrides[k] ? [overrides[k].name] : cleared[k] ? [] : (c.assignedNames || []).filter(Boolean)
      // Expected hours: Eric's DRR minutes, else (Jon 1-2) the same-size units of the building as an estimate, split over
      // the field cleaners; supervisors never credited. The estimate never reaches Breezeway (task-line reads Eric only).
      const dm = ex ? (ex.unitMin[c.listingId] ?? ex.unitMinEst?.[c.listingId]) : undefined
      if (ex && dm != null) {
        const field = names.filter(n => !skip(n))
        if (!field.length) unExp += dm
        for (const n of field) { const r = (by[n] = by[n] || { name: n, hours: 0, cleans: 0, exp: 0 }); r.exp += dm / field.length }
      }
      if (!cleanRates) continue
      const pr = priceClean(cleanRates, { name: c.unit, bedrooms: c.bedrooms, market: c.market })
      if (!(pr.hours > 0)) continue
      const h = pr.hours
      if (!names.length) { unH += h; unN++; continue }
      for (const n of names) { const r = (by[n] = by[n] || { name: n, hours: 0, cleans: 0, exp: 0 }); r.hours += h / names.length; r.cleans++ }
    }
    const xm = (m: number) => (ex ? round15(withAllow(m, ex.allow)) : null)
    return { people: Object.values(by).map(({ exp, ...r }) => ({ ...r, hours: r60(r.hours), expMin: xm(exp) })).sort((a, b) => b.hours - a.hours), unassigned: { hours: r60(unH), cleans: unN, expMin: xm(unExp) }, expDate: ex ? ex.date : undefined }
  }, [activeCleans, cleanRates, overrides, cleared, helpers, expSrc, boardDate, view])

  // UNASSIGNED CLEANS (Jon, 2026-11-16: "get rid of the new booking flag and just [an] indicator if unassigned").
  // A real clean on our side with nobody on it yet: not a vendor-covered building, not one that moved to another day,
  // not already done. This is what leads the day now, in place of the old new-booking flag.
  const isUnassigned = (c: Clean) => !c.vendor && !c.movedTo && c.taskStatus !== 'completed' && effective(c).ids.length === 0
  const unassignedCount = dayCleans.filter(isUnassigned).length
  const onlyUnassignedOn = onlyUnassigned && unassignedCount > 0
  const todayIso = (data && data.today) || ''
  void todayIso
  const rows = useMemo(() => {
    // The embedded board shows only what the gate is about. 'needs-person' = nobody on it, Guesty-only,
    // staged-not-pushed, or a guest still in the unit; 'nobody' and 'active' split that in two.
    const only = embedded ? embedded.only : 'all'
    const keep = (c: Clean): boolean => {
      if (only === 'all') return true
      if (c.vendor) return false
      const e = effective(c)
      const nobody = e.ids.length === 0 || c.syncStatus === 'guesty-only' || !!c.guestyOnly
      const staged = !!overrides[keyOf(c)] || (c as any).staged === true
      const flagged = !!c.walkInRisk || !!c.extended || !!c.movedTo
      if (c.taskStatus === 'completed') return false
      if (only === 'nobody') return nobody && !staged
      if (only === 'active') return staged && !nobody
      return nobody || staged || flagged
    }
    const a = dayCleans.filter(c => keep(c) && (!onlyUnassignedOn || isUnassigned(c)))
    // Unassigned cleans lead the day; cleans that moved off it trail.
    const lead = (list: Clean[]): Clean[] => { const rk = (c: Clean) => c.movedTo ? 2 : isUnassigned(c) ? 0 : 1; return list.map((c, i) => ({ c, i })).sort((x, y) => rk(x.c) - rk(y.c) || x.i - y.i).map(x => x.c) }
    const byUnit = (x: Clean, y: Clean) => x.unit.localeCompare(y.unit)
    const byBuilding = (x: Clean, y: Clean) => (x.vendor ? 1 : 0) - (y.vendor ? 1 : 0) || x.hub.localeCompare(y.hub) || byUnit(x, y)
    switch (sortBy) {
      // Same-day turns first, earliest next check-in, then the other departures (Hazel 12-30, lib/expected-hours-rules).
      case 'turns': return turnsFirst(a.sort(byBuilding), { turn: c => !!c.sameDayTurn, checkIn: c => (c as any).checkInTime ?? null, unassigned: isUnassigned, moved: c => !!c.movedTo })
      case 'unit': return lead(a.sort(byUnit))
      case 'checkout': return lead(a.sort((x, y) => String(x.checkOutTime || '11:00').localeCompare(String(y.checkOutTime || '11:00')) || byBuilding(x, y)))
      case 'nights': return lead(a.sort((x, y) => (x.nights ?? 0) - (y.nights ?? 0) || byBuilding(x, y)))
      case 'cleaner': return lead(a.sort((x, y) => { const lx = effective(x).label, ly = effective(y).label; if (!lx && ly) return 1; if (lx && !ly) return -1; return lx.localeCompare(ly) || byBuilding(x, y) }))
      case 'area': return lead(sortByArea(a))
      default: return lead(a.sort(byBuilding))
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayCleans, sortBy, overrides, cleared, embedded?.only, onlyUnassignedOn])

  function statusRing(c: Clean) {
    const st = String(c.taskStatus || '')
    const who = (c.assignedNames && c.assignedNames.length) ? c.assignedNames.join(', ') : ''
    let tip = 'Not started'
    let ring: any = null
    if (st === 'completed') {
      tip = 'Clean finished'
      ring = (<svg width={14} height={14} viewBox="0 0 14 14"><circle cx={7} cy={7} r={6} fill="#059669" /><path d="M4 7 l2 2 l4 -4" fill="none" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" /></svg>)
    } else if (st === 'in_progress') {
      tip = 'Clean in progress'
      ring = (<svg width={14} height={14} viewBox="0 0 14 14"><circle cx={7} cy={7} r={5} fill="none" stroke="#e2e8f0" strokeWidth={2.5} /><path d="M7 2 A5 5 0 0 1 7 12" fill="none" stroke="#10b981" strokeWidth={2.5} /></svg>)
    } else {
      let col = '#cbd5e1'
      const isToday = !!data && data.today === c.date
      if (isToday && !c.vendor) {
        const h = Number(ET_HOUR_FMT.format(new Date()))
        if (h >= 15) { col = '#ef4444'; tip = 'Not started - running late' }
        else if (h >= 14) { col = '#f59e0b'; tip = 'Not started - due soon' }
      }
      ring = (<svg width={14} height={14} viewBox="0 0 14 14"><circle cx={7} cy={7} r={5} fill="none" stroke={col} strokeWidth={2.5} /></svg>)
    }
    const full = who ? (tip + ' · ' + who) : tip
    return (
      <span role="img" aria-label={full} className="group/st relative inline-flex items-center align-middle mr-1.5">
        {ring}
        <span className="pointer-events-none absolute left-0 top-full mt-1 z-30 hidden group-hover/st:block whitespace-nowrap rounded-md bg-neutral-900 px-2 py-1 text-[11px] font-medium text-white shadow-lg">{full}</span>
      </span>
    )
  }

  // AFTER A PUSH LANDS the row is what Breezeway now says: the staged pick is dropped (it used to
  // keep reading "Staged" until the next refresh), and the row carries the pushed people.
  function applyPushed(ok: { key: string; taskId: string | null }[], sent: Record<string, { ids: number[]; names: string[] }>) {
    if (!ok.length) return
    const tid: Record<string, string | null> = {}
    for (const o of ok) tid[o.key] = o.taskId
    const has = (k: string) => Object.prototype.hasOwnProperty.call(tid, k)
    const drop = <T,>(prev: Record<string, T>): Record<string, T> => { const n: Record<string, T> = { ...prev }; for (const o of ok) delete n[o.key]; return n }
    setOverrides(prev => drop(prev)); setHelpers(prev => drop(prev)); setCleared(prev => drop(prev)); setSelected(prev => drop(prev)); setPushErrors(prev => drop(prev))
    setData(prev => {
      if (!prev) return prev
      const days = prev.days.map(d => {
        const markets: Record<string, Clean[]> = {}
        for (const mk of Object.keys(d.markets)) {
          markets[mk] = (d.markets[mk] || []).map(c => {
            const k = keyOf(c)
            if (!has(k)) return c
            const sv = sent[k]
            return { ...c, assignedIds: sv ? sv.ids : c.assignedIds, assignedNames: sv ? sv.names : c.assignedNames, staged: false, syncStatus: 'synced', breezewayTaskId: tid[k] || c.breezewayTaskId }
          })
        }
        return { ...d, markets }
      })
      return { ...prev, days }
    })
  }
  const pushBody = (c: Clean) => { const e = effective(c); return { listingId: c.listingId, date: c.date, assigneeIds: e.ids, description: descFor(c), taskId: c.breezewayTaskId || null, sameDayTurn: c.sameDayTurn } }
  const sentOf = (c: Clean) => { const e = effective(c); return { ids: e.ids, names: e.label ? e.label.split(', ').filter(Boolean) : [] } }

  async function push() {
    // Vendor and moved-off rows have nothing of ours to push on this day.
    const keys = selectedKeys.filter(k => { const c = cleanByKey[k]; return !!c && !c.vendor && !c.movedTo })
    if (!keys.length) return
    setPushing(true); busyRef.current.push = true; setPushMsg(null); setPushWarn(false); setError(null)
    const sent: Record<string, { ids: number[]; names: string[] }> = {}
    const items = keys.map(k => { const c = cleanByKey[k]; sent[k] = sentOf(c); return { key: k, body: pushBody(c) } })
    const errs: Record<string, string> = {}
    const okRes: { key: string; taskId: string | null }[] = []
    let notesMissed = 0
    try {
      // 25 AT A TIME. One request for a whole day could run past the route's 60 seconds, and the
      // board then said "Push failed" over a push that had half landed.
      for (let i = 0; i < items.length; i += 25) {
        const chunk = items.slice(i, i + 25)
        try {
          const r = await fetch('/api/schedule/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: chunk.map(x => x.body) }) })
          const raw = await r.text(); let j: any = null; try { j = raw ? JSON.parse(raw) : null } catch { j = null }
          if (!r.ok || !j) throw new Error((j && j.error) || (r.status === 504 ? 'Timed out — it may have gone through. Sync, then check.' : 'Push failed (' + r.status + ').'))
          const answered: Record<string, boolean> = {}
          for (const x of ((j.results || []) as any[])) {
            const k = `${x.listingId}__${x.date}`
            answered[k] = true
            if (x.ok) { okRes.push({ key: k, taskId: x.taskId ? String(x.taskId) : null }); if (x.descriptionSaved === false) notesMissed++ }
            else errs[k] = String(x.error || 'Breezeway did not take it.')
          }
          for (const x of chunk) if (!answered[x.key]) errs[x.key] = 'No answer for this clean.'
        } catch (e: any) { for (const x of chunk) errs[x.key] = e?.message || String(e) }
      }
      applyPushed(okRes, sent)
      setPushErrors(errs)
      const failed = Object.keys(errs).length
      const pushed = okRes.length
      if (pushed || failed) setPushMsg(`Pushed ${pushed} clean${pushed === 1 ? '' : 's'} to Breezeway (assignment + door code + notes)${failed ? ` · ${failed} did NOT go — the reason is on each row` : ''}${notesMissed ? ` · ${notesMissed} assigned but the notes did not save` : ''}.`)
      setPushWarn(failed > 0 || notesMissed > 0)
      if (failed && !pushed) setError(errs[Object.keys(errs)[0]])
      if (pushed) { setOfferSheet(true); setRefreshTick(t => t + 1); load(view, date, { silent: true }) }
    } finally { setPushing(false); busyRef.current.push = false }
  }

  // WEEK VIEW ASSIGN (Jon, 2026-12-17). Picking a cleaner on a week card assigns in Breezeway at once,
  // through the same route as the day view's Push, then offers Undo (which puts the old people back).
  const [weekBusy, setWeekBusy] = useState<Record<string, boolean>>({})
  const [weekToast, setWeekToast] = useState<{ msg: string; undo?: () => void; warn?: boolean } | null>(null)
  useEffect(() => { if (!weekToast) return; const t = setTimeout(() => setWeekToast(null), 8000); return () => clearTimeout(t) }, [weekToast])
  const weekShift = (d: string, mk: string): Set<string> => new Set(crewFor(d).filter(p => p.market === mk).map(p => p.name))
  const weekHours = (day: Day): Record<string, number> => hoursByPerson(MARKETS.flatMap(m => day.markets[m] || []), (c: Clean) => estHours(c))
  function setWeekPeople(c: Clean, ids: number[], names: string[], taskId?: string | null) {
    const k = keyOf(c)
    setData(prev => prev ? { ...prev, days: prev.days.map(d => d.date !== c.date ? d : { ...d, markets: Object.fromEntries(Object.entries(d.markets).map(([mk, list]) => [mk, (list || []).map(x => keyOf(x) === k ? { ...x, assignedIds: ids, assignedNames: names, breezewayTaskId: taskId || x.breezewayTaskId } : x)])) as any }) } : prev)
  }
  async function weekSend(c: Clean, ids: number[]): Promise<{ ok: boolean; taskId: string | null; error?: string }> {
    const r = await fetch('/api/schedule/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ listingId: c.listingId, date: c.date, assigneeIds: ids, description: descFor(c), taskId: c.breezewayTaskId || null, sameDayTurn: c.sameDayTurn }] }) })
    const j: any = await r.json().catch(() => null)
    const x = j && Array.isArray(j.results) ? j.results[0] : null
    if (!r.ok || !x || !x.ok) return { ok: false, taskId: null, error: (x && x.error) || (j && j.error) || 'Breezeway did not take it.' }
    return { ok: true, taskId: x.taskId ? String(x.taskId) : null }
  }
  async function weekAssign(c: Clean, p: Person) {
    const k = keyOf(c)
    if (weekBusy[k]) return
    const before = { ids: (c.assignedIds || []).slice(), names: (c.assignedNames || []).slice() }
    setWeekBusy(b => ({ ...b, [k]: true }))
    try {
      const res = await weekSend(c, [p.id])
      if (!res.ok) { setWeekToast({ msg: c.unit + ': not assigned. ' + res.error, warn: true }); return }
      setWeekPeople(c, [p.id], [p.name], res.taskId)
      const fresh = { ...c, breezewayTaskId: res.taskId || c.breezewayTaskId }
      setWeekToast({ msg: tidyName(p.name) + ' is on ' + c.unit + ' (' + fmtDate(c.date) + ').', undo: async () => {
        setWeekToast(null); setWeekBusy(b => ({ ...b, [k]: true }))
        try {
          const u = await weekSend(fresh, before.ids)
          if (u.ok) { setWeekPeople(fresh, before.ids, before.names); setWeekToast({ msg: 'Undone. ' + c.unit + ' is back to ' + (before.names.length ? before.names.map(tidyName).join(', ') : 'unassigned') + '.' }) }
          else setWeekToast({ msg: 'Undo did not go through: ' + u.error, warn: true })
        } finally { setWeekBusy(b => { const n = { ...b }; delete n[k]; return n }) }
      } })
    } catch (e: any) { setWeekToast({ msg: c.unit + ': not assigned. ' + (e?.message || String(e)), warn: true }) }
    finally { setWeekBusy(b => { const n = { ...b }; delete n[k]; return n }) }
  }

  // On a phone the week stacks one day under another: open on today, not three past days up (Mia).
  useEffect(() => {
    if (view === 'day' || !data || typeof window === 'undefined' || window.innerWidth >= 640) return
    const el = document.getElementById('sched-week-today'); if (el) el.scrollIntoView({ block: 'start' })
  }, [view, data?.weekStart])

  const sheetQuery = () => new URLSearchParams({ date: (view === 'day' ? date : (data?.weekStart || date)) || '', market: sheetMkt }).toString()

  async function downloadSheet() {
    if (sheetBusy) return
    setSheetBusy('download'); setError(null)
    try {
      const r = await fetch('/api/schedule/sheet?' + sheetQuery(), { cache: 'no-store' })
      if (!r.ok) throw new Error('Could not build the sheet.')
      const blob = await r.blob()
      // Straight to disk. An <img> preview would be another screen to dismiss before the thing
      // you actually wanted, which is the file.
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = 'housekeeping-' + ((view === 'day' ? date : data?.weekStart) || 'today') + (sheetMkt === 'all' ? '' : '-' + sheetMkt) + '.jpg'
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } catch (e: any) { setError(e.message || String(e)) } finally { setSheetBusy('') }
  }

  function openSlackPick() {
    const own = String(lockMarket || (market !== 'all' && market !== 'vendor' ? market : '')).toLowerCase()
    setSlackPick(own ? [own] : ['miami', 'broward', 'north'])
    setSlackAsk(true)
  }
  const toggleSlackPick = (m: string) => setSlackPick(p => p.includes(m) ? p.filter(x => x !== m) : [...p, m])

  async function postByMarket() {
    if (sheetBusy || !slackPick.length) return
    setSheetBusy('slack'); setError(null); setPushMsg(null); setPushWarn(false)
    try {
      const r = await fetch('/api/schedule/sheet?' + new URLSearchParams({ date: (view === 'day' ? date : (data?.weekStart || date)) || '', market: 'all' }).toString(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ byMarket: true, markets: slackPick }) })
      const j = await r.json().catch(() => null)
      const rows: any[] = (j && j.byMarket) || []
      if (!rows.length) throw new Error((j && j.error) ? 'Slack: ' + j.error : 'Could not post to Slack.')
      const name = (m: string) => m.charAt(0).toUpperCase() + m.slice(1)
      const parts = rows.map(o => !o.ok ? name(o.market) + ' not sent (' + (o.error || 'error') + ')' : !o.cleans ? name(o.market) + ': no cleans, nothing sent' : name(o.market) + ' sent, ' + o.cleans + ' cleans' + (o.unassigned ? ' (' + o.unassigned + ' unassigned)' : ''))
      setPushWarn(rows.some(o => !o.ok)); setPushMsg(parts.join(' · ') + '.')
      setOfferSheet(false); setSlackAsk(false)
    } catch (e: any) { setError(e.message || String(e)) } finally { setSheetBusy('') }
  }

  async function postSheetToSlack() {
    if (sheetBusy) return
    if (!window.confirm('Post the ' + (sheetMkt === 'all' ? 'whole day' : sheetMkt) + ' sheet to the housekeeping Slack channel? Everyone in that channel will see it.')) return
    setSheetBusy('slack'); setError(null); setPushMsg(null)
    try {
      const r = await fetch('/api/schedule/sheet?' + sheetQuery(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j || !j.ok) {
        // Slack's own error word is more useful than ours: missing_scope means the bot needs
        // files:write, channel_not_found usually means it was never invited to the room.
        throw new Error((j && j.error) ? 'Slack: ' + j.error : 'Could not post to Slack.')
      }
      const c = j.counts || {}
      setPushMsg('Day sheet posted to Slack — ' + (c.cleans ?? 0) + ' cleans'
        + (c.unassigned ? ', ' + c.unassigned + ' still unassigned' : '') + '.')
      setOfferSheet(false)
    } catch (e: any) { setError(e.message || String(e)) } finally { setSheetBusy('') }
  }

  function toggleBlockStage(c: Clean) {
    const k = keyOf(c)
    setBlockStaged(prev => { const n = { ...prev }; if (n[k]) delete n[k]; else n[k] = true; return n })
  }
  async function unblockClean(c: Clean) {
    const k = keyOf(c)
    setBlocking(prev => ({ ...prev, [k]: true }))
    try {
      const r = await fetch('/api/schedule/block', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId: c.listingId, date: c.blockedFrom, action: 'unblock' }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j) throw new Error((j && j.error) || 'Could not move the clean.')
      await load(view, date)
      setRefreshTick(t => t + 1)
      if (j.breezeway && j.breezeway.attempted && !j.breezeway.ok) setError(c.unit + ' is back on its day here, but the Breezeway task was not moved' + (j.breezeway.error ? ' (' + j.breezeway.error + ')' : j.breezeway.note ? ' (' + j.breezeway.note + ')' : '') + ' — move it in Breezeway.')
    } catch (e: any) { setError(e.message || String(e)) } finally { setBlocking(prev => ({ ...prev, [k]: false })) }
  }
async function pushOne(c: Clean) {
    if (!data?.breezeway || c.movedTo) return
    const k = keyOf(c)
    const sent = sentOf(c)
    setTaskAct(prev => ({ ...prev, [k]: true })); busyRef.current.push = true
    try {
      const r = await fetch('/api/schedule/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [pushBody(c)] }) })
      const raw = await r.text(); let j: any = null; try { j = raw ? JSON.parse(raw) : null } catch { j = null }
      if (!r.ok || !j) throw new Error((j && j.error) || 'Push failed.')
      const res = j.results && j.results[0]
      if (j.pushed) {
        applyPushed([{ key: k, taskId: res && res.taskId ? String(res.taskId) : null }], { [k]: sent })
        const noNotes = !!res && res.descriptionSaved === false
        setPushWarn(noNotes)
        setPushMsg('Pushed ' + c.unit + ' to Breezeway' + (noNotes ? ' — assigned, but the notes did not save.' : '.'))
        setRefreshTick(t => t + 1)
      }
      else throw new Error((res && res.error) || 'Could not resolve the clean yet.')
    } catch (e: any) { const msg = e?.message || String(e); setPushErrors(prev => ({ ...prev, [k]: msg })); setError(c.unit + ': ' + msg) } finally { busyRef.current.push = false; setTaskAct(prev => { const n = { ...prev }; delete n[k]; return n }) }
  }
    // EXPLICIT push of a Guesty clean that Breezeway is missing - never automatic (Jon's rule).
async function pushMissingClean(c: Clean) {
if (!window.confirm('Create the departure clean for ' + c.unit + ' (' + c.date + ') in Breezeway?')) return
const k = keyOf(c)
setTaskAct(prev => ({ ...prev, [k]: true }))
try {
const r = await fetch('/api/breezeway/create-clean', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ listingId: c.listingId, date: c.date, guest: c.guestOut || undefined, description: descFor(c) }] }) })
const j = await r.json().catch(() => null)
const res = j && j.results && j.results[0]
if (!r.ok || !j || !res || !res.ok) throw new Error((res && res.error) || (j && j.error) || 'Could not create the clean.')
await load(view, date)
} catch (e: any) { setError(e.message || String(e)) } finally { setTaskAct(prev => { const n = { ...prev }; delete n[k]; return n }) }
}
// Delete a clean that already exists in Breezeway (couldn't be done from the webapp before).
async function deleteClean(c: Clean) {
if (!c.breezewayTaskId) return
if (!window.confirm('Delete ' + c.unit + "'s clean from Breezeway? Housekeeping will no longer see it.")) return
const adminPassword = window.prompt('Admin password required to delete:')
if (!adminPassword) return
const k = keyOf(c)
setTaskAct(prev => ({ ...prev, [k]: true }))
try {
const r = await fetch('/api/breezeway/create-clean', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskIds: [c.breezewayTaskId], adminPassword }) })
const j = await r.json().catch(() => null)
if (!r.ok || !j || !j.deleted) throw new Error((j && j.results && j.results[0] && j.results[0].error) || (j && j.error) || 'Could not delete the clean.')
await load(view, date)
} catch (e: any) { setError(e.message || String(e)) } finally { setTaskAct(prev => { const n = { ...prev }; delete n[k]; return n }) }
}
// Manually ADD a clean/task for any unit on the shown day (explicit, shows on the calendar).
async function addClean() {
const u = (unitList || []).find(x => x.name === addUnit.trim())
if (!u) { setError('Pick a unit from the list.'); return }
const d = data?.weekStart || date
if (!window.confirm('Add a clean for ' + u.name + ' on ' + d + ' in Breezeway?')) return
// The input stays open until the clean exists: closing it first threw away what was typed on a failure.
try {
const r = await fetch('/api/breezeway/create-clean', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ listingId: u.id, date: d }] }) })
const j = await r.json().catch(() => null)
const res = j && j.results && j.results[0]
if (!r.ok || !res || !res.ok) throw new Error((res && res.error) || (j && j.error) || 'Could not add the clean.')
setAddUnit('')
setAdding(false)
await load(view, date)
setRefreshTick(t => t + 1)
} catch (e: any) { setError(e.message || String(e)) }
}
// Append a stamped note onto the Breezeway task (why it moved, special instructions, etc).
async function addNote(c: Clean) {
if (!c.breezewayTaskId) return
const note = window.prompt('Note for ' + c.unit + "'s clean (goes onto the Breezeway task so housekeeping sees it):")
if (!note || !note.trim()) return
const k = keyOf(c)
setTaskAct(prev => ({ ...prev, [k]: true }))
try {
const r = await fetch('/api/schedule/note', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: c.breezewayTaskId, note: note.trim() }) })
const j = await r.json().catch(() => null)
if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || 'Could not save the note.')
setPushMsg('Note added to ' + c.unit + "'s Breezeway task.")
} catch (e: any) { setError(e.message || String(e)) } finally { setTaskAct(prev => { const n = { ...prev }; delete n[k]; return n }) }
}
// EVERY ROW ACTION, IN PLAIN ENGLISH, BEHIND ONE MENU.
// The row used to carry Move / Push / Delete / Report / Admin / Note as six separate buttons plus
// comments, repeated down the page. Nothing has been taken away - the labels now say what the
// button does instead of naming the system it talks to, and the destructive one sits on its own at
// the bottom in red, still behind the admin password.
function rowActions(c: Clean): RowAction[] {
const k = keyOf(c)
const busy = !!taskAct[k]
const bz = !!(data && data.breezeway)
const out: RowAction[] = []
if (bz) {
out.push(c.blocked
? { key: 'move', label: 'Move it back to its original day', hint: 'Undo the move to tomorrow', onClick: () => unblockClean(c), disabled: !!blocking[k] }
: blockStaged[k]
? { key: 'move', label: 'Keep it on today after all', hint: 'Unstage the move to tomorrow', onClick: () => toggleBlockStage(c), disabled: !!blocking[k] }
: { key: 'move', label: 'Move this clean to tomorrow', hint: 'Not ready today - staged until you push', onClick: () => toggleBlockStage(c), disabled: !!blocking[k] })
}
if (bz && !c.guestyOnly && c.syncStatus === 'guesty-only') {
out.push({ key: 'create', label: 'Create this clean in Breezeway', hint: 'It exists in Guesty but housekeeping cannot see it yet', onClick: () => pushMissingClean(c), disabled: busy, busy })
}
if (bz && c.syncStatus === 'synced' && c.breezewayTaskId) {
out.push({ key: 'push', label: 'Push to Breezeway', hint: 'Sends the cleaner, the door code and the unit brief', onClick: () => pushOne(c), disabled: busy, busy })
}
if (bz && c.breezewayTaskId) {
out.push({ key: 'admin', label: 'Open in Breezeway', hint: 'Edit, assign or change the task itself', href: 'https://app.breezeway.io/task/' + c.breezewayTaskId })
}
if (bz && c.breezewayReportUrl) {
out.push({ key: 'report', label: 'View the field report', hint: 'Read-only - photos and checklist, safe to share', href: c.breezewayReportUrl })
}
if (bz && c.breezewayTaskId) {
out.push({ key: 'note', label: 'Add a note for housekeeping', hint: 'Written onto the Breezeway task, not the comment thread', onClick: () => addNote(c), disabled: busy })
}
if (bz && c.syncStatus === 'synced' && c.breezewayTaskId) {
out.push({ key: 'delete', label: 'Delete this clean', hint: 'Removes it from Breezeway - admin password required', onClick: () => deleteClean(c), danger: true, disabled: busy })
}
return out
}
// SUGGESTED AUDITS from guest reviews, fit to the shown day (checkout or vacant). Suggest-only.
async function loadSuggestions() {
const d = data?.weekStart || date
setSug([])
try {
const r = await fetch('/api/schedule/audit-suggestions?date=' + d)
const j = await r.json().catch(() => null)
if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || 'Could not load suggestions.')
setSug(j.suggestions || [])
} catch (e: any) { setError(e.message || String(e)); setSug(null) }
}
async function addAudit(s: any) {
const d = data?.weekStart || date
if (!window.confirm('Create a review-audit inspection for ' + s.unit + ' on ' + d + ' in Breezeway?')) return
setSugBusy(p => ({ ...p, [s.listingId]: true }))
try {
// THE REASON, NOT THE BRIEF (2026-09-14). This pasted the guest's review, a checklist and the
// scheduling rationale into the body — and /api/sentiment/create-qc now attaches lib/listingIntel,
// which already opens an inspection block with that same review in the guest's own words, in both
// languages. Two copies of one quote is the noise; the line below is what only THIS caller knows.
const desc = 'Review audit raised from the scheduler: ' + (s.guest || 'a guest') + ' left a ' + (s.rating ?? '?') + '-star review on ' + s.reviewedAt + '. '
  + (s.fit === 'checkout' ? 'Scheduled for this day because the guest checks out.' : 'Scheduled for this day because the unit is vacant.')
  + ' Walk the unit against the review; photos and notes required.'
const r = await fetch('/api/sentiment/create-qc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId: s.listingId, date: d, issueType: 'review-audit', department: 'inspection', priority: 'normal', title: 'Review audit - ' + s.unit, description: desc }) })
const j = await r.json().catch(() => null)
if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || 'Could not create the audit.')
setSugAdded(p => ({ ...p, [s.listingId]: j.reportUrl || null }))
} catch (e: any) { setError(e.message || String(e)) } finally { setSugBusy(p => { const n = { ...p }; delete n[s.listingId]; return n }) }
}
async function pushBlocks() {
    const keys = Object.keys(blockStaged).filter(k => blockStaged[k])
    if (!keys.length) return
    const staged = keys.map(k => cleanByKey[k]).filter(Boolean) as Clean[]
    const nb: Record<string, boolean> = {}; keys.forEach(k => nb[k] = true); setBlocking(nb)
    // EVERY MOVE IS TRIED AND ACCOUNTED FOR. The first failure used to stop the loop with the earlier
    // moves already applied, nothing reloaded and every row still marked "Moving".
    const done: string[] = []; const fails: string[] = []; const warns: string[] = []
    try {
      for (const c of staged) {
        try {
          const r = await fetch('/api/schedule/block', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId: c.listingId, date: c.date, action: 'block' }) })
          const j = await r.json().catch(() => null)
          if (!r.ok || !j) throw new Error((j && j.error) || 'could not be moved')
          done.push(keyOf(c))
          // The move is recorded here either way; Breezeway is a second write that can fail on its own.
          if (j.breezeway && j.breezeway.attempted && !j.breezeway.ok) warns.push(c.unit + (j.breezeway.error ? ' (' + j.breezeway.error + ')' : j.breezeway.note ? ' (' + j.breezeway.note + ')' : ''))
        } catch (e: any) { fails.push(c.unit + ': ' + (e?.message || String(e))) }
      }
      setBlockStaged(prev => { const n = { ...prev }; for (const k of done) delete n[k]; for (const k of keys) if (!cleanByKey[k]) delete n[k]; return n })
      if (done.length) { await load(view, date); setRefreshTick(t => t + 1) }
      const parts: string[] = []
      if (fails.length) parts.push('Not moved — ' + fails.join('; ') + '.')
      if (warns.length) parts.push('Moved on the board, but the Breezeway task did not move for: ' + warns.join(', ') + '. Move it in Breezeway or it will come back to its original day.')
      if (parts.length) setError(parts.join(' '))
    } finally { setBlocking({}) }
  }
  function exportCsv() {
    // BY AREA TOO (Jon, 2026-09-14: "can we export by market area"). Uses the same picker as the
    // day sheet, so the two exports on this page can never disagree about which area you asked for
    // — and the filename says which one it is, because a folder of files all called
    // turnover-schedule-2026-09-15.csv is a folder nobody can use.
    const scoped = sheetMkt === 'all' ? rows : rows.filter(c => String(c.market || '').toLowerCase() === sheetMkt)
    const head = ['Building', 'Vendor', 'Unit', 'Bedrooms', 'Market', 'Date', 'Guest out', 'Check-out', 'Nights', 'Same-day turn', 'Door code', 'Cleaner']
    const body = scoped.map(c => { const e = effective(c); return [c.hub, c.vendor || '', c.unit, c.bedrooms ?? '', c.market, c.date, c.guestOut || '', c.checkOutTime || '11:00', c.nights ?? '', c.sameDayTurn ? 'YES' : '', c.doorCode || '', e.label || ''] })
    const esc = (v: any) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const csv = [head, ...body].map(r => r.map(esc).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `turnover-schedule-${data?.weekStart || 'day'}${sheetMkt === 'all' ? '' : '-' + sheetMkt}.csv`
    a.click(); URL.revokeObjectURL(a.href)
  }

  const rangeLabel = data ? (view === 'day' ? new Date(data.weekStart + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : `${fmtDate(data.weekStart)} – ${fmtDate(data.weekEnd)}`) : ''
  const pickable = rows.filter(c => !c.vendor && !c.movedTo)
  const movingN = Object.keys(blockStaged).filter(k => blockStaged[k]).length
  const allSelected = pickable.length > 0 && pickable.every(c => selected[keyOf(c)])
  const guestyOnlyCount = rows.filter(r => r.syncStatus === 'guesty-only').length

  // Board/planner switcher. Takes its own display classes so the phone can carry it inside the
  // toolbar strip below while the desktop keeps it on its own line, exactly where it has always sat.
  const tabsBar = (show: string) => tabsSlot ? <>{tabsSlot}</> : (
    <div className={show + ' items-center gap-1 border border-line rounded-xl p-1 bg-white'}>
      <button onClick={() => setTab('board')} className={'lh-tab px-3 py-1.5 rounded-lg text-xs font-semibold ' + (tab === 'board' ? 'lh-tab-on bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100')}>Day board</button>
      <button onClick={() => setTab('gelog')} className={'lh-tab px-3 py-1.5 rounded-lg text-xs font-semibold ' + (tab === 'gelog' ? 'lh-tab-on bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100')}>GE Log</button>
      <button onClick={() => setTab('planner')} className={'lh-tab px-3 py-1.5 rounded-lg text-xs font-semibold ' + (tab === 'planner' ? 'lh-tab-on bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100')}>Weekly planner</button>
    </div>
  )
  // ── THE GE LOG ────────────────────────────────────────────────────────────────────────────
  // Same day, same cleans, same staging as the board — pivoted onto the team. Nothing is fetched
  // or stored for it: `allDayCleans` is every market plus vendor from the day already loaded, and
  // the picker writes through setPerson, so a change made here is staged on the board and goes out
  // on the SAME push. See components/GeLog.tsx for why the view exists at all.
  // ── THE GE LOG ────────────────────────────────────────────────────────────────────────────
  // The day read as the team rather than as a list of units: every Breezeway task of every
  // department, under the person holding it, plus the glitches nobody owns yet. It loads its own
  // day (lib/team-schedule + the glitch board) because the board's payload is departure cleans
  // only. See components/GeLog.tsx for the whole argument.
  if (tab === 'gelog') {
    const step = (n: number) => { const d = new Date((date || '') + 'T12:00:00'); d.setDate(d.getDate() + n); const v = d.toISOString().slice(0, 10); setDate(v); load('day', v) }
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          {tabsBar('inline-flex')}
          <div className="inline-flex items-center gap-1 border border-line rounded-xl bg-white p-1">
            <button aria-label="Previous day" onClick={() => step(-1)} className="px-1.5 py-1 rounded-lg hover:bg-neutral-100"><ChevronLeft size={14} /></button>
            <input type="date" value={date} onChange={e => { setDate(e.target.value); load('day', e.target.value) }} className="text-[12px] font-semibold text-ink bg-transparent outline-none px-1" />
            <button aria-label="Next day" onClick={() => step(1)} className="px-1.5 py-1 rounded-lg hover:bg-neutral-100"><ChevronRight size={14} /></button>
          </div>
          {data?.today && date !== data.today && <button onClick={() => { setDate(data.today); load('day', data.today) }} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white hover:bg-neutral-50">Today</button>}
          {/* Said once, here, rather than on every row: this tab writes straight through. */}
          <span className="text-[11px] text-muted">Assignments here go straight to Breezeway.</span>
        </div>
        {date ? <GeLog date={date} /> : null}
      </div>
    )
  }

  if (tab === 'planner') return (
    <div className="space-y-4">
      {tabsBar('inline-flex')}
      <HomebaseWeek />
      <ForecastBoard mode="weekly" />
    </div>
  )

  return (
    <div className={embedded ? 'space-y-2' : 'space-y-3'}>
      {/* PHONE (2026-11-09 audit): the three tabs rode in the same swipe strip as Day/Week with no
          gap, and both wore the tab style, so it read "Weekly plannerDay Week". The tabs have their
          own line at every width again; Day/Week is a bordered switch, not a fourth and fifth tab.
          FEWER ROWS (Jon, 2026-11-20): the first clean sat ~520px down, under two tab rows and a two-line
          "Next 7 days" banner. One tab strip now, and the week ahead is one line at the right end of it
          (its grid and its moves open underneath on a click). */}
      {!embedded && <div className="flex items-center gap-2 flex-wrap">{tabsBar('inline-flex')}<ScheduleNextWeek market={market} /></div>}
      {opsFor && <ListingOpsPanel listingId={opsFor.listingId} unitName={opsFor.unit} date={opsFor.date} onClose={() => setOpsFor(null)} />}
      {!embedded && <div className="flex items-center gap-2 flex-wrap">
        {/* THREE BANDS OF CHROME BECOME ONE (Jon, 2026-08-22). Day board/Weekly planner sat on its
            own line, Day/Week on the next, and the pager and label wrapped below that. Under 640px
            all four ride in a single swipeable strip; `sm:contents` dissolves the wrapper from sm:
            up so the desktop row is the same flex row it always was, tabs included above it. */}
        <div className="lh-actions items-center gap-2 w-full sm:w-auto sm:contents">
        <div className="inline-flex rounded-lg border border-line overflow-hidden">
          {(['day', 'week'] as const).map(v => (
            <button key={v} onClick={() => { setView(v); load(v, v === 'day' ? (date || data?.today || '') : date) }} aria-pressed={view === v} className={`text-[12px] font-semibold px-3 py-1.5 ${view === v ? 'bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>{v === 'day' ? 'Day' : 'Week'}</button>
          ))}
        </div>
        <div className="inline-flex items-center gap-1">
          <Tip label={view === 'day' ? 'Previous day' : 'Previous week'}><button onClick={() => data && load(view, data.prev)} aria-label={view === 'day' ? 'Previous day' : 'Previous week'} className="p-1.5 rounded-lg border border-line text-muted hover:text-ink"><ChevronLeft size={15} /></button></Tip>
          <button onClick={() => load(view, data?.today || '')} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white text-ink hover:bg-app">Today</button>
          <Tip label={view === 'day' ? 'Next day' : 'Next week'}><button onClick={() => data && load(view, data.next)} aria-label={view === 'day' ? 'Next day' : 'Next week'} className="p-1.5 rounded-lg border border-line text-muted hover:text-ink"><ChevronRight size={15} /></button></Tip>
<input type="date" value={data?.weekStart || date || ''} onChange={e => e.target.value && load(view, e.target.value)} className="text-[12px] font-semibold border border-line rounded-lg px-2.5 py-1.5 bg-white text-ink outline-none cursor-pointer" title="Jump to any date" />
        </div>
        <span className="text-sm font-semibold text-ink ml-1 inline-flex items-center gap-1.5">{loading ? <RefreshCw size={15} className="text-brand-600 animate-spin" /> : <CalendarRange size={15} className="text-brand-600" />} {rangeLabel || 'Loading…'}</span>
        </div>
        {/* Sync / Add clean / More keep their own wrapping row: the More menu is an absolutely
            positioned dropdown and a horizontal scroller would clip it. */}
        <div className="ml-auto inline-flex items-center gap-1.5 flex-wrap gap-y-1.5">
          {/* "as of" moved to the page header (Lighthouse revamp PR 3). Embedded boards have no header and no row here. */}
          {data && view === 'day' && data.breezeway && (adding ? (<span className="inline-flex items-center gap-1.5"><input list="sched-units" value={addUnit} onChange={e => setAddUnit(e.target.value)} placeholder={unitList ? 'Unit name...' : 'Loading units…'} className="text-[12px] border border-line rounded-lg px-2.5 py-1.5 outline-none w-44" /><datalist id="sched-units">{(unitList || []).map(u => <option key={u.id} value={u.name} />)}</datalist><button onClick={addClean} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg bg-brand-600 text-white hover:bg-brand-700">Add</button><button onClick={() => { setAdding(false); setAddUnit('') }} className="text-[12px] text-muted hover:text-ink">Cancel</button></span>) : (<button onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white text-ink hover:bg-app" title="Add a clean/task for any unit on this day">+ Add clean</button>))}
          {data && view === 'day' && (slackAsk
            ? (<span className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-2 py-1 text-[12px] text-ink">
                <span className="font-semibold">Send</span>
                {([['miami', 'Miami'], ['broward', 'Broward'], ['north', 'North']] as const).map(([k, label]) => (
                  <label key={k} className="inline-flex items-center gap-1 cursor-pointer" title={label + ' sheet goes to the ' + label + ' housekeeping channel'}>
                    <input type="checkbox" checked={slackPick.includes(k)} onChange={() => toggleSlackPick(k)} className="accent-current" /> {label}
                  </label>
                ))}
                <button onClick={postByMarket} disabled={!!sheetBusy || !slackPick.length} className="inline-flex items-center gap-1 rounded-md bg-ink text-white px-2.5 py-1 font-bold disabled:opacity-50">{sheetBusy === 'slack' ? <RefreshCw size={12} className="animate-spin" /> : <MessageSquare size={12} />} Confirm push</button>
                <button onClick={() => setSlackAsk(false)} className="font-semibold text-muted hover:text-ink">Cancel</button>
              </span>)
            : (<button onClick={openSlackPick} disabled={!!sheetBusy} className="inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-lg bg-ink text-white hover:opacity-90 disabled:opacity-50" title="Pick which markets' day sheets to send, each to its own housekeeping Slack channel"><MessageSquare size={12} /> Push to Slack</button>))}

{data && view === 'day' && (<div className="relative"><button onClick={() => setMoreOpen(o => !o)} className="inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white text-ink hover:bg-app" title="Sync, audit ideas, export and the day sheet">{syncing && <RefreshCw size={12} className="animate-spin" />}More ▾</button>{moreOpen && (<><div className="fixed inset-0 z-20" onClick={() => setMoreOpen(false)} /><div className="absolute right-0 mt-1 z-30 min-w-[180px] rounded-xl border border-line bg-white shadow-lg p-1 flex flex-col"><button onClick={() => { setMoreOpen(false); sync() }} disabled={syncing || loading} title="Re-pull from reservations + Breezeway" className="text-left text-[12px] font-medium px-2.5 py-2 rounded-lg hover:bg-app text-ink inline-flex items-center gap-1.5 disabled:opacity-50"><RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />{syncing ? 'Syncing…' : 'Sync now'}</button>{data.breezeway && <button onClick={() => { setMoreOpen(false); loadSuggestions() }} className="text-left text-[12px] font-medium px-2.5 py-2 rounded-lg hover:bg-violet-50 text-violet-700">Audit ideas</button>}<button onClick={() => { setMoreOpen(false); exportCsv() }} className="text-left text-[12px] font-medium px-2.5 py-2 rounded-lg hover:bg-app text-ink inline-flex items-center gap-1.5"><Download size={13} />Export CSV{sheetMkt === 'all' ? '' : ' · ' + sheetMkt}</button>
{/* THE DAY SHEET lives here now (2026-11-09): one picture of the day per cleaner, to download or
    post to the housekeeping channel. The area picker also scopes Export CSV above. */}
<div className="border-t border-line mt-1 pt-1.5 px-2.5 pb-1.5 space-y-1.5 min-w-[220px]">
<div className="flex items-center gap-2"><span className="text-[11px] font-bold text-ink">Day sheet</span><select value={sheetMkt} onChange={e => setSheetMkt(e.target.value)} aria-label="Area for the day sheet and the CSV" className="ml-auto rounded-lg border border-line bg-white px-2 py-1 text-[12px] font-semibold text-ink"><option value="all">All areas</option>{MARKETS.map(m => <option key={m} value={m.toLowerCase()}>{m}</option>)}</select></div>
<div className="flex gap-1.5">
<button onClick={() => { setMoreOpen(false); downloadSheet() }} disabled={!!sheetBusy} title="One picture: each cleaner, their units, the guest checkout, the size, and what is different about it" className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/30 disabled:opacity-50">{sheetBusy === 'download' ? <RefreshCw size={12} className="animate-spin" /> : <Download size={12} />} Download</button>
<button onClick={() => { setMoreOpen(false); postSheetToSlack() }} disabled={!!sheetBusy} title="Post the day sheet to the housekeeping Slack channel" className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-semibold hover:opacity-90 disabled:opacity-50">{sheetBusy === 'slack' ? <RefreshCw size={12} className="animate-spin" /> : <MessageSquare size={12} />} Post to Slack</button>
</div>
</div>
</div></>)}</div>)}
          {/* Sync lives in More now (one calm row). The week view has no More menu, so it keeps the button. */}
          {view !== 'day' && <button onClick={sync} disabled={syncing || loading} className="inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white text-ink hover:bg-app disabled:opacity-50" title="Re-pull from reservations + Breezeway"><RefreshCw size={13} className={syncing || loading ? 'animate-spin' : ''} /> Sync</button>}
        </div>
      </div>}

      {!embedded && view === 'day' && data && stripDays.length > 0 && (
/* PHONE: seven cards in three columns were three rows of tiles above the first clean. Under sm
   the strip is one swipeable row; from sm up it is the grid it was. Every number on a card comes
   from staffingFor() — the same call the rail makes for the day that is open. */
<div className="flex gap-1.5 overflow-x-auto snap-x pb-0.5 sm:grid sm:grid-cols-4 sm:overflow-visible sm:pb-0 lg:grid-cols-7">
{stripDays.map(d => { const sel = d.date === boardDate; const st = staffingFor(d.date, d); const past = !!d.isPast && !d.isToday; const hrs = Math.round(st.targetH * 10) / 10; const nb = (fc && fc.newBookings && fc.newBookings[d.date]) || []; const dot = nb.some(id => !seen[id]); return (
<button key={d.date} onClick={() => load('day', d.date)} title={market === 'vendor' ? undefined : st.cleans + ' booked' + (st.projCleans ? ' + ' + st.projCleans + ' likely still to book' : '') + '\n' + fmtH(st.kpiH + st.projH) + ' KPI hours + ' + GROWTH + '% buffer = ' + fmtH(st.targetH) + ' → ' + st.need + ' cleaner' + (st.need === 1 ? '' : 's') + ' at ' + SHIFT_H + 'h\n' + st.working + ' working' + (st.onCall ? ' · ' + st.onCall + ' on call (not counted)' : '') + (dot ? '\nNew booking not seen yet' : '')} className={'shrink-0 w-[104px] snap-start sm:w-auto rounded-xl px-2.5 py-1.5 text-left bg-white transition ' + (sel ? 'border-2 border-neutral-900' : 'border border-line hover:border-neutral-400') + (past && !sel ? ' opacity-50' : '')}>
<div className="flex items-baseline justify-between gap-1">
<span className={'text-[10px] uppercase tracking-wide ' + (d.isToday ? 'font-bold text-neutral-900' : 'font-semibold text-muted')}>{d.day} {Number(d.date.slice(8, 10))}{dot && <span role="img" aria-label="New booking not seen yet" className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-fuchsia-500 align-middle" />}</span>
{d.isToday && <span className="text-[9px] font-bold text-emerald-700">TODAY</span>}
</div>
<div className="flex items-baseline gap-1.5 flex-wrap">
{/* BOOKED CLEANS ONLY (Jon, 2026-12-23: "the cleans are not matching what is showing in scheduler"). The big number
    was booked + likely-still-to-book, so Fri read 13* over a board of 11. It is the board's own count now; the
    forecast's extra sits beside it as "+N likely" and still feeds the hours and the cleaners needed. */}
<span className="text-lg font-bold leading-tight">{market === 'vendor' ? vendorOn(d) : st.cleans}<span className="ml-1 text-[10px] font-medium text-muted">{market === 'vendor' ? 'vendor' : 'cleans'}</span>{market !== 'vendor' && !past && st.projCleans > 0 ? <span className="ml-1 text-[10px] font-medium text-muted" title={st.projCleans + ' more expected from what usually still books'}>+{st.projCleans} likely</span> : null}</span>
{/* UNASSIGNED, NOT CREW/NEED (Jon, 2026-12-23: "that number should show how many cleans are unassigned"). The open
    day uses the board's own count (it includes picks staged in this browser); other days use the forecast's. */}
{market !== 'vendor' && past && <span className="text-[10px] text-muted">{st.working} scheduled</span>}
{market !== 'vendor' && !past && (() => { const un = sel ? unassignedCount : visibleMarkets.reduce((a, m) => a + ((d.unassigned && d.unassigned[m]) || 0), 0); return <span title={un + ' clean' + (un === 1 ? '' : 's') + ' with nobody on it · ' + st.working + ' of ' + st.need + ' cleaners working'} className={'px-1.5 py-0.5 rounded-full text-[10px] font-semibold ' + (un > 0 ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700')}>{un > 0 ? un + ' unassigned' : 'all assigned'}</span> })()}
{market !== 'vendor' && !past && hrs > 0 && <span className="text-[10px] text-muted">{hrs}h</span>}
</div>
</button>
) })}
</div>
)}

{!embedded && view === 'day' && sug !== null && (
<div className="rounded-xl border border-violet-200 bg-violet-50/50 px-3.5 py-2.5">
<div className="flex items-center justify-between gap-2 mb-1.5"><span className="text-[12px] font-bold text-violet-800" title="Low-review units with a checkout or vacancy this day; units with an open audit are skipped">Audit ideas from reviews</span><button onClick={() => setSug(null)} className="text-[11px] text-muted hover:text-ink">Close</button></div>
{sug.length === 0 ? <div className="text-[12px] text-muted">No low-review units free this day.</div> : (
<div className="space-y-1">
{sug.map((s: any) => (
<div key={s.listingId} className="flex items-center gap-2 text-[12px] bg-white rounded-lg border border-line px-2.5 py-1.5">
<span className="font-semibold text-ink shrink-0">{s.unit}</span>
<span className="text-rose-700 font-semibold shrink-0">{s.rating}&#9733;</span>
<span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 shrink-0">{s.fit === 'checkout' ? 'Checkout day' : 'Vacant'}</span>
<span className="text-muted truncate flex-1 italic">{s.excerpt}</span>
{sugAdded[s.listingId] !== undefined ? (sugAdded[s.listingId] ? <a href={sugAdded[s.listingId] as string} target="_blank" rel="noreferrer" className="text-[12px] font-semibold text-violet-700 hover:underline shrink-0">Added &rarr;</a> : <span className="text-[12px] font-semibold text-violet-700 shrink-0">Added</span>) : (
<button onClick={() => addAudit(s)} disabled={!!sugBusy[s.listingId]} className="text-[12px] font-semibold text-violet-700 hover:underline disabled:opacity-50 shrink-0">Add audit</button>)}
</div>
))}
</div>
)}
</div>
)}

{/* Five market chips carrying counts and dollars wrapped to three rows on a phone. */}
{!embedded && <div className="lh-actions flex items-center gap-2 flex-wrap">
        {/* UNASSIGNED — the one flag on the board now: cleans with nobody on them yet. Click to show only these. */}
        {view === 'day' && unassignedCount > 0 && (
          <button onClick={() => setOnlyUnassigned(o => !o)} aria-pressed={onlyUnassignedOn} title="Cleans with no cleaner assigned yet. Click to show only these."
            className={'inline-flex items-center gap-1.5 text-[12px] font-bold px-2.5 py-1.5 rounded-lg border ' + (onlyUnassignedOn ? 'bg-rose-600 text-white border-rose-600' : 'bg-rose-50 text-rose-700 border-rose-300')}>
            <span className={'inline-block w-1.5 h-1.5 rounded-full ' + (onlyUnassignedOn ? 'bg-white' : 'bg-rose-500')} />{unassignedCount} unassigned{onlyUnassignedOn ? ' · showing' : ''}
          </button>
        )}
        {!lockMarket && (['all', ...MARKETS, 'vendor'] as const).map(m => (
          <button key={m} onClick={() => setMarket(m)} className={`lh-tab text-[12px] font-semibold px-3 py-1.5 rounded-lg border ${market === m ? 'lh-tab-on bg-ink text-white border-ink' : 'bg-white text-muted border-line hover:text-ink'}`}>{m === 'all' ? 'All markets' : m === 'vendor' ? 'Vendor' : m}{data && m !== 'all' && m !== 'vendor' ? (() => { const _e = data.totals.byMarket.find(x => x.market === m); return ' · ' + (_e?.count ?? 0) + (_e?.fee ? ' · $' + Math.round(_e.fee).toLocaleString() : '') })() : ''}</button>
        ))}
        {data && <span className="text-[12px] text-ink font-semibold ml-1">{data.totals.cleans} cleans{(() => {
          /* the day tile counts ours; this total includes the vendor's (2026-11-16 audit: 32 on the tile, 46 here, no explanation).
             SAME SPLIT AS TODAY (Lighthouse revamp PR 3): Today's Cleans tile also leaves out a clean whose guest extended past
             this day (lib/ops-day moveState 'extended'). Here that is a row tagged "extended to <later date>". */
          const ours = data.totals.byMarket.reduce((n, x) => n + (x.count || 0), 0), v = data.totals.cleans - ours
          const ext = view === 'day' ? (data.days || []).reduce((n, d) => n + MARKETS.reduce((m, mk) => m + (d.markets[mk] || []).filter(c => !c.movedTo && !c.vendor && c.extended && !!c.extendedFrom && c.extendedFrom > c.date).length, 0), 0) : 0
          const parts = [(ours - ext) + ' ours']
          if (v > 0) parts.push(v + ' vendor')
          if (ext > 0) parts.push(ext + ' stay-over' + (ext === 1 ? '' : 's') + ' (no clean today)')
          return parts.length > 1 ? ': ' + parts.join(', ') : ''
        })()}{data.totals.feeTotal ? ' \u00b7 $' + Math.round(data.totals.feeTotal).toLocaleString() : ''} this {view}</span>}
        {view === 'day' && (
          <label className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-muted">
            <ArrowDownUp size={13} /> Sort
            <select value={sortBy} onChange={e => { sortTouched.current = true; setSortBy(e.target.value as any) }} className="text-[12px] font-semibold text-ink bg-white border border-line rounded-lg px-2 py-1 outline-none">
              <option value="turns">Same-day turns first</option>
              <option value="building">Building</option>
              <option value="area">Area (location)</option>
              <option value="cleaner">Cleaner</option>
              <option value="unit">Listing</option>
              <option value="checkout">Check-out time</option>
              <option value="nights">Nights</option>
            </select>
          </label>
        )}
      </div>}

      {view === 'day' && staffLines && staffLines.date === boardDate && (() => {
        const mks = (market === 'all' || market === 'vendor' ? ['Miami', 'Broward', 'North'] : [market]).filter(m => staffLines.markets[m])
        return mks.length ? <div className="rounded-xl border border-line bg-white px-3.5 py-2 text-[12.5px] leading-snug flex flex-wrap items-start gap-x-4 gap-y-2">
          <div className="min-w-0" title="Departure cleans and same-day turns: Eric's unit times as they are, vendor buildings left out. On shift: scheduled Homebase hours of field cleaners only (no supervisors, office or maintenance). 8 h per cleaner.">
            {mks.map(m => <div key={m} className="tabular-nums" style={{ color: '#0A175F' }}><span className="font-semibold">{m}</span> · {staffLines.markets[m].en}</div>)}
          </div>
          <ExpectedTimeButton date={boardDate} />
          {/* CLEAN ORDER (Jon 12-30): off by default; a supervisor can number one cleaner's cleans. */}
          <a href={'/schedule/clean-order?date=' + boardDate + '&market=' + (mks.length === 1 ? mks[0] : 'Miami')} className="text-[12px] font-semibold underline" style={{ color: '#0A175F' }}>Clean order</a>
        </div> : null
      })()}
      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] text-rose-700 flex items-center gap-2"><AlertTriangle size={14} className="shrink-0" /> <span className="min-w-0">{error}</span></div>}
      {dropNote && <div role="status" className="fixed bottom-4 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg" style={{ background: '#0A175F' }}><span className="min-w-0 truncate">{dropNote.text}</span><button onClick={dropNote.undo} className="shrink-0 underline">Undo</button></div>}
      {data && !data.breezeway && <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12px] text-amber-800">Breezeway not connected — assignment is off; checkouts still show.</div>}

      {/* The device copy is on screen (see readBoardCopy): look, don't touch, until the fresh one lands. */}
      {copyAt != null && <div role="status" className="rounded-xl border border-line bg-app px-3.5 py-2 text-[12px] text-muted inline-flex items-center gap-2"><RefreshCw size={12} className={'shrink-0' + (loading ? ' animate-spin' : '')} /> Showing the schedule saved on this device at {new Date(copyAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}.{loading ? <> Updating now; you can assign cleaners in a moment.</> : <> You can&rsquo;t make changes until it updates. Tap Sync in More to try again.</>}</div>}

      {!embedded && capOpen && <CapacityPanel pager />}

      {loading && !data ? (
        <div className="rounded-2xl border border-line bg-white px-4 py-16 text-center text-sm text-muted">Loading the schedule&hellip;</div>
      ) : data && view === 'day' ? (
        <div aria-busy={copyAt != null} className={(embedded ? 'pb-2' : 'grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-3 items-start pb-16') + (copyAt != null ? ' pointer-events-none select-none opacity-80' : '')}>
          {/* THE TEAM RAIL. On a phone it is one collapsed line above the cleans ("Team · 12 working ·
              16 needed · short 24h") that opens on a tap; from lg up it is the left column. The day
              sheet that sat under it is in the More menu. */}
          {!embedded && (
          <div className="space-y-3">
            <WorkingRail head={view === 'day' ? <ScheduleCrewPill date={boardDate} today={todayForHead} short={headShort} open={capOpen} onToggle={() => setCapOpen(o => !o)} /> : null} rosters={rosters} date={boardDate} dayLabel={((data.days[0] && data.days[0].dow) || '') + ' ' + fmtDate(boardDate)} docs={teamDocs} markets={stripMarkets} saveState={teamSave} staff={boardStaff} crew={boardCrew} skipped={boardSkipped} shiftHours={SHIFT_H} growth={Number(GROWTH) || 0} load={cleanerLoad} dollars={rateDollars} payPerHour={PAY} isPast={boardIsPast} moveTo={moveTo} offToday={boardIsPast ? undefined : isOffToday} onPunched={(d, names) => setPunched({ date: d, list: names.map(name => ({ name })) })} onSet={setTeamCell} onAdd={addTeamMember} onRemove={removeTeamMember} dragging={!!dragKey && view === 'day' && !boardIsPast} onDropClean={dropOnPerson} />
          </div>
          )}
          <div className="space-y-2 min-w-0">
          {rows.length > 0 && (
            // Phone only on the Scheduler page: from sm up the same box sits in the table header (2026-11-20).
            <label className={'inline-flex items-center gap-2 text-[12px] text-muted cursor-pointer' + (embedded ? '' : ' sm:hidden')}>
              <input type="checkbox" checked={allSelected} onChange={e => setSelectMany(rows, e.target.checked)} className="accent-brand-600" /> Select all ({pickable.length})
            </label>
          )}
{/* The ring legend that sat here is gone (lean pass): every ring says what it means on hover. */}
          {guestyOnlyCount > 0 && (
            <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-amber-700"><AlertTriangle size={12} /> {guestyOnlyCount} clean{guestyOnlyCount === 1 ? '' : 's'} in Guesty not yet in Breezeway</div>
          )}
          {rows.length === 0 ? <div className="rounded-xl border border-line bg-white px-3 py-8 text-center text-[12px] text-muted">{embedded && embedded.only !== 'all' ? 'Every clean this day has a person on it.' : onlyUnassignedOn ? 'Every clean this day has a person on it.' : 'No checkouts for this day.'}</div> : (
            <div className="overflow-x-auto rounded-xl border border-line bg-white shadow-sm">
              {/* PHONE: one clean row is a checkbox, a cleaner picker, the unit with its badge
                  stack, the guest and a menu — five columns that cannot survive 375px, and this
                  is the board Jon works from standing in a building. Below sm the table drops to
                  display:block and each row re-flows into a card (unit first, then the guest, then
                  the cleaner + actions). Same markup, same data; at sm it is the table it was. */}
              <table className="block sm:table w-full text-[12px] border-collapse">
                <thead className="hidden sm:table-header-group">
                  <tr className="bg-neutral-50 text-neutral-500 text-[10px] uppercase tracking-wider text-left font-semibold border-b border-line">
                    <th className="px-2.5 py-2 w-8">{!embedded && <input type="checkbox" checked={allSelected} onChange={e => setSelectMany(rows, e.target.checked)} aria-label={'Select all ' + pickable.length + ' cleans'} title={'Select all (' + pickable.length + ')'} className="accent-brand-600 align-middle" />}</th>
                    <th className="px-2.5 py-2 font-semibold min-w-[150px]">HK Team</th>
                    <th className="px-2 py-2 font-semibold">Listing</th>
                    <th className="px-2 py-2 font-semibold text-right whitespace-nowrap" title="Estimated cleaning time: the P&L's expected labor cost for this unit ÷ $20/hour. After the clean, the Breezeway time sits underneath.">Est. time</th>
                    <th className="px-2 py-2 font-semibold">Reservation</th>
                    <th className="px-2 py-2 font-semibold text-right whitespace-nowrap" title="The value of each clean: the guest's cleaning fee on the checkout, or the listing's cleaning fee (est.) when the channel bundled it into the fare">Value{(() => { const t = rows.filter(c => !c.movedTo && !c.vendor).reduce((s, c) => s + (c.cleaningFee || 0), 0); return t > 0 ? <span className="block normal-case tracking-normal text-emerald-700 tabular-nums">${Math.round(t).toLocaleString()}</span> : null })()}</th>
                    <th className="px-2 py-2 font-semibold"></th>
                  </tr>
                </thead>
                <tbody className="block sm:table-row-group">
                  {rows.map((c, i) => {
                    const e = effective(c)
                    const newBuilding = (sortBy === 'building' && (i === 0 || rows[i - 1].hub !== c.hub || (!!rows[i - 1].vendor !== !!c.vendor))) || (sortBy === 'area' && (i === 0 || (rows[i - 1].city || '') !== (c.city || '')))
                    return (
                      <Fragment key={keyOf(c)}>
                      <tr draggable={view === 'day' && !boardIsPast && !!data.breezeway && !c.movedTo && !c.vendor} onDragStart={ev => { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', keyOf(c)); setDragKey(keyOf(c)) }} onDragEnd={() => setDragKey(null)}
                        title={view === 'day' && !boardIsPast && data.breezeway && !c.movedTo && !c.vendor ? 'Drag onto a name in the working list to assign' : undefined}
                        className={`group flex flex-wrap items-center sm:table-row hover:brightness-95 transition border-t ${newBuilding ? 'border-line/80 border-t-2' : 'border-line'} ${c.movedTo ? 'opacity-60' : blockStaged[keyOf(c)] ? 'bg-red-100' : selected[keyOf(c)] ? 'bg-brand-50/40' : isUnassigned(c) ? 'bg-rose-50/40' : (!e.label && !overrides[keyOf(c)] && !c.vendor) ? 'bg-amber-50/40' : ''}`}>
                        <td className="order-1 shrink-0 sm:table-cell px-2.5 py-1.5 align-middle">{!c.movedTo && <input type="checkbox" checked={!!selected[keyOf(c)]} onChange={ev => toggleSelect(c, ev.target.checked)} className="accent-brand-600" />}{c.syncStatus === 'guesty-only' && !c.guestyOnly && <span title="In Guesty but not synced to Breezeway yet"><AlertTriangle size={12} className="inline text-amber-500 ml-0.5" /></span>}</td>
                        <td className="order-4 grow basis-44 min-w-0 sm:table-cell px-2.5 py-1.5 align-middle">{c.vendor ? (
                          /* ALWAYS ASSIGNED (Jon, 2026-09-23: "we don't touch Botanica in any way. Our
                             staff doesn't. They're not in our systems. We just need to mark it as always
                             assigned. And it's the Garden staff that cleans Botanica"). There is nobody
                             of ours to pick and no Breezeway task to push, so the picker was an empty
                             box that made a covered clean read as an open one. */
                          <span title={c.vendor + ' clean their own building. Nobody on our team is assigned, and there is nothing to push.'}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                            <Check size={11} /> {c.vendor} staff
                          </span>
                        ) : c.movedTo ? (
                          /* Not today's work any more: the task lives on another day, and that is
                             where it is assigned and pushed. */
                          <button type="button" disabled={!!embedded} onClick={() => load('day', String(c.movedTo))} title={'Breezeway has this clean on ' + fmtDate(String(c.movedTo)) + '. It carries no hours here and is assigned on that day — click to go there.'}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 hover:bg-amber-100">
                            Now on {fmtDate(String(c.movedTo))} &rarr;
                          </button>
                        ) : <><CleanerPicker people={people} scheduled={scheduledSet} value={overrides[keyOf(c)] || null} existing={cleared[keyOf(c)] ? '' : e.source === 'existing' ? e.label : ''} onChange={p => setPerson(c, p)} disabled={!data.breezeway} />{(() => { const hasC = e.ids.length > 0 || !!overrides[keyOf(c)]; if (!hasC) return null; const staged = !!overrides[keyOf(c)] || (c as any).staged === true; if (!staged) return null /* pushed is the normal state — only "Staged" (not sent yet) needs saying (2026-11-16) */; return <div className="mt-1">{staged ? <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5" title="Cleaner staged — not pushed to Breezeway yet"><span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" />Staged</span> : null}</div> })()}{(() => {
                          // OFF TODAY (Jon, 2026-11-20) — only when the rota knows the person and has them off
                          // (see rotaFor). A supervisor or a maintenance tech on shift is on shift; an account
                          // Homebase never lists is not something this line can know. Not on a day already gone.
                          if (boardIsPast) return null
                          const k = keyOf(c)
                          const names = overrides[k] ? [overrides[k].name] : (cleared[k] || e.source !== 'existing') ? [] : (c.assignedNames || []).filter(Boolean)
                          const off = names.filter(n => isOffToday(n))
                          if (!off.length) return null
                          return <div className="mt-1 text-[10px] font-semibold text-amber-700" title="On this week's rota but off today: no Homebase shift and no clock-in, or set OFF by hand on the team list. Reassign the clean, or set them Working on the team list.">{names.length > 1 ? off.map(shortTeamName).join(', ') + ' — ' : ''}off today</div>
                        })()}{data.multiAssign && data.breezeway && !boardIsPast && mainOf(c) ? (() => {
                          // HELPERS (Jon 12-15): up to two more people on this clean, pushed to Breezeway with the main cleaner.
                          const hs = helpersOf(c)
                          return <div className="mt-1 flex flex-wrap items-center gap-1">
                            {hs.map(h => <span key={h.id} className="inline-flex items-center gap-1 text-[10px] font-semibold text-brand-700 bg-brand-50 border border-brand-100 rounded px-1.5 py-0.5">+ {shortTeamName(h.name || 'helper')}<button type="button" aria-label={'Take ' + (h.name || 'helper') + ' off this clean'} className="text-ink/50 hover:text-rose-600" onClick={() => setCrew(c, hs.filter(x => x.id !== h.id))}>×</button></span>)}
                            {hs.length < 2 && <div className="w-32"><CleanerPicker people={people.filter(p => p.id !== mainOf(c)?.id && !hs.some(h => h.id === p.id))} scheduled={scheduledSet} value={null} existing="" onChange={p => { if (p) setCrew(c, [...hs, p]) }} placeholder="+ Add helper" /></div>}
                          </div>
                        })() : null}{pushErrors[keyOf(c)] ? <div className="mt-1 text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded px-1.5 py-0.5 whitespace-normal" title="The last push for this clean did not go through. Fix and push again.">Not pushed — {pushErrors[keyOf(c)]}</div> : null}</>}</td>
                        
                        <td className="order-2 grow basis-0 min-w-0 sm:table-cell px-2.5 py-1.5 align-middle font-medium text-ink">{c.vendor && <span className="mr-1 text-[9px] font-semibold px-1 py-0.5 rounded bg-amber-50 text-amber-700 align-middle">vendor</span>}{statusRing(c)}{c.listingId ? <button type="button" onClick={() => { if (c.newBooking) markSeen([c.newBooking.id]); setOpsFor({ listingId: String(c.listingId), unit: String(c.unit), date }) }} className="text-left font-semibold whitespace-nowrap lg:whitespace-normal hover:underline decoration-dotted underline-offset-2">{c.unit}</button> : c.unit}{c.taskStatus === 'in_progress' && <span title={'Started in Breezeway' + (c.assignedNames?.length ? ' · ' + c.assignedNames.join(', ') : '')} className="ml-1 inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 align-middle whitespace-nowrap">in progress</span>}{c.rebook
  ? <span title={'Re-book, not a turnover: ' + (c.guestOut || 'the same guest') + ' checks out and books straight back into this unit today instead of extending. Nobody leaves — do not strip the unit, and check whether it should have been an extension.'} className="ml-1 inline-flex items-center gap-0.5 text-[10px] font-semibold text-violet-700 bg-violet-50 rounded px-1.5 py-0.5"><Repeat size={9} /> re-book · same guest</span>
  : c.sameDayTurn ? <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-600"><Repeat size={9} /> same-day turn</span> : null}
                        {(() => {
                          // LENGTH OF STAY on the way out: long stays leave more behind, so the
                          // cleaner needs to know before they show up.
                          const LS = (data as any).longStayNights || 10
                          const n = Number(c.nights)
                          if (!Number.isFinite(n) || n <= 0) return null
                          // Short stays: the nights already sit in the muted line under the unit, so
                          // only a LONG stay earns a tag (lean pass — it was a badge on every row).
                          if (n < LS) return null
                          return <span title={n + '-night stay — LONG STAY. Expect a heavier clean: laundry volume, kitchen, fridge, bins. Give it extra time.'} className="ml-1 inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded align-middle bg-amber-50 text-amber-800">{n}-night stay out</span>
                        })()}
                        {(() => {
                          // A big booking arriving: make sure the unit is properly ready, not just turned.
                          const LS = (data as any).longStayNights || 10
                          const nn = Number(c.nextNights)
                          if (!Number.isFinite(nn) || nn < LS) return null
                          return <span title={'Next guest stays ' + nn + ' nights' + (c.nextGuest ? ' (' + c.nextGuest + ')' : '') + (c.nextArrival ? ', arriving ' + c.nextArrival : '') + ' — a long booking. Make sure the unit is fully ready: supplies stocked, everything working.'} className="ml-1 inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded align-middle bg-violet-50 text-violet-700">{nn}-night stay in</span>
                        })()}{c.movedTo && <span title={'Moved - Breezeway now has this clean scheduled on ' + c.movedTo} className="inline-block ml-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5 align-middle">moved to {fmtDate(c.movedTo)}{(() => { const dd = Math.round((+new Date(c.movedTo + 'T12:00:00') - +new Date(c.date + 'T12:00:00')) / 86400000); return dd > 0 ? ' (+' + dd + 'd)' : '' })()}</span>}
                        {(c.movedFrom || c.blocked) && <span title={'Moved clean - lands on this day' + ((c.movedFrom || c.blockedFrom) ? ' (checkout was ' + (c.movedFrom || c.blockedFrom) + ')' : '')} className="inline-block ml-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5 align-middle">{(c.movedFrom || c.blockedFrom) ? 'moved from ' + fmtDate(String(c.movedFrom || c.blockedFrom)) : 'moved here'}</span>}
                        {c.extended && <span title={'EXTENDED - guest stay was extended; the clean auto-moved to the new checkout' + (c.extendedFrom ? ' (was ' + c.extendedFrom + ')' : '')} className="inline-block ml-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5 align-middle">extended{c.extendedFrom ? (c.extendedFrom > c.date ? ' to ' + fmtDate(c.extendedFrom) : ' · was ' + fmtDate(c.extendedFrom)) : ''}</span>}
                        {(c as any).calNote === 'blocked' && <span title="Guesty calendar shows a BLOCK (owner hold / maintenance) covering the gap - this move is a calendar block, not a guest extension" className="inline-block ml-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5 align-middle">unit blocked</span>}
                        {(c as any).calNote === 'booked' && <span title="Guesty calendar shows a reservation covering the gap - the guest is still in the unit (extension confirmed by calendar)" className="inline-block ml-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5 align-middle">guest still in (calendar)</span>}
                        {!c.movedTo && !c.movedFrom && c.taskDate && c.taskDate !== c.date && (c.breezewayReportUrl ? <a href={c.breezewayReportUrl} target="_blank" rel="noreferrer" title={'MOVED CLEAN - Breezeway has this scheduled on ' + c.taskDate + '. Click to open the task in Breezeway and check it.'} className="inline-block ml-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5 align-middle hover:bg-slate-200 underline decoration-dotted">moved to {fmtDate(c.taskDate)}</a> : <span title={'MOVED CLEAN - Breezeway has this scheduled on ' + c.taskDate} className="inline-block ml-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5 align-middle">moved to {fmtDate(c.taskDate)}</span>)}{(c.bedrooms != null || c.nights != null || c.checkOutTime) && <div className="text-[11px] text-muted mt-0.5 font-normal">{[c.bedrooms != null ? (c.bedrooms === 0 ? 'Studio' : c.bedrooms + 'BR') : '', c.nights != null ? c.nights + ' nt' : '', c.checkOutTime ? 'out ' + c.checkOutTime : '', c.doorCode ? 'code ' + c.doorCode : ''].filter(Boolean).join(' \u00b7 ')}</div>}</td>
                        <td className="order-5 shrink-0 sm:table-cell px-2.5 py-1.5 align-middle text-right whitespace-nowrap tabular-nums">{(() => { const h = c.movedTo ? null : estHours(c); if (h == null) return <span className="text-muted">—</span>; const done = c.cleanMinutes != null && c.cleanMinutes > 0 && c.taskStatus === 'completed'; return <span className="inline-flex flex-col items-end leading-tight"><span className="font-semibold text-ink"><span className="sm:hidden text-[9px] font-normal text-muted mr-1">est</span>{fmtH(h)}</span>{done && <span title={'Time on this clean (Breezeway timer), against the benchmark for ' + (c.bedrooms == null ? 'this unit' : c.bedrooms === 0 ? 'a studio' : c.bedrooms + 'BR') + '. Duration only — not labor cost.'} className={'mt-0.5 text-[10px] px-1 rounded ' + (/amber/.test(cleanTimeCls(c.bedrooms, c.cleanMinutes as number, presets.timing, c.unit, cleanRates)) ? 'font-semibold text-amber-800 bg-amber-50' : 'text-muted')}>{fmtMins(c.cleanMinutes as number)} actual</span>}</span> })()}</td>
                        <td className="order-3 basis-full min-w-0 whitespace-normal sm:table-cell sm:max-w-[220px] px-2.5 py-1.5 align-middle text-ink/90">{(() => {
                          // UNASSIGNED — the board's one flag now: nobody on this clean yet.
                          if (!isUnassigned(c)) return null
                          // NEXT (PR 3): the same one line Glitches cards carry, from fields the row already has (lib/schedule-next).
                          const nx = nextForUnassigned({ ...c, checkInTime: (c as any).checkInTime ?? null }, { isPast: boardIsPast })
                          return <><span title="No cleaner assigned yet — pick someone in the cleaner column." className="flex w-fit items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded px-1.5 py-0.5 mb-0.5"><span className="inline-block w-1.5 h-1.5 rounded-full bg-rose-500" /> Unassigned</span>{nx && <span className="block text-[11px] text-muted mb-0.5"><span className="font-semibold text-ink/80">Next:</span> {nx}</span>}</>
                                                })()}{c.walkInRisk && <span className="inline-flex items-center gap-1 text-[10px] font-bold text-white bg-rose-600 rounded px-1.5 py-0.5 mr-1" title="A confirmed guest is still in-house this day - do NOT clean / walk-in risk">⚠ Guest in-house</span>}{c.missing && <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-300 rounded px-1.5 py-0.5 mr-1" title="No Breezeway clean scheduled for this checkout within 14 days">⚠ No clean scheduled</span>}{c.manual ? <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5">Added manually</span> : c.bzOnly ? (c.breezewayReportUrl ? <a href={c.breezewayReportUrl} target="_blank" rel="noreferrer" title="MOVED-IN CLEAN - scheduled in Breezeway on this day with no checkout here. Click to open the task in Breezeway and check it." className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 hover:bg-emerald-100 underline decoration-dotted">Moved-in clean &rarr;</a> : <span title="MOVED-IN CLEAN - scheduled in Breezeway on this day with no checkout here" className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">Moved-in clean</span>) : (c.guestOut ? <span className="inline-block max-w-[150px] truncate align-bottom" title={c.guestOut}>{c.guestOut}</span> : <span className="text-muted italic">—</span>)}</td>
                        
                        <td className="hidden sm:table-cell px-2.5 py-1.5 align-middle text-right whitespace-nowrap">{c.cleaningFee != null && c.cleaningFee > 0
                          ? <span title={c.feeSource === 'listing' ? 'Estimated — the listing’s cleaning fee; this booking carried no separate cleaning fee (bundled into the fare)' : 'The guest’s cleaning fee on this checkout'} className={'inline-flex items-center gap-1 text-[12px] font-bold tabular-nums ' + (c.feeSource === 'listing' ? 'text-emerald-700/70' : 'text-emerald-700')}>{'$' + Math.round(c.cleaningFee).toLocaleString()}{c.feeSource === 'listing' && <span className="text-[10px] font-normal text-muted">est</span>}</span>
                          : <span className="text-[11px] text-muted/50" title="No cleaning fee on file for this unit">—</span>}</td>
                        <td className="order-6 ml-auto shrink-0 sm:table-cell sm:ml-0 px-2.5 py-1.5 align-middle text-right"><span className="inline-flex items-center justify-end gap-1.5 opacity-80 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150">{c.guestyOnly && <span title="This building is not in Breezeway - the checkout comes from Guesty and the vendor cleans it. No task to push or track." className="align-middle text-[10px] font-semibold px-1.5 py-1 rounded-md bg-slate-100 text-slate-600">Guesty only</span>}{blockStaged[keyOf(c)] && <span title="Staged to move to tomorrow - push or save to apply" className="align-middle text-[10px] font-semibold px-1.5 py-1 rounded-md bg-red-50 text-red-600">moving</span>}{data.breezeway && c.breezewayTaskId && <button onClick={() => setCmtFor(cmtFor === c.breezewayTaskId ? '' : String(c.breezewayTaskId))} aria-label="Comment on this clean" title={(cmtFor === c.breezewayTaskId ? 'Close comments' : 'Comment on this clean') + ' — tagged teammates get notified'} className={'align-middle text-[11px] font-semibold px-1.5 py-1 rounded-md border inline-flex items-center gap-1 ' + (cmtFor === c.breezewayTaskId ? 'bg-ink text-white border-ink' : cmtCounts[String(c.breezewayTaskId)] ? 'border-sky-300 bg-sky-50 text-sky-700' : 'border-line bg-white text-muted hover:text-ink hover:bg-app')}><MessageSquare size={11} />{cmtCounts[String(c.breezewayTaskId)] || ''}</button>}{/* native title, not <Tip>: the table scrolls sideways and would clip a floating label on the top row */}<RowMenu title={'Actions for ' + c.unit} actions={rowActions(c)} /></span></td>
                      </tr>
                      {c.breezewayTaskId && cmtFor === String(c.breezewayTaskId) && (
                        <tr className="block sm:table-row border-t border-line bg-app/40">
                          <td colSpan={99} className="block sm:table-cell px-2.5 py-2">
                            <CommentThread type="task" id={String(c.breezewayTaskId)} label={c.unit + ' — clean ' + c.date} link="/schedule" taskId={String(c.breezewayTaskId)} onCount={n => setCmtCounts(prev => ({ ...prev, [String(c.breezewayTaskId)]: n }))} />
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
          {data.days.map(day => {
            const total = visibleMarkets.reduce((s, m) => s + (day.markets[m]?.length || 0), 0)
            const isToday = day.date === data.today
            return (
              <div key={day.date} id={isToday ? 'sched-week-today' : undefined} className={`rounded-xl border bg-white overflow-hidden scroll-mt-20 ${isToday ? 'border-[#0A175F] ring-1 ring-[#0A175F]' : 'border-line'}`}>
                <button onClick={() => { setView('day'); load('day', day.date) }} className={`w-full text-left px-2.5 py-1.5 border-b hover:bg-app/50 ${isToday ? 'bg-[#F3EADB] border-[#E6D9C3]' : 'bg-app/50 border-line'}`}>
                  <div className="text-[11px] font-bold text-ink">{day.dow} <span className="text-muted font-medium">{fmtDate(day.date)}</span></div>
                  <div className="text-[10px] text-muted">{total} clean{total === 1 ? '' : 's'}{(() => { const v = visibleMarkets.reduce((s, m) => s + (day.markets[m] || []).filter(c => !c.movedTo && !c.vendor).reduce((a, c) => a + (c.cleaningFee || 0), 0), 0); return v > 0 ? <span className="text-emerald-700 font-semibold"> · ${Math.round(v).toLocaleString()}</span> : null })()}</div>
                </button>
                <div className="p-1.5 space-y-1 min-h-[40px]">
                  {visibleMarkets.map(m => (day.markets[m] || []).map(c => (
                    <div key={keyOf(c)} className={`rounded border px-1.5 py-1 ${c.sameDayTurn ? 'border-rose-200 bg-rose-50/40' : 'border-line'}`}>
                      <div className="text-[11px] font-semibold text-ink truncate">{c.unit}</div>
                      {/* No building tag here (Mia, 2026-12-17): it repeated the first word of the unit name. */}
                      {c.doorCode && <div className="text-[9px] text-slate-600 font-mono">{c.doorCode}</div>}
                      <WeekAssign clean={c} today={data.today} people={people} onShift={weekShift(day.date, String(c.market))} hours={weekHours(day)} busy={!!weekBusy[keyOf(c)]} canAssign={!!data.breezeway && !embedded && day.date >= data.today && c.taskStatus !== 'completed'} onPick={p => weekAssign(c, p)} />
                    </div>
                  )))}
                  {total === 0 && <div className="text-[10px] text-muted/60 text-center py-2">&mdash;</div>}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
      {weekToast && view !== 'day' && (
        <div role="status" aria-live="polite" className="sticky bottom-[calc(env(safe-area-inset-bottom,0px)+4.25rem)] sm:bottom-3 z-20 flex justify-center">
          <div className={'inline-flex items-center gap-3 rounded-full border px-4 py-2 shadow-lg text-[13px] ' + (weekToast.warn ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-[#0A175F] border-[#0A175F] text-white')}>
            <span>{weekToast.msg}</span>
            {weekToast.undo && <button onClick={weekToast.undo} className="font-semibold underline underline-offset-2">Undo</button>}
            <button onClick={() => setWeekToast(null)} aria-label="Close" className="opacity-70 hover:opacity-100">&times;</button>
          </div>
        </div>
      )}

      {/* ONE STICKY BAR, TWO ACTIONS (2026-11-10). Staged moves had a red bar of their own stacked
          above the selection bar — on a phone the pair covered a third of the list. Now it is one
          bar, lifted clear of the phone's bottom nav: Push N for the selection, Move N for the
          cleans staged to go to tomorrow. Either half shows only when it has something to do. */}
      {view === 'day' && (selectedKeys.length > 0 || movingN > 0) && (
        <div className="sticky bottom-[calc(env(safe-area-inset-bottom,0px)+4.25rem)] sm:bottom-3 z-20 flex justify-center">
          <div className="flex flex-col gap-1.5 w-[min(24rem,calc(100vw-1.5rem))] rounded-2xl border border-brand-200 bg-white shadow-lg px-3 py-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3 sm:rounded-full sm:px-4">
            {selectedKeys.length > 0 && (
              <>
                <div className="flex items-center gap-3">
                  <span className="text-[13px] font-semibold text-ink inline-flex items-center gap-1.5"><Users size={14} className="text-brand-600" /> {selectedKeys.length} selected{market !== 'all' && market !== 'vendor' ? ' in ' + market : ''}</span>
                  {hiddenSelected.length > 0 && <span className="text-[11.5px] text-muted" title="Ticked on another market tab. Not pushed from this tab.">+{hiddenSelected.length} on other tabs, not pushed</span>}
                  <button onClick={() => setSelected({})} className="ml-auto sm:ml-0 text-[12px] text-muted hover:text-ink">Clear</button>
                </div>
                <div className="flex items-center gap-2">
                  {data?.breezeway && <div className="flex-1 min-w-0 sm:flex-none sm:w-44"><CleanerPicker people={people} scheduled={scheduledSet} value={null} existing="" onChange={p => bulkAssign(p)} placeholder="Pick cleaner…" /></div>}
                  <span className="shrink-0 ml-auto"><button onClick={push} disabled={pushing} className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 text-white px-3.5 py-1.5 text-[13px] font-semibold hover:bg-brand-700 disabled:opacity-50">{pushing ? <RefreshCw size={14} className="animate-spin" /> : <UploadCloud size={14} />} Push {selectedKeys.filter(k => { const c = cleanByKey[k]; return !!c && !c.vendor && !c.movedTo }).length} to Breezeway</button></span>
                </div>
              </>
            )}
            {movingN > 0 && (
              <div className={'flex items-center gap-2 ' + (selectedKeys.length > 0 ? 'border-t border-line pt-1.5 sm:border-t-0 sm:pt-0 sm:border-l sm:pl-3' : '')}>
                <span className="text-[13px] font-semibold text-red-700">{movingN} to move</span>
                <button onClick={() => setBlockStaged({})} className="text-[12px] text-muted hover:text-ink">Clear</button>
                <button onClick={pushBlocks} disabled={Object.keys(blocking).some(k => blocking[k])} title="Move the staged cleans to the next day" className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-red-600 text-white px-3.5 py-1.5 text-[13px] font-semibold hover:bg-red-700 disabled:opacity-50">Move {movingN} to next day</button>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Raised only after a push actually landed — see the note where offerSheet is declared. */}
      {offerSheet && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-2.5 text-[13px] text-brand-900 flex items-center gap-2 flex-wrap">
          <UploadCloud size={14} className="shrink-0" />
          <span>Schedule pushed. Send the crews their day sheets in Slack?</span>
          <button onClick={() => { setOfferSheet(false); openSlackPick() }} disabled={!!sheetBusy}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-ink text-white px-3 py-1.5 text-[12px] font-bold disabled:opacity-50">
            <MessageSquare size={12} /> Choose which to send
          </button>
          <button onClick={() => setOfferSheet(false)} className="text-[12px] font-semibold text-muted hover:text-ink">Not now</button>
        </div>
      )}

      {pushMsg && <div className={'rounded-xl border px-3.5 py-2.5 text-[13px] flex items-center gap-2 ' + (pushWarn ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-emerald-200 bg-emerald-50 text-emerald-700')}>{pushWarn ? <AlertTriangle size={14} className="shrink-0" /> : <Check size={14} className="shrink-0" />} {pushMsg}</div>}
    </div>
  )
}

// THE TEAM RAIL — one staffing model, read in three seconds (Jon, 2026-11-09: "make sure the KPI
// tracker makes sense. This is the most important KPI").
//   Top line:  N working · N needed            (the same two numbers as the day card above)
//   The table: per market, KPI hours vs scheduled hours and the difference; then what is still
//              likely to book, the buffer, and a Total that is the column added up.
//   One verdict sentence — short, over, or staffed — and it can never disagree with the top line,
//              because "needed" is the Total's KPI hours ÷ a shift, rounded up.
//   The team:  each person with the hours of cleans on them against their shift (red when over),
//              then anyone holding cleans who is not scheduled today, then what nobody holds yet.
function WorkingRail({ dragging = false, onDropClean, head, date, dayLabel, docs, rosters, staff, crew, skipped = [], shiftHours = 8, growth = 0, load, dollars = false, payPerHour = 20, isPast = false, moveTo = null, offToday, onPunched, markets, saveState, onSet, onAdd, onRemove }: { dragging?: boolean; onDropClean?: (name: string) => void; head?: ReactNode; offToday?: (name: string) => boolean; onPunched?: (date: string, names: string[]) => void; date: string; dayLabel: string; docs: Record<string, TeamDoc>; rosters: Record<string, Roster>; staff: Staffing; crew: CrewPerson[]; skipped?: CrewSkip[]; shiftHours?: number; growth?: number; load?: CleanerLoad; dollars?: boolean; payPerHour?: number; isPast?: boolean; moveTo?: { label: string; spare: number } | null; markets: string[]; saveState: string; onSet: (mk: string, mem: string, d: string, val: string) => void; onAdd: (mk: string, name: string) => void; onRemove: (mk: string, name: string) => void }) {
  const NON_CLEANERS = useOpsPresets().roster.nonCleaners
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [showAll, setShowAll] = useState(false)
  const [ratesOpen, setRatesOpen] = useState(false)
  // WHO ACTUALLY CLOCKED IN (Jon, 2026-11-10). The list is the Homebase schedule; beside each name,
  // the Homebase timecards for the same day: on the clock since, or in–out with hours. Someone set to
  // Working with no punch once the day has started shows "No clock-in"; anyone who punched but is not
  // on the list is listed under it. Today re-reads every two minutes.
  type Punch = { name: string; firstIn: string | null; lastOut: string | null; open: boolean; hours: number }
  const [punches, setPunches] = useState<{ date: string; list: Punch[]; error?: string } | null>(null)
  useEffect(() => {
    let dead = false
    const todayNY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    if (date > todayNY) { setPunches({ date, list: [] }); return }
    const get = () => fetch('/api/schedule/punches?date=' + date, { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (dead) return; setPunches(j && j.ok ? { date, list: j.punches || [] } : { date, list: [], error: (j && j.error) || 'Could not read Homebase' }); if (j && j.ok && onPunched) onPunched(date, ((j.punches || []) as Punch[]).map(p => p.name)) })
      .catch(() => { if (!dead) setPunches({ date, list: [], error: 'Could not read Homebase' }) })
    get()
    const t = date === todayNY ? setInterval(get, 120_000) : null
    return () => { dead = true; if (t) clearInterval(t) }
  }, [date])
  const clock = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).replace(' AM', 'a').replace(' PM', 'p') : ''
  const punchOf = (name: string) => punches && punches.date === date ? punches.list.find(p => nameMatches(p.name, name)) : undefined
  // A shift that has not started yet is not a missed clock-in: "5:00 PM – 9:00 PM" waits until 5:15.
  const shiftBegun = (shift: string | null) => {
    const todayNY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    if (date < todayNY) return true
    const m = String(shift || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i)
    if (!m) return true
    const start = (Number(m[1]) % 12 + (/pm/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2])
    const [h, mi] = new Date().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit' }).split(':').map(Number)
    return (h % 24) * 60 + mi >= start + 15
  }
  const dayStarted = (() => {
    const now = new Date(), todayNY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now)
    if (date < todayNY) return true
    if (date > todayNY) return false
    return Number(now.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false })) >= 10
  })()
  // Phone: the rail is one line above the cleans until it is tapped open. From lg up it is always open.
  const [openSm, setOpenSm] = useState(false)
  const ACTIVE = /work|on.?call/i
  const setD = (mk: string, val: string) => setDraft(p => { const n: Record<string, string> = { ...p }; n[mk] = val; return n })
  const add = (mk: string) => { onAdd(mk, draft[mk] || ''); setD(mk, '') }
  const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
  const mkLabel = (m: string) => m === 'North' ? 'Palm Beach' : m
  const short = !isPast && staff.need > 0 && staff.working < staff.need
  const gap = r60(staff.schedH - staff.targetH)
  // "+2h" / "−3h 30m" / "even" — and colour only when it matters: red when hours are short, amber
  // (totals only) when more than a whole shift over.
  const diffTxt = (d: number) => Math.abs(d) < 0.25 ? 'even' : d > 0 ? '+' + fmtH(d) : '−' + fmtH(-d)
  const diffCls = (d: number, total = false) => d <= -0.25 ? 'text-rose-700 font-semibold' : (total && d > shiftHours) ? 'text-amber-700 font-semibold' : 'text-muted'
  const shownLines = staff.lines.filter(l => l.cleans > 0 || l.working > 0 || l.projCleans > 0)
  const loadOf = (name: string) => load ? rosterMatch(load.people, name) : undefined
  const unscheduled = load ? load.people.filter(lp => !rosterMatch(crew, lp.name)) : []
  // THE VERDICT, WITH THE ONE THING TO DO. Every number is one the table above already shows:
  // the shortfall is the Total row's +/−, "add N" is needed − working, and "move N cleans" is the
  // shortfall ÷ the day's average KPI hours per clean, offered only when a later day has room.
  const addN = Math.max(0, staff.need - staff.working)
  const avgCleanH = staff.cleans > 0 ? staff.kpiH / staff.cleans : 0
  const moveN = avgCleanH > 0 ? Math.min(staff.cleans, Math.ceil(-gap / avgCleanH - 1e-9)) : 0
  const overShifts = Math.floor(gap / shiftHours)
  const verdict: { text: string; cls: string } = staff.targetH <= 0
    ? { text: 'No cleans of ours to staff on this day.', cls: 'text-muted' }
    : isPast
      ? { text: fmtH(staff.schedH) + ' were scheduled against ' + fmtH(staff.targetH) + ' on the KPI.', cls: 'text-muted' }
      : short
        ? { text: 'Short ' + fmtH(-gap) + ' \u2014 add ' + addN + ' cleaner' + (addN === 1 ? '' : 's') + (moveTo && moveN > 0 ? ' or move ' + moveN + ' clean' + (moveN === 1 ? '' : 's') + ' to ' + moveTo.label : '') + '.', cls: 'text-rose-700 font-semibold' }
        : gap > shiftHours
          ? { text: 'Over by ' + fmtH(gap) + ' \u2014 ' + overShifts + ' cleaner' + (overShifts === 1 ? '' : 's') + ' more than the KPI needs. Release ' + (overShifts === 1 ? 'one' : 'them') + ' or pull cleans forward.', cls: 'text-amber-700 font-semibold' }
          : { text: 'Staffed to the KPI \u2014 nothing to change.', cls: 'text-emerald-700 font-semibold' }
  const barTail = staff.targetH <= 0 ? 'no cleans' : isPast ? fmtH(staff.schedH) + ' scheduled' : short ? 'short ' + fmtH(-gap) : gap > shiftHours ? 'over ' + fmtH(gap) : 'staffed'
  return (
    <div className="rounded-xl border border-line bg-white p-3.5 lg:sticky lg:top-3">
      <button type="button" onClick={() => setOpenSm(o => !o)} aria-expanded={openSm} className="lg:hidden w-full flex items-center justify-between gap-2 text-left">
        <span className="text-[12.5px] font-bold text-ink min-w-0 truncate">Team <span className="font-semibold text-muted">· {staff.working} {isPast ? 'scheduled' : 'working'} · {fmtH(staff.kpiH)} KPI</span></span>
        <span className="text-[11px] font-semibold text-brand-700 shrink-0">{openSm ? 'Hide' : 'Open'}</span>
      </button>
      <div className={(openSm ? 'mt-2.5 ' : 'hidden ') + 'lg:block lg:mt-0'}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2">
        <div className="text-[13px] font-bold text-ink whitespace-nowrap mr-auto">Team · {dayLabel}</div>
        <span className="text-[11px] text-muted shrink-0">{staff.working} {isPast ? 'scheduled' : 'working'}{punches && punches.date === date && !punches.error && punches.list.length > 0 ? ' · ' + punches.list.filter(p => p.open).length + ' on the clock' : ''}</span>
      </div>
      {/* KPI HOURS, AS A GUIDE (Jon, 2026-12-17: "this is a mess … Homebase we use more as a weekly scheduler, not the
          amount of hours they should work in a shift … it should be a tool that gives our schedulers and team insights in
          what their hours should look like"). Each clean's KPI time is its labor rate ÷ the hourly pay ($40 → 2h). No
          shift, no over/short: the gap against clocked hours is the end-of-day report's job. */}
      <div className="mb-2.5 rounded-lg bg-app border border-line px-2.5 py-2">
        <div className="flex items-baseline justify-between text-[10px] uppercase tracking-wide text-muted font-semibold mb-1"><span>KPI hours today</span><button onClick={() => setRatesOpen(true)} className="normal-case tracking-normal underline decoration-dotted hover:text-ink">Rates</button></div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 text-[12px] tabular-nums items-baseline">
          {shownLines.filter(l => l.cleans > 0).map(l => (
            <Fragment key={l.market}>
              <span className="text-ink">{mkLabel(l.market)} <span className="text-muted">· {l.cleans} clean{l.cleans === 1 ? '' : 's'}</span></span>
              <span className="text-right text-ink font-semibold">{fmtH(l.kpiH)}</span>
            </Fragment>
          ))}
          <span className="text-ink font-bold border-t border-line pt-1 mt-1">Total <span className="font-normal text-muted">· {staff.cleans} clean{staff.cleans === 1 ? '' : 's'}</span></span>
          <span className="text-right text-ink font-bold border-t border-line pt-1 mt-1">{fmtH(staff.kpiH)}</span>
        </div>
        <div className="mt-1 text-[10.5px] text-muted">Each clean at its rate ÷ ${payPerHour}/h ($40 = 2h). Per person below.</div>
      </div>
      {ratesOpen && <CleanRatesEditor onClose={() => setRatesOpen(false)} onSaved={() => { /* the board re-reads on the next load */ }} />}
      <div className="space-y-3 max-h-[480px] overflow-auto pr-1">
        {markets.map(mk => {
          const doc = docs[mk] || { members: [], cells: {} }
          const ros = rosters[mk]
          // HOMEBASE SAYS WHO IS ON; A PERSON SAYS WHAT THE DAY IS (Jon, 2026-09-23).
          // The rail lists everyone Homebase has scheduled today plus anyone on the stored roster,
          // and each row shows the shift it came from. The dropdown writes an override, which is
          // the only thing saved — leave it blank and the day follows Homebase.
          const rows = ros
            ? ros.people.map(p => {
              const c = p.days[date]
              return { mem: p.name, val: doc.cells[p.name + '__' + date] || '', auto: c && c.source === 'homebase' ? c.status : '', shift: c ? c.shift : null }
            })
            : doc.members.map(mem => ({ mem, val: doc.cells[mem + '__' + date] || '', auto: '', shift: null as string | null }))
          const eff = (r: { val: string; auto: string }) => r.val || r.auto
          const active = rows.filter(r => ACTIVE.test(eff(r)))
          const rest = rows.filter(r => !ACTIVE.test(eff(r)))
          const shown = showAll ? active.concat(rest) : active
          if (!showAll && active.length === 0 && markets.length > 1) return null
          return (
            <div key={mk}>
              {markets.length > 1 && <div className="text-[10px] uppercase tracking-wide text-muted font-semibold mb-1">{mkLabel(mk)}</div>}
              {shown.length === 0 && <div className="text-[11px] text-muted">{(ros ? ros.people.length : doc.members.length) === 0 ? (ros && ros.homebaseOk ? 'Nobody on the Homebase schedule this week.' : 'No roster yet — Edit full roster to add names.') : 'No one working.'}</div>}
              {shown.map(r => {
                // The hours of cleans on this person today, against one shift.
                const lp = ACTIVE.test(eff(r)) ? loadOf(r.mem) : undefined
                const over = !!lp && lp.hours > shiftHours
                const counted = crew.some(p => p.name === r.mem && p.market === mk)
                const notCounted = ACTIVE.test(eff(r)) && !counted && !NON_CLEANERS[r.mem]
                return (
                  <div key={r.mem} className={'group py-0.5' + (dragging && ACTIVE.test(eff(r)) ? ' rounded-md outline-dashed outline-1 outline-brand-300 px-1 -mx-1' : '')}
                    onDragOver={dragging && onDropClean && ACTIVE.test(eff(r)) ? ev => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move' } : undefined}
                    onDrop={dragging && onDropClean && ACTIVE.test(eff(r)) ? ev => { ev.preventDefault(); onDropClean(r.mem) } : undefined}>
                    {/* TWO LINES (2026-11-16 audit): name and status on the first, the clock and the load on the second. On one
                        line the 280px rail left the name three letters ("Al…") or none at all. */}
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      {showAll && <button onClick={() => onRemove(mk, r.mem)} title="Remove from roster" className="opacity-0 group-hover:opacity-100 text-neutral-400 hover:text-rose-600 text-xs leading-none">×</button>}
                      <span className="text-xs text-ink flex-1 min-w-[55%] truncate" title={r.mem + (r.shift ? ' · ' + r.shift : '')}>{shortTeamName(r.mem)}{NON_CLEANERS[r.mem] ? <span className="text-muted"> · {NON_CLEANERS[r.mem]}</span> : null}
                        {notCounted ? <span className="text-muted" title="Not in the working count: on call, not a cleaner by department, or already counted on another market's list."> · not counted</span> : null}
                        {r.shift ? <span className="text-muted"> · {r.shift}</span> : null}</span>
                      {(() => {
                        if (!punches || punches.date !== date || punches.error) return null
                        const pc = punchOf(r.mem)
                        if (pc && pc.open) return <span className="text-[10.5px] font-semibold text-emerald-700 shrink-0 tabular-nums order-2" title={'On the clock in Homebase since ' + clock(pc.firstIn)}>● In {clock(pc.firstIn)}</span>
                        if (pc) return <span className="text-[10.5px] text-muted shrink-0 tabular-nums order-2" title={'Homebase timecards: ' + clock(pc.firstIn) + ' to ' + clock(pc.lastOut) + ' · ' + fmtH(pc.hours)}>{clock(pc.firstIn)}–{clock(pc.lastOut)} · {fmtH(pc.hours)}</span>
                        if (/work/i.test(eff(r)) && dayStarted && shiftBegun(r.shift)) return <span className="text-[10.5px] font-semibold text-amber-700 shrink-0 order-2" title="Working today, but no Homebase clock-in yet">No clock-in</span>
                        return null
                      })()}
                      {lp ? <span className="text-[10.5px] tabular-nums shrink-0 order-2 text-ink font-semibold" title={lp.cleans + ' clean' + (lp.cleans === 1 ? '' : 's') + ': the hours they should take on the KPI'}>{fmtH(lp.hours)} <span className="text-muted font-normal">KPI · {lp.cleans}</span></span> : null}
                      {lp && lp.expMin != null && lp.expMin > 0 ? <a href={'/schedule/expected-hours?date=' + date + '&market=' + mk} className="text-[10.5px] tabular-nums shrink-0 order-2 font-semibold" style={{ color: '#0A175F' }} title="Expected hours from Eric's unit times. Travel is already inside; nothing else is added. Rounded to 15 minutes. Tap for the full rule">{hm(lp.expMin)} expected</a> : null}
                      {/* Blank means "whatever Homebase says" — the placeholder shows what that is, so
                          an untouched cell still reads as a real answer rather than a dash. */}
                      <select value={r.val} onChange={e => onSet(mk, r.mem, date, e.target.value)} style={{ order: 1, marginLeft: 'auto', maxWidth: 108 }}
                        title={r.val ? 'Set by hand — pick “—” to hand the day back to Homebase' : r.shift ? 'From Homebase: ' + r.shift : 'Not on the Homebase schedule today'}
                        className={'text-[11px] rounded-full px-1.5 py-0.5 border ' + (r.val ? 'border-line ' + statusChip(r.val) : 'border-dashed border-line ' + statusChip(r.auto) + ' opacity-80')}>
                        <option value="">{r.auto ? r.auto + ' (Homebase)' : '—'}</option>
                        {TEAM_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                  </div>
                )
              })}
              {showAll && (
                <div className="flex items-center gap-1.5 mt-1">
                  <input value={draft[mk] || ''} onChange={e => setD(mk, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add(mk) }} placeholder="Add name" className="flex-1 min-w-0 text-[11px] border border-line rounded-lg px-2 py-1" />
                  <button onClick={() => add(mk)} className="text-[11px] font-semibold px-2 py-1 rounded-lg border border-line hover:bg-neutral-50">Add</button>
                </div>
              )}
            </div>
          )
        })}
        {/* Clocked in but on nobody's list for the day. */}
        {(() => {
          if (!punches || punches.date !== date) return null
          if (punches.error) return <div className="text-[11px] text-amber-700">Clock-ins: {punches.error}</div>
          const listed = markets.flatMap(mk => rosters[mk] ? rosters[mk].people.map(p => p.name) : (docs[mk]?.members || []))
          const extra = punches.list.filter(p => !listed.some(n => nameMatches(p.name, n)))
          if (!extra.length) return null
          return (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-muted font-semibold mb-1">Clocked in · not on the list</div>
              {extra.map(p => (
                <div key={p.name} className="flex items-baseline justify-between gap-2 text-[11px] py-0.5">
                  <span className="text-ink truncate">{shortTeamName(p.name)}</span>
                  <span className={'tabular-nums shrink-0 ' + (p.open ? 'font-semibold text-emerald-700' : 'text-muted')}>{p.open ? '● In ' + clock(p.firstIn) : clock(p.firstIn) + '–' + clock(p.lastOut) + ' · ' + fmtH(p.hours)}</span>
                </div>
              ))}
            </div>
          )
        })()}
        {/* Holding cleans but not in the cleaner count: supervisors, maintenance, agency accounts. This list was
            headed "not scheduled today" in amber for all of them (Jon, 2026-11-20: noisy). Plain now; amber is
            kept for the one case to act on — the rota has the person off today (the same test as the rows). */}
        {unscheduled.length > 0 && (
          <div>
            <div className="text-[10px] uppercase tracking-wide text-muted font-semibold mb-1" title="Holding cleans today, but not in the cleaner count above: supervisors, maintenance, vendor and agency accounts.">Also holding cleans</div>
            {unscheduled.map(p => { const off = !!offToday && offToday(p.name); return (
              <div key={p.name} className="flex items-baseline justify-between gap-2 text-[11px] py-0.5">
                <span className="text-ink truncate" title={tidyName(p.name)}>{shortTeamName(tidyName(p.name))} <span className="text-muted">· {p.cleans} clean{p.cleans === 1 ? '' : 's'}</span>{off ? <span className="font-semibold text-amber-700" title="On this week's rota but off today"> · off today</span> : null}</span>
                <span className={'tabular-nums font-semibold ' + (off ? 'text-amber-700' : 'text-ink')}>{fmtH(p.hours)}</span>
              </div>
            ) })}
          </div>
        )}
        {load && load.unassigned.cleans > 0 && (
          <div className="flex items-baseline justify-between text-[11px] pt-1 border-t border-line">
            <span className="text-rose-700 font-semibold">Nobody on it yet · {load.unassigned.cleans} clean{load.unassigned.cleans === 1 ? '' : 's'}</span>
            <span className="tabular-nums font-semibold text-rose-700">{fmtH(load.unassigned.hours)}</span>
          </div>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between">
        <button onClick={() => setShowAll(s => !s)} className="text-[11px] font-semibold text-brand-700 hover:underline">{showAll ? 'Show working only' : 'Edit full roster'}</button>
        <span className="text-[10px] text-muted">{saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Save failed' : ''}</span>
      </div>
      {/* A rota that silently stops following payroll is worse than one that says it has. */}
      {markets.some(mk => rosters[mk] && !rosters[mk].homebaseOk) ? (
        <div className="mt-1.5 text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
          Homebase is not answering — showing only what was set by hand.
        </div>
      ) : null}
      </div>
    </div>
  )
}

/** "Add expected time" (Jon 12-30 21:21Z: on, but only when someone asks). Press once to see how many of the day's open
 *  departure cleans would get the [EXPECTED TIME] block in Breezeway; press again to write it. Nothing runs by itself. */
function ExpectedTimeButton({ date }: { date: string }) {
  const [st, setSt] = useState<{ k: 'idle' | 'checking' | 'ready' | 'writing' | 'done' | 'err'; n?: number; already?: number; failed?: number; msg?: string }>({ k: 'idle' })
  useEffect(() => { setSt({ k: 'idle' }) }, [date])
  const check = async () => {
    setSt({ k: 'checking' })
    try {
      const j = await fetch('/api/expected-hours/task-line?date=' + date, { cache: 'no-store' }).then(r => r.json())
      if (!j?.ok) return setSt({ k: 'err', msg: String(j?.error || 'Could not check') })
      setSt({ k: 'ready', n: Number(j.changed) || 0, already: Number(j.already) || 0 })
    } catch { setSt({ k: 'err', msg: 'Could not check' }) }
  }
  const write = async () => {
    setSt(s => ({ ...s, k: 'writing' }))
    try {
      const j = await fetch('/api/expected-hours/task-line', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date }) }).then(r => r.json())
      if (!j?.ok) return setSt({ k: 'err', msg: String(j?.error || 'Not written') })
      setSt({ k: 'done', n: Number(j.changed) || 0, failed: Number(j.failed) || 0 })
    } catch { setSt({ k: 'err', msg: 'Not written' }) }
  }
  const btn = 'shrink-0 rounded-lg border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-ink hover:bg-app disabled:opacity-60'
  if (st.k === 'idle' || st.k === 'err') return <div className="ml-auto flex items-center gap-2">
    {st.k === 'err' && <span className="text-[12px] text-muted">{st.msg}</span>}
    <button className={btn} onClick={check} title="Adds each clean's expected time to its Breezeway task description. You'll see the count first.">Add expected time to Breezeway…</button>
  </div>
  if (st.k === 'checking') return <span className="ml-auto text-[12px] text-muted">Checking…</span>
  if (st.k === 'ready') return <div className="ml-auto flex items-center gap-2 text-[12px]">
    {st.n ? <>
      <span className="text-muted">{st.n} clean{st.n === 1 ? '' : 's'} will get it{st.already ? ` · ${st.already} already have it` : ''}</span>
      <button className={btn} style={{ background: '#0A175F', color: '#fff', borderColor: '#0A175F' }} onClick={write}>Add to {st.n}</button>
      <button className="text-muted underline" onClick={() => setSt({ k: 'idle' })}>Cancel</button>
    </> : <span className="text-muted">Nothing to add{st.already ? ` · ${st.already} already have it` : ''}</span>}
  </div>
  if (st.k === 'writing') return <span className="ml-auto text-[12px] text-muted">Adding…</span>
  return <span className="ml-auto text-[12px]" style={{ color: '#0A175F' }}>Added to {st.n} clean{st.n === 1 ? '' : 's'}{st.failed ? ` · ${st.failed} skipped` : ''}</span>
}
