'use client'
// THE CLAIMS BOARD — every damage claim, in the lane it is actually in, with the clock visible.
//
// The board is organised around the one fact that decides whether a claim is worth anything: the
// filing window closes 14 days after checkout. So a claim that has not been filed shows a
// countdown, and a claim whose countdown has gone red sorts to the top of its lane. Everything
// else — money, channel, evidence completeness — is secondary to "is this going to expire".
import { useState, useEffect, useCallback, useMemo, useRef, createContext, useContext } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ClaimDesk } from '@/components/ClaimDesk'
import {
  ShieldAlert, Search, RefreshCw, Plus, X, CalendarClock, Loader2, ExternalLink, CheckCircle2, Trash2, FileText, Lock, Combine,
} from 'lucide-react'
import { DeleteButton, UndoBar, TrashDrawer } from '@/components/DeleteControl'
import { Tag, Pill, LeanHead, LeanTabs, IconBtn, Tip, LeanList, LeanEmpty, type Tone } from '@/components/lean'
import {
  STAGES, STAGE_LABEL, OUTCOMES, reviewerOf, money, itemsTotal, num, daysUntil, urgencyOf, hardDeadlineBiting, gatesFor, claimTitle,
  claimTotals, receivedOf, firstMissing,
  type Claim,
} from '@/lib/claims'
import { ClaimPolicyPanel } from '@/components/ClaimPolicy'
import { HkDamageQueue } from '@/components/HkDamageQueue'
import { PayablesReport } from '@/components/ClaimsPayablesReport'
import { SummaryLine } from '@/components/SummaryLine'
import { sectionOf, sectionCounts, nextFor, lacksReceipt } from '@/lib/claims-next'

type Board = { ok: boolean; today: string; claims: Claim[]; totals: { open: number; sought: number; recovered: number }; canClose?: boolean; error?: string }
type Match = {
  reservationId: string; listingId: string; unitLabel: string; property: string; unitNo: string
  guestName: string; guestEmail: string | null; checkIn: string; checkOut: string; channel: string
  confirmationCode: string | null; deadline: string | null; due: string | null
  daysLeft: number | null; hardDaysLeft: number | null; route: string | null
  guestyUrl: string; existingClaimId: string | null
}

// MERGE MODE (Jon, 2026-11-06): tick claims on the board, pick the one to keep, merge.
// `dups` maps a claim to the other live claims on the SAME reservation — the board flags them and
// one tap starts the merge with them already ticked (2026-11-09).
const MergeCtx = createContext<{ on: boolean; picked: Set<string>; toggle: (id: string) => void; dups: Record<string, string[]>; start: (ids: string[]) => void }>({ on: false, picked: new Set(), toggle: () => {}, dups: {}, start: () => {} })

const isNotPaid = (c: Claim) => c.outcome === 'denied' || c.outcome === 'withdrawn' || c.outcome === 'duplicate'

// CLEAN-UP (Jon, 2026-11-20): a headline total reads in whole dollars ("$11,255", not "$11,255.30").
// Rows keep the cents — that is the figure somebody matches against a payout.
const money0 = (v: number) => '$' + Math.round(v || 0).toLocaleString('en-US')

// CLEAN-UP (Jon, 2026-11-20): "12d left to file" was a green chip on every calm claim. Colour is for
// what needs doing — red now, amber soon — and the rest is plain.
const URGENCY_TONE: Record<string, Tone> = { expired: 'roseSolid', critical: 'rose', soon: 'amber', ok: 'slate', none: 'slate' }

// TWO CLOCKS, EACH IN ITS OWN CHIP (2026-11-20). A claim is urgent on the EARLIER of two dates: our
// filing date, or the day before the next guest arrives (lib/claims effectiveDue). The row coloured
// the filing chip by that earlier date but wrote the filing date in it, so a claim on a unit that
// had already turned read as a solid-red "10d left to file". Now the filing chip is coloured by the
// filing date alone, and when the turnover is what makes the claim urgent the turnover chip is the
// red one. Which claims count as aging out has not changed — only which chip says why.
const filingUrgency = (c: Claim) => urgencyOf({ ...c, next_check_in: null })
const turnoverDrives = (c: Claim) => { const u = urgencyOf(c); return (u === 'expired' || u === 'critical') && filingUrgency(c) !== u }

// The row counts down to OUR due date. The channel's hard cutoff only speaks up when it is
// actually close — otherwise it is noise on every row for two weeks.
function DeadlineChip({ claim }: { claim: Claim }) {
  const u = urgencyOf(claim)
  const target = claim.due_on || claim.deadline_on
  const d = daysUntil(target)
  if (u === 'none') {
    if (!target) return null
    // deadline_on is the channel's FILING cutoff: once filed it is history, so the row says Filed and the hover says which date it was.
    return <Tag title={'Filed' + (claim.submitted_on ? ' on ' + claim.submitted_on : '') + (claim.deadline_on ? '. The filing deadline (' + claim.deadline_on + ') no longer applies.' : '.')}>Filed</Tag>
  }
  // THE LEAD FACT (2026-11-09): how long is left to file, in those words.
  const text = d === null ? 'No date'
    : d < 0 ? 'Filing overdue ' + Math.abs(d) + 'd'
    : d === 0 ? 'File today'
    : d + 'd left to file'
  return <Tag tone={URGENCY_TONE[filingUrgency(claim)]} title={'Our due date' + (target ? ' · ' + target : '') + (claim.due_source === 'manual' ? ' · set by hand' : '')}>{text}{claim.due_source === 'manual' ? ' ·set' : ''}</Tag>
}

// The evidence clock. Only shown while it is the thing that decides the day.
function TurnoverChip({ claim }: { claim: Claim }) {
  if (!claim.next_check_in) return null
  const a = daysUntil(claim.next_check_in)
  const drives = turnoverDrives(claim)
  if (a === null || (a > 2 && !drives)) return null
  return (
    <Tag tone={drives ? URGENCY_TONE[urgencyOf(claim)] : a < 0 ? 'slate' : 'violet'}
      title={a < 0 ? 'The next guest checked in on ' + claim.next_check_in + ' — the evidence on file is all there will be. This is why the claim counts as aging out; the filing date is the chip beside it.' : 'Next guest check-in — get the evidence before the unit turns'}>
      {a < 0 ? 'Unit turned' : a === 0 ? 'Guest in today' : a === 1 ? 'Guest in tomorrow' : 'Guest in ' + a + 'd'}
    </Tag>
  )
}

function HardChip({ claim }: { claim: Claim }) {
  if (!hardDeadlineBiting(claim)) return null
  const h = daysUntil(claim.deadline_on)
  return (
    <Tag tone="roseSolid" title={'The channel’s hard filing cutoff' + (claim.deadline_on ? ' · ' + claim.deadline_on : '')}>
      {h !== null && h < 0 ? 'Window closed' : 'Window ' + h + 'd'}
    </Tag>
  )
}

export function ClaimsBoard() {
  const router = useRouter()
  const [data, setData] = useState<Board | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [channel, setChannel] = useState('all')
  const [newOpen, setNewOpen] = useState(false)
  const [showTrash, setShowTrash] = useState(false)
  // ONE PAGE, FIVE SECTIONS (Jon, 2026-09-23: "I would like it just to be: New / Pending /
  // Submitted / Closed … I want to see it all on one page, not a bunch of different tabs. The only
  // one that we can see in tabs is maybe the closed section"; the CCS team, 2026-10-22: "once a claim
  // is approved it moves to Money & Owner but still appears in Submitted — can we create a separate
  // section for Money & Owner so approved claims can be moved there and then closed once this final
  // step is completed?").
  //
  // The seven DB stages stay exactly as they are — the desk's gates, the notes it writes and every
  // API check are built on them, and collapsing them in the database would be a migration to win an
  // argument about layout. What changes is that the board stops making you hunt: the sections stack
  // down one page, each row still says which stage it is in, and the only thing behind a tab is
  // Closed, where the question is no longer "what do I do" but "how did it end". MONEY & OWNER is its
  // own section because it is a different job from Submitted: Submitted is waiting on the channel,
  // Money & owner is waiting on US — verify the money landed, adjust the owner, close. Its rows carry
  // those two toggles and the Close button, so the last step never needs the claim opened.
  const [closedTab, setClosedTab] = useState<string>('all')
  const [showAllClosed, setShowAllClosed] = useState(false)
  // THE CLAIM OPENS IN A POP-UP, NOT A PAGE (Jon, 2026-09-16), the way the glitch board works. The
  // id also lives in the URL as ?claim=<id> so the drawer survives a refresh and can be pasted to
  // someone — the same trick the projects board uses for ?task=. /claims/<id> still renders the
  // desk as a page, so every link already sent out keeps working.
  const [openId, setOpenId] = useState<string | null>(null)
  const [hkFocus, setHkFocus] = useState<string | null>(null)
  useEffect(() => { try { setHkFocus(new URLSearchParams(window.location.search).get('hk')) } catch { /* no focus */ } }, [])
  const [showPolicy, setShowPolicy] = useState(false)
  const [showReport, setShowReport] = useState(false)
  const [mergeOn, setMergeOn] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [keepId, setKeepId] = useState('')
  const [merging, setMerging] = useState(false)
  const togglePick = useCallback((id: string) => setPicked(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n }), [])
  const [undo, setUndo] = useState<{ trashId: string; label: string } | null>(null)

  const removeClaim = useCallback(async (id: string): Promise<string | null> => {
    try {
      const r = await fetch('/api/claims/' + id, { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok || j.ok === false) return j.error || 'Delete failed'
      setUndo({ trashId: String(j.trashId), label: String(j.label || 'claim') })
      setData(d => d ? { ...d, claims: d.claims.filter(c => c.id !== id) } : d)
      return null
    } catch (e: any) { return String(e?.message || e) }
  }, [])

  const load = useCallback(async () => {
    try {
      setErr('')
      const r = await fetch('/api/claims', { cache: 'no-store' })
      const j: Board = await r.json()
      if (!r.ok || j.ok === false) { setErr(j.error || 'Could not load claims.'); return }
      setData(j)
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])
  // ?claim=<id> opens the pop-up on first paint, and every open/close writes it back, so a refresh
  // lands you where you were and the address bar is pasteable.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const id = new URLSearchParams(window.location.search).get('claim')
    if (id) setOpenId(id)
  }, [])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const u = new URL(window.location.href)
    if (openId) u.searchParams.set('claim', openId); else u.searchParams.delete('claim')
    window.history.replaceState(null, '', u.pathname + (u.search || '') + u.hash)
  }, [openId])

  const all = (data && data.claims) || []
  const channels = useMemo(() => {
    const seen: string[] = []
    for (let i = 0; i < all.length; i++) {
      const c = String(all[i].channel || '').trim()
      if (c && seen.indexOf(c) < 0) seen.push(c)
    }
    return seen.sort()
  }, [all])

  // "Aging out" in the header is a switch: tap it and the board shows only the claims about to
  // lose their filing window.
  const [riskOnly, setRiskOnly] = useState(false)
  const isAtRisk = (c: Claim) => { const u = urgencyOf(c); return u === 'expired' || u === 'critical' }
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return all.filter(c => {
      if (channel !== 'all' && String(c.channel || '') !== channel) return false
      if (riskOnly && !isAtRisk(c)) return false
      if (!needle) return true
      // The channel's own case number is what a channel email quotes — searchable too.
      return [claimTitle(c), c.summary, c.channel_case_id, c.channel].some(v => String(v || '').toLowerCase().indexOf(needle) >= 0)
    })
  }, [all, q, channel, riskOnly])
  const dups = useMemo(() => {
    const by: Record<string, string[]> = {}
    for (const c of all) {
      const r = String(c.reservation_id || '')
      if (r && String(c.stage || 'draft') !== 'closed') (by[r] = by[r] || []).push(c.id)
    }
    const out: Record<string, string[]> = {}
    for (const ids of Object.values(by)) if (ids.length > 1) for (const id of ids) out[id] = ids
    return out
  }, [all])
  const startMerge = useCallback((ids: string[]) => { setMergeOn(true); setPicked(new Set(ids)); setKeepId('') }, [])
  const filteringClaims = !!q.trim() || channel !== 'all' || riskOnly
  // "/" jumps to the search, "n" starts a claim — unless you are typing somewhere.
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable))) return
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'n' && !openId) { e.preventDefault(); setNewOpen(true) }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [openId])

  // Inside a section: closest to dying first, then newest.
  const RANK: Record<string, number> = { expired: 0, critical: 1, soon: 2, ok: 3, none: 4 }
  const atRisk = useMemo(() => rows.filter(isAtRisk), [rows])

  // THE HEADER ADDS UP WHAT IS ON SCREEN (2026-11-09): one set of sums (lib/claims claimTotals) over
  // the claims the search / channel filter leaves, so the pills always describe the list under them.
  const totals = useMemo(() => claimTotals(rows), [rows])
  const winRate = totals.winRate
  const basis = filteringClaims ? ' — of the ' + rows.length + ' claim' + (rows.length === 1 ? '' : 's') + ' shown' : ' — all claims'

  const urgentFirst = useCallback((list: Claim[]) => list.slice().sort((a, b) => {
    const ra = RANK[urgencyOf(a)] - RANK[urgencyOf(b)]
    if (ra !== 0) return ra
    return String(b.created_at || '').localeCompare(String(a.created_at || ''))
  }), [])
  // Closed sorts by when it ended, not by a deadline that no longer exists.
  const newestFirst = useCallback((list: Claim[]) => list.slice().sort((a, b) =>
    String(b.paid_on || b.decided_on || b.created_at || '')
      .localeCompare(String(a.paid_on || a.decided_on || a.created_at || ''))), [])

  // ONE SECTION PER OPEN STAGE, IN WORK ORDER (Lighthouse revamp PR 6, 2026-12-10). The header said "41 open" while New
  // and Pending read "Nothing" and the 41 sat below the HK reports. lib/claims-next sectionOf decides the section, and the
  // header count is the sum of the same sections, so they always add up. Decided (they answered, nothing recorded yet)
  // is its own section now, apart from Paid (money recorded, to close out).
  const sec = useMemo(() => {
    const of = (k: string) => urgentFirst(rows.filter(c => sectionOf(c) === k))
    return {
      new: of('new'),
      pending: of('pending'),
      submitted: of('submitted'),
      decided: of('decided'),
      settle: of('settle'),
      denied: of('denied'),
      closed: newestFirst(rows.filter(c => sectionOf(c) === 'closed')),
    }
  }, [rows, urgentFirst, newestFirst])
  const counts = useMemo(() => sectionCounts(rows), [rows])
  const today = data?.today || ''
  const [asOf, setAsOf] = useState('')
  useEffect(() => { if (data) setAsOf(new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })) }, [data])

  // Closed is the one section that earns tabs, and the tabs are OUTCOMES: paid, partly paid,
  // denied, dropped. "Closed" on its own tells you nothing; how it ended is the whole point.
  const closedBy = useMemo(() => {
    const m: Record<string, Claim[]> = { all: sec.closed }
    for (const o of OUTCOMES) m[o.key] = sec.closed.filter(c => String(c.outcome || '') === o.key)
    m.none = sec.closed.filter(c => !c.outcome)
    return m
  }, [sec.closed])
  const closedRows = closedBy[closedTab] || sec.closed
  const closedRecovered = closedRows.reduce((t, c) => t + receivedOf(c), 0)

  const ctl = 'text-[12px] border border-line rounded-lg bg-white py-1'
  const canClose = data?.canClose === true
  const showBoard = !!data && all.length > 0 && rows.length > 0

  return (
    <>
      {/* CLEAN-UP (Jon, 2026-11-20): the header was five coloured chips and three buttons. It keeps
          what somebody acts on — aging out (red, and a switch), how many are open, the money (whole
          dollars) and the win rate as ONE plain chip — and New claim. Merge and the Payables report
          sit on the tool row under it. Nothing is removed. */}
      <LeanHead title="Claims" icon={<ShieldAlert size={20} className="text-muted" />}>
        {(atRisk.length > 0 || riskOnly) && <Pill tone="roseSolid" onClick={() => setRiskOnly(v => !v)} title={(riskOnly ? 'Showing only these — tap to show every claim. ' : 'Tap to show only these. ') + 'Not filed, and the filing date — or the day before the next guest arrives, when that is sooner — is within 2 days or already past: ' + atRisk.map(c => claimTitle(c)).join(' · ')}>{atRisk.length} aging out{riskOnly ? ' ✕' : ''}</Pill>}
        <Pill title={'Claims not yet closed' + basis + ': ' + counts.new + ' new · ' + counts.pending + ' pending · ' + counts.submitted + ' submitted · ' + counts.decided + ' decided · ' + counts.settle + ' paid, to close out · ' + counts.denied + ' denied'}>{counts.open} open</Pill>
        {asOf && <span className="text-[11.5px] text-muted" title="When this board was loaded. Refresh reads it again.">as of {asOf}</span>}
        <span className="hidden sm:contents">
          <Pill title={'Sought: asked for on every live claim plus the ones that were paid; withdrawn, duplicate and closed-denied claims are left out. Recovered: money actually received, on claims marked paid in full or in part. Win: ' + (totals.paid + totals.denied ? totals.paid + ' paid (in full or in part) of ' + (totals.paid + totals.denied) + ' the channel answered; withdrawn and duplicate claims are not counted' : 'nothing decided yet') + basis}>{money0(totals.sought)} sought · {money0(totals.recovered)} recovered{winRate === null ? '' : ' · ' + winRate + '% win'}</Pill>
        </span>
        <button onClick={() => setNewOpen(true)} className="lh-primary text-[12.5px] font-semibold px-2.5 py-1 rounded-lg bg-ink text-white hover:opacity-90 inline-flex items-center gap-1">
          <Plus size={13} /> New claim
        </button>
      </LeanHead>

      <div className="flex items-center gap-2 flex-wrap mb-3">
        <span className="hidden sm:inline-flex items-center gap-1.5">
          <button onClick={() => { setMergeOn(v => !v); setPicked(new Set()); setKeepId('') }} title="Merge claims — tick two or more, pick the one to keep; every item moves into it"
            className={'text-[12px] font-semibold px-2.5 py-1 rounded-lg border inline-flex items-center gap-1 ' + (mergeOn ? 'border-ink bg-ink text-white' : 'border-line bg-white text-muted hover:text-ink hover:bg-app')}>
            <Combine size={13} /> {mergeOn ? 'Merging…' : 'Merge'}
          </button>
          <button onClick={() => setShowReport(true)} title="Claims report for payables — paid claims, amounts received, CSV / copy / print"
            className="text-[12px] font-semibold px-2.5 py-1 rounded-lg border border-line bg-white text-muted hover:text-ink hover:bg-app inline-flex items-center gap-1">
            <FileText size={13} /> Payables report
          </button>
        </span>
        <div className="w-full sm:w-auto sm:ml-auto flex items-center gap-2 flex-wrap">
          <span className="relative flex-1 min-w-[140px] sm:flex-none">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
            <input ref={searchRef} value={q} onChange={e => setQ(e.target.value)} placeholder="Search unit, guest, code…" title="Search — press / to jump here" className={ctl + ' pl-6 pr-2 w-full sm:w-44 focus:outline-none focus:ring-2 focus:ring-brand-200'} />
          </span>
          <select value={channel} onChange={e => setChannel(e.target.value)} className={ctl + ' px-2 max-w-[40vw] sm:max-w-none'}>
            <option value="all">All channels</option>
            {channels.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <span className="inline-flex items-center gap-2 sm:hidden">
            <IconBtn title={mergeOn ? 'Merging — tap to stop' : 'Merge claims — tick two or more, pick the one to keep'} tone={mergeOn ? 'brand' : undefined} onClick={() => { setMergeOn(v => !v); setPicked(new Set()); setKeepId('') }}><Combine size={14} /></IconBtn>
            <IconBtn title="Payables report — paid claims, amounts received" onClick={() => setShowReport(true)}><FileText size={14} /></IconBtn>
          </span>
          <IconBtn title="Filing policy — due dates per channel" onClick={() => setShowPolicy(!showPolicy)}><CalendarClock size={14} /></IconBtn>
          <IconBtn title="Recently deleted claims" onClick={() => setShowTrash(!showTrash)}><Trash2 size={14} /></IconBtn>
          <IconBtn title="Refresh" onClick={() => { setLoading(true); load() }}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</IconBtn>
        </div>
      </div>

      {err && <div className="text-[12.5px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 mb-3">{err}</div>}
      {showPolicy && <ClaimPolicyPanel onClose={() => setShowPolicy(false)} onSaved={load} />}
      {showReport && <PayablesReport claims={all} onClose={() => setShowReport(false)} />}
      {showTrash && <TrashDrawer kind="claim" onRestored={load} onClose={() => setShowTrash(false)} />}

      <SummaryLine src="/api/claims/summary" />
      {loading && !data && <LeanEmpty>Loading claims…</LeanEmpty>}

      {data && all.length === 0 && <LeanEmpty>No claims yet — start one from the reservation with <b>New claim</b>.</LeanEmpty>}

      {data && all.length > 0 && rows.length === 0 && (
        <LeanEmpty>No claim matches{riskOnly ? ' — nothing is aging out' : ''}. <button onClick={() => { setQ(''); setChannel('all'); setRiskOnly(false) }} className="underline font-semibold">Show every claim</button></LeanEmpty>
      )}
      {/* THE CLOCK LEADS (Jon, 2026-11-20). The page used to open on a screen of HK damage reports,
          most of them "probably not claimable", with the claims about to lose their filing window
          far below. Now the unfiled claims come first (New, then Pending — each sorted closest to
          its deadline first), the HK intake sits under them as one line per report, and the claims
          that are out of our hands follow. The intake stays mounted in one place whatever the
          search shows, so typing in the search box never makes it reload. */}
      <MergeCtx.Provider value={{ on: mergeOn, picked, toggle: togglePick, dups, start: startMerge }}>
        <div className={'space-y-5 ' + (showBoard ? '' : 'mt-5')}>
          {showBoard && <Section title="New" blurb="Started, nobody has worked it yet" rows={sec.new} stageTag={false} today={today}
            onDelete={removeClaim} onOpen={setOpenId} onMoved={load} canClose={canClose} />}
          {showBoard && <Section title="Pending" blurb="On our desk: waiting on approval, or approved and waiting to be filed" rows={sec.pending} today={today}
            onDelete={removeClaim} onOpen={setOpenId} onMoved={load} canClose={canClose} />}
          {showBoard && <Section title="Submitted" blurb="Waiting on the channel. When they pay, Mark paid with the amount and the date; or Denied" rows={sec.submitted} stageTag={false} today={today}
            onDelete={removeClaim} onOpen={setOpenId} onMoved={load} canClose={canClose} />}
          {showBoard && <Section title="Decided" blurb="The channel answered: record what they paid, or close it" rows={sec.decided} stageTag={false} today={today}
            onDelete={removeClaim} onOpen={setOpenId} onMoved={load} canClose={canClose} />}
          {showBoard && <Section title="Paid, to close out" blurb={'Each row shows what was paid and when. Click it to change. ' + (canClose ? 'Tick money in and owner adjusted, then close.' : 'Accounting, the GM or Admin closes it out.')} rows={sec.settle} moneyOf="paid" stageTag={false} today={today}
            onDelete={removeClaim} onOpen={setOpenId} onMoved={load} canClose={canClose} />}
          {showBoard && <Section title="🚩 Denied, not paid" blurb={'The channel said no, nothing received. ' + (canClose ? 'Close it out.' : 'Accounting, the GM or Admin closes it out.')} rows={sec.denied} today={today}
            onDelete={removeClaim} onOpen={setOpenId} onMoved={load} canClose={canClose} />}

          {/* TO REVIEW (PR 6): the HK damage reports from #vr-hkdamagereports, with their own count, under the claims and not
              part of the open count. Stays mounted in one place, so typing in the search never reloads it. */}
          <HkDamageQueue onOpenClaim={setOpenId} onClaimsChanged={load} focusId={hkFocus} />

          {/* CLOSED — the one section behind tabs, and the tabs are how it ended. */}
          {showBoard && <section>
            <div className="flex items-baseline gap-2 flex-wrap px-1 mb-1.5">
              <h2 className="text-[13px] font-bold text-ink">Closed</h2>
              <span className="text-[12px] text-muted" title="Recovered in the tab you are looking at">{sec.closed.length} claim{sec.closed.length === 1 ? '' : 's'}{closedRecovered > 0 ? ' · ' + money0(closedRecovered) + ' recovered' : ''}</span>
            </div>
            {sec.closed.length === 0 ? <LeanEmpty>Nothing closed yet.</LeanEmpty> : (
              <>
                <LeanTabs
                  tabs={([{ key: 'all', label: 'All', n: sec.closed.length }] as { key: string; label: string; n?: number | null }[])
                    .concat(OUTCOMES.map(o => ({ key: o.key as string, label: o.label, n: (closedBy[o.key] || []).length })))
                    .concat((closedBy.none || []).length ? [{ key: 'none', label: 'No outcome recorded', n: (closedBy.none || []).length }] : [])
                    .filter(t => t.key === 'all' || (t.n || 0) > 0)}
                  value={closedTab}
                  onChange={k => { setClosedTab(k); setShowAllClosed(false) }}
                />
                {closedRows.length === 0 ? <LeanEmpty>Nothing closed that way.</LeanEmpty> : (
                  <>
                    <LeanList>
                      {(showAllClosed ? closedRows : closedRows.slice(0, 12)).map(c =>
                        <ClaimRow key={c.id} claim={c} showStage={false} canClose={canClose} onDelete={() => removeClaim(c.id)} onOpen={() => setOpenId(c.id)} onMoved={load} />)}
                    </LeanList>
                    {!showAllClosed && closedRows.length > 12 && (
                      <button onClick={() => setShowAllClosed(true)} className="mt-1.5 text-[12px] font-semibold text-muted hover:text-ink px-1">
                        Show all {closedRows.length}
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </section>}
        </div>
      </MergeCtx.Provider>

      {mergeOn && (() => {
        const list = all.filter(c => picked.has(c.id))
        const keep = keepId && picked.has(keepId) ? keepId : (list[0]?.id || '')
        const resIds = new Set(list.map(c => String(c.reservation_id || '')).filter(Boolean))
        const nItems = list.reduce((t, c) => t + (c.items || []).length, 0)
        const go = async () => {
          if (list.length < 2 || !keep) return
          if (!window.confirm('Merge ' + list.length + ' claims into "' + claimTitle(list.find(c => c.id === keep)!) + '"?\n\nAll ' + nItems + ' items move into it; the others are removed (their history keeps where they went).' + (resIds.size > 1 ? '\n\nHeads up: these are on ' + resIds.size + ' different reservations — the merged claim stays on the kept one\'s reservation.' : ''))) return
          setMerging(true)
          try {
            const r = await fetch('/api/claims/merge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keepId: keep, mergeIds: list.map(c => c.id).filter(id => id !== keep) }) })
            const j = await r.json().catch(() => ({}))
            if (!r.ok || j.ok === false) { setErr(j.error || 'Merge failed.') }
            else { setMergeOn(false); setPicked(new Set()); setKeepId(''); await load(); setOpenId(keep) }
          } catch (e: any) { setErr(String(e?.message || e)) }
          setMerging(false)
        }
        return (
          <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(env(safe-area-inset-bottom,0px)+1rem)] z-40 w-[calc(100%-2rem)] max-w-2xl rounded-xl border border-line bg-white shadow-xl px-3 py-2.5 flex items-center gap-2 flex-wrap">
            <Combine size={15} className="text-ink" />
            <span className="text-[12.5px] font-semibold text-ink">{list.length < 2 ? 'Tick two or more claims to merge' : list.length + ' claims · ' + nItems + ' items'}</span>
            {list.length >= 2 && (<>
              <span className="text-[12px] text-muted">keep</span>
              <select value={keep} onChange={e => setKeepId(e.target.value)} className="text-[12px] border border-line rounded-lg px-2 py-1 max-w-[14rem]">
                {list.map(c => <option key={c.id} value={c.id}>{claimTitle(c)}</option>)}
              </select>
              {resIds.size > 1 && <Tag tone="amber" title="Different reservations — the merged claim keeps the kept claim's reservation">{resIds.size} reservations</Tag>}
            </>)}
            <span className="ml-auto flex gap-1.5">
              <button onClick={() => { setMergeOn(false); setPicked(new Set()) }} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white">Cancel</button>
              <button onClick={go} disabled={list.length < 2 || merging} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg bg-ink text-white disabled:opacity-40 inline-flex items-center gap-1">
                {merging ? <Loader2 size={12} className="animate-spin" /> : <Combine size={12} />} Merge
              </button>
            </span>
          </div>
        )
      })()}

      {newOpen && <NewClaimModal onClose={() => setNewOpen(false)} onCreated={(id: string) => { setNewOpen(false); load(); setOpenId(id) }} />}
      {openId && <ClaimDrawer id={openId} onClose={() => { setOpenId(null); load() }} onChanged={load} />}
      {undo && <UndoBar item={undo} onUndone={() => { setUndo(null); load() }} onDismiss={() => setUndo(null)} />}
    </>
  )
}

/**
 * ONE SECTION OF THE BOARD — a heading, what the section means, and its rows.
 *
 * Every row keeps its stage tag even though the section already groups it: "Pending" holds two
 * stages and the difference between them (waiting on Jon vs. approved and waiting to be filed) is
 * the difference between whose move it is. An empty section still prints, because a board that
 * hides its empty lanes makes you wonder whether you filtered them away.
 */
function Section({ title, blurb, rows, today, onDelete, onOpen, onMoved, moneyOf = 'sought', canClose, stageTag = true }: {
  title: string; blurb: string; rows: Claim[]; today: string; canClose: boolean
  /** Off where the section holds ONE stage (New, Submitted): the tag only repeated the heading. */
  stageTag?: boolean
  onDelete: (id: string) => Promise<string | null>; onOpen: (id: string) => void; onMoved: () => void
  /** Which money the section's pill adds up: what we asked for, or (Money & owner) what was actually awarded. */
  moneyOf?: 'sought' | 'paid'
}) {
  const sought = rows.reduce((t, c) => t + (num(c.amount_sought) || itemsTotal(c.items)), 0)
  const paid = rows.reduce((t, c) => t + receivedOf(c), 0)
  const settling = moneyOf === 'paid' ? rows.filter(c => (c.outcome === 'won' || c.outcome === 'partial') && (c.payment_verified !== true || c.owner_adjusted !== true)).length : 0
  return (
    <section>
      <div className="flex items-baseline gap-2 flex-wrap px-1 mb-1.5">
        <h2 className="text-[13px] font-bold text-ink">{title}</h2>
        <span className={'text-[12px] font-semibold tabular-nums ' + (rows.length ? 'text-ink' : 'text-muted')}>{rows.length}</span>
        <span className="text-[12px] text-muted">{blurb}</span>
        {/* CLEAN-UP (Jon, 2026-11-20): totals in whole dollars and plain — colour is for what needs doing. */}
        {moneyOf === 'sought' && sought > 0 && <Pill title="Total sought in this section">{money0(sought)}</Pill>}
        {moneyOf === 'paid' && paid > 0 && <Pill title="Awarded across this section — amount actually paid, as recorded on each claim">{money0(paid)} received</Pill>}
        {moneyOf === 'paid' && settling > 0 && <Pill tone="amber" title="Paid claims with a step still open: money not yet verified in the account, or the owner statement not yet adjusted">{settling} to finish</Pill>}
      </div>
      {/* An empty section keeps its heading and its 0 (so the sections still add up to the header) but no "Nothing" box. */}
      {rows.length > 0 && (
        <LeanList>
          {rows.map(c => <ClaimRow key={c.id} claim={c} showStage={stageTag} canClose={canClose} today={today} onDelete={() => onDelete(c.id)} onOpen={() => onOpen(c.id)} onMoved={onMoved} />)}
        </LeanList>
      )}
    </section>
  )
}

/**
 * THE CLAIM POP-UP — the same desk /claims/<id> renders, in a sheet over the board.
 *
 * It is a sheet rather than a small dialog because a claim is not a small thing: the stage rail,
 * the evidence gates, every item with its photos and the comment thread all have to fit, and a
 * modal that makes you scroll a 400px box through all of that is worse than the page it replaced.
 * Escape closes it, the backdrop closes it, and the board reloads on the way out so a card never
 * shows numbers from before you edited it.
 */
function ClaimDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    // The page behind must not scroll with the sheet — on a phone that is how you lose your place
    // on the board and come back to the top of it.
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', esc); document.body.style.overflow = prev }
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 bg-ink/40 flex items-start justify-center overflow-y-auto p-0 sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()}
        className="bg-app w-full sm:max-w-4xl sm:rounded-2xl sm:border sm:border-line shadow-xl min-h-full sm:min-h-0 sm:my-6">
        <div className="sticky top-0 z-10 flex items-center gap-2 px-4 py-2.5 border-b border-line bg-white/95 backdrop-blur sm:rounded-t-2xl">
          <span className="text-[11px] font-semibold uppercase tracking-widest text-muted">Claim</span>
          <a href={'/claims/' + id} className="text-[11px] text-muted hover:text-ink inline-flex items-center gap-1" title="Open as its own page">
            <ExternalLink size={11} /> full page
          </a>
          <button onClick={onClose} className="ml-auto text-muted hover:text-ink inline-flex items-center gap-1 text-[12px] font-semibold">
            Close <X size={15} />
          </button>
        </div>
        <div className="p-4">
          <ClaimDesk id={id} embedded onClose={onClose} onChanged={onChanged} />
        </div>
      </div>
    </div>
  )
}

function ClaimRow({ claim, showStage, canClose, today, onDelete, onOpen, onMoved }: { claim: Claim; showStage: boolean; canClose: boolean; today?: string; onDelete: () => Promise<string | null>; onOpen: () => void; onMoved: () => void }) {
  const [moving, setMoving] = useState(false)
  const [moveErr, setMoveErr] = useState('')
  const rev = reviewerOf(claim)
  // MOVE FROM THE BOARD (Jon, 2026-10-21): any stage, any direction. "Recommended to file" opens the
  // claim instead, because it needs an approver picked; filing with evidence missing asks first.
  const move = async (to: string) => {
    if (to === String(claim.stage || 'draft')) return
    if (to === 'review') { onOpen(); return }
    if ((to === 'closed' || claim.stage === 'closed') && !canClose) { setMoveErr('Accounting, the GM or Admin closes claims'); return }
    setMoving(true); setMoveErr('')
    try {
      const send = (force: boolean) => fetch('/api/claims/' + claim.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(force ? { stage: to, force: true } : { stage: to }) })
      let r = await send(false); let j = await r.json().catch(() => ({}))
      if (r.status === 409 && Array.isArray(j.gates)) {
        if (!window.confirm('Missing for filing: ' + j.gates.map((g: any) => g.label).join(', ') + '.\n\nMove it anyway? The override is recorded on the claim.')) { setMoving(false); return }
        r = await send(true); j = await r.json().catch(() => ({}))
      }
      if (!r.ok || j.ok === false) setMoveErr(j.error || 'Could not move it.')
      else onMoved()
    } catch (e: any) { setMoveErr(String(e?.message || e)) }
    setMoving(false)
  }
  // THE LAST STEP, ON THE ROW (CCS team, 2026-10-22). A claim in Money & owner has two boxes to tick
  // — the money landed, the owner's statement reflects it — and then it closes. Both toggles and
  // the Close button sit on the row, so the person working the section never opens each claim.
  const [quickBusy, setQuickBusy] = useState('')
  const quick = async (patch: Record<string, any>, key: string): Promise<void> => {
    setQuickBusy(key); setMoveErr('')
    try {
      const r = await fetch('/api/claims/' + claim.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.ok === false) setMoveErr(j.error || 'Could not save.')
      else onMoved()
    } catch (e: any) { setMoveErr(String(e?.message || e)) }
    setQuickBusy('')
  }
  // THE CHANNEL'S ANSWER, ON THE ROW (Jon, 2026-11-06): Submitted = waiting on the channel; once
  // they decide, mark it Paid in full / Partially paid (with the amount actually received) or
  // Denied (not paid). The server moves it: paid → "Paid — to close out", denied → same section,
  // tagged, nothing received.
  // ONE CONTROL FOR THE ANSWER (Jon, 2026-11-06: "can we have a date of paid, ask when marked. Once paid
  // it should say paid, date paid. We should not have two sections"). Mark paid asks the amount and the
  // date it was paid; a paid row then reads "Paid $356.25 · Nov 3" and that is the button to change it.
  // The decision dropdown and the stage dropdown no longer both sit on a paid row.
  const [editing, setEditing] = useState(false)
  const [amt, setAmt] = useState('')
  const [paidOn, setPaidOn] = useState('')
  const sought0 = num(claim.amount_sought) || itemsTotal(claim.items || [])
  const openEditor = () => {
    setMoveErr('')
    const paid = num(claim.amount_paid) || 0
    setAmt(paid > 0 ? String(paid) : sought0 ? String(sought0) : '')
    setPaidOn(claim.paid_on || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()))
    setEditing(true)
  }
  const savePaid = () => {
    const n = Number(String(amt).replace(/[$,\s]/g, ''))
    if (!isFinite(n) || n <= 0) { setMoveErr('Enter the amount received'); return }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) { setMoveErr('Pick the date it was paid'); return }
    // Full or partial follows from the amount: at least what we asked is paid in full.
    const outcome = sought0 > 0 && n < sought0 - 0.005 ? 'partial' : 'won'
    quick({ outcome, amount_paid: n, paid_on: paidOn }, 'dec').then(() => setEditing(false))
  }
  const markDenied = () => {
    if (window.confirm('Mark this claim DENIED — not paid? It moves to "Denied — not paid" with $0 received.')) quick({ outcome: 'denied' }, 'dec').then(() => setEditing(false))
  }
  const backToWaiting = () => quick({ outcome: null, paid_on: null }, 'dec').then(() => setEditing(false))
  const shortDate = (d?: string | null) => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric' }) : ''
  const mg = useContext(MergeCtx)
  const items = claim.items || []
  const gates = gatesFor(claim, items)
  const done = gates.filter(g => g.ok).length
  const amount = num(claim.amount_sought) || itemsTotal(items)
  const u = urgencyOf(claim)
  const stage = String(claim.stage || 'draft')
  const settling = stage === 'settle' || stage === 'decided'
  // Denied, withdrawn or duplicate: no money to verify and nothing to put on the owner's books — just close.
  const moneyDue = settling && (!claim.outcome || claim.outcome === 'won' || claim.outcome === 'partial')
  const bothDone = claim.payment_verified === true && claim.owner_adjusted === true
  // 36px tall under sm: a thumb has to land on these.
  const chip = 'shrink-0 inline-flex items-center gap-1 text-[11.5px] font-semibold rounded-md border px-2 py-1 min-h-[36px] sm:min-h-0 disabled:opacity-50 '
  // WHAT IS STOPPING THIS ONE BEING FILED — the first open evidence gate, named on the row.
  const unfiled = stage === 'draft' || stage === 'review' || stage === 'ready'
  const miss = unfiled ? firstMissing(claim, items) : null
  // NEXT: on every open claim (Lighthouse revamp PR 6). Rules only, lib/claims-next nextFor.
  const next = today && stage !== 'closed' ? nextFor(claim, today, miss ? miss.short : null) : null
  return (
    <li className={'group ' + (claim.outcome === 'denied' ? 'bg-rose-50/70 border-l-4 border-l-rose-500' : u === 'expired' ? 'bg-rose-50/60' : u === 'critical' ? 'bg-rose-50/30' : '')}>
      {/* PHONE (2026-11-09): the row wraps — the claim takes the first line, its controls the second.
          It used to be one line at every width, and the close-out buttons were hidden on a phone. */}
      <div className="flex items-center gap-x-2.5 gap-y-1.5 flex-wrap sm:flex-nowrap px-3 sm:px-4 py-2">
        {mg.on && stage !== 'closed' && <input type="checkbox" checked={mg.picked.has(claim.id)} onChange={() => mg.toggle(claim.id)} className="shrink-0 w-5 h-5" title="Pick to merge" />}
        <button type="button" onClick={mg.on && stage !== 'closed' ? () => mg.toggle(claim.id) : onOpen} className={'flex-1 min-w-0 text-left ' + (mg.on && stage !== 'closed' ? 'basis-[80%]' : 'basis-full') + ' sm:basis-0'}>
          <div className="flex items-center gap-1.5 flex-wrap">
            {unfiled && turnoverDrives(claim) && <TurnoverChip claim={claim} />}
            {unfiled && <DeadlineChip claim={claim} />}
            {unfiled && <HardChip claim={claim} />}
            <span className="text-[13.5px] font-semibold text-ink truncate max-w-[18rem]">{claimTitle(claim)}</span>
            {showStage && <Tag tone="brand">{STAGE_LABEL[stage] || stage}</Tag>}
            {rev && <Tag tone="rose" title={'Recommended to file' + (rev.by ? ' by ' + rev.by : '') + ' — waiting on ' + rev.name + ' to approve'}>🚩 Needs approval · {rev.name}</Tag>}
            {stage === 'review' && !rev && <Tag tone="amber" title="Recommended to file, but no approver was picked — open it to pick one">🚩 Pick an approver</Tag>}
            {moveErr && <Tag tone="rose">{moveErr}</Tag>}
            {!unfiled && <DeadlineChip claim={claim} />}
            {!unfiled && <HardChip claim={claim} />}
            {!(unfiled && turnoverDrives(claim)) && <TurnoverChip claim={claim} />}
            {miss && miss.key !== 'called' && <Tag tone="amber" title={'Before it can be filed: ' + gates.filter(g => !g.ok).map(g => g.label).join(' · ') + ' — open the claim to add it'}>Needs {miss.short}{miss.more ? ' +' + miss.more : ''}</Tag>}
            {stage !== 'closed' && lacksReceipt(items) && <Tag tone="amber" title="An item on this claim has no receipt on file. Channels want the real invoice and proof we paid it.">No receipt</Tag>}
            {claim.channel && <Tag>{claim.channel}</Tag>}
            {claim.waiting_on && stage === 'submitted' && <Tag tone="sky">{claim.waiting_on === 'escalated' ? 'Escalated' : claim.waiting_on === 'guest' ? 'Awaiting guest' : 'Awaiting channel'}</Tag>}
            {claim.outcome && !(settling && (claim.outcome === 'won' || claim.outcome === 'partial')) && (
              <Tag tone={claim.outcome === 'denied' ? 'roseSolid' : claim.outcome === 'won' || claim.outcome === 'partial' ? 'emerald' : 'slate'} title={claim.outcome === 'denied' ? 'The channel denied this claim — nothing was paid' : undefined}>
                {claim.outcome === 'won' ? 'Paid · full' : claim.outcome === 'partial' ? 'Paid · partial' : claim.outcome === 'denied' ? '🚩 DENIED · not paid' : claim.outcome.charAt(0).toUpperCase() + claim.outcome.slice(1)}
              </Tag>
            )}
            <Tag tone={done === gates.length ? 'emerald' : 'slate'} title={gates.map(g => (g.ok ? '✓ ' : '· ') + g.label).join('\n') + '\n' + items.length + ' item' + (items.length === 1 ? '' : 's')}>{done}/{gates.length} evidence</Tag>
            {settling && !claim.outcome && <Tag tone="amber" title="In this section but no payment recorded yet — Mark paid with the amount and date, or Denied">Not marked paid</Tag>}
            {claim.payment_verified === true && claim.owner_adjusted !== true && stage === 'settle' && <Tag tone="amber" title="Paid — owner statement still to adjust">Adjust owner</Tag>}
            {settling && !canClose && <Tag tone="slate" title="Only Accounting, the GM or Admin can close a claim"><Lock size={10} className="inline -mt-0.5" /> Accounting closes</Tag>}
          </div>
          {next && next.text && <div className={'mt-0.5 text-[12px] ' + (next.tone === 'rose' ? 'text-rose-700' : next.tone === 'amber' ? 'text-amber-800' : 'text-muted')}><span className="font-semibold">Next:</span> {next.text}</div>}
        </button>
        {!mg.on && mg.dups[claim.id] && (
          <button onClick={() => mg.start(mg.dups[claim.id])} title="More than one live claim is open against this reservation. Tap to tick them for a merge — you choose which one to keep, and nothing merges until you confirm."
            className={chip + 'border-amber-300 bg-amber-50 text-amber-900'}>
            <Combine size={11} /> {mg.dups[claim.id].length} on this stay · Merge
          </button>
        )}
        {miss && miss.key === 'called' && !mg.on && (
          <button onClick={() => quick({ guest_called: true }, 'call')} disabled={!!quickBusy || moving}
            title={'The one thing still missing before filing' + (miss.more ? ' (plus ' + miss.more + ' more)' : '') + ': the guest has to be contacted first. Tap once the call is made — it is recorded on the claim.'}
            className={chip + 'border-amber-300 bg-amber-50 text-amber-900'}>
            {quickBusy === 'call' ? <Loader2 size={11} className="animate-spin" /> : null} Guest called ✓{miss.more ? ' · +' + miss.more + ' more' : ''}
          </button>
        )}
        {!editing && (settling && (claim.outcome === 'won' || claim.outcome === 'partial') ? (
          <button onClick={openEditor} disabled={!!quickBusy || moving} className="shrink-0 text-right leading-tight rounded-md px-1.5 py-0.5 hover:bg-emerald-50"
            title={'Asked ' + money(amount) + ' · received ' + money(num(claim.amount_paid) || 0) + (claim.paid_on ? ' on ' + claim.paid_on : '') + ' — click to change'}>
            <span className="block text-[13px] font-bold tabular-nums text-emerald-700">Paid {money(num(claim.amount_paid) || 0)}{claim.paid_on ? ' · ' + shortDate(claim.paid_on) : ''}</span>
            <span className="block text-[10.5px] text-muted tabular-nums">{claim.outcome === 'partial' ? 'partial · ' : ''}{amount > 0 ? 'of ' + money(amount) : ''}{!claim.paid_on ? ' · no date' : ''}</span>
          </button>
        ) : settling && claim.outcome === 'denied' ? (
          <button onClick={openEditor} disabled={!!quickBusy || moving} title="Denied — click to change" className="shrink-0 text-[13px] font-bold text-rose-700 tabular-nums rounded-md px-1.5 py-0.5 hover:bg-rose-50">Not paid · $0</button>
        ) : (stage === 'submitted' || settling) ? (
          <>
            {amount > 0 && <span className="text-[13px] font-bold text-ink tabular-nums shrink-0">{money(amount)}</span>}
            <button onClick={openEditor} disabled={!!quickBusy || moving} title="The channel paid — enter the amount and the date it was paid" className={chip + 'border-emerald-600 bg-emerald-600 text-white'}>Mark paid</button>
          </>
        ) : amount > 0 && <span className="text-[13px] font-bold text-ink tabular-nums shrink-0">{money(amount)}</span>)}
        {editing && (
          <span className="shrink-0 inline-flex items-center gap-1 flex-wrap">
            <span className="text-[11px] font-semibold text-muted">Received $</span>
            <input autoFocus value={amt} onChange={e => setAmt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') savePaid(); if (e.key === 'Escape') setEditing(false) }}
              inputMode="decimal" placeholder="0.00" className="w-20 text-[12px] border border-line rounded-md px-1.5 py-1 tabular-nums" />
            <span className="text-[11px] font-semibold text-muted">on</span>
            <input type="date" value={paidOn} onChange={e => setPaidOn(e.target.value)} className="text-[12px] border border-line rounded-md px-1.5 py-[3px]" title="The date the money was paid" />
            <button onClick={savePaid} disabled={!!quickBusy} className={chip + 'border-emerald-600 bg-emerald-600 text-white'}>{quickBusy === 'dec' ? <Loader2 size={11} className="animate-spin" /> : null} Save</button>
            {claim.outcome !== 'denied' && <button onClick={markDenied} disabled={!!quickBusy} className={chip + 'border-rose-300 bg-white text-rose-700'} title="The channel said no — nothing paid">Denied</button>}
            {settling && <button onClick={backToWaiting} disabled={!!quickBusy} className={chip + 'border-line bg-white text-muted hover:text-ink'} title="Not decided after all — back to Submitted">Back to waiting</button>}
            <button onClick={() => setEditing(false)} className="text-muted hover:text-ink" title="Cancel"><X size={13} /></button>
          </span>
        )}
        {settling && (
          <span className="inline-flex items-center gap-1 shrink-0 flex-wrap">
            {moneyDue && <button onClick={() => quick({ payment_verified: !claim.payment_verified }, 'pay')} disabled={!!quickBusy || moving}
              title={claim.payment_verified ? 'Payment verified in the account — click to undo' : 'Tick when the money has actually landed in the account, not just been approved'}
              className={chip + (claim.payment_verified ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-line bg-white text-muted hover:text-ink')}>
              {quickBusy === 'pay' ? <Loader2 size={11} className="animate-spin" /> : claim.payment_verified ? <CheckCircle2 size={11} /> : null} Money in
            </button>}
            {moneyDue && <button onClick={() => quick({ owner_adjusted: !claim.owner_adjusted }, 'own')} disabled={!!quickBusy || moving}
              title={claim.owner_adjusted ? 'Owner / PMC statement adjusted — click to undo' : 'Tick when the recovery is reflected on the owner\'s statement'}
              className={chip + (claim.owner_adjusted ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-line bg-white text-muted hover:text-ink')}>
              {quickBusy === 'own' ? <Loader2 size={11} className="animate-spin" /> : claim.owner_adjusted ? <CheckCircle2 size={11} /> : null} Owner adjusted
            </button>}
            {canClose && <button onClick={() => move('closed')} disabled={moving || !!quickBusy}
              title={!moneyDue ? 'Nothing to collect — close the claim' : bothDone ? 'Both steps done — close the claim' : 'Close the claim now (a step is still open — it stays recorded as not done)'}
              className={chip + (!moneyDue || bothDone ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-line bg-white text-muted hover:text-ink')}>
              {moving ? <Loader2 size={11} className="animate-spin" /> : null} Close
            </button>}
          </span>
        )}
        {!settling && <select value={stage} onChange={e => move(e.target.value)} disabled={moving} title="Move this claim to another stage"
          className="shrink-0 text-[11.5px] font-semibold border border-line rounded-md bg-white px-1.5 py-1 min-h-[36px] sm:min-h-0 max-w-[9.5rem] disabled:opacity-50">
          {STAGES.filter(s2 => canClose || s2.key !== 'closed' || stage === 'closed').map(s2 => <option key={s2.key} value={s2.key} disabled={!canClose && stage === 'closed' && s2.key !== 'closed'}>{s2.key === stage ? '● ' : 'Move to: '}{s2.label}</option>)}
        </select>}
        {/* On a mouse the delete appears on hover; a touch screen has no hover, so on a phone it is
            always there. It sits outside the open button, so it can never open the claim. */}
        <span className="shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition">
          <Tip label="Delete this claim"><DeleteButton variant="icon" title="Delete this claim" onDelete={onDelete} /></Tip>
        </span>
      </div>
    </li>
  )
}

// ── starting a claim ───────────────────────────────────────────────────────
// You do not type a claim; you point at the stay it happened on. Everything identifying comes off
// the booking, which is the only way the confirmation code is guaranteed right.
function NewClaimModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState('')
  const [matches, setMatches] = useState<Match[] | null>(null)
  const [err, setErr] = useState('')

  const run = async () => {
    const s = q.trim()
    if (s.length < 2) return
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/claims?search=' + encodeURIComponent(s), { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.ok === false) { setErr(j.error || 'Search failed.'); return }
      setMatches(Array.isArray(j.matches) ? j.matches : [])
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy(false) }
  }

  const create = async (m: Match) => {
    setCreating(m.reservationId); setErr('')
    try {
      const r = await fetch('/api/claims', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservationId: m.reservationId }),
      })
      const j = await r.json()
      if (!r.ok || j.ok === false) { setErr(j.error || 'Could not create the claim.'); setCreating(''); return }
      onCreated(String(j.id))
    } catch (e: any) { setErr(String(e?.message || e)); setCreating('') }
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink/40 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      {/* mt-16 threw a third of a phone screen away before the search box appeared. */}
      <div className="bg-white rounded-2xl border border-line shadow-xl w-full max-w-2xl mt-4 sm:mt-16 mb-[calc(env(safe-area-inset-bottom,0px)+4.25rem)] sm:mb-0" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-5 py-3 border-b border-line">
          <ShieldAlert size={16} className="text-ink" />
          <span className="font-semibold text-ink">Start a claim</span>
          <span className="ml-auto"><IconBtn title="Close" onClick={onClose}><X size={15} /></IconBtn></span>
        </div>
        <div className="p-5">
          <div className="flex gap-2">
            <input
              autoFocus value={q} onChange={e => setQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') run() }}
              placeholder="Guest name or confirmation code…"
              className="flex-1 text-sm border border-line rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
            <button onClick={run} disabled={busy || q.trim().length < 2} className="text-sm font-semibold px-4 py-2 rounded-lg bg-ink text-white disabled:opacity-40 inline-flex items-center gap-1.5">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />} Search
            </button>
          </div>
          {err && <div className="mt-3 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{err}</div>}

          {matches && matches.length === 0 && (
            <div className="mt-4 text-sm text-muted text-center py-6">No stay matches that. Cancellations and inquiries are never offered.</div>
          )}

          {matches && matches.length > 0 && (
            <div className="mt-4 space-y-2 max-h-[50vh] overflow-y-auto">
              {matches.map(m => {
                const d = m.daysLeft
                const tone = d === null ? 'text-muted' : d < 0 ? 'text-rose-700 font-semibold' : d <= 2 ? 'text-rose-700 font-semibold' : d <= 5 ? 'text-amber-800 font-semibold' : 'text-emerald-700'
                return (
                  <div key={m.reservationId} className="rounded-xl border border-line p-3 flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-ink">{m.guestName || 'Guest'}</div>
                      <div className="text-[12px] text-muted">
                        {m.unitLabel}{m.unitNo ? ' · ' + m.unitNo : ''} · {m.channel}
                        {m.confirmationCode && <> · <span className="font-mono">{m.confirmationCode}</span></>}
                      </div>
                      <div className="text-[12px] text-muted">{m.checkIn} to {m.checkOut}</div>
                      <div className={'text-[12px] mt-0.5 ' + tone}>
                        {d === null ? 'No checkout date on this booking'
                          : d < 0 ? 'Due ' + Math.abs(d) + ' day(s) ago' + (m.deadline ? ' · window ' + m.deadline : '')
                          : 'Due ' + (m.due || m.deadline) + ' — ' + d + ' day(s)' + (m.route ? ' · ' + m.route : '')}
                      </div>
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-1">
                      {m.existingClaimId ? (
                        <Link href={'/claims/' + m.existingClaimId} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900">
                          Claim exists — open
                        </Link>
                      ) : (
                        <button onClick={() => create(m)} disabled={!!creating} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg bg-ink text-white disabled:opacity-40 inline-flex items-center gap-1.5">
                          {creating === m.reservationId ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} Start claim
                        </button>
                      )}
                      <a href={m.guestyUrl} target="_blank" rel="noreferrer" className="text-[11px] text-muted hover:underline inline-flex items-center gap-1">
                        Guesty <ExternalLink size={9} />
                      </a>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {!matches && (
            <p className="mt-3 text-[12px] text-muted flex items-center gap-1.5" title="Airbnb and Vrbo close 14 days after checkout; direct bookings have no window because we hold the card. Every claim is stamped with a due date and a hard cutoff.">
              <CheckCircle2 size={13} className="shrink-0" /> Guest, dates, code and filing deadline come off the booking.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
