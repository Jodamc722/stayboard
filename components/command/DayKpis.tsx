'use client'
// THE WORK TODAY — NEEDED vs COMPLETED (Jon, 2026-09-30).
//
//   "It should show welcome calls needed versus completed, review recovery calls needed versus
//    completed, inspections needed (the important inspections) versus completed. Departure cleans:
//    completed versus pending versus not started. Clear insight into day-to-day operations, the
//    granular data from there, and push a message out via Slack to the assigned team members.
//    Same with maintenance: organized in a way that's easy for our team to maneuver through."
//
// Five tiles, one per stream of work, each reading DONE / NEEDED with a bar split by state. A tile
// is a switch: click it and its granular list opens right under the strip — every row one line with
// its buttons (Assign · Message on Slack · log the call · open in Breezeway) — with state chips that
// filter in place and one "Message the team" that reaches every person with open work in view.
//
//   Departure cleans   done · in progress · not started · late / at risk   (lib/command-day cleans)
//   Inspections        the ones that matter: every inspection on today's board, plus a big arrival
//                      today or tomorrow with nothing walking the unit                (tasks + arrivals)
//   Welcome calls      every pre-arrival call inside its 72-hour window   (/api/command/calls, the Calls desk)
//   Recovery calls     calls that exist because the unit is in review recovery: the pre-arrival call
//                      into it and the post-checkout call out of it          (/api/command/calls)
//   Maintenance        today's maintenance work: urgent · unassigned · open · in progress · done   (tasks)
//
// Numbers come from the same reads the rest of the page uses, so the strip and the lanes never
// disagree. Nothing here completes a Breezeway task; a call is logged the way the Calls desk logs it.
import { TASK_DONE, TASK_LABEL, type PortalTask } from '@/lib/portal-rules'
import { useEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from 'react'
import Link from 'next/link'
import { ExternalLink, UserPlus, Loader2, Phone, PhoneCall, PhoneOff, Eye, Send } from 'lucide-react'
import { Tag, type Tone } from '@/components/lean'
import { EveLearningTab, LEARN_LIGHT_URL } from '@/components/EveLearningTab'
import { CancellationsTab } from '@/components/command/CancellationsTab'
import { useCachedFetch, invalidateCache } from '@/lib/swr'
import { useAccess } from '@/lib/useAccess'
import type { CommandDay, NextItem, TaskRow } from '@/lib/command-day'
import { InlineAssign, type Roster } from '@/components/CommandCockpit'
import { Row, CleanRow, InspectionTaskRow, ArrivalInspectionRow, GlitchRow, TeamRow, TeamWhereStrip, LIST, GHOST, DARK, bz, money, INSPECT, tomorrowOf, whoShort } from '@/components/command/Hub'
import { opsHealth } from '@/lib/ops-health'
import { publishHealth } from '@/components/command/health-bus'
import { Check, ChevronDown } from 'lucide-react'
import { NudgeBtn } from '@/components/command/Nudge'
import { CallNoteBtn, CallNoteStrip, CallNoteText } from '@/components/CallNote'
import { IdCheckWhy, IdActions, ByHandStrip } from '@/components/IdCheckBits'
import { ThreadThumbs, CheckDetails } from '@/components/CheckPhotos'
import { checkStatus, checkFacts, CheckChip, checkDot, MoreActions } from '@/components/CheckStatus'
import { useTaskActions, TaskStateTag, TaskStatusTag, BehindTag, taskStateOf, type TaskState } from '@/components/task/TaskActions'
import type { DayCalls, DayCallRow } from '@/app/api/command/calls/route'
import { whereNow, shiftStatus } from '@/lib/team-where'
import type { GuestCheckRow } from '@/app/api/guest-checks/route'
import { UnpaidRow, type UnpaidRowT } from '@/components/UnpaidBoard'
import type { DayWaiting } from '@/app/api/command/waiting/route'
import { waited, WAIT_LATE_MS } from '@/lib/today-waiting'
import { NeedsNow } from '@/components/command/NeedsNow'
import { buildNeeds } from '@/lib/today-needs'
import { nextStep, laneKey } from '@/lib/glitch-next'
import { CsStrip, SmallTile, PanelFrame, ReviewDesk, ThreadDesk, LABEL, KPI_NUM, KPI_LABEL, KPI_META } from '@/components/command/TodayPanels'
import { unitLabel } from '@/lib/segments'

export const CALLS_URL = '/api/command/calls'
type Key = 'team' | 'cleans' | 'insp' | 'welcome' | 'recovery' | 'maint' | 'unpaid' | 'glitches' | 'claims' | 'lostfound' | 'reviews' | 'notices' | 'checks' | 'blocked' | 'channels' | 'messages' | 'missed'
// CLEAN-UP (Jon, 2026-11-20: "organized and easy to use"): the 15 tiles in the order the team acts
// on them, five to a row on a desktop — the field day before 4pm, then today's guests, then the
// office and the standing background. Was: six "primary" tiles, then three groups run together, so
// Unpaid sat beside Who's working and Blocked units beside Recovery calls.
// ALL 15 BACK (Jon, 2026-12-10: "dont like it. Missing important things the team has to manage"). The six-tile
// cut of revamp PR 2 is undone: the original grid and order, welcome and recovery as separate tiles. Tiles whose
// desk the viewer can't open stay hidden (tileOk, revamp PR 0). "Needs you now" sits under the tiles, folded.
// TODAY v2 (Jon approved the mockup, 2026-12-10: "looks great"): 17 tiles in four labeled rows, guests waiting on us
// first. Two new tiles: Messages waiting and Missed calls (/api/command/waiting, Messages access only).
// TODAY = THE GUEST TEAM'S HOME (Jon 2026-12-17 4:00 PM ET, board 8): "How we're doing today" numbers on top, then
// BIG tiles in the order the team works them, then SMALLER tiles, always visible. Every current tile stays; each opens
// its own panel under the tiles (navy header, Open <page>, close X), and the work happens in the panel.
const BIG: Key[] = ['messages', 'glitches', 'claims', 'unpaid', 'reviews', 'missed', 'welcome', 'notices', 'blocked', 'channels', 'lostfound']
const SMALL: Key[] = ['checks', 'recovery', 'cleans', 'insp', 'maint', 'team']
const PAGE_LINK: Record<Key, { href: string; label: string }> = {
  team: { href: '/schedule', label: 'Open Schedule' }, cleans: { href: '/plan', label: 'Open Today board' }, insp: { href: '/plan', label: 'Open Today board' },
  welcome: { href: '/welcome-calls', label: 'Open Calls desk' }, recovery: { href: '/welcome-calls', label: 'Open Calls desk' }, checks: { href: '/welcome-calls?tab=checks', label: 'Open ID & deposits' },
  maint: { href: '/maintenance', label: 'Open Maintenance' }, unpaid: { href: '/reservations/unpaid', label: 'Open Unpaid board' }, glitches: { href: '/glitches', label: 'Open Glitches' },
  claims: { href: '/claims', label: 'Open Claims' }, lostfound: { href: '/lost-found', label: 'Open Lost & Found' }, reviews: { href: '/reviews', label: 'Open Reviews' },
  notices: { href: '/reservation-emails', label: 'Open Front-desk notices' }, blocked: { href: '/blocked', label: 'Open Blocked units' }, channels: { href: '/channels', label: 'Open Channels' },
  messages: { href: '/inbox', label: 'Open Inbox' }, missed: { href: '/inbox', label: 'Open Inbox' },
}
const WAITING_URL = '/api/command/waiting'
/** The desk each tile reads from, and the level its API asks for (Lighthouse revamp PR 0). Tiles not listed read the day itself. */
const TILE_FEATURE: Partial<Record<Key, [string, 'view' | 'edit']>> = {
  messages: ['messages', 'view'], missed: ['messages', 'view'],
  welcome: ['welcome-calls', 'view'], recovery: ['welcome-calls', 'view'], checks: ['welcome-calls', 'view'], unpaid: ['reservations', 'view'],
  lostfound: ['lost-found', 'view'], notices: ['reservation-emails', 'edit'], blocked: ['blocked', 'view'], channels: ['channels', 'view'],
}
/** A tile whose read has not landed is 'loading'; one whose read failed with nothing to show is 'error'. Never a zero. */
type TileState = 'loading' | 'error' | undefined
const stateOf = (q: { data?: any; error?: string | null }): TileState => q.data ? undefined : q.error ? 'error' : 'loading'
/** The read was refused, not broken: this person's role does not include the page behind the tile. */
const denied = (e?: string | null) => /forbidden|no-access|unauthor|\b40[13]\b/i.test(String(e || ''))
/** How many rows of an open list are mounted at a time; the rest mount as the list is scrolled. */
const LIST_PAGE = 24
const CHECKS_URL = '/api/guest-checks'
const BLOCKED_URL = '/api/blocked-units?days=30&cached=1'
// SPEED (Jon, 2026-11-20): ?slim=1 — the tile needs the problem listings and a count, not every
// listing × nine channels (~600KB, too big for the device copy, so the tile never painted from memory).
const CHANNELS_URL = '/api/channels?slim=1'
type BlockedRunT = { listingId: string; unit: string; building: string; market: string; from: string; to: string; nights: number; startsInDays: number; live: boolean; openEnded: boolean; reason: string; note: string | null; guestyLabel?: string | null; blockEnd?: string | null; createdAt?: string | null; blockStart?: string | null }
type ChannelListingT = { id: string; name: string; building: string; verdict: string; missingMajor: string[]; cells: Record<string, { verdict: string; status: string | null }> }
const REVIEWS_URL = '/api/reviews?days=60&hub=1'
const NOTICES_URL = '/api/reservation-notices?scope=today'
type ReviewT = { id: string; rating: number | null; channel: string; guest: string; created_at: string; hasReply: boolean; listing_name: string; dismissed?: boolean; removed?: boolean; content?: string; listingId?: string }
type NoticeT = { id: string; guest_name: string; unit_no: string; propertyName?: string; arrival_date: string; sent_at: string | null; sent_by?: string | null; urgency?: string; hasRecipient?: boolean; portal?: { task: PortalTask } | null }
const fiveStar = (r: number | null, ch: string) => r == null ? null : /booking/i.test(ch) && r > 5 ? Math.round((r / 2) * 10) / 10 : r
// LOST & FOUND REPLACES THE CHECKLIST TILE (Jon, 2026-11-05: "remove the tab checklist in today page
// and replace with lost and found"). The standing checklist still lives at /checklist and on the
// Admin lane; the Today strip shows found items instead — which have no stay yet, which still need
// the guest contacted, which are with the guest, and which are past the hold window.
const LF_URL = '/api/lost-found?status=open'
type LfItemT = { id: string; item: string; unit: string; found_date: string; status: string; guest_name: string | null; reservation_id: string | null; storage_location: string | null; slack_permalink: string | null }
const UNPAID_URL = '/api/unpaid'   // today → +30 days, direct / VRBO / Google only
type Seg = { label: string; n: number; cls: string; tone: Tone; filter: string }
type Item = { key: string; state: string; taskId?: string; who?: string; node: ReactNode; sort: number }

async function post(url: string, body: any) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false || j.error) throw new Error(j.error || j.message || 'Request failed')
  return j
}
const isMaint = (t: TaskRow) => t.dept === 'maintenance' || /maint/i.test(t.dept)
const isInsp = (t: TaskRow) => t.dept === 'inspection' || INSPECT.test(t.name) || /inspect/i.test(t.type)

// ── a maintenance task row ──────────────────────────────────────────────────────────────────────
const PRIO: Record<string, { tone: Tone; label: string }> = { urgent: { tone: 'roseSolid', label: 'urgent' }, high: { tone: 'rose', label: 'high' }, normal: { tone: 'slate', label: 'normal' }, low: { tone: 'slate', label: 'low' } }
function MaintRow({ t, roster, canAssign: _canAssign, onChanged }: { t: TaskRow; roster: Roster[]; canAssign: boolean; onChanged: () => void }) {
  const nobody = !t.who
  const state: TaskState = taskStateOf({ done: t.state === 'done', running: t.state === 'running', late: t.late })
  const pr = PRIO[String(t.prio || '').toLowerCase()]
  const ta = useTaskActions({ taskId: t.taskId, dept: 'maintenance', label: t.unit + ' — ' + t.name, link: '/maintenance', state, who: t.who, roster, onChanged })
  return (
    <Row dot={!ta.done && (nobody || t.late || t.prio === 'urgent') ? (t.late || t.prio === 'urgent' ? 'rose' : 'amber') : null} title={t.unit}
      tags={<>
        <TaskStatusTag state={ta.done ? 'done' : state} behind={!ta.done && state === 'running' && t.late} nobody={nobody && !ta.done} />
        {pr && (pr.label === 'urgent' || pr.label === 'high') && !ta.done && <Tag tone={pr.tone} title="Priority in Breezeway">{pr.label}</Tag>}
      </>}
      meta={[t.name, whoShort(t.who), t.market].filter(Boolean).join(' · ')}
      actions={ta.actions}>
      {ta.panels}
    </Row>
  )
}

// ── a call row (welcome or recovery), logged the way the Calls desk logs it ────────────────────
const mins = (sec: number) => sec < 60 ? sec + 's' : Math.round(sec / 60) + ' min'
const hhmm = (iso: string) => { try { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) } catch { return '' } }

/** "Who called?" — a name from the list, Me, or a typed name. Credits a completed call. */
function CreditPicker({ callers, onPick, busy }: { callers: string[]; onPick: (name: string) => void; busy: boolean }) {
  const [other, setOther] = useState(false)
  const [typed, setTyped] = useState('')
  if (other) return (
    <form className="flex items-center gap-1" onSubmit={e => { e.preventDefault(); if (typed.trim()) onPick(typed.trim()) }}>
      <input autoFocus value={typed} onChange={e => setTyped(e.target.value)} placeholder="Name" className="text-[12px] border border-line rounded-md px-2 py-1 w-28" maxLength={60} />
      <button type="submit" disabled={busy || !typed.trim()} className={DARK}>{busy ? <Loader2 size={12} className="animate-spin" /> : null}Credit</button>
      <button type="button" onClick={() => setOther(false)} className={GHOST}>Cancel</button>
    </form>
  )
  return (
    <select disabled={busy} value="" onChange={e => { const v = e.target.value; if (v === '__other') setOther(true); else if (v) onPick(v) }}
      className="text-[12px] border border-line rounded-md px-2 py-1 bg-white max-w-[160px]" title="Talkroute saw this call but names nobody — who made it?">
      <option value="">{busy ? 'Crediting…' : 'Who called? (credit)'}</option>
      <option value="__me">Me</option>
      {callers.map(c => <option key={c} value={c}>{c}</option>)}
      <option value="__other">Someone else…</option>
    </select>
  )
}

function DayCallRowView({ r, canLog, callers, onChanged }: { r: DayCallRow; canLog: boolean; callers: string[]; onChanged: () => void }) {
  const [busy, setBusy] = useState('')
  const [done, setDone] = useState('')
  const [credited, setCredited] = useState('')
  const [err, setErr] = useState('')
  // NOTES ON EVERY CALL (Jon, 2026-10-21): the sticky note on every row, open or done, welcome or
  // recovery. A mark opens it on its own — "what did they say?" is the moment to write it down.
  const [noteOpen, setNoteOpen] = useState(false)
  const [logNote, setLogNote] = useState(r.logNote || '')
  const isPost = r.kind === 'post'
  const noteKind = isPost ? 'post_checkout' : 'welcome'
  const noteBtn = canLog ? <CallNoteBtn chip={GHOST} note={logNote} open={noteOpen} onToggle={() => setNoteOpen(o => !o)} /> : null
  const noteStrip = noteOpen ? <div className="mt-1.5 pl-3.5"><CallNoteStrip kind={noteKind} reservationId={r.id} prior={logNote} onSaved={j => { setLogNote(j.callNote || logNote); onChanged() }} onClose={() => setNoteOpen(false)} /></div> : null
  const credit = async (name: string) => {
    setBusy('credit'); setErr('')
    try {
      const j = await post('/api/guest-calls/credit', { reservationId: r.id, kind: isPost ? 'post_checkout' : 'welcome', name: name === '__me' ? '' : name })
      setCredited(String(j.by || name)); onChanged()
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy('')
  }
  const log = async (outcome: string) => {
    setBusy(outcome); setErr('')
    try {
      if (isPost) await post('/api/post-checkout-call', { reservationId: r.id, outcome })
      else await post('/api/welcome-call', { reservationId: r.id, outcome })
      setDone(outcome); setNoteOpen(true); onChanged()
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy('')
  }
  const when = r.today ? (isPost ? 'checked out today' : 'arrives today') : (isPost ? 'out ' : 'in ') + r.date.slice(5)
  const recTag = r.recovery ? <Tag tone="rose" title={'The unit is in review recovery: a ' + r.recovery.rating + '★ ' + r.recovery.channel + ' review ' + r.recovery.openDays + ' days ago and nothing good since'}>{r.recovery.rating}★ · {r.recovery.openDays}d in recovery</Tag> : null
  const B = (o: string, label: string, title: string, primary?: boolean) => (
    <button onClick={() => log(o)} disabled={!!busy} className={primary ? DARK : GHOST} title={title}>{busy === o ? <Loader2 size={12} className="animate-spin" /> : null}{label}</button>
  )
  const shown = done || (r.done ? (r.outcome || 'done') : '')   // done with no log = ticked in Guesty
  if (shown) {
    // A COMPLETED CALL SAYS WHAT HAPPENED (Jon, 2026-10-02): the outcome, whether Talkroute proved it
    // (and how long they talked), who gets the credit, and the notes — the transcript write-up when
    // there is one, else what the caller typed. A Talkroute-closed call with nobody credited offers
    // the picker right here, so the person who made it gets it on their scorecard.
    const lbl = shown === 'no_answer' ? 'no answer — try again' : shown === 'voicemail' ? 'voicemail left' : shown === 'issue' ? 'reached — issue raised' : shown === 'happy' ? 'reached — happy' : shown === 'reached' ? 'reached' : 'called'
    const viaTitle = r.via === 'talkroute' ? 'Talkroute saw this call' + (r.lastResult ? ' · ' + r.lastResult : '') + (r.talkSeconds ? ' · talked ' + mins(r.talkSeconds) : '') : r.via === 'manual' ? 'Logged by hand in Lighthouse' : 'Welcome Call field ticked in Guesty'
    const by = credited || (r.calledBy && r.calledBy.toLowerCase() !== 'talkroute' ? r.calledBy : '')
    // The transcript write-up when there is one; the typed notes are listed under it (both can exist).
    const typed = logNote && logNote !== r.note ? logNote : ''
    const hasNotes = !!(r.note || r.promised?.length || r.issues?.length || typed)
    return (
      <Row title={r.guest}
        tags={<>
          <Tag tone={shown === 'no_answer' ? 'amber' : 'emerald'} title={by ? 'By ' + by : ''}>{lbl}</Tag>
          {r.via === 'talkroute' && <Tag tone="brand" title={viaTitle}><PhoneCall size={10} /> Talkroute{r.talkSeconds ? ' · ' + mins(r.talkSeconds) : ''}</Tag>}
          {r.via !== 'talkroute' && <Tag tone="slate" title={viaTitle}>{r.via === 'manual' ? 'logged by hand' : 'ticked in Guesty'}</Tag>}
          {hasNotes && <Tag tone={r.issues?.length ? 'rose' : 'slate'} title="There are notes from this call — open the sticky note to read or add">notes</Tag>}
          {r.verify === 'none' && <Tag tone="rose" title="Marked done by hand, but Talkroute has no call to this guest's number in the last two weeks — was it made from a personal phone, or not made?"><PhoneOff size={10} /> no Talkroute call</Tag>}
          {r.verify === 'attempted' && <Tag tone="amber" title="Talkroute has calls to this number, but none that connected — the completion may be a voicemail or a WhatsApp follow-up">Talkroute: tried, not connected</Tag>}
          {r.intl && <Tag tone="slate" title="International number — calls go over WhatsApp, which Talkroute cannot see, so this one is taken on the caller's word">intl · WhatsApp</Tag>}
          {recTag}
        </>}
        meta={[r.unit, when, by ? 'by ' + by : (r.uncredited && !credited ? 'nobody credited yet' : ''), r.calledAt ? 'at ' + hhmm(r.calledAt) : ''].filter(Boolean).join(' · ')}
        actions={<>{r.uncredited && !credited && canLog ? <CreditPicker callers={callers} onPick={credit} busy={busy === 'credit'} /> : null}{noteBtn}</>}
        err={err}>
        {hasNotes && !noteOpen && (
          <div className="text-[12px] text-ink/80 space-y-0.5 mt-1">
            {r.note && <p>{r.note}{r.noteBy ? <span className="text-muted"> — {r.noteBy}</span> : null}</p>}
            {typed && <CallNoteText note={typed} className="border-l-2 border-amber-200 pl-2" />}
            {r.promised?.length ? <p><b>We promised:</b> {r.promised.join(' · ')}</p> : null}
            {r.issues?.length ? <p><b className="text-rose-700">Issues:</b> {r.issues.join(' · ')}</p> : null}
            {r.callId && <Link href={'/welcome-calls/call/' + r.callId} className="text-ink underline underline-offset-2 font-semibold">Open the transcript →</Link>}
          </div>
        )}
        {noteStrip}
      </Row>
    )
  }
  return (
    <Row dot={r.today ? (r.mandatory ? 'rose' : 'amber') : null} title={r.guest} err={err}
      tags={<>
        <Tag tone={isPost ? 'violet' : 'sky'} title={isPost ? 'Post-checkout follow-up' : 'Pre-arrival welcome call'}>{isPost ? 'after stay' : 'welcome'}</Tag>
        {r.mandatory && !r.recovery && <Tag tone="violet" title={'Mandatory — ' + r.tier + ' tier'}>{r.tier}</Tag>}
        {recTag}
        {r.value >= 1000 && <Tag tone="slate" title={money(r.value) + ' booking'}>{money(r.value)}</Tag>}
        {r.intl && <Tag tone="slate" title="International number — call over WhatsApp (Talkroute will not see it), then log it here">intl · WhatsApp</Tag>}
        {r.claimedBy && <Tag tone="amber" title="Somebody has claimed this call">{r.claimedBy.split(' ')[0]} on it</Tag>}
        {r.attempts > 0 && <Tag tone="slate" title="Attempts so far">{r.attempts} tr{r.attempts === 1 ? 'y' : 'ies'}</Tag>}
      </>}
      meta={[r.unit, when, r.nights ? r.nights + (r.nights === 1 ? ' night' : ' nights') : ''].filter(Boolean).join(' · ')}
      actions={canLog ? (isPost ? <>
        {B('happy', 'Happy', 'Spoke to the guest — all good', true)}
        {B('issue', 'Issue', 'Spoke to the guest — something to fix or make right')}
        {B('no_answer', 'No answer', 'No answer — stays on the list')}
        {noteBtn}
      </> : <>
        {B('reached', 'Reached', 'Spoke to the guest — logs the call on the booking and in Guesty', true)}
        {B('voicemail', 'Voicemail', 'Left a voicemail — counts as called')}
        {B('no_answer', 'No answer', 'No answer — stays on the list for another try')}
        {noteBtn}
      </>) : <Link href="/welcome-calls" className={GHOST}><Phone size={12} /> Open</Link>}>
      {logNote && !noteOpen && <CallNoteText note={logNote} className="mt-1 pl-3.5 border-l-2 border-amber-200" />}
      {noteStrip}
    </Row>
  )
}

// ── the tile ────────────────────────────────────────────────────────────────────────────────────
// CLEAN-UP (Jon, 2026-11-20):
//   · NOT LOADED LOOKS NOT LOADED. A tile whose read has not landed shows a dash and "reading…" —
//     it used to print "0 / 0" or "0 off today · nothing blocked in the next 30 days" for up to 8
//     seconds and then jump to the real number. A read that failed shows a dash and says so.
//   · ONE NUMBER PER TILE. The corner percentage is gone: on a done/needed tile it repeated the
//     fraction beside it, and on the others (Channels "46%", Unpaid "67%") nobody could say what it
//     was a percentage of. The bar under the number still shows the split; hover a segment for its count.
function Tile({ label, done, needed, segs, sub, on, onClick, title, state, big, word = 'done' }: { label: string; done: number; needed: number; segs: Seg[]; sub: string; on: boolean; onClick: () => void; title: string; state?: TileState; big?: { value: string; unit: string; tone: string }; word?: string }) {
  const off = !!state
  // ONE KPI STYLE + ONE COLOUR RULE (Mia 12-17): red only for "now"; "due" is navy bold; nothing to do is a quiet
  // slate number. No amber, gold or green anywhere on the board. Bars are navy on a sand track, red only for a now segment.
  const level: 'now' | 'due' | 'fine' = big ? (/rose/.test(big.tone) ? 'now' : /amber/.test(big.tone) ? 'due' : (/ink/.test(big.tone) && big.value !== '0' && big.value !== '$0') ? 'due' : 'fine')
    : !needed || done === needed ? 'fine' : segs.some(s => s.n && /late|urgent|unassigned|missing|check|release/.test(s.filter)) ? 'now' : 'due'
  const numCls = level === 'now' ? 'text-rose-700' : level === 'due' ? 'text-brand-800' : 'text-slate-400'
  const NAVY = ['bg-brand-800', 'bg-brand-500', 'bg-brand-300', 'bg-brand-200', 'bg-brand-100']
  let nv = 0
  const barCls = (s: Seg) => (s.tone === 'rose' && level === 'now') ? 'bg-rose-500' : NAVY[Math.min(nv++, NAVY.length - 1)]
  return (
    <button onClick={onClick} aria-pressed={on} aria-busy={state === 'loading'} title={title + (on ? '' : ' — click to open the list')}
      className={'text-left rounded-2xl border bg-white px-3.5 py-3 transition flex flex-col min-w-0 ' + (on ? 'border-brand-800 ring-1 ring-brand-800' : 'border-line hover:border-ink/30')}>
      <div className="flex items-baseline gap-1.5 min-w-0">
        {off ? <span className={KPI_NUM + 'text-slate-300'}>—</span>
          : big ? <span className={KPI_NUM + numCls}>{big.value}</span>
          : <span className={KPI_NUM + numCls}>{done}<span className="text-[16px] font-semibold text-slate-400"> / {needed}</span></span>}
        {state === 'loading' ? <Loader2 size={12} className="animate-spin text-muted shrink-0 ml-auto" /> : null}
      </div>
      <div className={KPI_LABEL}>{label}</div>
      <div className={KPI_META + ' line-clamp-2'} title={state === 'loading' ? undefined : sub}>{state === 'loading' ? 'reading…' : big ? [big.unit, sub].filter(Boolean).join(' · ') : (needed ? sub || word : 'none today')}</div>
      <div className="w-full h-[4px] rounded-full bg-[#F3EADB] overflow-hidden flex mt-2.5" aria-hidden>
        {!off && needed > 0 && segs.filter(s => s.n > 0).map(s => <span key={s.filter} className={'block h-full ' + barCls(s)} style={{ width: (s.n / needed) * 100 + '%' }} title={s.n + ' ' + s.label} />)}
      </div>
    </button>
  )
}

// ═══════════════════════════════════════════════════════════════════════════════════════════════
export function DayKpis({ d, live, roster, can, onChanged }: {
  d: CommandDay; live: NextItem[]; roster: Roster[]; can: { assign: boolean; plan: boolean; calls: boolean; glitchApprove?: boolean }; onChanged: () => void
}) {
  // TABS, NOT DRAWERS (Jon, 2026-11-10: "I like tabs open not collapsible … and open with tab selected").
  // Departure cleans is selected when the page opens; a tile switches the list, it never closes it.
  const [open, setOpen] = useState<Key | null>('cleans')
  // THE GUEST TEAM OPENS ON MESSAGES (board 8): someone with the inbox lands on Messages waiting; everyone else on cleans.
  const touched = useRef(false)
  const [filter, setFilter] = useState<string>('all')
  // ONLY WHAT YOU CAN OPEN (Lighthouse revamp PR 0, 2026-12-10). Today asked every desk for its data whether or not the
  // viewer's role opens that desk: ~1,000 refused calls in 30 days (lost-found, channels, welcome calls, blocked,
  // reservations…) and tiles that said "not on your role". A tile whose desk the viewer can't open is neither fetched
  // nor shown. Nothing is fetched for those desks until the person's levels are known.
  const acc = useAccess()
  const may = (f: string, need: 'view' | 'edit' = 'view') => !acc.loading && acc.atLeast(f, need)
  const tileOk = (k: Key): boolean => { const f = TILE_FEATURE[k]; return !f || acc.loading || acc.atLeast(f[0], f[1]) }
  // On a phone the panel is a bottom sheet, so nothing opens by itself: the board shows first and a tap opens the sheet.
  useEffect(() => {
    if (touched.current) return
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches) { setOpen(null); return }
    if (!acc.loading && acc.atLeast('messages', 'view')) setOpen(o => (o === 'cleans' ? 'messages' : o))
  }, [acc.loading])   // eslint-disable-line react-hooks/exhaustive-deps
  const callsQ = useCachedFetch<DayCalls & { error?: string }>(may('welcome-calls') ? CALLS_URL : null, { ttl: 120_000 })
  const waitQ = useCachedFetch<DayWaiting & { error?: string }>(may('messages') ? WAITING_URL : null, { ttl: 120_000 })
  const wait = waitQ.data && waitQ.data.ok ? waitQ.data : null
  const nowMs = wait ? Date.parse(wait.now) : Date.now()
  const calls = callsQ.data && callsQ.data.ok ? callsQ.data : null
  const reloadCalls = () => { invalidateCache(CALLS_URL); callsQ.refresh() }
  const changed = () => { onChanged(); reloadCalls() }
  const t = d.tiles

  // ── unpaid (Jon, 2026-10-01: "make a tile up top to show unpaid") ──
  const unpaidQ = useCachedFetch<{ ok?: boolean; today?: string; rows?: UnpaidRowT[]; canEdit?: boolean }>(may('reservations') ? UNPAID_URL : null, { ttl: 5 * 60_000 })
  const [unpaidPatch, setUnpaidPatch] = useState<Record<string, UnpaidRowT['tracking']>>({})
  const unpaidRows = (unpaidQ.data?.rows || []).map(r => unpaidPatch[r.id] ? { ...r, tracking: unpaidPatch[r.id] } : r).filter(r => r.tracking.status !== 'waived')
  const uOwed = unpaidRows.reduce((a, r) => a + r.balance, 0)
  const uToday = unpaidRows.filter(r => r.bucket === 'in_house' || r.bucket === 'today').length
  const uWeek = unpaidRows.filter(r => r.bucket === 'week').length
  const uLater = unpaidRows.filter(r => r.bucket === 'later').length
  // In the 48-hour grace (booked > 3 days out, not yet 48h old) is not chase-able yet — not counted as open.
  const uGrace = unpaidRows.filter(r => r.inGrace).length
  const uOpen = unpaidRows.filter(r => r.tracking.status === 'open' && !r.inGrace).length
  const uContacted = unpaidRows.filter(r => r.tracking.status === 'contacted').length
  const uPromised = unpaidRows.filter(r => r.tracking.status === 'promised').length
  const uDisputed = unpaidRows.filter(r => r.tracking.status === 'disputed').length
  const onUnpaidPatch = (id: string, tr: UnpaidRowT['tracking']) => { setUnpaidPatch(p => ({ ...p, [id]: tr })); invalidateCache(UNPAID_URL) }

  // ── glitch board, claim board, checklist board (Jon, 2026-10-02: "should be a glitch board here, claim board, checklist board") ──
  const gl = t.glitches, cl = t.claims
  const glCovered = Math.max(0, gl.open - gl.overdue - gl.noTask)
  const clOk = Math.max(0, cl.open - cl.dueSoon)
  const lfQ = useCachedFetch<{ ok?: boolean; today?: string; holdDays?: number; items?: LfItemT[] }>(may('lost-found') ? LF_URL : null, { ttl: 120_000 })
  const lfRows = lfQ.data?.items || []
  const lfHold = lfQ.data?.holdDays || 30
  const lfToday = lfQ.data?.today || new Date().toISOString().slice(0, 10)
  const lfAge = (r: LfItemT) => Math.round((new Date(lfToday + 'T12:00:00').getTime() - new Date(String(r.found_date).slice(0, 10) + 'T12:00:00').getTime()) / 86400000)
  const lfState = (r: LfItemT): 'nostay' | 'contact' | 'withguest' | 'holdover' =>
    lfAge(r) > lfHold && !r.reservation_id ? 'holdover' : !r.reservation_id ? 'nostay' : r.status === 'held' ? 'contact' : 'withguest'
  const lfN = { nostay: 0, contact: 0, withguest: 0, holdover: 0 }
  for (const r of lfRows) lfN[lfState(r)]++
  const clock12 = (tm: string | null) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(tm || '')); if (!m) return ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}` }

  // ── reviews responded, front-desk notices sent (Jon, 2026-10-02) ──
  const rvQ = useCachedFetch<{ reviews?: ReviewT[]; error?: string }>(REVIEWS_URL, { ttl: 120_000 })
  const rvAll = (rvQ.data?.reviews || []).filter(r => !r.removed)
  const rvDone = rvAll.filter(r => r.hasReply || r.dismissed)
  const rvWait = rvAll.filter(r => !r.hasReply && !r.dismissed)
  const rvLow = rvWait.filter(r => { const f = fiveStar(r.rating, r.channel); return f != null && f <= 3 })
  const ntQ = useCachedFetch<{ ok?: boolean; today?: NoticeT[]; counts?: { toSend: number; sentToday: number; late: number; due: number; blocked: number }; error?: string }>(may('reservation-emails', 'edit') ? NOTICES_URL : null, { ttl: 120_000 })
  // SENT IS CHECKED WHEN THE LIST IS OPENED (Jon, 2026-10-02: "front desk notices need to be marked sent
  // when sent"). The Notices page reconciles Gmail on open; the Today tile did not, so a notice sent an
  // hour ago still read "to send" here until the hourly cron. Once per page load, in the background.
  const [ntChecked, setNtChecked] = useState(false)
  useEffect(() => {
    if (open !== 'notices' || ntChecked) return
    setNtChecked(true)
    fetch('/api/reservation-notices/draft?check=1&past=0').then(r => r.ok ? r.json() : null).then(j => {
      if (j && (j.markedSent || j.sentSweep?.markedSent || j.guestySweep?.markedSent)) { invalidateCache(NOTICES_URL); ntQ.refresh() }
    }).catch(() => { /* the hourly cron will */ })
  }, [open, ntChecked, ntQ])
  const ntToday = ntQ.data?.today || []
  const ntC = ntQ.data?.counts || { toSend: 0, sentToday: 0, late: 0, due: 0, blocked: 0 }
  const [ntBusy, setNtBusy] = useState('')
  const sendNotice = async (id: string) => {
    let ini = ''; try { ini = localStorage.getItem('frontdesk.initials') || '' } catch { /* private mode */ }
    if (ini.length < 2) { const v = window.prompt('Your initials (so the record shows who sent it):', '') || ''; ini = v.trim().toUpperCase().slice(0, 4); if (ini.length < 2) return; try { localStorage.setItem('frontdesk.initials', ini) } catch { /* private mode */ } }
    setNtBusy(id)
    try { await fetch('/api/reservation-notices/mark-sent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, initials: ini }) }); invalidateCache(NOTICES_URL); ntQ.refresh() } finally { setNtBusy('') }
  }

  // ── guest checks (ID verified, deposit captured), blocked units, channels not connected (Jon, 2026-10-02) ──
  const gcQ = useCachedFetch<{ ok?: boolean; rows?: GuestCheckRow[]; needed?: number; done?: number; toCheck?: number; toRead?: number; canEdit?: boolean; error?: string }>(may('welcome-calls') ? CHECKS_URL : null, { ttl: 120_000 })
  const gcRows = gcQ.data?.rows || []
  const gcNeeded = gcQ.data?.needed || 0, gcDone = gcQ.data?.done || 0
  // A flagged ID photo ('check') is still open: a person has to look (Jon, 2026-10-21).
  const gcIdOpenOf = (r: GuestCheckRow) => r.needId && (r.idStatus === 'pending' || r.idStatus === 'check')
  const gcDepOpenOf = (r: GuestCheckRow) => r.needDeposit && r.depositStatus === 'pending' && !r.depositScheduled
  // ONE STATE PER GUEST (2026-11-16): the tile, its bar, the filter chips and the rows all count
  // guests the same way, so "41 of 65 ready" on the tile is 41 rows under the "ready" chip.
  const gcStateOf = (r: GuestCheckRow): 'done' | 'check' | 'id' | 'deposit' | 'release' => {
    const st = checkStatus(r, d.today)
    return st.state === 'done' || st.state === 'scheduled' ? 'done' : st.state === 'mismatch' || st.state === 'look' ? 'check' : st.state === 'release' ? 'release' : st.depOpen && !st.missing.some(m => m === 'ID' || m === 'selfie') ? 'deposit' : 'id'
  }
  const gcN = (k: string) => gcRows.filter(r => gcStateOf(r) === k).length
  const gcTodayOpen = gcRows.filter(r => r.today && gcStateOf(r) !== 'done').length
  const gcIdOpen = gcRows.filter(gcIdOpenOf).length
  const gcToCheck = gcRows.filter(r => r.needId && r.idStatus === 'check').length
  const gcDepOpen = gcRows.filter(gcDepOpenOf).length
  const [gcBusy, setGcBusy] = useState('')
  const [gcByHand, setGcByHand] = useState('')
  const [gcOpen, setGcOpen] = useState('')
  // Photos nothing has read yet get read when the tile has them (three per pass, once per page).
  useEffect(() => {
    if (!gcQ.data?.ok || !gcQ.data.toRead || !gcQ.data.canEdit || (window as any).__gcSwept) return
    ;(window as any).__gcSwept = true
    fetch(CHECKS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sweep: true }) }).then(r => r.json()).then(j => { if (j?.ok && j.checked) { invalidateCache(CHECKS_URL); gcQ.refresh() } }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gcQ.data])
  const viewCheckPhoto = async (rid: string, which: 'id' | 'selfie') => { try { const j = await fetch(CHECKS_URL + '/photo?rid=' + encodeURIComponent(rid) + '&which=' + which, { cache: 'no-store' }).then(r => r.json()); if (j.ok && j.url) window.open(j.url, '_blank', 'noopener') } catch { /* nothing to show */ } }
  const sendCheckLink = async (rid: string) => { setGcBusy(rid + ':link'); try { const j = await fetch(CHECKS_URL + '/send-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reservationId: rid }) }).then(r => r.json()); if (!j.ok && j.url) { try { await navigator.clipboard.writeText(j.url) } catch {} ; window.alert('No message thread for this booking yet — the link is copied; send it by text or email.') } else if (!j.ok) window.alert(j.error || 'Could not send.'); invalidateCache(CHECKS_URL); gcQ.refresh() } finally { setGcBusy('') } }
  const setCheck = async (rid: string, patch: Record<string, any>) => { setGcBusy(rid + JSON.stringify(patch)); try { await fetch(CHECKS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reservationId: rid, ...patch }) }); invalidateCache(CHECKS_URL); gcQ.refresh() } finally { setGcBusy('') } }
  const blQ = useCachedFetch<{ ok?: boolean; liveNow?: number; upcoming?: number; nightsBlocked?: number; runs?: BlockedRunT[]; error?: string }>(may('blocked') ? BLOCKED_URL : null, { ttl: 5 * 60_000 })
  const blRuns = blQ.data?.runs || []
  const blLive = blRuns.filter(r => r.live).length, blSoon = blRuns.filter(r => !r.live && r.startsInDays <= 7).length, blLater = Math.max(0, blRuns.length - blLive - blSoon)
  // RED IS FOR NEWS (2026-11-09 audit: "62 off today" was red every day for blocks months old). A
  // block is new when Guesty made it in the last 48h — or, with no made-on date, when Guesty's own
  // start is today or yesterday. `from` cannot say: the window clips every standing block to today.
  const blIsNew = (r: BlockedRunT): boolean => {
    if (!r.live) return false
    const made = r.createdAt ? Date.parse(r.createdAt) : NaN
    if (Number.isFinite(made)) return Date.now() - made < 48 * 3600_000
    const start = r.blockStart ? Date.parse(String(r.blockStart).slice(0, 10) + 'T12:00:00') : NaN
    return Number.isFinite(start) && Date.now() - start < 48 * 3600_000
  }
  const blNew = blRuns.filter(blIsNew).length
  // Standing, and nobody wrote why: worth a look, not an alarm.
  const blBlank = blRuns.filter(r => r.live && !blIsNew(r) && !r.note && !r.guestyLabel).length
  const chQ = useCachedFetch<{ ok?: boolean; at?: string; total?: number; listings?: ChannelListingT[]; error?: string }>(may('channels') ? CHANNELS_URL : null, { ttl: 10 * 60_000 })
  // The server keeps this picture for ten minutes and hands back an expired copy however old it is
  // while it rebuilds — so the morning's first open got last night's. An answer older than 20
  // minutes is asked for once more a few seconds later, when the rebuild has landed (2026-11-20).
  const chReasked = useRef(false)
  useEffect(() => {
    const at = Date.parse(String(chQ.data?.at || ''))
    if (chReasked.current || !Number.isFinite(at) || Date.now() - at < 20 * 60_000) return
    const t = setTimeout(() => { chReasked.current = true; chQ.refresh() }, 8000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chQ.data])
  // CLEAN-UP (Jon, 2026-11-20): 'delisted' (the channel's own page is gone — Capri 211 on Airbnb,
  // 2026-11-19) is the worst verdict there is, and this tile did not know it: such a listing was
  // counted under "live everywhere". It is broken, with suspended / failed / disconnected.
  const chBad = (chQ.data?.listings || []).filter(l => ['delisted', 'suspended', 'failed', 'disconnected', 'missing'].includes(l.verdict))
  const chTotal = Math.max(Number(chQ.data?.total) || 0, chBad.length)
  const chHard = chBad.filter(l => l.verdict !== 'missing').length
  const chMissing = chBad.length - chHard

  // ── who's working (Jon, 2026-10-05: "the Who's Working strip … should be at the top in one of the Today
  //    tabs, like all the other tab selectors") — the same lib/team-where read as Today › Team.
  const nowD = new Date()
  const fieldRows = t.team.rows.filter(p => p.field !== false)   // field team only — not CCS / office
  const teamRead = fieldRows.map(p => {
    const w = whereNow(p.tasks || [], nowD, p.clock)
    const bucket = w.kind === 'at' ? 'at' : w.kind === 'last' ? 'done' : w.tone === 'amber' ? 'quiet' : w.kind === 'still' || w.kind === 'heading' ? 'between' : (p.tasks || []).length ? 'none' : 'idle'
    const sh = shiftStatus(p.clock, p.shiftStartMin, p.shiftEndMin, nowD)
    return { p, w, bucket, shift: sh.key }
  })
  const shCount = (k: string) => teamRead.filter(x => x.shift === k).length
  const tmCount = (b: string) => teamRead.filter(x => x.bucket === b).length

  // ── cleans ──
  const cleans = t.cleans.rows.filter(c => c.status !== 'vendor' && c.status !== 'extended')   // done rows stay: the shared strip reads 'done' and draws no verbs
  const cDone = cleans.filter(c => c.status === 'done').length
  const cRun = cleans.filter(c => c.status === 'running').length
  const cTrouble = cleans.filter(c => c.status === 'late' || c.status === 'atRisk').length
  const cOpen = cleans.filter(c => c.status === 'open').length
  const cNobody = cleans.filter(c => c.status !== 'done' && !c.who).length
  const valueByUnit: Record<string, number> = {}
  for (const a of t.arrivals.rows) if (a.today) valueByUnit[a.unit] = Math.max(valueByUnit[a.unit] || 0, a.value)

  // ── inspections that matter ──
  const inspTasks = t.tasks.rows.filter(isInsp)
  const bigSoon = t.arrivals.rows.filter(a => a.big && a.inspection !== 'n/a' && (a.today || a.checkIn <= tomorrowOf(d.today)))
  const bigUnits = new Set(bigSoon.map(a => a.unit))
  const arrivalsInsp = bigSoon.filter(a => !inspTasks.some(x => x.taskId === a.inspectionTaskId))
  const iNeeded = inspTasks.length + arrivalsInsp.filter(a => a.inspection !== 'done').length
  const iDone = inspTasks.filter(x => x.state === 'done').length
  const iRun = inspTasks.filter(x => x.state === 'running').length
  const iNobody = inspTasks.filter(x => x.state !== 'done' && !x.who).length
  const iMissing = arrivalsInsp.filter(a => a.inspection === 'none').length
  const iSched = iNeeded - iDone - iRun - iNobody - iMissing
  const createFor = (resId: string) => live.find(i => i.key === 'insp:' + resId && i.action?.type === 'create_task') || null

  // ── maintenance ──
  const maint = t.tasks.rows.filter(x => isMaint(x) && !isInsp(x))
  const mDone = maint.filter(x => x.state === 'done').length
  const mRun = maint.filter(x => x.state === 'running').length
  const mNobody = maint.filter(x => x.state !== 'done' && !x.who).length
  const mUrgent = maint.filter(x => x.state !== 'done' && (x.prio === 'urgent' || x.prio === 'high')).length
  const mOpen = maint.length - mDone - mRun - mNobody

  // ── calls ──
  const w = calls?.welcome, rc = calls?.recovery
  // TODAY, NOT THE WEEK (Jon, 2026-10-02: "welcome calls should be what's due today, not the week,
  // same for recovery calls"). The tiles count the calls whose day is today — arrivals today for a
  // welcome call, arrivals/checkouts today for recovery — and the list shows those rows; the rest of
  // the 72-hour window is one line of context and lives on the Calls desk.
  const wToday = w ? w.rows.filter(r => r.today) : []
  const wTodayDone = wToday.filter(r => r.done).length
  const wOwedToday = wToday.length - wTodayDone
  const wLater = w ? w.rows.filter(r => !r.today && !r.done).length : 0
  const rcToday = rc ? rc.rows.filter(r => r.today) : []
  const rcTodayDone = rcToday.filter(r => r.done).length
  const rcLater = rc ? rc.rows.filter(r => !r.today && !r.done).length : 0

  const msgN = wait?.messages.n || 0, msgLate = wait?.messages.late || 0, missN = wait?.missed.n || 0
  const missVm = wait ? wait.missed.rows.filter(r => r.voicemail).length : 0
  const tiles: { key: Key; label: string; done: number; needed: number; segs: Seg[]; sub: string; title: string; state?: TileState; word?: string; big?: { value: string; unit: string; tone: string }; chipLabels?: Record<string, string> }[] = [
    { key: 'messages', label: 'Messages waiting', done: 0, needed: msgN, state: stateOf(waitQ), title: 'Guest messages still owed a reply: Guesty conversations and texts from a booked guest whose last word is the guest’s, in the last 72 hours (done and snoozed left out). Missed calls and voicemails are on the Missed calls tile. “From today” is the same count as “still waiting” at the top',
      big: { value: String(msgN), unit: 'waiting', tone: msgLate ? 'text-rose-700' : msgN ? 'text-amber-800' : 'text-slate-500' },
      segs: [{ label: 'past 1 hour', n: msgLate, cls: 'bg-rose-500', tone: 'rose', filter: 'late' }, { label: 'under 1 hour', n: Math.max(0, msgN - msgLate), cls: 'bg-amber-400', tone: 'amber', filter: 'new' }],
      sub: waitQ.error ? (denied(waitQ.error) ? 'not on your role' : 'could not read the inbox') : wait?.messages.error ? 'could not read the inbox' : msgN ? [msgLate ? msgLate + ' past 1 hour' : 'all under 1 hour', (wait?.messages.today ?? 0) + ' from today'].join(' · ') : 'nobody waiting' },
    { key: 'missed', label: 'Missed calls', done: 0, needed: missN, state: stateOf(waitQ), title: 'Numbers that called in the last 24 hours and were missed or hung up, with no answered call or call back since (Talkroute)',
      big: { value: String(missN), unit: missN === 1 ? 'to call back' : 'to call back', tone: missN ? 'text-rose-700' : 'text-slate-500' },
      segs: [{ label: 'left a voicemail', n: missVm, cls: 'bg-rose-500', tone: 'rose', filter: 'vm' }, { label: 'no voicemail', n: Math.max(0, missN - missVm), cls: 'bg-amber-400', tone: 'amber', filter: 'novm' }],
      sub: waitQ.error ? (denied(waitQ.error) ? 'not on your role' : 'could not read Talkroute') : wait?.missed.error ? 'could not read Talkroute' : missN ? [missVm ? missVm + ' left a voicemail' : '', (wait?.missed.today ?? 0) + ' from today', 'last 24 hours'].filter(Boolean).join(' · ') : 'none in 24 hours' },
    { key: 'team', label: 'Who’s working', done: shCount('on'), needed: teamRead.length, title: 'The field team today (housekeeping, supervisors, maintenance, inspectors — not CCS or office): on shift, clocked out, not clocked in, starting later, from Homebase — and where each one probably is, from Breezeway',
      big: { value: String(shCount('on') + shCount('scheduled')), unit: shCount('scheduled') && !shCount('on') ? 'scheduled' : 'on shift', tone: shCount('late') ? 'text-amber-800' : 'text-ink' },
      segs: [{ label: 'on shift', n: shCount('on'), cls: 'bg-emerald-500', tone: 'emerald', filter: 'on' }, { label: 'not clocked in', n: shCount('late'), cls: 'bg-amber-400', tone: 'amber', filter: 'late' }, { label: 'starting later', n: shCount('later') + shCount('scheduled'), cls: 'bg-sky-400', tone: 'sky', filter: 'later' }, { label: 'clocked out', n: shCount('out'), cls: 'bg-slate-400', tone: 'slate', filter: 'out' }, { label: 'no shift', n: shCount('noshift'), cls: 'bg-slate-200', tone: 'slate', filter: 'noshift' }],
      sub: [shCount('out') ? shCount('out') + ' clocked out' : '', shCount('late') ? shCount('late') + ' not clocked in' : '', tmCount('at') ? tmCount('at') + ' in a unit' : '', tmCount('quiet') ? tmCount('quiet') + ' quiet' : ''].filter(Boolean).join(' · ') || (teamRead.length ? 'nobody on shift yet' : 'nobody on today') },
    { key: 'cleans', label: 'Departure cleans', done: cDone, needed: cleans.length, title: 'Departure cleans on today’s board: done, in progress, not started, and the ones the clock says are late or at risk',
      segs: [{ label: 'done', n: cDone, cls: 'bg-emerald-500', tone: 'emerald', filter: 'done' }, { label: 'in progress', n: cRun, cls: 'bg-sky-400', tone: 'sky', filter: 'running' }, { label: 'not started', n: cOpen, cls: 'bg-slate-300', tone: 'slate', filter: 'open' }, { label: 'late / at risk', n: cTrouble, cls: 'bg-rose-500', tone: 'rose', filter: 'late' }],
      sub: 'excl. vendor & extended · ' + ([cRun ? cRun + ' in progress' : '', cOpen ? cOpen + ' not started' : '', cTrouble ? cTrouble + ' late/at risk' : '', cNobody ? cNobody + ' nobody on it' : ''].filter(Boolean).join(' · ') || (cleans.length ? 'all done' : 'none today')) },
    { key: 'insp', label: 'Inspections', done: iDone, needed: iNeeded, title: 'The inspections that matter: every inspection on today’s board, plus a big arrival today or tomorrow with nothing walking the unit',
      segs: [{ label: 'done', n: iDone, cls: 'bg-emerald-500', tone: 'emerald', filter: 'done' }, { label: 'in progress', n: iRun, cls: 'bg-sky-400', tone: 'sky', filter: 'running' }, { label: 'scheduled', n: Math.max(0, iSched), cls: 'bg-slate-300', tone: 'slate', filter: 'open' }, { label: 'unassigned', n: iNobody, cls: 'bg-amber-400', tone: 'amber', filter: 'unassigned' }, { label: 'missing', n: iMissing, cls: 'bg-rose-500', tone: 'rose', filter: 'missing' }],
      sub: [iNobody ? iNobody + ' unconfirmed' : '', iMissing ? iMissing + ' big arrival' + (iMissing === 1 ? '' : 's') + ' uncovered' : bigSoon.length ? bigSoon.length + ' big arrival' + (bigSoon.length === 1 ? '' : 's') + ' covered' : '', iRun ? iRun + ' in progress' : ''].filter(Boolean).join(' · ') || (iNeeded ? 'all walked' : 'no big arrivals') },
    { key: 'welcome', label: 'Welcome calls', done: wTodayDone, needed: wToday.length, state: stateOf(callsQ), title: 'Welcome calls for today’s arrivals — done against owed. The rest of the 72-hour window is on the Calls desk',
      segs: [{ label: 'done', n: wTodayDone, cls: 'bg-emerald-500', tone: 'emerald', filter: 'done' }, { label: 'still owed', n: wOwedToday, cls: 'bg-rose-500', tone: 'rose', filter: 'today' }],
      sub: callsQ.error || (calls && !calls.ok) ? (denied(callsQ.error) ? 'not on your role' : 'could not read the Calls desk') : w ? [wOwedToday ? wOwedToday + ' arriving today still owed' : (wToday.length ? 'today’s arrivals all called' : 'no arrivals today'), wLater ? wLater + ' more due in the next 3 days' : ''].filter(Boolean).join(' · ') : '' },
    { key: 'recovery', label: 'Recovery calls', done: rcTodayDone, needed: rcToday.length, state: stateOf(callsQ), title: 'Today’s calls into or out of a unit in review recovery (a 3★-or-under review with nothing good since): the pre-arrival call for an arrival today, the post-checkout call for a checkout today',
      segs: [{ label: 'done', n: rcTodayDone, cls: 'bg-emerald-500', tone: 'emerald', filter: 'done' }, { label: 'open', n: Math.max(0, rcToday.length - rcTodayDone), cls: 'bg-amber-400', tone: 'amber', filter: 'open' }],
      sub: callsQ.error && !calls ? (denied(callsQ.error) ? 'not on your role' : 'could not read the Calls desk') : calls?.recoveryFailed ? 'recovery scan failed — see the Calls desk' : rc ? [rcToday.filter(r => r.kind !== 'post').length ? rcToday.filter(r => r.kind !== 'post').length + ' arriving' : '', rcToday.filter(r => r.kind === 'post').length ? rcToday.filter(r => r.kind === 'post').length + ' checked out' : '', rcLater ? rcLater + ' more this week' : ''].filter(Boolean).join(' · ') || 'no recovery calls today' : '' },
    { key: 'maint', label: 'Maintenance', done: mDone, needed: maint.length, title: 'Today’s maintenance work in Breezeway: urgent and high first, then what nobody is on, open, in progress, done',
      segs: [{ label: 'done', n: mDone, cls: 'bg-emerald-500', tone: 'emerald', filter: 'done' }, { label: 'in progress', n: mRun, cls: 'bg-sky-400', tone: 'sky', filter: 'running' }, { label: 'open', n: Math.max(0, mOpen), cls: 'bg-slate-300', tone: 'slate', filter: 'open' }, { label: 'unassigned', n: mNobody, cls: 'bg-amber-400', tone: 'amber', filter: 'unassigned' }],
      sub: [mUrgent ? mUrgent + ' urgent/high' : '', mNobody ? mNobody + ' unassigned' : '', mRun ? mRun + ' in progress' : ''].filter(Boolean).join(' · ') || (maint.length ? 'all closed' : 'nothing on the board') },
    { key: 'unpaid', label: 'Unpaid', done: unpaidRows.length - uOpen, needed: unpaidRows.length, state: stateOf(unpaidQ),
      big: { value: money(uOwed), unit: unpaidRows.length ? 'owed · ' + unpaidRows.length + (unpaidRows.length === 1 ? ' stay' : ' stays') : 'nothing owed', tone: uToday ? 'text-rose-700' : unpaidRows.length ? 'text-ink' : 'text-emerald-700' },
      title: 'Money still owed by direct, VRBO and Google guests in house or arriving in the next 30 days (nearest first) — every other channel pays us itself. The bar is how far the chase has got',
      segs: [{ label: 'promised', n: uPromised, cls: 'bg-emerald-500', tone: 'emerald', filter: 'promised' }, { label: 'contacted', n: uContacted, cls: 'bg-sky-400', tone: 'sky', filter: 'contacted' }, { label: 'disputed', n: uDisputed, cls: 'bg-rose-500', tone: 'rose', filter: 'disputed' }, { label: 'to chase', n: uOpen, cls: 'bg-slate-300', tone: 'slate', filter: 'open' }, { label: 'in 48h grace', n: uGrace, cls: 'bg-slate-100', tone: 'slate', filter: 'grace' }],
      sub: unpaidQ.error ? (denied(unpaidQ.error) ? 'not on your role' : 'could not read the folios') : unpaidRows.length ? [uToday ? uToday + ' to collect today' : '', uWeek ? uWeek + ' arrive ≤7d' : '', uLater ? uLater + ' within 30d' : '', uOpen ? uOpen + ' to chase' : 'all chased', uGrace ? uGrace + ' in 48h grace' : ''].filter(Boolean).join(' · ') : 'direct, VRBO and Google all paid (30 days)' },
    { key: 'glitches', label: 'Glitches', done: glCovered, needed: gl.open, title: 'Open guest issues: past due, with no Breezeway task yet, and the ones with a task and an owner',
      big: { value: String(gl.open), unit: 'open', tone: gl.overdue ? 'text-rose-700' : gl.open ? 'text-ink' : 'text-emerald-700' },
      segs: [{ label: 'on it', n: glCovered, cls: 'bg-emerald-500', tone: 'emerald', filter: 'covered' }, { label: 'no task', n: gl.noTask, cls: 'bg-amber-400', tone: 'amber', filter: 'notask' }, { label: 'overdue', n: gl.overdue, cls: 'bg-rose-500', tone: 'rose', filter: 'overdue' }],
      sub: gl.open ? [gl.overdue ? gl.overdue + ' overdue' : 'none overdue', gl.noTask ? gl.noTask + ' without a task' : ''].filter(Boolean).join(' · ') : 'no open glitches' },
    { key: 'claims', label: 'Claims', done: clOk, needed: cl.open, title: 'Damage claims in flight: the filing countdown per channel, the ones due soon first',
      big: { value: String(cl.open), unit: 'open', tone: cl.dueSoon ? 'text-rose-700' : cl.open ? 'text-ink' : 'text-emerald-700' },
      segs: [{ label: 'on track', n: clOk, cls: 'bg-emerald-500', tone: 'emerald', filter: 'ok' }, { label: 'due soon', n: cl.dueSoon, cls: 'bg-rose-500', tone: 'rose', filter: 'due' }],
      sub: cl.open ? [cl.dueSoon ? cl.dueSoon + ' due within 3 days' : 'nothing due soon', cl.review ? cl.review + ' in review' : ''].filter(Boolean).join(' · ') : 'no open claims' },
    { key: 'lostfound', label: 'Lost & Found', done: lfN.withguest, needed: lfRows.length, state: stateOf(lfQ), title: 'Found items still open: no stay attached yet, guest still to contact, with the guest (contacted, claimed, shipping), and past the hold window',
      // ONE CLEAR THING (2026-11-20): the items a person still has to move, not "with guest / open".
      big: { value: String(lfN.nostay + lfN.contact), unit: lfRows.length ? 'to action · ' + lfRows.length + ' open' : 'nothing open', tone: lfN.nostay ? 'text-rose-700' : lfN.contact ? 'text-amber-800' : 'text-emerald-700' },
      segs: [{ label: 'with guest', n: lfN.withguest, cls: 'bg-emerald-500', tone: 'emerald', filter: 'withguest' }, { label: 'no stay yet', n: lfN.nostay, cls: 'bg-rose-500', tone: 'rose', filter: 'nostay' }, { label: 'contact guest', n: lfN.contact, cls: 'bg-amber-400', tone: 'amber', filter: 'contact' }, { label: 'hold ended', n: lfN.holdover, cls: 'bg-slate-400', tone: 'slate', filter: 'holdover' }],
      sub: lfQ.error && !lfQ.data ? (denied(lfQ.error) ? 'not on your role' : 'could not read Lost & Found') : lfRows.length ? [lfN.nostay ? lfN.nostay + ' with no stay' : '', lfN.contact ? lfN.contact + ' to contact' : '', lfN.holdover ? lfN.holdover + ' past the hold' : '', !lfN.nostay && !lfN.contact ? 'every item is with its guest' : ''].filter(Boolean).join(' · ') : 'nothing open' },
    { key: 'reviews', label: 'Reviews', done: rvDone.length, needed: rvAll.length, state: stateOf(rvQ),
      // ONE CLEAR THING (2026-11-20): how many are waiting on a reply. "Reviews responded 212 / 240 done"
      // made the reader subtract, and its title was cut off ("REVIEWS RESPOND…").
      big: { value: String(rvWait.length), unit: 'to answer', tone: rvLow.length ? 'text-amber-800' : rvWait.length ? 'text-ink' : 'text-emerald-700' },
      title: 'Reviews from the last 60 days: answered publicly (or set aside) against the ones still waiting on a reply — low scores first',
      segs: [{ label: 'responded', n: rvDone.length, cls: 'bg-emerald-500', tone: 'emerald', filter: 'done' }, { label: '3★ or under', n: rvLow.length, cls: 'bg-rose-500', tone: 'rose', filter: 'low' }, { label: 'waiting', n: Math.max(0, rvWait.length - rvLow.length), cls: 'bg-amber-400', tone: 'amber', filter: 'wait' }],
      sub: rvQ.error ? (denied(rvQ.error) ? 'not on your role' : 'could not read the reviews') : rvAll.length ? [rvLow.length ? rvLow.length + ' at 3★ or under' : '', rvDone.length + ' of ' + rvAll.length + ' answered in 60 days'].filter(Boolean).join(' · ') : 'no reviews in 60 days' },
    { key: 'notices', label: 'Front-desk notices', done: ntC.sentToday, needed: ntToday.length, state: stateOf(ntQ), word: 'sent', title: 'Arrival notices the buildings need today (Elser’s registration form first): sent against to send, late ones first',
      segs: [{ label: 'sent', n: ntC.sentToday, cls: 'bg-emerald-500', tone: 'emerald', filter: 'sent' }, { label: 'late', n: ntC.late, cls: 'bg-rose-500', tone: 'rose', filter: 'late' }, { label: 'due', n: ntC.due, cls: 'bg-amber-400', tone: 'amber', filter: 'due' }, { label: 'to send', n: Math.max(0, ntC.toSend - ntC.late - ntC.due), cls: 'bg-slate-300', tone: 'slate', filter: 'open' }],
      sub: ntQ.error ? (denied(ntQ.error) ? 'not on your role' : 'could not read the notices') : ntToday.length ? [ntC.toSend ? ntC.toSend + ' to send' : 'all sent', ntC.late ? ntC.late + ' late' : '', ntC.blocked ? ntC.blocked + ' with no recipient' : ''].filter(Boolean).join(' · ') : 'none needed today' },
    { key: 'checks', label: 'ID & deposits', done: gcN('done'), needed: gcRows.length, state: stateOf(gcQ), word: 'ready', title: 'Arrivals in the next 7 days whose channel asks us to verify ID (Vrbo, Direct, Google) or collect a security deposit (Expedia): guests ready against guests arriving, today first. A guest is ready when everything their channel asks for is in — ID, selfie, deposit. An ID is verified when its photo reads as the booking\'s guest, when the desk closes it by hand, or when “verified” is ticked on the booking in Guesty; a photo that does not read as the guest is flagged to check',
      segs: [{ label: 'ready', n: gcN('done'), cls: 'bg-emerald-500', tone: 'emerald', filter: 'done' }, { label: 'ID to look at', n: gcN('check'), cls: 'bg-rose-600', tone: 'rose', filter: 'check' }, { label: 'need ID', n: gcN('id'), cls: 'bg-amber-400', tone: 'amber', filter: 'id' }, { label: 'need deposit', n: gcN('deposit'), cls: 'bg-amber-500', tone: 'amber', filter: 'deposit' }, { label: 'deposit to release', n: gcN('release'), cls: 'bg-rose-500', tone: 'rose', filter: 'release' }],
      sub: gcQ.error ? (/migration/.test(gcQ.error) ? 'needs migration 145' : denied(gcQ.error) ? 'not on your role' : 'could not read') : gcRows.length ? [gcTodayOpen ? gcTodayOpen + ' arriving today not ready' : 'today’s arrivals ready', gcN('check') ? gcN('check') + ' ID to look at' : '', gcN('release') ? gcN('release') + ' to release' : ''].filter(Boolean).join(' · ') : 'nothing owed this week' },
    { key: 'blocked', label: 'Blocked units', done: 0, needed: blRuns.length, state: stateOf(blQ), title: 'Units out of service on the calendar: off right now, starting within a week, and later — with the block note',
      big: { value: String(blLive), unit: 'off today', tone: blNew ? 'text-rose-700' : blBlank ? 'text-amber-800' : blLive ? 'text-ink' : 'text-emerald-700' },
      segs: [{ label: 'new in 48h', n: blNew, cls: 'bg-rose-500', tone: 'rose', filter: 'new' }, { label: 'standing', n: blLive - blNew, cls: 'bg-slate-400', tone: 'slate', filter: 'live' }, { label: 'within 7 days', n: blSoon, cls: 'bg-amber-400', tone: 'amber', filter: 'soon' }, { label: 'later', n: blLater, cls: 'bg-slate-300', tone: 'slate', filter: 'later' }],
      sub: blQ.error ? (denied(blQ.error) ? 'not on your role' : 'could not read the calendar') : blRuns.length ? [blLive ? blLive + ' off now' : 'none off now', blNew ? blNew + ' new in 48h' : '', blBlank ? blBlank + ' with no reason' : '', blSoon ? blSoon + ' starting this week' : '', blQ.data?.nightsBlocked ? blQ.data.nightsBlocked + ' nights blocked in 30d' : ''].filter(Boolean).join(' · ') : 'nothing blocked in the next 30 days' },
    { key: 'channels', label: 'Channels', done: Math.max(0, chTotal - chBad.length), needed: chTotal, state: stateOf(chQ), title: 'Every active listing against the major channels: live, or broken (page removed / suspended / failed / disconnected), or simply not listed on one',
      big: { value: String(chHard), unit: chHard === 1 ? 'listing broken' : 'listings broken', tone: chHard ? 'text-rose-700' : chBad.length ? 'text-amber-800' : 'text-emerald-700' },
      segs: [{ label: 'live everywhere', n: Math.max(0, chTotal - chBad.length), cls: 'bg-emerald-500', tone: 'emerald', filter: 'live' }, { label: 'not on a channel', n: chMissing, cls: 'bg-amber-400', tone: 'amber', filter: 'missing' }, { label: 'broken', n: chHard, cls: 'bg-rose-500', tone: 'rose', filter: 'hard' }],
      sub: chQ.error ? (denied(chQ.error) ? 'not on your role' : 'could not read channel health') : chTotal ? [chHard ? 'removed, suspended, failed or disconnected' : 'nothing broken', chMissing ? chMissing + ' not on every major channel' : ''].filter(Boolean).join(' · ') : 'no channel snapshot yet' },
  ]

  // ── the open list ──
  const items = useMemo<Item[]>(() => {
    if (!open) return []
    const out: Item[] = []
    if (open === 'team') for (const x of teamRead) {
      const st = x.shift === 'scheduled' ? 'later' : x.shift
      out.push({ key: 'tm:' + x.p.person, state: st, sort: (({ on: 0, late: 2, later: 3, out: 4, noshift: 5 } as Record<string, number>)[st] ?? 6) + (x.bucket === 'quiet' ? -0.5 : 0), node: <TeamRow p={x.p} /> })
    }
    if (open === 'cleans') for (const c of cleans) {
      const state = c.status === 'late' || c.status === 'atRisk' ? 'late' : c.status
      out.push({ key: c.taskId, state, taskId: c.taskId, who: c.who, sort: c.status === 'late' ? 0 : c.status === 'atRisk' ? 1 : !c.who ? 2 : c.status === 'open' ? 3 : c.status === 'running' ? 4 : 9, node: <CleanRow c={c} value={valueByUnit[c.unit] || 0} roster={roster} canAssign={can.assign} onChanged={onChanged} /> })
    }
    if (open === 'insp') {
      for (const x of inspTasks) out.push({ key: x.taskId, state: x.state === 'done' ? 'done' : x.state === 'running' ? 'running' : !x.who ? 'unassigned' : 'open', taskId: x.taskId, who: x.who, sort: x.state === 'done' ? 9 : !x.who ? 1 : x.late ? 0 : x.state === 'running' ? 4 : 3, node: <InspectionTaskRow t={x} big={bigUnits.has(x.unit)} roster={roster} canAssign={can.plan} onChanged={onChanged} /> })
      for (const a of arrivalsInsp) out.push({ key: 'arr:' + a.reservationId, state: a.inspection === 'none' ? 'missing' : a.inspection === 'done' ? 'done' : 'open', sort: a.inspection === 'none' ? (a.today ? 0 : 2) : 8, node: <ArrivalInspectionRow a={a} create={createFor(a.reservationId)} canCreate={can.plan} onChanged={onChanged} /> })
    }
    if (open === 'maint') for (const x of maint) out.push({ key: x.taskId, state: x.state === 'done' ? 'done' : x.state === 'running' ? 'running' : !x.who ? 'unassigned' : 'open', taskId: x.taskId, who: x.who, sort: x.state === 'done' ? 9 : (x.prio === 'urgent' ? 0 : x.prio === 'high' ? 1 : 3) + (!x.who ? 0 : 0.5) + (x.late ? -0.25 : 0) + (x.state === 'running' ? 2 : 0), node: <MaintRow t={x} roster={roster} canAssign={can.assign} onChanged={onChanged} /> })
    if (open === 'welcome' && w) for (const r of w.rows.filter(x => x.today)) out.push({ key: r.id, state: r.done ? 'done' : r.today ? 'today' : 'open', sort: r.done ? 9 : r.today ? (r.mandatory ? 0 : 1) : 3, node: <DayCallRowView r={r} canLog={can.calls || !!calls?.canEdit} callers={calls?.callers || []} onChanged={changed} /> })
    if (open === 'glitches') for (const g of gl.rows) out.push({ key: 'gl:' + g.id, state: g.overdue ? 'overdue' : !g.hasTask ? 'notask' : 'covered', sort: g.overdue ? 0 : !g.hasTask ? 1 : 3, node: <GlitchRow g={g} canEdit={can.plan} canApprove={can.glitchApprove} onChanged={onChanged} /> })
    if (open === 'claims') for (const c of cl.rows) out.push({ key: 'cl:' + c.id, state: c.daysLeft != null && c.daysLeft <= 3 ? 'due' : 'ok', sort: c.daysLeft ?? 999, node: <Row dot={c.daysLeft != null && c.daysLeft <= 3 ? 'rose' : null} title={c.unit + (c.guest ? ' · ' + c.guest : '')} tags={<>{<Tag tone={c.daysLeft != null && c.daysLeft <= 3 ? 'rose' : 'slate'}>{c.daysLeft != null ? (c.daysLeft <= 0 ? 'due today' : c.daysLeft + 'd left') : c.stageLabel}</Tag>}{c.amount != null && <Tag>{money(c.amount)}</Tag>}</>} meta={[c.stageLabel, c.waitingOn ? 'waiting on ' + c.waitingOn : ''].filter(Boolean).join(' · ')} actions={<Link href={'/claims/' + c.id} prefetch={false} className={GHOST}>Open</Link>} /> })
    if (open === 'lostfound') for (const r of lfRows) { const st = lfState(r); out.push({ key: 'lf:' + r.id, state: st, sort: st === 'nostay' ? 0 : st === 'contact' ? 1 : st === 'holdover' ? 2 : 5, node: <Row dot={st === 'nostay' ? 'rose' : null} title={r.item + ' · ' + r.unit} tags={<>{st === 'nostay' ? <Tag tone="rose">no stay yet</Tag> : st === 'contact' ? <Tag tone="amber">contact guest</Tag> : st === 'holdover' ? <Tag>hold ended</Tag> : <Tag tone="emerald">{r.status}</Tag>}{r.guest_name ? <Tag>{r.guest_name}</Tag> : null}</>} meta={'found ' + lfAge(r) + 'd ago' + (r.storage_location ? ' · ' + r.storage_location : '')} actions={<Link href={'/lost-found?item=' + r.id} prefetch={false} className={GHOST}>Open</Link>} /> }) }
    if (open === 'reviews') for (const r of rvAll) { const f = fiveStar(r.rating, r.channel); const low = f != null && f <= 3; const done = r.hasReply || r.dismissed; out.push({ key: 'rv:' + r.id, state: done ? 'done' : low ? 'low' : 'wait', sort: done ? 9 : low ? 0 : 2, node: <Row dot={null} title={(r.guest || 'Guest') + (r.listing_name ? ' · ' + r.listing_name : '')} tags={<>{f != null && <Tag tone={low ? 'brand' : 'slate'}>{f}★</Tag>}<Tag>{String(r.channel || '').replace(/airbnb2?/i, 'Airbnb').replace(/bookingcom/i, 'Booking')}</Tag>{done ? <Tag tone="emerald">{r.hasReply ? 'responded' : 'set aside'}</Tag> : <Tag tone="amber">waiting</Tag>}</>} meta={new Date(r.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })} actions={!done ? <Link href="/reviews" prefetch={false} className={DARK}>Reply</Link> : null} /> }) }
    if (open === 'notices') for (const n of ntToday) out.push({ key: 'nt:' + n.id, state: n.sent_at ? 'sent' : n.urgency === 'late' ? 'late' : n.urgency === 'due' ? 'due' : 'open', sort: n.sent_at ? 9 : n.urgency === 'late' ? 0 : n.urgency === 'due' ? 1 : 3, node: <Row dot={!n.sent_at && n.urgency === 'late' ? 'rose' : null} title={n.guest_name} tags={<>{n.propertyName && <Tag tone="violet">{n.propertyName}</Tag>}{!n.sent_at && n.portal && <Tag tone="violet" title="This building takes registrations on its own portal. Open for the link and the details to copy.">{TASK_LABEL[n.portal.task]}</Tag>}{n.sent_at ? <Tag tone="emerald">{n.portal ? 'registered' : 'sent'}{n.sent_by ? ' · ' + n.sent_by : ''}</Tag> : n.urgency === 'late' ? <Tag tone="rose">late</Tag> : n.urgency === 'due' ? <Tag tone="amber">due now</Tag> : null}{!n.sent_at && n.hasRecipient === false && <Tag tone="amber">no recipient</Tag>}</>} meta={'Unit ' + n.unit_no + ' · arrives ' + String(n.arrival_date).slice(5)} actions={<>{!n.sent_at && <Link href="/reservation-emails" prefetch={false} className={GHOST}>Open</Link>}{!n.sent_at && <button onClick={() => sendNotice(n.id)} disabled={ntBusy === n.id} className={DARK}>{ntBusy === n.id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} {n.portal ? TASK_DONE[n.portal.task] : 'Sent'}</button>}</>} /> })
    if (open === 'checks') for (const r of gcRows) {
      // ONE CHIP, ONE BUTTON (Jon, 2026-11-16: "This is so noisy"): the next step in plain words, the
      // facts in grey, one button for the next action — everything else is under Details.
      const st = checkStatus(r, d.today)
      const openUrl = (url: string) => { try { window.open(url, '_blank', 'noopener') } catch { /* blocked */ } }
      const canEdit = !!gcQ.data?.canEdit
      const b = gcBusy.startsWith(r.reservationId)
      const isOpen = gcOpen === r.reservationId
      const toggle = () => setGcOpen(isOpen ? '' : r.reservationId)
      const primary = !canEdit ? null
        : st.state === 'mismatch' || st.state === 'look' ? (!isOpen ? <button onClick={toggle} className={DARK}><Eye size={12} /> Review ID</button> : null)
        : st.state === 'release' ? <button onClick={() => setCheck(r.reservationId, { deposit_status: 'released' })} disabled={!!gcBusy} className={DARK}><Check size={12} /> Released</button>
        : st.state === 'todo' && st.idOpen && !r.idLinkSentAt ? <button onClick={() => sendCheckLink(r.reservationId)} disabled={b} className={DARK}>{b ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Send ID link</button>
        : st.state === 'todo' && st.depOpen ? <Link href="/welcome-calls?tab=checks" className={DARK}><Check size={12} /> Take deposit</Link>
        : null
      const state = gcStateOf(r)
      out.push({ key: 'gc:' + r.reservationId, state, sort: (state === 'done' ? 9 : st.urgent || state === 'check' ? 0 : 2) + (r.checkIn > d.today ? 0.5 : 0), node: <Row dot={checkDot(st)} title={<button onClick={toggle} className="text-left hover:text-brand-700 hover:underline" title="Show the booking, the ID, selfie and check-in form">{r.guest}<span className="font-normal text-muted"> · {r.unit}</span></button>}
        tags={<CheckChip s={st} r={r} />}
        meta={checkFacts(r, d.today)}
        actions={<>{primary}<button onClick={toggle} className={isOpen ? DARK : GHOST} aria-expanded={isOpen} title="Every action, the ID, selfie and check-in form"><ChevronDown size={12} className={isOpen ? 'rotate-180' : ''} /> Details</button></>}>
        <IdCheckWhy r={r} />
        {st.state !== 'done' && !isOpen && <ThreadThumbs r={r} onOpen={openUrl} />}
        {isOpen && <MoreActions>
          <IdActions r={r} canEdit={canEdit} busy={b} ghost={GHOST} dark={DARK}
            onPatch={(patch) => setCheck(r.reservationId, patch)} onSendLink={() => sendCheckLink(r.reservationId)}
            onView={which => viewCheckPhoto(r.reservationId, which)} onRecheck={() => setCheck(r.reservationId, { recheck: true })}
            byHand={gcByHand === r.reservationId} setByHand={v => setGcByHand(v ? r.reservationId : '')} />
          {canEdit && st.depOpen && <Link href="/welcome-calls?tab=checks" className={GHOST}><Check size={12} /> Take deposit</Link>}
          {canEdit && st.depOpen && <button onClick={() => setCheck(r.reservationId, { deposit_status: 'waived' })} disabled={!!gcBusy} className={GHOST} title="No deposit for this stay">Waive deposit</button>}
          {canEdit && r.depositStatus === 'captured' && st.state !== 'release' && <button onClick={() => setCheck(r.reservationId, { deposit_status: 'released' })} disabled={!!gcBusy} className={GHOST}><Check size={12} /> Released</button>}
          <a href={r.guestyUrl} target="_blank" rel="noreferrer" className={GHOST} title="Open this reservation in Guesty">Guesty</a>
          <Link href="/welcome-calls?tab=checks" className={GHOST} title="The ID & deposits desk">Desk</Link>
        </MoreActions>}
        {isOpen && <CheckDetails r={r} onOpen={openUrl} />}
        {gcByHand === r.reservationId && canEdit && <ByHandStrip r={r} busy={b} ghost={GHOST} dark={DARK} field="rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-brand-400" onClose={() => setGcByHand('')} onPatch={async (patch) => { await setCheck(r.reservationId, patch); setGcByHand('') }} />}
      </Row> })
    }
    if (open === 'blocked') for (const r of blRuns) out.push({ key: 'bl:' + r.listingId + r.from, state: blIsNew(r) ? 'new' : r.live ? 'live' : r.startsInDays <= 7 ? 'soon' : 'later', sort: blIsNew(r) ? -1 : r.live ? 0 : r.startsInDays, node: <Row dot={blIsNew(r) ? 'rose' : null} title={r.unit} tags={<><Tag>{r.building}</Tag><Tag tone={blIsNew(r) ? 'rose' : r.live ? 'slate' : r.startsInDays <= 7 ? 'amber' : 'slate'}>{blIsNew(r) ? 'new · off now' : r.live ? 'off now' : 'in ' + r.startsInDays + 'd'}</Tag><Tag>{r.nights}{r.openEnded ? '+' : ''} night{r.nights === 1 ? '' : 's'}</Tag></>} meta={[r.from.slice(5) + ' → ' + (r.openEnded ? (r.blockEnd ? r.blockEnd.slice(5) + ' (Guesty)' : '?') : r.to.slice(5)), r.guestyLabel ? 'Guesty: ' + r.guestyLabel : r.reason, r.note].filter(Boolean).join(' · ')} actions={<Link href="/blocked" prefetch={false} className={GHOST}>Manage</Link>} /> })
    if (open === 'channels') for (const l of chBad) out.push({ key: 'ch:' + l.id, state: l.verdict === 'missing' ? 'missing' : 'hard', sort: l.verdict === 'missing' ? 2 : 0, node: <Row dot={l.verdict !== 'missing' ? 'rose' : null} title={l.name} tags={<><Tag>{l.building}</Tag><Tag tone={l.verdict === 'missing' ? 'amber' : 'rose'}>{l.verdict === 'delisted' ? 'page removed' : l.verdict === 'missing' ? 'not connected' : l.verdict}</Tag>{l.missingMajor.map(k => <Tag key={k}>not on {k.replace(/airbnb2?/i, 'Airbnb').replace(/bookingcom/i, 'Booking.com')}</Tag>)}</>} meta={Object.entries(l.cells || {}).filter(([, c]) => c.verdict !== 'live').map(([k, c]) => k + ': ' + (c.status || c.verdict)).join(' · ')} actions={<Link href="/channels" prefetch={false} className={GHOST}>Channels</Link>} /> })
    if (open === 'unpaid') for (const r of unpaidRows) out.push({ key: 'unpaid:' + r.id, state: r.inGrace && r.tracking.status === 'open' ? 'grace' : r.tracking.status, sort: (r.bucket === 'in_house' ? 0 : r.bucket === 'today' ? 1 : 2) + (r.tracking.status === 'open' ? 0 : 0.5), node: <UnpaidRow r={r} today={unpaidQ.data?.today || d.today} canEdit={!!unpaidQ.data?.canEdit} onPatch={onUnpaidPatch} simple /> })
    if (open === 'messages' && wait) for (const m of wait.messages.rows) {
      const from = m.awaitingSince || m.since
      const late = nowMs - Date.parse(from) > WAIT_LATE_MS
      out.push({ key: 'msg:' + m.key, state: late ? 'late' : 'new', sort: Date.parse(from) || 0, node: <Row dot={late ? 'rose' : null} title={m.name + (m.unit ? ' · ' + m.unit : '')} tags={<><Tag tone={late ? 'rose' : 'amber'}>waiting {waited(from, nowMs)}</Tag>{m.channel ? <Tag>{m.channel}</Tag> : null}</>} actions={<Link href={m.href} prefetch={false} className={DARK}>Reply</Link>} /> })
    }
    if (open === 'missed' && wait) for (const c of wait.missed.rows) out.push({ key: 'miss:' + c.number, state: c.voicemail ? 'vm' : 'novm', sort: -Date.parse(c.at) || 0, node: <Row dot={c.voicemail ? 'rose' : null} title={(c.name || c.display) + (c.unit ? ' · ' + c.unit : '')} tags={<><Tag tone="rose">{waited(c.at, nowMs)} ago</Tag>{c.tries > 1 ? <Tag>{c.tries} tries</Tag> : null}{c.voicemail ? <Tag tone="amber">voicemail</Tag> : null}{!c.reservationId ? <Tag>no booking match</Tag> : null}</>} meta={c.name ? c.display : undefined} actions={<><a href={'tel:+1' + c.number} className={DARK}>Call back</a><Link href={c.href} prefetch={false} className={GHOST}>Thread</Link></>} /> })
    if (open === 'recovery' && rc) for (const r of rc.rows.filter(x => x.today)) out.push({ key: r.kind + r.id, state: r.done ? 'done' : 'open', sort: r.done ? 9 : r.today ? 0 : 2, node: <DayCallRowView r={r} canLog={can.calls || !!calls?.canEdit} callers={calls?.callers || []} onChanged={changed} /> })
    return out.sort((a, b) => a.sort - b.sort)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, d, teamRead.length, calls, roster, can.assign, can.plan, can.calls, unpaidQ.data, unpaidPatch, lfQ.data, rvQ.data, ntQ.data, ntBusy, gcQ.data, gcBusy, gcOpen, gcByHand, blQ.data, chQ.data, waitQ.data])

  const tile = tiles.find(x => x.key === open) || null
  const chips: { filter: string; label: string; n: number }[] = !tile ? []
    : tile.chipLabels ? Object.entries(tile.chipLabels).map(([f, label]) => ({ filter: f, label, n: items.filter(i => i.state === f).length })).filter(c => c.n > 0)
    : tile.segs.filter(s => s.n > 0)
  const pick = filter !== 'all' && chips.some(c => c.filter === filter) ? filter : 'all'
  const shown = pick === 'all' ? items : items.filter(i => i.state === pick)
  // SPEED (Jon, 2026-11-20): the open list sits in a 520px scroller, so about ten rows are ever in
  // view — but all of them were mounted (78 cleans today, each with its Assign · Done · Nudge ·
  // Comments strip: a few thousand of the page's ~5,800 DOM nodes). The first 24 mount; the rest
  // mount as the list is scrolled. Same rows, same order, no "show more" to press.
  const [listLimit, setListLimit] = useState(LIST_PAGE)
  useEffect(() => { setListLimit(LIST_PAGE) }, [open, pick])
  const onListScroll = (e: UIEvent<HTMLDivElement>) => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 480) setListLimit(l => (l < shown.length ? l + LIST_PAGE : l)) }
  const nudgeIds = shown.filter(i => i.taskId && i.who && i.state !== 'done').map(i => i.taskId as string)
  const nudgePeople = new Set(shown.filter(i => i.taskId && i.who && i.state !== 'done').map(i => i.who)).size
  const toggle = (k: Key) => {
    // The Unpaid tile points at the list already on the page (under the checklist) rather than opening a second copy.
    touched.current = true; setOpen(k); setFilter('all')
  }
  const headline = !tile ? '' : tile.state ? (tile.state === 'loading' ? 'reading…' : 'could not read') : (tile.key === 'messages' ? tile.needed + ' waiting' : tile.key === 'missed' ? tile.needed + ' to call back' : tile.key === 'lostfound' ? tile.needed + ' open' : tile.key === 'team' ? teamRead.length + ' field team · ' + shCount('on') + ' on shift · ' + shCount('out') + ' clocked out · ' + tmCount('at') + ' in a unit' : tile.key === 'unpaid' ? money(uOwed) + ' owed · ' + tile.done + ' of ' + tile.needed + ' contacted' : tile.key === 'glitches' || tile.key === 'claims' ? tile.needed + ' open' : tile.key === 'reviews' ? (tile.needed - tile.done) + ' to answer · ' + tile.done + ' of ' + tile.needed + ' answered in 60 days' : tile.key === 'blocked' ? tile.needed + ' blocks in 30 days' : tile.key === 'channels' ? chHard + ' broken · ' + chMissing + ' not on every channel' : tile.key === 'checks' ? items.filter(i => i.state === 'done').length + ' of ' + items.length + ' guests ready' : tile.key === 'notices' ? tile.done + ' of ' + tile.needed + ' sent' : tile.done + ' of ' + tile.needed + ' done')

  // ── OPS HEALTH (Jon, 2026-10-05: "a scorecard for the today board, like health of our operations").
  // One number from the same counts as the tiles — lib/ops-health — so it can never say something a
  // tile does not. Glitches and rooms-ready-by-4pm carry half the weight between them.
  const nowMin = (() => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date()); const h = Number(p.find(x => x.type === 'hour')?.value || 0), m = Number(p.find(x => x.type === 'minute')?.value || 0); return (h % 24) * 60 + m })()
  const sameDayRows = cleans.filter(c => c.sameDay)

  // ── NEEDS YOU NOW (revamp PR 2): the same reads as the tiles, through the rules in lib/today-needs ──
  const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000)
  const needs = buildNeeds({
    nowMin,
    cleans: cleans.map(c => ({ taskId: c.taskId, unit: c.unit, who: c.who, status: c.status, arrivingAt: c.arrivingAt, sameDay: c.sameDay })),
    glitches: gl.rows.map(g => {
      const n = nextStep({ status: g.status, breezeway_task_id: g.hasTask ? 'task' : null, task_status: g.taskStatus, due_date: g.due, assignee: g.assignee }, d.today)
      return { id: g.id, unit: g.unit, issue: g.issue, overdue: g.overdue, status: g.status, dueDays: g.due ? Math.max(1, dayDiff(String(g.due).slice(0, 10), d.today)) : null, next: n ? { text: n.text, who: n.who } : null }
    }),
    refunds: { n: gl.rows.filter(g => laneKey(g.status) === 'refund').length, total: 0 },
    claims: cl.rows.map(c => ({ id: c.id, unit: c.unit, daysLeft: c.daysLeft, stageLabel: c.stageLabel })),
    calls: { welcomeOwed: wOwedToday, recoveryOwed: Math.max(0, rcToday.length - rcTodayDone), loaded: !!calls },
    unpaid: unpaidRows.map(r => ({ id: r.id, unit: r.unit, bucket: r.bucket, open: r.tracking.status === 'open', inGrace: !!r.inGrace, balance: r.balance })),
    inspections: { missingToday: arrivalsInsp.filter(a => a.inspection === 'none' && a.today).map(a => a.unit), missingTomorrow: arrivalsInsp.filter(a => a.inspection === 'none' && !a.today).length, nobody: iNobody },
    notices: { late: ntC.late, due: ntC.due },
    reviews: { low: rvLow.length, loaded: !!rvQ.data },
    lostFound: { noStay: lfN.nostay, contact: lfN.contact },
    blocked: { newNoNote: blRuns.filter(r => blIsNew(r) && !r.note && !r.guestyLabel).length },
    channels: { hard: chHard },
    maintenance: { urgentNobody: maint.filter(x => x.state !== 'done' && !x.who && (x.prio === 'urgent' || x.prio === 'high')).length },
  })
  const health = opsHealth({
    nowMin,
    cleans: { total: cleans.length, done: cDone, late: cleans.filter(c => c.status === 'late').length, atRisk: cleans.filter(c => c.status === 'atRisk').length, nobody: cNobody, sameDay: sameDayRows.length, sameDayDone: sameDayRows.filter(c => c.status === 'done').length, sameDayTrouble: sameDayRows.filter(c => c.status === 'late' || c.status === 'atRisk').length },
    glitches: { open: gl.open, overdue: gl.overdue, noTask: gl.noTask, awaitingApproval: gl.rows.filter(r => r.status === 'manager_review').length },
    maint: { open: maint.length - mDone, urgentOpen: mUrgent, nobody: mNobody },
    insp: { needed: iNeeded, done: iDone, nobody: iNobody, missingBig: iMissing },
    calls: { todayOwed: wOwedToday, todayDone: wTodayDone, recoveryOwed: Math.max(0, rcToday.length - rcTodayDone), recoveryDone: rcTodayDone, loaded: !!calls },
    notices: { toSend: ntC.toSend, late: ntC.late },
    reviews: { waiting: rvWait.length, lowWaiting: rvLow.length },
    checklist: { total: 0, done: 0, late: 0 },   // the checklist left the Today strip (2026-11-05); it no longer moves the score
    claims: { open: cl.open, dueSoon: cl.dueSoon, review: cl.review },
    unpaid: { open: uOpen, today: unpaidRows.filter(r => r.tracking.status === 'open' && (r.bucket === 'in_house' || r.bucket === 'today')).length },
  })

  // ── THE TODAY PLAN (Jon, 2026-10-21: "I like individual tabs, but ok to have a single area where you
  // can see it" the way it was laid out): the same numbers as the tiles, read as one list in four
  // parts — right now, reach out today (future guests too), office, and the standing background.
  // Each line opens its tile below. A line at zero reads as done instead of disappearing.
  // LEARNING (Jon, 2026-11-30: "add Eve learning tab on Today page. This will be a KPI where the team will
  // be required to teach Eve"). A third view beside By team and Today plan, for Customer Care, Ops and
  // Admin; the tab carries the person's own count against the week's target. It is never the view the
  // page opens on by itself (it is not remembered) — /command?tab=learning opens it.
  const [view, setViewState] = useState<'tiles' | 'plan' | 'learn' | 'cancels'>(() => {
    try { const qt = new URLSearchParams(window.location.search).get('tab'); if (qt === 'cancellations') return 'cancels'; if (qt === 'learning') return 'learn'; return localStorage.getItem('today.view') === 'plan' ? 'plan' : 'tiles' } catch { return 'tiles' }
  })
  const setView = (v: 'tiles' | 'plan' | 'learn' | 'cancels') => { setViewState(v); if (v === 'tiles' || v === 'plan') { try { localStorage.setItem('today.view', v) } catch { /* fine */ } } }
  const learnQ = useCachedFetch<{ ok: boolean; can: boolean; target?: number; me?: { total: number; met: boolean } }>(LEARN_LIGHT_URL, { ttl: 120_000, persist: false })
  const learn = learnQ.data
  const canLearn = !!learn?.ok && !!learn.can
  type PlanLine = { key: Key; n: number; text: string; done: string; tone: 'rose' | 'amber' | 'slate' }
  const plan: { title: string; hint: string; lines: PlanLine[]; quiet?: boolean }[] = [
    { title: 'Right now', hint: 'on site, before 4pm', lines: [
      { key: 'cleans', n: cTrouble, text: 'cleans late or at risk for 4pm', done: 'no clean at risk', tone: 'rose' },
      { key: 'cleans', n: cNobody, text: 'cleans with nobody on them', done: 'every clean has a person', tone: 'rose' },
      { key: 'insp', n: iMissing + iNobody, text: 'inspections missing or unassigned', done: 'inspections covered', tone: 'amber' },
      { key: 'team', n: shCount('late'), text: 'on the schedule but not clocked in', done: 'everyone scheduled is in', tone: 'amber' },
      { key: 'notices', n: ntC.late, text: 'front-desk notices late', done: 'no notice late', tone: 'rose' },
    ] },
    { title: 'Reach out today', hint: 'guests — today and coming up', lines: [
      { key: 'welcome', n: wOwedToday, text: 'welcome calls still owed for today’s arrivals', done: 'today’s welcome calls done', tone: 'rose' },
      { key: 'welcome', n: wLater, text: 'welcome calls due in the next 3 days', done: 'next 3 days called', tone: 'slate' },
      { key: 'recovery', n: Math.max(0, rcToday.length - rcTodayDone), text: 'recovery calls today', done: 'recovery calls done', tone: 'amber' },
      { key: 'unpaid', n: uOpen, text: 'unpaid balances to chase (next 30 days)' + (uGrace ? ` · ${uGrace} still in 48h grace` : ''), done: 'no balance to chase' + (uGrace ? ` · ${uGrace} in 48h grace` : ''), tone: 'rose' },
      { key: 'checks', n: gcIdOpen + gcDepOpen, text: 'ID checks / deposits open for upcoming arrivals', done: 'IDs and deposits done', tone: 'amber' },
      { key: 'notices', n: Math.max(0, ntC.toSend - ntC.late), text: 'front-desk notices to send', done: 'notices sent', tone: 'amber' },
      { key: 'reviews', n: rvWait.length, text: 'reviews waiting on a reply' + (rvLow.length ? ` (${rvLow.length} at 3★ or under)` : ''), done: 'every review answered', tone: rvLow.length ? 'rose' : 'amber' },
    ] },
    { title: 'Office', hint: 'deadlines and follow-ups', lines: [
      { key: 'claims', n: cl.dueSoon, text: 'claims due within 3 days', done: 'no claim deadline close', tone: 'rose' },
      { key: 'glitches', n: gl.overdue, text: 'glitches overdue', done: 'no glitch overdue', tone: 'rose' },
      { key: 'glitches', n: gl.noTask, text: 'glitches with no task', done: 'every glitch has a task', tone: 'amber' },
      { key: 'lostfound', n: lfN.nostay + lfN.contact, text: 'found items with no stay or no guest contacted', done: 'every found item is with its guest', tone: 'amber' },
    ] },
    { title: 'Background', hint: 'standing — not today’s to-do', quiet: true, lines: [
      { key: 'blocked', n: blLive, text: 'units blocked right now' + (blSoon ? ` · ${blSoon} starting this week` : ''), done: 'nothing blocked', tone: 'slate' },
      { key: 'channels', n: chHard, text: 'listings suspended / failed / disconnected', done: 'channels connected', tone: 'slate' },
      { key: 'maint', n: mUrgent, text: 'urgent / high maintenance open', done: 'no urgent maintenance', tone: 'slate' },
    ] },
  ]
  const openTile = (k: Key) => { setView('tiles'); setOpen(k); setTimeout(() => document.getElementById('day-kpis-tiles')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }

  useEffect(() => { publishHealth(health, k => { toggle(k as Key); setTimeout(() => document.getElementById('day-kpis')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50) }) })

  return (
    <section id="day-kpis">
      {/* Ops health lives on the Bulletin board now, as its first card (Jon, 2026-10-06) — published below. */}
      {/* BY TEAM (Jon, 2026-10-02: "clear visibility … for all teams and staff"; "clunky, noisy"). Three
          labelled rows instead of one wall of fourteen tiles: what housekeeping and maintenance own,
          what the guest team owns, what the office owns. A tile is still one click to its full list. */}
      {/* TEACH EVE IS ITS OWN TAB (Jon, 2026-12-10: "just add a tab for eve learning vs it being on top").
          It was a full-width line across the top of Today (12-07). Now it is the third tab beside By team and
          Today plan, with the person's own count on it (amber until they have answered this week's 5). */}
      <div className="flex items-center gap-1 mb-5">
        <span className="inline-flex rounded-lg border border-line bg-white overflow-hidden">
          {([['tiles', 'By team'], ['plan', 'Today plan'], ['cancels', 'Cancellations']] as const).map(([k, label]) => (
            <button key={k} onClick={() => setView(k)} aria-pressed={view === k} className={'h-8 px-3 text-[12px] font-semibold ' + (view === k ? 'bg-brand-800 text-white' : 'text-muted hover:text-ink')}>{label}</button>
          ))}
          {canLearn ? (
            <button onClick={() => setView('learn')} aria-pressed={view === 'learn'} className={'h-8 px-3 text-[12px] font-semibold inline-flex items-center gap-1.5 ' + (view === 'learn' ? 'bg-brand-800 text-white' : 'text-muted hover:text-ink')}>
              Teach Eve
              <span className={'inline-flex items-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums ' + (learn?.me?.met ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800')}>{learn?.me?.total ?? 0}/{learn?.target ?? 5}</span>
            </button>
          ) : null}
        </span>
        <span className="ml-2 text-[11.5px] text-muted hidden sm:inline">{view === 'cancels' ? 'Every cancellation the watch caught, newest first — each one also goes to the market housekeeping room in Slack' : view === 'learn' ? 'Five questions, ten at most: true, not true, or pass it to someone who knows' : view === 'plan' ? 'Everything that needs doing today in one list — click a line to open it' : 'One tile per area — click a tile for its list'}</span>
      </div>
      {view === 'learn' ? <EveLearningTab onCount={learnQ.refresh} /> : null}
      {/* CANCELLATIONS (Jon, 2026-12-23: "also add to today page as a tab"). /command?tab=cancellations opens it. */}
      {view === 'cancels' ? <CancellationsTab /> : null}
      {view === 'plan' ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4 mb-2">
          {plan.map(sec => {
            // NOT LOADED IS NOT DONE (2026-11-20): a line whose read has not landed (or failed) shows a
            // dash — it used to show a green tick and "nothing blocked" until the number arrived.
            const pending = (l: PlanLine) => !!tiles.find(x => x.key === l.key)?.state
            const live = sec.lines.filter(l => tileOk(l.key) && !pending(l) && l.n > 0).length
            const waiting = sec.lines.filter(l => tileOk(l.key)).some(pending)
            return (
              <div key={sec.title} className={'rounded-2xl border p-3 ' + (sec.quiet ? 'border-line bg-app/40' : 'border-line bg-white')}>
                <div className="flex items-baseline gap-2 mb-2">
                  <h3 className={'text-[13px] font-bold ' + (sec.quiet ? 'text-muted' : 'text-ink')}>{sec.title}</h3>
                  <span className="text-[11px] text-muted">{sec.hint}</span>
                  {!sec.quiet && (live || !waiting) ? <span className={'ml-auto text-[11px] font-bold px-1.5 rounded ' + (live ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800')}>{live ? live + ' open' : 'clear'}</span> : null}
                </div>
                <ul className="space-y-1">
                  {sec.lines.filter(l => tileOk(l.key)).map((l, i) => (
                    <li key={i}>
                      <button onClick={() => openTile(l.key)} className="w-full text-left flex items-start gap-2 rounded-lg px-1.5 py-1 hover:bg-app/60">
                        {pending(l)
                          ? <span className="shrink-0 min-w-[1.75rem] text-center text-[12px] font-bold text-muted/60">—</span>
                          : l.n > 0
                          ? <span className={'shrink-0 min-w-[1.75rem] text-center text-[12px] font-bold rounded-md px-1 tabular-nums ' + (sec.quiet ? 'bg-slate-100 text-slate-600' : l.tone === 'rose' ? 'bg-rose-600 text-white' : l.tone === 'amber' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700')}>{l.n}</span>
                          : <span className="shrink-0 min-w-[1.75rem] text-center text-emerald-600"><Check size={13} className="inline" /></span>}
                        <span className={'text-[12.5px] leading-snug ' + (!pending(l) && l.n > 0 ? (sec.quiet ? 'text-muted' : 'text-ink') : 'text-muted')}>{pending(l) || l.n > 0 ? l.text : l.done}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      ) : null}
      {/* TODAY = THE GUEST TEAM'S HOME (board 8, Jon 2026-12-17): numbers on top, big tiles, small tiles, all visible.
          In the Today-plan view the grid is not drawn at all. */}
      {view !== 'tiles' ? null : (
        <div id="day-kpis-tiles">
          <CsStrip unpaid={tileOk('unpaid') && unpaidQ.data ? { owed: uOwed, n: unpaidRows.length, arrivingToday: uToday } : null}
            welcome={tileOk('welcome') && calls ? { done: wTodayDone, total: wToday.length } : null} />
          <h3 className={LABEL + ' px-1 mb-2'}>Main board · tap a tile to work it here</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
            {BIG.filter(k => tileOk(k)).map(k => tiles.find(x => x.key === k)).filter((x): x is typeof tiles[number] => !!x).map(x => (
              <Tile key={x.key} label={x.label} done={x.done} needed={x.needed} segs={x.segs} sub={x.sub} on={open === x.key} onClick={() => toggle(x.key)} title={x.title} state={x.state} big={x.big} word={x.word} />
            ))}
          </div>
          <div className="mt-2.5 grid grid-cols-2 xl:grid-cols-3 gap-2">
            {SMALL.filter(k => tileOk(k)).map(k => tiles.find(x => x.key === k)).filter((x): x is typeof tiles[number] => !!x).map(x => (
              <SmallTile key={x.key} label={x.label} sub={x.state === 'loading' ? 'reading…' : x.sub} on={open === x.key} onClick={() => toggle(x.key)} title={x.title}
                value={x.state ? '—' : x.big ? x.big.value : x.done + ' / ' + x.needed} quiet={!x.state && (x.big ? !/rose|amber/.test(x.big.tone) && (x.big.value === '0' || /emerald|slate/.test(x.big.tone)) : x.needed === 0 || x.done === x.needed)} now={!x.state && (x.big ? /rose/.test(x.big.tone) : x.needed > x.done && x.segs.some(s => s.n && /late|urgent|unassigned|missing|check|release/.test(s.filter)))} />
            ))}
          </div>
        </div>
      )}
      {view !== 'learn' && open && tile && (
        <PanelFrame title={tile.label} count={headline} link={PAGE_LINK[open]} onClose={() => { touched.current = true; setOpen(null) }}>
          {open === 'reviews' ? <ReviewDesk reviews={rvAll} canSend={may('reviews', 'edit')} onPosted={() => { invalidateCache(REVIEWS_URL); rvQ.refresh() }} />
          : open === 'messages' ? <ThreadDesk empty={tile.state === 'loading' ? 'Reading…' : 'Nobody is waiting on a reply.'} rows={(wait?.messages.rows || []).map(m => ({ key: m.key, href: m.href, title: m.name + (m.unit ? ' · ' + unitLabel(m.unit) : ''), sub: m.channel || 'Message', when: 'waiting ' + waited(m.awaitingSince || m.since, nowMs), late: nowMs - Date.parse(m.awaitingSince || m.since) > WAIT_LATE_MS }))} />
          : open === 'missed' ? <ThreadDesk empty={tile.state === 'loading' ? 'Reading…' : 'No missed calls waiting on a call back.'} rows={(wait?.missed.rows || []).map(c => ({ key: 'p:' + c.number, href: c.href, call: c.number, title: (c.name || c.display) + (c.unit ? ' · ' + unitLabel(c.unit) : ''), sub: [c.name ? c.display : '', c.tries > 1 ? c.tries + ' tries' : '', c.voicemail ? 'left a voicemail' : '', !c.reservationId ? 'no booking match' : ''].filter(Boolean).join(' · ') || 'missed call', when: waited(c.at, nowMs) + ' ago', late: true }))} />
          : (
          <div className="p-2 sm:p-3">
            <div className="flex items-center gap-2 flex-wrap mb-2 px-1">
            <div className="flex items-center gap-1 flex-wrap" role="group" aria-label={tile.label + ' filters'}>
              <button onClick={() => setFilter('all')} aria-pressed={pick === 'all'} className={'text-[11px] font-semibold px-2 py-0.5 rounded-full border ' + (pick === 'all' ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-line hover:text-ink')}>All {items.length}</button>
              {chips.map(c => <button key={c.filter} onClick={() => setFilter(pick === c.filter ? 'all' : c.filter)} aria-pressed={pick === c.filter} className={'text-[11px] font-semibold px-2 py-0.5 rounded-full border tabular-nums ' + (pick === c.filter ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-line hover:text-ink')}>{c.label} {c.n}</button>)}
            </div>
              <span className="ml-auto flex items-center gap-2">
                {(can.assign || can.plan) && (open === 'cleans' || open === 'insp' || open === 'maint') && nudgeIds.length > 0 && (
                  <NudgeBtn taskIds={nudgeIds} label={'Message the team · ' + nudgePeople} className={DARK} title={'One Slack message per person, listing their open ' + (open === 'cleans' ? 'cleans' : open === 'insp' ? 'inspections' : 'jobs') + ' in view — posted in the building’s channel tagging them, or a DM when the building has no channel'} />
                )}
                {open === 'lostfound' ? <Link href="/lost-found?new=1" prefetch={false} className={DARK}>+ Log a find</Link> : null}
              </span>
            </div>
            {open === 'team' && <div className={LIST + ' mb-2'}><TeamWhereStrip rows={fieldRows} /></div>}
          {shown.length === 0
            ? <p className="px-2 py-3 text-[12.5px] text-muted">{tile.state === 'loading' ? 'Reading…' : tile.state === 'error' ? (tile.sub ? tile.sub[0].toUpperCase() + tile.sub.slice(1) + '.' : 'Could not read this list.') : 'Nothing here.'}</p>
            : <div className={LIST + ' max-h-[520px] overflow-y-auto'} onScroll={onListScroll}>{shown.slice(0, listLimit).map(i => <div key={i.key}>{i.node}</div>)}</div>}
        </div>
          )}
        </PanelFrame>
      )}
      {/* NEEDS YOU NOW, under the tiles and their list, folded to one line (Jon, 2026-12-10). */}
      {view === 'tiles' && <NeedsNow needs={needs} roster={roster} canAssign={can.assign} onChanged={changed} folded />}
    </section>
  )
}
