'use client'
// THE CALLS DESK — a call center, not a list (Jon, 2026-09-08 evening).
//
// Four tabs. WELCOME is the daily sheet — today and the next 72 hours, grouped by arrival day,
// MANDATORY calls first inside each day (luxury buildings, big bookings, recovery units). It is
// today- and future-focused (Jon, 2026-09-09): the arrival day is the last day a call counts, so no
// past arrival is ever a card here. POST-CHECKOUT is the guest who just left a recovery unit.
// SCOREBOARD is the durable record — who called, what got done, what the nightly close-out marked
// incomplete. ALL ARRIVALS is the 14-day view. The old RECOVERY tab (every future arrival at a
// unit waiting for a good review) moved to the Reviews page on 2026-09-09; recovery arrivals inside
// the 72-hour window are simply mandatory calls on the WELCOME sheet.
//
// Every row can be CLAIMED ("Take it") so two people never dial the same guest, and every call
// ends in an OUTCOME — Reached / Voicemail / No answer — so "called" means something specific.
// A No answer keeps the row on the sheet and counts the attempt; the close-out at midnight turns
// whatever is still open into an `incomplete` row with the attempts on it.
//
// The script panel is the one built earlier today: facts as chips, the must-dos in the only box,
// six steps, the building guide behind a toggle, notes last.
import { welcomeNext, postNext } from '@/lib/calls-next'
import { useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw, PhoneCall, Check, AlertTriangle, Loader2, Copy, StickyNote, MapPin, KeyRound, ChevronDown, CreditCard, CalendarDays, Globe, Car, Star, Wrench, HeartHandshake, PhoneOff, MessageSquareWarning, Crown, Gem, Hand, Voicemail, UserCheck, FileText, X } from 'lucide-react'
import { channelOf, channelPolicy, buildingGuideFor } from '@/lib/welcome-call-guide'
import { IconBtn, Tip } from '@/components/lean'
import { isBookingChannel, ratingDisplay } from '@/lib/review-scale'
import { CallNoteBtn, CallNoteStrip, CallNoteText, saveCallNote, type CallNoteSaved } from '@/components/CallNote'
import { StayPanel } from '@/components/StayPanel'
import { GuestChecksDesk } from '@/components/GuestChecksDesk'
import type { Channel, ChannelRule } from '@/lib/welcome-call-guide'

// THE EDITED RULES (Jon, 2026-10-03): the call script reads the same per-channel rules the ID &
// deposits desk uses, so a rule changed there changes what the caller is told to check.
let RULES_CACHE: Partial<Record<Channel, ChannelRule>> | null = null
function useCheckRules() {
  const [rules, setRules] = useState<Partial<Record<Channel, ChannelRule>> | null>(RULES_CACHE)
  useEffect(() => { if (RULES_CACHE) return; fetch('/api/guest-checks/rules', { cache: 'no-store' }).then(r => r.json()).then(j => { if (j && j.ok && j.rules) { RULES_CACHE = j.rules; setRules(j.rules) } }).catch(() => {}) }, [])
  return rules
}

type Recovery = { listingId: string; rating: number; channel: string; guest: string; content: string; at: string; openDays: number; reviewsSince: number }
type Glitch = { id: string; overview: string; status: string; at: string }
type Tier = 'recovery' | 'lux' | 'big' | 'standard'

type Row = {
  id: string; guest: string; guestId: string; listing: string; building: string; check_in: string
  phone: string; value: number; source: string; notes: string
  status: { paidFull: boolean; balance: number; currency: string; parking: number | null; addOns: { t: string; amt: number }[]; nights: number; checkOut: string }
  tier: Tier; mandatory: boolean
  done: boolean; outcome: string; attempts: number
  callValue: string; calledBy: string; calledAt: string
  /** What people typed on this call (guest_calls.note), one dated line per note. */
  callNote: string
  claimedBy: string; claimedAt: string
  proof: Proof
  phoneCheck?: PhoneCheck
  sensitive: boolean
  due: boolean; dueToday: boolean; lastChance: boolean; closed: boolean; incomplete: boolean
  prio: number
  recovery: Recovery | null
}
type OutRow = {
  id: string; guest: string; listing: string; building: string; check_in: string; check_out: string
  phone: string; value: number; source: string; nights: number; notes: string
  glitches: Glitch[]; recovery: Recovery | null; reasons: string[]
  done: boolean; outcome: string; attempts: number; calledBy: string; calledAt: string; callNote: string
  claimedBy: string; claimedAt: string
  proof: Proof
  phoneCheck?: PhoneCheck
  closed: boolean; incomplete: boolean
}
/** Whether Talkroute has any call to this guest / number at all (lib/call-desk phoneChecks). */
type PhoneCheck = { intl: boolean; calls: number; connected: boolean; lastAt: string }
// TALKROUTE (2026-09-21). What the phone system last saw for this call: the source of the outcome
// ('talkroute' when the call record proved it, 'manual' / '' when a person pressed a button), the
// last attempt and its result, and how long the guest actually talked.
type Proof = {
  source: string; lastAttemptAt: string; lastResult: string; talkSeconds: number
  note: string; promised: string[]; issues: string[]; sentiment: string; callId: string; noteBy: string
}
/** How the call was proven and whether it was written up (Jon, 2026-09-25: "see if called with
 *  Talkroute, who completed and if transcribed"). Three small tags, only when they apply. */
function ProofTags({ p, done, by, pc }: { p: Proof; done: boolean; by?: string; pc?: PhoneCheck }) {
  const tr = p.source === 'talkroute' || p.lastResult === 'answered' || p.talkSeconds > 0
  // BY HAND, CHECKED AGAINST THE PHONE SYSTEM (Jon, 2026-10-02: "verify that when it's marked completed
  // there's a Talkroute call associated with that number. If not, inform me"). International numbers
  // are called over WhatsApp, which Talkroute never sees — so those are never questioned.
  const byHand = done && !tr
  const verdict = !byHand ? '' : pc?.intl ? 'intl' : pc?.connected ? 'proven' : (pc?.calls || 0) > 0 ? 'attempted' : 'none'
  return (<>
    {/* CLEAN-UP (Jon, 2026-11-20): a proven, finished call needs nobody — plain tags. Colour stays on
        the ones that ask a question (no Talkroute call, tried but not connected, not transcribed). */}
    {tr && <Tag title={`Talkroute saw this call${p.lastAttemptAt ? ' · ' + day(p.lastAttemptAt) : ''}${p.talkSeconds ? ' · talked ' + talkMins(p.talkSeconds) : ''}`}>Talkroute{p.talkSeconds ? ` ${talkMins(p.talkSeconds)}` : ''}</Tag>}
    {byHand && verdict === 'proven' && <Tag title="Marked complete by hand — and Talkroute has a connected call to this guest's number">By hand · Talkroute agrees</Tag>}
    {byHand && verdict === 'attempted' && <Tag tone="amber" title="Marked complete by hand; Talkroute has calls to this number but none that connected">By hand · Talkroute: tried, not connected</Tag>}
    {byHand && verdict === 'none' && <Tag tone="rose" title="Marked complete by hand and Talkroute has NO call to this guest's number in the last two weeks — made from a personal phone, or not made?">By hand · no Talkroute call</Tag>}
    {byHand && verdict === 'intl' && <Tag title="Marked complete by hand — international number, called over WhatsApp, which Talkroute cannot see">By hand · intl (WhatsApp)</Tag>}
    {!done && pc?.intl && <Tag title="International number — call over WhatsApp, then log it here (Talkroute will not see it)">intl · WhatsApp</Tag>}
    {p.callId
      ? <Tag title={'Transcribed and written up' + (p.noteBy ? ' · ' + who(p.noteBy) : '')}>Transcribed</Tag>
      : (tr && p.talkSeconds > 0 ? <Tag tone="amber" title="The phone system saw a conversation but no transcript has been written up yet">Not transcribed</Tag> : null)}
    {done && by && <Tag>Completed · {who(by)}</Tag>}
  </>)
}
function talkMins(sec: number) { return sec >= 60 ? `${Math.round(sec / 60)} min` : `${sec}s` }
// CLEAN-UP (Jon, 2026-11-20): the review-scale rule on the desk too. Ratings are stored out of 5, so
// a Booking.com 7/10 was printed here as "3.5★"; it now reads 7/10, everything else N.N★.
const recScore = (rec: { rating: number; channel: string }) => isBookingChannel(rec.channel) ? ratingDisplay(rec.rating, rec.channel) : rec.rating.toFixed(1) + '★'
/**
 * WHAT WAS SAID (2026-09-21, Jon: "in the call on call desk i should be able to see record notes").
 * The note written from the recording, on the card. Promises first when there are any — the caller
 * needs to know what we already owe this guest before dialling them again.
 */
function CallNote({ p }: { p: Proof }) {
  if (!p.note) return null
  const tone = p.sentiment === 'unhappy' ? 'border-rose-200 bg-rose-50/60' : p.sentiment === 'happy' ? 'border-emerald-200 bg-emerald-50/50' : 'border-line bg-app/50'
  return (
    <div className={`mt-1.5 rounded-xl border px-2.5 py-2 ${tone}`}>
      <div className="text-[10px] uppercase tracking-[0.12em] font-semibold text-muted flex items-center justify-between gap-2 mb-0.5">
        <span className="inline-flex items-center gap-1"><FileText size={10} /> From the call{p.noteBy ? ` · ${p.noteBy}` : ''}</span>
        {p.callId && <a href={`/welcome-calls/call/${p.callId}`} className="normal-case tracking-normal text-brand-600 hover:underline font-semibold">Full transcript →</a>}
      </div>
      <div className="text-[12.5px] text-ink">{p.note}</div>
      {p.promised.length > 0 && <div className="text-[11.5px] text-brand-700 mt-1"><b>We promised:</b> {p.promised.join(' · ')}</div>}
      {p.issues.length > 0 && <div className="text-[11.5px] text-rose-700 mt-0.5"><b>Flagged:</b> {p.issues.join(' · ')}</div>}
    </div>
  )
}

function ProofLine({ p, done, kind }: { p: Proof; done: boolean; kind: 'welcome' | 'post' }) {
  if (!p.lastAttemptAt) return null
  const res = p.lastResult
  const when = day(p.lastAttemptAt)
  if (res === 'answered') {
    return (
      <div className={`text-[11px] mt-0.5 inline-flex items-center gap-1 ${done ? 'text-emerald-700' : 'text-brand-700'}`}>
        <PhoneCall size={11} /> Talkroute: answered · {talkMins(p.talkSeconds)} · {when}
        {!done && kind === 'post' && <span className="text-ink font-semibold"> — what did they say? Pick an outcome below.</span>}
      </div>
    )
  }
  return <div className="text-[11px] text-muted mt-0.5 inline-flex items-center gap-1"><PhoneOff size={11} /> Talkroute: {res === 'missed' ? 'no answer' : res || 'no answer'} · {when}</div>
}
type Kpis = {
  dueNow: number; dueToday: number; lastChance: number; mandatoryOpen: number; mandatoryDoneToday: number
  calledToday: number; pending: number
  coverage: number | null; coverageOf: number; coverageMissed: number; coverageShort: boolean
  recoveryUnits: number; recoveryCalls: number; postDue: number; closedOut: number; recoveryFailed: boolean
}

// Sort weight inside a day — lux first (Jon: "lux calls get priority"), then recovery, big, standard.
const TIER_RANK: Record<Tier, number> = { lux: 0, recovery: 1, big: 2, standard: 3 }

const money = (n: number) => n ? '$' + Math.round(n).toLocaleString() : ''
const who = (e: string) => e ? (e.split('@')[0] || e) : ''
/**
 * The reply, or a sentence a caller can act on.
 *
 * A route that runs past its limit is answered by the platform with an HTML gateway page, not JSON.
 * `await r.json()` then throws a SyntaxError, and what reached the screen was "Unexpected token '<'"
 * — from a button the caller had just watched spin. CCS, 2026-09-17: "it just sits there thinking
 * for a moment and doesn't update."
 *
 * So: read the body once as text, parse it only if it is JSON, and otherwise say what happened and
 * whether it is safe to press again.
 */
async function readReply(r: Response): Promise<any> {
  const text = await r.text().catch(() => '')
  try { return text ? JSON.parse(text) : {} } catch { /* not JSON — below */ }
  if (r.status === 504 || r.status === 502 || r.status === 408) {
    throw new Error('Guesty took too long to answer, so nothing was saved. Press it again in a moment — this cannot double-record a call.')
  }
  throw new Error(`The server answered ${r.status} instead of a result, so nothing was saved. Press it again in a moment.`)
}

const day = (iso: string) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) } catch { return '' } }
const longDay = (ymd: string) => { try { return new Date(ymd + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) } catch { return ymd } }
const shortDay = (ymd: string) => { try { return new Date(ymd + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) } catch { return ymd } }
const Badge = ({ cls, Icon, children }: { cls: string; Icon?: any; children: any }) => (
  <span className={`text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded inline-flex items-center gap-0.5 ${cls}`}>{Icon ? <Icon size={10} /> : null}{children}</span>
)

type DayStat = { day: string; mandatory: { completed: number; incomplete: number; open: number; rate: number | null }; other: { completed: number; incomplete: number; open: number; rate: number | null } }
/**
 * Today's two scores, big, then the last seven days in a strip. MANDATORY reads against 100% —
 * anything less is red, because a mandatory call not made is the whole point of the list. OTHER
 * reads as completed-of-due. Past days come from guest_calls (the durable log); today comes from
 * the live rows so the numbers move as buttons are pressed.
 */
function DayScore({ today, mandatoryDone, mandatoryOpen, otherDone, otherOpen, chips }: { today: string; mandatoryDone: number; mandatoryOpen: number; otherDone: number; otherOpen: number; chips: string[] }) {
  const [days, setDays] = useState<DayStat[]>([])
  useEffect(() => {
    let live = true
    fetch('/api/calls/stats?days=8', { cache: 'no-store' }).then(r => r.json()).then(j => { if (live && Array.isArray(j?.byDay)) setDays(j.byDay) }).catch(() => {})
    return () => { live = false }
  }, [today])
  const mTot = mandatoryDone + mandatoryOpen, oTot = otherDone + otherOpen
  const mPct = mTot ? Math.round((mandatoryDone / mTot) * 100) : 100
  const oPct = oTot ? Math.round((otherDone / oTot) * 100) : 100
  const past = days.filter(d => d.day < today).slice(-7)
  const pct = (a: { completed: number; incomplete: number; open: number }) => { const t = a.completed + a.incomplete + a.open; return t ? Math.round((a.completed / t) * 100) : null }
  const mTone = (p: number | null) => p == null ? 'text-muted' : p === 100 ? 'text-emerald-700' : 'text-rose-600'
  const oTone = (p: number | null) => p == null ? 'text-muted' : p >= 90 ? 'text-emerald-700' : p >= 70 ? 'text-amber-700' : 'text-rose-600'
  const wd = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' })
  return (
    <section className="rounded-2xl border border-line bg-white overflow-hidden">
      <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-line">
        <div className="px-5 py-4">
          <div className="text-[11px] uppercase tracking-wider text-muted font-semibold inline-flex items-center gap-1.5"><Crown size={12} className="text-brand-600" /> Mandatory calls today <span className="normal-case tracking-normal font-medium">· must be 100%</span></div>
          <div className="flex items-baseline gap-3 mt-1.5">
            <span className={`text-4xl font-bold tabular-nums leading-none ${mTot ? (mPct === 100 ? 'text-emerald-600' : 'text-rose-600') : 'text-ink'}`}>{mandatoryDone}<span className="text-2xl text-muted font-semibold"> / {mTot}</span></span>
            <span className={`text-sm font-bold ${mTot ? (mPct === 100 ? 'text-emerald-700' : 'text-rose-600') : 'text-muted'}`}>{mTot ? mPct + '%' : 'none due'}{mTot && mPct === 100 ? ' ✓' : ''}</span>
          </div>
          <div className="text-[12px] text-muted mt-1.5">must call · unit recovery{mandatoryOpen ? <span className="text-rose-600 font-semibold"> · {mandatoryOpen} still to call</span> : ''}</div>
        </div>
        <div className="px-5 py-4">
          <div className="text-[11px] uppercase tracking-wider text-muted font-semibold inline-flex items-center gap-1.5"><PhoneCall size={12} className="text-brand-600" /> Other calls today <span className="normal-case tracking-normal font-medium">· completed</span></div>
          <div className="flex items-baseline gap-3 mt-1.5">
            <span className={`text-4xl font-bold tabular-nums leading-none ${oTot ? (oPct >= 90 ? 'text-emerald-600' : oPct >= 70 ? 'text-amber-700' : 'text-rose-600') : 'text-ink'}`}>{otherDone}<span className="text-2xl text-muted font-semibold"> / {oTot}</span></span>
            <span className={`text-sm font-bold ${oTot ? oTone(oPct) : 'text-muted'}`}>{oTot ? oPct + '%' : 'none due'}</span>
          </div>
          <div className="text-[12px] text-muted mt-1.5">welcome calls due in 72 hours · post-checkout{otherOpen ? ` · ${otherOpen} open` : ''}</div>
        </div>
      </div>
      {/* By day: same two scores for each of the last seven days, so a good week and a bad week look different. */}
      <div className="border-t border-line px-3 py-2.5 overflow-x-auto">
        <div className="flex items-stretch gap-1.5 min-w-max">
          <div className="flex flex-col justify-center pr-2 text-[10px] uppercase tracking-wide text-muted font-semibold leading-tight"><span>Mand.</span><span className="mt-2">Other</span></div>
          {past.map(d => { const mp = pct(d.mandatory), op = pct(d.other); const mt = d.mandatory.completed + d.mandatory.incomplete + d.mandatory.open; const ot = d.other.completed + d.other.incomplete + d.other.open; return (
            <div key={d.day} className="w-[62px] rounded-lg border border-line px-1.5 py-1 text-center">
              <div className="text-[10px] font-semibold text-muted">{wd(d.day)} <span className="font-normal">{d.day.slice(8)}</span></div>
              <div className={`text-[12px] font-bold tabular-nums ${mTone(mp)}`}>{mt ? `${d.mandatory.completed}/${mt}` : '—'}</div>
              <div className={`text-[12px] font-bold tabular-nums ${oTone(op)}`}>{ot ? `${d.other.completed}/${ot}` : '—'}</div>
            </div>
          )})}
          <div className="w-[62px] rounded-lg border-2 border-brand-500 bg-brand-50 px-1.5 py-1 text-center">
            <div className="text-[10px] font-bold text-brand-800">Today</div>
            <div className={`text-[12px] font-bold tabular-nums ${mTot ? mTone(mPct) : 'text-muted'}`}>{mTot ? `${mandatoryDone}/${mTot}` : '—'}</div>
            <div className={`text-[12px] font-bold tabular-nums ${oTot ? oTone(oPct) : 'text-muted'}`}>{oTot ? `${otherDone}/${oTot}` : '—'}</div>
          </div>
        </div>
      </div>
      {chips.length > 0 && <div className="border-t border-line px-4 py-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">{chips.map((c, i) => <span key={i}>{c}</span>)}</div>}
    </section>
  )
}

function Kpi({ label, value, sub, tone }: { label: string; value: any; sub?: string; tone?: 'rose' | 'emerald' | 'amber' | 'brand' }) {
  const v = tone === 'rose' ? 'text-rose-600' : tone === 'emerald' ? 'text-emerald-600' : tone === 'amber' ? 'text-amber-700' : tone === 'brand' ? 'text-brand-700' : 'text-ink'
  return (
    <div className="rounded-2xl border border-line bg-white px-3.5 py-3">
      <div className={`text-2xl font-bold tabular-nums leading-none ${v}`}>{value}</div>
      <div className="text-[10.5px] uppercase tracking-wider text-muted font-semibold mt-1.5">{label}</div>
      {sub && <div className="text-[11px] text-muted/80 mt-0.5">{sub}</div>}
    </div>
  )
}

function Chip({ Icon, children, tone }: { Icon: any; children: any; tone?: 'warn' | 'ok' }) {
  const cls = tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-900' : tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-line bg-white text-muted'
  return <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px] ${cls}`}><Icon size={11} className="shrink-0" />{children}</span>
}

/** Inside the script: what the last guest wrote, and what this call is for. */
function RecoveryNote({ rec, unit }: { rec: Recovery; unit: string }) {
  return (
    <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5">
      <div className="font-bold text-rose-800 flex items-center gap-1.5 text-[12px]">
        <HeartHandshake size={13} /> The goal of this call is a good review at {unit}
      </div>
      <div className="mt-1 text-[11.5px] text-rose-900/90">
        Last review <b>{recScore(rec)}</b>{rec.channel ? ` on ${rec.channel}` : ''}{rec.guest ? ` from ${rec.guest}` : ''} · {rec.openDays} {rec.openDays === 1 ? 'day' : 'days'} ago
        {rec.reviewsSince > 0 && <> · {rec.reviewsSince} review{rec.reviewsSince === 1 ? '' : 's'} since, none of them good</>}
      </div>
      {rec.content && <div className="mt-1.5 text-[11.5px] text-rose-900 italic border-l-2 border-rose-300 pl-2">&ldquo;{rec.content}&rdquo;</div>}
      <div className="mt-1.5 text-[11px] text-rose-800/80">Do not read the review to the guest. Use it to know what to check before they arrive, and to ask the right question on the call.</div>
    </div>
  )
}

function NoteBox({ id, prior, draft, setDraft, onSave, saving, saved, placeholder }: {
  id: string; prior: string; draft: Record<string, string>; setDraft: (f: (d: Record<string, string>) => Record<string, string>) => void
  onSave?: () => void; saving: boolean; saved: boolean; placeholder?: string
}) {
  return (
    <div className="rounded-lg border border-line bg-white p-2.5">
      <div className="font-bold text-ink flex items-center gap-1.5 text-[12px]"><StickyNote size={13} /> Call notes → reservation</div>
      {prior && <div className="mt-1.5 text-[11px] text-muted whitespace-pre-wrap border-l-2 border-line pl-2 max-h-28 overflow-auto">{prior}</div>}
      <textarea value={draft[id] || ''} onChange={e => setDraft(d => ({ ...d, [id]: e.target.value }))} rows={2}
        placeholder={placeholder || 'Arrival time, who you spoke to, anything they asked for…'}
        className="mt-1.5 w-full rounded-lg border border-line px-2.5 py-2 text-[12px] text-ink focus:outline-none focus:border-brand-600" />
      {onSave && (
        <div className="mt-1.5 flex items-center gap-2 flex-wrap">
          <button onClick={onSave} disabled={saving || !(draft[id] || '').trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-ink text-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-40">{saving ? <Loader2 size={13} className="animate-spin" /> : <StickyNote size={13} />} Save note</button>
          {saved && <span className="text-[12px] text-emerald-700 inline-flex items-center gap-1"><Check size={12} /> Saved to Guesty</span>}
          <span className="text-[11px] text-muted/70">Internal only · adds your name + date</span>
        </div>
      )}
    </div>
  )
}

// ── THE SCRIPT PANEL ──────────────────────────────────────────────────────────────────────────────
// Rewritten 2026-09-25 (Jon: "let's improve the script"). A welcome call has five jobs, in this
// order: open warmly, confirm the facts of the arrival, do the channel's must-dos, set the three
// expectations that prevent most bad reviews (check-in time, how access arrives, the one rule that
// matters), and close with the promise that they can reach a person. Everything the script says
// is specific to THIS guest — tier, channel, building, what is and is not booked — so the caller
// reads it, they do not adapt it. Voicemail and the follow-up text are one copy each.
function WelcomeScript({ r, draft, setDraft, onSaveNote, saving, saved, myName }: {
  r: Row; draft: Record<string, string>; setDraft: (f: (d: Record<string, string>) => Record<string, string>) => void
  onSaveNote: () => void; saving: boolean; saved: boolean; myName?: string
}) {
  const [showGuide, setShowGuide] = useState(false)
  const [copiedTpl, setCopiedTpl] = useState<string | null>(null)
  const ch = channelOf(r.source)
  const rules = useCheckRules()
  const pol = channelPolicy(ch, rules)
  const bg = buildingGuideFor(r.listing)
  const musts = pol.checks.filter(c => c.tone === 'warn')
  const me = myName || '[your name]'
  const first = (r.guest || '').split(' ')[0] || 'there'
  const lux = r.tier === 'lux'
  const owes = !pol.merchantOfRecord && !r.status.paidFull && r.status.balance > 0
  const copy = async (k: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopiedTpl(k); setTimeout(() => setCopiedTpl(c => c === k ? null : c), 1500) } catch { /* ignore */ } }
  const vmText = `Hi ${first}, this is ${me} with Stay Hospitality. I'm calling ahead of your stay at ${r.listing} on ${longDay(r.check_in)} to make sure your arrival goes smoothly${owes ? ' and to sort out the balance on the booking' : ''}. Your check-in details will reach you the day before. If you have any questions, call or text this number any time — we're here around the clock. Looking forward to hosting you.`
  const smsText = `Hi ${first}, ${me} from Stay Hospitality here — I tried you about your stay at ${r.listing} starting ${longDay(r.check_in)}. Quick things: what time do you expect to arrive, and how many guests in total?${r.status.parking == null ? ' Let me know if you\u2019ll need parking.' : ''}${owes ? ` There is a balance of ${money(r.status.balance)} to settle before arrival.` : ''} Text me back here any time.`
  const Step = ({ n, title, children, tone }: { n: number; title: string; children: any; tone?: 'warn' | 'rose' }) => (
    <li className="flex gap-2.5">
      <span className={'shrink-0 w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center ' + (tone === 'warn' ? 'bg-amber-500 text-white' : tone === 'rose' ? 'bg-rose-600 text-white' : 'bg-ink text-white')}>{n}</span>
      <div className="min-w-0 flex-1"><div className="font-bold text-ink">{title}</div><div className="text-muted">{children}</div></div>
    </li>
  )
  let n = 0
  return (
    <div className="rounded-xl border border-line bg-slate-50 p-3.5 text-[12.5px] space-y-3 leading-relaxed">
      {/* 1. The facts, as one line of chips. */}
      <div className="flex flex-wrap gap-1.5">
        <Chip Icon={CalendarDays}>{r.status.nights} {r.status.nights === 1 ? 'night' : 'nights'} · in {shortDay(r.check_in)}{r.status.checkOut ? ` → out ${shortDay(r.status.checkOut)}` : ''}</Chip>
        <Chip Icon={CreditCard} tone={pol.merchantOfRecord || r.status.paidFull ? 'ok' : 'warn'}>
          {pol.merchantOfRecord ? `Paid via ${ch}` : r.status.paidFull ? 'Paid in full' : `Balance ${money(r.status.balance)}`}
        </Chip>
        <Chip Icon={Car} tone={r.status.parking != null ? 'ok' : undefined}>
          {r.status.parking != null ? `Parking booked ${money(r.status.parking)}` : 'No parking booked — ask'}
        </Chip>
        {r.status.addOns.map((a, i) => <Chip key={i} Icon={Star}>{a.t} {money(a.amt)}</Chip>)}
        {lux && <Chip Icon={Crown} tone="ok">Luxury — VIP tone</Chip>}
        {r.tier === 'big' && <Chip Icon={Gem} tone="ok">Big booking {money(r.value)}</Chip>}
      </div>

      {/* 2. The call. */}
      <ol className="space-y-2.5">
        <Step n={++n} title="Open">
          &ldquo;Hi {first}, this is {me} with Stay Hospitality. I&rsquo;m calling ahead of your stay at {r.listing} on {longDay(r.check_in)} — do you have two minutes?&rdquo;
          {lux ? <> Then: &ldquo;We look after every guest personally at {bg ? bg.name : 'this building'}, so I wanted to introduce myself before you arrive.&rdquo;</> : <> Then: &ldquo;I just want to make sure your arrival is smooth and answer anything before you travel.&rdquo;</>}
        </Step>
        {r.recovery && (
          <Step n={++n} title="Set the tone" tone="rose">
            &ldquo;I wanted to reach you personally — we&rsquo;ve made changes at this place recently and I want your stay to be right from the first minute.&rdquo; Confirm the unit was checked for the issue in the recovery note before you say it.
          </Step>
        )}
        <Step n={++n} title="Confirm the arrival">
          Arrival time (&ldquo;roughly what time will you get in?&rdquo;) · guests in total, against the booking · a car? {r.status.parking != null ? <>Parking is booked — confirm the vehicle.</> : <>No parking on the booking — {bg ? bg.parking : 'explain the parking options'} and add it if they want it.</>} · anything to know: an occasion, an early flight, mobility needs, a crib.
        </Step>
        {musts.length > 0 && (
          <Step n={++n} title={`Must do — ${ch} booking`} tone="warn">
            <ul className="mt-0.5 space-y-0.5 text-amber-900">
              {musts.map((c, i) => <li key={i} className="flex items-start gap-1.5"><span className="mt-px">•</span><span>{c.label}</span></li>)}
            </ul>
            {owes && <div className="mt-1 text-amber-900">Say it plainly: &ldquo;There is a balance of <b>{money(r.status.balance)}</b> on the booking — I can take that now, or send you a link.&rdquo;</div>}
          </Step>
        )}
        <Step n={++n} title="Set expectations">
          &ldquo;Check-in is from 4 PM; your access details come by message the day before — {bg ? bg.access : 'the door code and directions'}. {lux ? 'If you would like an earlier arrival, tell me now and I will see what I can do.' : 'If you need an earlier arrival, ask now and we will try.'}&rdquo; Mention the one rule that matters at this building (quiet hours, no parties, building check-in desk) and that the Wi-Fi and house guide are in the guidebook link.
        </Step>
        <Step n={++n} title="Offer">
          One or two local tips{bg ? ` — ${bg.recs.tip}` : ''}. {lux ? 'Offer to arrange anything before arrival: groceries, a crib, a late checkout request, a restaurant booking.' : 'Mention they can order groceries and extras to be in the unit when they arrive.'}
        </Step>
        <Step n={++n} title="Close">
          &ldquo;Save this number — call or text any time, day or night, and a person answers. We&rsquo;ll check in with you during the stay too. Looking forward to hosting you, {first}.&rdquo;
        </Step>
      </ol>

      {/* 3. Voicemail and the follow-up text, one copy each. */}
      <div className="grid sm:grid-cols-2 gap-2">
        <div className="rounded-lg border border-line bg-white p-2.5">
          <div className="flex items-center justify-between gap-2"><span className="font-bold text-ink inline-flex items-center gap-1.5"><Voicemail size={12} /> If voicemail</span>
            <button onClick={() => copy('vm', vmText)} className="text-[11px] font-semibold text-muted hover:text-ink inline-flex items-center gap-1">{copiedTpl === 'vm' ? <Check size={11} /> : <Copy size={11} />} {copiedTpl === 'vm' ? 'Copied' : 'Copy'}</button></div>
          <p className="mt-1 text-muted">{vmText}</p>
        </div>
        <div className="rounded-lg border border-line bg-white p-2.5">
          <div className="flex items-center justify-between gap-2"><span className="font-bold text-ink inline-flex items-center gap-1.5"><MessageSquareWarning size={12} /> If no answer — text</span>
            <button onClick={() => copy('sms', smsText)} className="text-[11px] font-semibold text-muted hover:text-ink inline-flex items-center gap-1">{copiedTpl === 'sms' ? <Check size={11} /> : <Copy size={11} />} {copiedTpl === 'sms' ? 'Copied' : 'Copy'}</button></div>
          <p className="mt-1 text-muted">{smsText}</p>
        </div>
      </div>

      {/* 4. The building guide, for the caller who wants it. */}
      {bg ? (
        <div>
          <button onClick={() => setShowGuide(!showGuide)} className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted hover:text-ink">
            <MapPin size={12} /> {bg.name} — parking, access &amp; local tips <ChevronDown size={12} className={showGuide ? 'rotate-180 transition' : 'transition'} />
          </button>
          {showGuide && (
            <div className="mt-1.5 grid sm:grid-cols-2 gap-x-4 gap-y-1 text-muted">
              <div><b className="text-ink">Area:</b> {bg.area}</div>
              <div className="flex items-start gap-1.5"><KeyRound size={12} className="mt-0.5 shrink-0" /><span><b className="text-ink">Access:</b> {bg.access}</span></div>
              <div className="flex items-start gap-1.5"><Car size={12} className="mt-0.5 shrink-0" /><span><b className="text-ink">Parking:</b> {bg.parking}</span></div>
              {bg.recs.food.length ? <div><b className="text-ink">Eat:</b> {bg.recs.food.join(', ')}</div> : null}
              {bg.recs.coffee ? <div><b className="text-ink">Coffee:</b> {bg.recs.coffee}</div> : null}
              {bg.recs.grocery ? <div><b className="text-ink">Grocery:</b> {bg.recs.grocery}</div> : null}
              {bg.recs.beach ? <div><b className="text-ink">Beach:</b> {bg.recs.beach}</div> : null}
              {bg.questions.length > 0 && <div className="sm:col-span-2"><b className="text-ink">Ask here:</b> {bg.questions.join(' · ')}</div>}
              <div className="text-brand-700 sm:col-span-2">{bg.recs.tip}</div>
            </div>
          )}
        </div>
      ) : (
        <div className="text-muted flex items-start gap-1.5"><MapPin size={13} className="mt-0.5 shrink-0" /><span>Building not matched — confirm the exact address, parking and access with the guest.</span></div>
      )}

      {/* 5. Notes last: this is what you fill in as you hang up. */}
      <NoteBox id={r.id} prior={r.notes} draft={draft} setDraft={setDraft} onSave={onSaveNote} saving={saving} saved={saved}
        placeholder="Arrival time · guests · car/parking · occasion · anything promised" />
    </div>
  )
}


export function CallsDesk({ rows: initial, outRows: initialOut, kpis: k0, today, date: date0, me, meName = '', talkroute = false }: { rows: Row[]; outRows: OutRow[]; kpis: Kpis; today: string; date?: string; me: string; meName?: string; talkroute?: boolean; callers?: string[] }) {
  const [rows, setRows] = useState<Row[]>(initial)
  const [outRows, setOutRows] = useState<OutRow[]>(initialOut)
  const [tab, setTab] = useState<'welcome' | 'post' | 'done' | 'board' | 'all' | 'checks'>('welcome')
  // ?tab=checks from the Today page lands on the ID & deposits desk.
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get('tab') === 'checks') setTab('checks') } catch { /* server */ } }, [])
  // BY DATE (team ask, 2026-09-25): "by default show today's check-ins for welcome calls and
  // today's checkouts for follow-up calls, with the option to change the date." `date` is the day
  // the desk is pointed at; DAY shows only that day, 72H is the old rolling sheet.
  const date = date0 || today
  // CLEAN-UP (Jon, 2026-11-20, signal): the desk opens on calls still owed. With every arrival of
  // today already called, "Today" was an empty sheet while the next three days' calls sat behind the
  // "Next 72h" switch — so it opens on that sheet instead. Any other date, or a day with calls left,
  // opens exactly as before.
  const [mode, setMode] = useState<'day' | 'window'>(() => {
    if ((date0 || today) !== today) return 'day'
    const todayLeft = initial.some(r => r.check_in === today && !r.done)
    const windowLeft = initial.some(r => !r.done && !r.closed && r.due && r.check_in >= today)
    return !todayLeft && windowLeft ? 'window' : 'day'
  })
  // Picking a date always shows that day (the 72-hour sheet ignores the date, so it read as a dead control).
  const goDate = (d: string) => { if (d && d !== date) { setMode('day'); router.push(d === today ? '/welcome-calls' : '/welcome-calls?date=' + d) } }
  const shiftDate = (n: number) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); goDate(d.toISOString().slice(0, 10)) }
  const dateLabel = date === today ? 'Today' : new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // WHICH row failed. The banner lives at the top of a list that runs to seventy rows, so a caller
  // working row forty watched the button spin, stop, and change nothing — the explanation was a
  // screen and a half away. The message now also appears against the row it belongs to.
  const [failedId, setFailedId] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  // Who is pressing the buttons is whoever is signed in (Jon, 2026-09-22) — the server credits the
  // call to that account; this copy is only for "You have it" and the note strip.
  const myName = meName || who(me)
  // THE NOTE AFTER A MARK (Jon, 2026-09-22: "if you mark it should show or allow you to add notes").
  // A marked welcome call leaves the To-call list at once, so the note box cannot live on its row —
  // it sits at the top of the list, names the guest, and writes to Guesty on Save.
  const [noteAfter, setNoteAfter] = useState<{ id: string; kind: 'welcome' | 'post'; guest: string; label: string } | null>(null)
  // NOTES ON EVERY CALL (Jon, 2026-10-21: "add notes to all calls, welcome and recovery calls").
  // Which row has its note strip open: welcome, follow-up or done, live or closed — every row has
  // the sticky-note button, and the strip saves on the call's log and on the booking in Guesty.
  const [noteFor, setNoteFor] = useState<{ kind: 'welcome' | 'post'; id: string } | null>(null)
  const toggleNote = (kind: 'welcome' | 'post', id: string) => setNoteFor(n => n && n.kind === kind && n.id === id ? null : { kind, id })
  // A saved note lands on the row at once (its log note and the booking's notes), no reload.
  const noteSaved = (kind: 'welcome' | 'post', id: string, j: CallNoteSaved) => {
    if (kind === 'welcome') setRows(prev => prev.map(x => x.id === id ? { ...x, callNote: j.callNote || x.callNote, notes: j.notes || x.notes } : x))
    else setOutRows(prev => prev.map(x => x.id === id ? { ...x, callNote: j.callNote || x.callNote, notes: j.notes || x.notes } : x))
  }

  // ── REFRESH (Jon, 2026-09-23: "also need a refresh button on call desk, new reservation came in").
  // The desk is a server-rendered page off the Guesty mirror, so a booking made ten minutes ago is
  // not on it until the cron next runs. This pulls Guesty first and only then reloads — a reload
  // alone would re-render the same stale mirror and look broken.
  const router = useRouter()
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  async function refreshDesk() {
    if (syncing) return
    setSyncing(true); setSyncMsg(null); setError(null)
    try {
      const r = await fetch('/api/calls/refresh', { method: 'POST' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || 'Could not reach Guesty.')
      setSyncMsg(j.reservations ? j.reservations + ' booking' + (j.reservations === 1 ? '' : 's') + ' pulled' : 'Up to date')
      router.refresh()
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setSyncing(false)
      setTimeout(() => setSyncMsg(null), 6000)
    }
  }

  // ── WELCOME CALL ACTIONS ──
  async function welcome(id: string, outcome: 'reached' | 'voicemail' | 'no_answer' | 'claim' | 'undo') {
    const row = rows.find(x => x.id === id); if (!row) return
    const by = myName
    const note = (draft[id] || '').trim()
    setBusy(id); setError(null); setFailedId(null)
    try {
      const r = await fetch('/api/welcome-call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reservationId: id, outcome, tier: row.tier, note, by }) })
      const j = await readReply(r); if (!r.ok) throw new Error(j?.error || 'Failed.')
      setRows(prev => prev.map(x => {
        if (x.id !== id) return x
        if (outcome === 'undo') return { ...x, done: false, outcome: '', calledBy: '', calledAt: '', claimedBy: '', claimedAt: '', callValue: '' }
        if (outcome === 'claim') return j.unchanged ? x : { ...x, claimedBy: j.by || by, claimedAt: j.at || new Date().toISOString(), outcome: 'in_progress' }
        if (outcome === 'no_answer') return j.unchanged ? x : { ...x, outcome: 'no_answer', attempts: j.attempts ?? (x.attempts + 1), claimedBy: '', calledBy: j.by || by, calledAt: '' }
        return { ...x, done: true, outcome, calledBy: j.by || by, calledAt: j.at || new Date().toISOString(), callValue: j.callValue || x.callValue, notes: j.notes || x.notes, claimedBy: '', attempts: j.attempts || (x.attempts + 1) }
      }))
      if (outcome !== 'claim') setDraft(d => ({ ...d, [id]: '' }))
      if (outcome === 'reached' || outcome === 'voicemail' || outcome === 'no_answer') {
        setNoteAfter({ id, kind: 'welcome', guest: row.guest || 'Guest', label: outcome === 'reached' ? 'Reached' : outcome === 'voicemail' ? 'Voicemail left' : 'No answer' })
      }
    } catch (e: any) { setError(e.message || String(e)); setFailedId(id) } finally { setBusy(null) }
  }
  // The script panels' note boxes and the after-a-mark strip save through the same route as the
  // row buttons (components/CallNote): the call's log + the booking in Guesty. `kind` picks the
  // call — a follow-up note must never be filed as a welcome-call note on the same booking.
  async function saveNote(id: string, kind: 'welcome' | 'post' = 'welcome') {
    const note = (draft[id] || '').trim(); if (!note) return
    setSaving(id); setError(null); setFailedId(null)
    try {
      const j = await saveCallNote(kind === 'post' ? 'post_checkout' : 'welcome', id, note)
      noteSaved(kind, id, j)
      setDraft(d => ({ ...d, [id]: '' })); setSaved(id); setTimeout(() => setSaved(s => s === id ? null : s), 1800)
      setNoteAfter(n => n && n.id === id ? null : n)
      if (!j.noteSynced) setError('Note saved on the call. Guesty did not take it — add it there by hand if it matters.')
    } catch (e: any) { setError(e.message || String(e)); setFailedId(id) } finally { setSaving(null) }
  }

  // ── POST-CHECKOUT ACTIONS ──
  async function post(id: string, outcome: 'happy' | 'issue' | 'no_answer' | 'claim' | 'undo') {
    const by = myName
    const note = (draft[id] || '').trim()
    setBusy(id); setError(null); setFailedId(null)
    try {
      const r = await fetch('/api/post-checkout-call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(outcome === 'undo' ? { reservationId: id, undo: true } : { reservationId: id, outcome, note, by }) })
      const j = await readReply(r); if (!r.ok) throw new Error(j?.error || 'Failed to log the call.')
      setOutRows(prev => prev.map(x => {
        if (x.id !== id) return x
        if (outcome === 'undo') return { ...x, done: false, outcome: '', calledBy: '', calledAt: '', callNote: '', claimedBy: '' }
        if (outcome === 'claim') return j.unchanged ? x : { ...x, claimedBy: j.by || by, claimedAt: j.at || '', outcome: 'in_progress' }
        return { ...x, done: outcome !== 'no_answer', outcome, calledBy: j.by || by, calledAt: j.at || new Date().toISOString(), callNote: note, attempts: j.attempts ?? x.attempts, claimedBy: '' }
      }))
      if (outcome !== 'claim') setDraft(d => ({ ...d, [id]: '' }))
      if (outcome === 'happy' || outcome === 'issue' || outcome === 'no_answer') {
        const g = outRows.find(x => x.id === id)
        setNoteAfter({ id, kind: 'post', guest: (g && g.guest) || 'Guest', label: outcome === 'happy' ? 'All good' : outcome === 'issue' ? 'Issue raised' : 'No answer' })
      }
      if (j.noteSynced === false) setError('Call logged. The note could not be written to Guesty — add it there by hand if it matters.')
    } catch (e: any) { setError(e.message || String(e)); setFailedId(id) } finally { setBusy(null) }
  }
  async function copyPhone(id: string, phone: string) {
    try { await navigator.clipboard.writeText(phone); setCopied(id); setTimeout(() => setCopied(c => c === id ? null : c), 1500) } catch { /* ignore */ }
  }

  // Live counts follow the rows as you work them — the strip should move when you press a button.
  const open = rows.filter(r => !r.done && !r.closed)
  const isToday = (iso: string) => { try { return !!iso && new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) === today } catch { return false } }
  const kpis: Kpis = {
    ...k0,
    dueNow: open.filter(r => r.due).length,
    dueToday: open.filter(r => r.dueToday).length,
    lastChance: open.filter(r => r.lastChance).length,
    mandatoryOpen: open.filter(r => r.mandatory && r.due).length,
    mandatoryDoneToday: rows.filter(r => r.mandatory && r.done && isToday(r.calledAt)).length,
    calledToday: rows.filter(r => r.done && isToday(r.calledAt)).length + outRows.filter(r => r.done && isToday(r.calledAt)).length,
    recoveryCalls: open.filter(r => r.recovery).length,
    postDue: outRows.filter(r => !r.done && !r.closed).length,
    pending: open.length,
    closedOut: rows.filter(r => !r.done && r.closed).length + outRows.filter(r => !r.done && r.closed).length,
  }
  const duePending = open.filter(r => r.due)
  // Today forward only (Jon: "today focused and future focused"). Yesterday's misses are on the scoreboard.
  // Jon, 2026-09-25: the 14-day view is a worklist, not a guest list — only calls still to make.
  const allSorted = rows.filter(r => r.check_in >= today && !r.done && !r.closed).sort((a, b) => a.check_in.localeCompare(b.check_in) || (TIER_RANK[a.tier] - TIER_RANK[b.tier]) || (b.value - a.value))
  // CLEAN-UP (Jon, 2026-11-20, signal): under Today, a follow-up still owed from yesterday's
  // checkouts is today's work too (it stays open for 48 hours). It used to be hidden until the
  // "Next 72h" switch was pressed, so this tab showed fewer recovery calls than the Today page counts.
  const shownOut = [...outRows].filter(r => mode === 'window' || r.check_out === date || (date === today && !r.done && !r.closed)).sort((a, b) => (Number(a.done) - Number(b.done)) || b.check_out.localeCompare(a.check_out))

  // By arrival day, then lux > recovery > big > standard, then value (Jon: "organized by the day of arrival").
  const byArrival = (xs: Row[]) => [...xs].sort((a, b) => a.check_in.localeCompare(b.check_in) || (TIER_RANK[a.tier] - TIER_RANK[b.tier]) || (Number(!!b.recovery) - Number(!!a.recovery)) || (b.value - a.value))

  // THREE LANES, NOT ONE LIST (Jon, 2026-09-15: "make it more clear what calls need to be done. I
  // would organize it by mandatory calls, unit recovery calls, and welcome calls").
  //
  // The lanes answer WHY a call exists, because that is what decides whether it can be skipped:
  //   MUST CALL     — a luxury unit, or a big booking. 100% or the day is a miss.
  //   UNIT RECOVERY — the unit is carrying a bad public review and is trying to bury it. Also 100%,
  //                   but it is a different job with a different script, so it gets its own lane.
  //   WELCOME       — everyone else. Worth doing, and not a failure if the day runs out.
  //
  // The lanes are a strict PARTITION — every card sits in exactly one, so the counts add up and the
  // desk can trust them. A luxury stay that is ALSO in a recovering unit stays in Must call (Jon:
  // "lux calls get priority") and keeps its recovery badge, and the recovery lane says how many of
  // its units are being handled up there, so the recovery total is never quietly understated.
  const laneOf = (r: Row) => r.tier === 'recovery' ? 'recovery' : (r.mandatory ? 'must' : 'welcome')
  // DAY mode: everyone arriving on the chosen day who has not been called (a past day shows what
  // closed incomplete; a far day shows who is coming). WINDOW mode: the rolling 72-hour sheet.
  const due = mode === 'day' ? rows.filter(r => r.check_in === date && !r.done) : duePending.filter(r => r.check_in >= today)
  const dayDone = mode === 'day' ? rows.filter(r => r.check_in === date && r.done) : []
  // What the 72-hour sheet holds beyond the day on screen — the line under Today's list.
  const moreDue = mode === 'day' && date === today ? duePending.filter(r => r.check_in > today).length : 0
  // Follow-ups still owed after checkout (open only; finished ones are under Done), oldest checkout first = soonest due.
  const postOpen = shownOut.filter(r => !r.done && !r.closed).sort((a, b) => a.check_out.localeCompare(b.check_out))
  const LANES = [
    // Jon, 2026-09-25: every row here is a welcome call (the tag says so); the lane is the priority.
    { key: 'must', title: 'Must call · luxury & big bookings', why: 'every one, today', must: true,
      rows: due.filter(r => laneOf(r) === 'must') },
    { key: 'recovery', title: 'Must call · unit recovery', why: 'the unit is carrying a bad review — the call is the repair', must: true,
      rows: due.filter(r => laneOf(r) === 'recovery') },
    { key: 'welcome', title: 'Everyone else', why: 'complete what you can', must: false,
      rows: due.filter(r => laneOf(r) === 'welcome') },
  ].filter(l => l.rows.length)

  // DONE CALLS (2026-09-21, Jon: "have a completed call section"). Both kinds, newest first —
  // proof of work for the day, and where a note gets re-read after the card has left the board.
  const doneCalls = rows.filter(r => r.done).map(r => ({
    id: r.id, guest: r.guest, listing: r.listing, building: r.building, kind: 'welcome' as const, when: r.calledAt || r.check_in,
    outcome: r.outcome, by: r.calledBy, note: r.proof.note, callNote: r.callNote, attempts: r.attempts, proof: r.proof, ref: r.check_in,
    checkIn: r.check_in, checkOut: r.status?.checkOut || '', nights: r.status?.nights || 0, phone: r.phone, source: r.source, value: r.value, tier: r.tier, notes: r.notes,
  })).concat(outRows.filter(r => r.done).map(r => ({
    id: r.id, guest: r.guest, listing: r.listing, building: r.building, kind: 'post' as const, when: r.calledAt || r.check_out,
    outcome: r.outcome, by: r.calledBy, note: r.proof.note, callNote: r.callNote, attempts: r.attempts, proof: r.proof, ref: r.check_out,
    checkIn: r.check_in, checkOut: r.check_out, nights: r.nights || 0, phone: r.phone, source: r.source, value: r.value, tier: '', notes: r.notes, reasons: r.reasons, glitches: r.glitches,
  })) as any[]).sort((a, b) => String(b.when).localeCompare(String(a.when)))

  const TABS = [
    // ONE LIST (Lighthouse revamp PR 6): the follow-up calls after checkout sit in To call with the welcome calls.
    { key: 'welcome' as const, label: 'To call', n: (mode === 'day' ? due.length : duePending.length) + postOpen.length },
    // CLEAN-UP (Jon, 2026-11-20): the three lists of calls to make sit together; the record, the
    // scoreboard and the ID & deposits desk follow.
    { key: 'all' as const, label: 'Not called · 14 days', n: allSorted.length },
    { key: 'done' as const, label: 'Done', n: doneCalls.length },
    { key: 'board' as const, label: 'Scoreboard', n: null as number | null },
    // ID & deposits (Jon, 2026-10-03): the channel checks live with the calls that ask for them.
    { key: 'checks' as const, label: 'ID & deposits', n: null as number | null },
  ]

  // The two numbers the desk is judged on, in one line (the 7-day strip lives on the Scoreboard tab).
  const mTot = kpis.mandatoryDoneToday + kpis.mandatoryOpen
  const oDone = Math.max(0, kpis.calledToday - kpis.mandatoryDoneToday)
  const oTot = oDone + Math.max(0, kpis.dueNow - kpis.mandatoryOpen) + kpis.postDue
  const listProps = { today, openId, setOpenId, draft, setDraft, busy, copied, copyPhone, welcome, saveNote, saving, saved, myName, failedId, error, noteFor, toggleNote, noteSaved }

  return (
    <div className="space-y-3">
      <header className="flex items-end justify-between gap-3 flex-wrap">
        <h1 className="text-2xl font-bold text-ink tracking-tight inline-flex items-center gap-2"><PhoneCall size={20} className="text-brand-600" /> Calls desk</h1>
        <div className="flex items-center gap-1.5 flex-wrap text-[12px]">
          <span className={`rounded-lg px-2 py-1 font-semibold tabular-nums ${!mTot ? 'bg-slate-100 text-muted' : kpis.mandatoryOpen ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>Must call {kpis.mandatoryDoneToday}/{mTot}</span>
          <span className="rounded-lg px-2 py-1 font-semibold tabular-nums bg-slate-100 text-ink">Other {oDone}/{oTot}</span>
          {kpis.lastChance > 0 && <span className="rounded-lg px-2 py-1 font-semibold bg-rose-600 text-white">{kpis.lastChance} close tonight</span>}
          {kpis.closedOut > 0 && <span className="rounded-lg px-2 py-1 font-semibold bg-slate-100 text-muted">{kpis.closedOut} missed</span>}
          {syncMsg && <span className="text-[12px] font-semibold text-emerald-700">{syncMsg}</span>}
          <button onClick={refreshDesk} disabled={syncing}
            title="Pull new bookings from Guesty and reload the desk — use it when a reservation came in just now"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1 font-semibold text-ink hover:border-ink/30 disabled:opacity-50">
            <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} /> {syncing ? 'Checking Guesty…' : 'Refresh'}
          </button>
        </div>
      </header>

      <div className="flex items-center gap-2 flex-wrap">
        {/* The strip scrolls on a phone; it used to clip, so Scoreboard and ID & deposits could not be
            reached and the labels broke over four lines (2026-11-23 audit). */}
        <div className="lh-tabs-strip inline-flex rounded-xl border border-line overflow-hidden text-[12.5px] max-w-full overflow-x-auto">
          {TABS.map(t => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`lh-tab shrink-0 whitespace-nowrap px-2.5 sm:px-3 py-1.5 font-semibold border-l border-line first:border-l-0 ${tab === t.key ? 'bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>
              {t.label}{t.n ? <span className="ml-1 opacity-70 tabular-nums">{t.n}</span> : null}
            </button>
          ))}
        </div>
        {(tab === 'welcome' || tab === 'post') && (
          <div className="inline-flex items-center gap-1 text-[12.5px]">
            <button onClick={() => shiftDate(-1)} title="Previous day" className="rounded-lg border border-line bg-white px-2 py-1 font-semibold text-muted hover:text-ink">‹</button>
            <input type="date" value={date} onChange={e => goDate(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-1 font-semibold text-ink" />
            <button onClick={() => shiftDate(1)} title="Next day" className="rounded-lg border border-line bg-white px-2 py-1 font-semibold text-muted hover:text-ink">›</button>
            {date !== today && <button onClick={() => goDate(today)} className="rounded-lg bg-ink text-white px-2.5 py-1 font-semibold">Today</button>}
            <span className="ml-1 inline-flex rounded-lg border border-line overflow-hidden">
              <button onClick={() => setMode('day')} className={`px-2 py-1 font-semibold ${mode === 'day' ? 'bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>{dateLabel}</button>
              <button onClick={() => setMode('window')} className={`px-2 py-1 font-semibold border-l border-line ${mode === 'window' ? 'bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`} title="The rolling sheet: arrivals in the next 72 hours, checkouts in the last 48">Next 72h</button>
            </span>
          </div>
        )}
        <span className="ml-auto text-[12px] text-muted">Signed in as <b className="text-ink">{myName}</b></span>
      </div>

      {kpis.recoveryFailed && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 flex items-center gap-2"><AlertTriangle size={13} className="shrink-0" /> Review scan came back short — recovery tags may be missing. Reload in a minute.</div>}
      {error && !failedId && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700 flex items-center gap-2"><AlertTriangle size={13} className="shrink-0" /> {error}</div>}

      {noteAfter && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 flex items-center gap-2 flex-wrap">
          <Check size={14} className="text-emerald-700 shrink-0" />
          <span className="text-[12.5px] text-ink"><b>{noteAfter.label}</b> · {noteAfter.guest} <span className="text-muted">— by {myName}</span></span>
          <input autoFocus value={draft[noteAfter.id] || ''} onChange={e => { const v = e.target.value; const id = noteAfter.id; setDraft(d => ({ ...d, [id]: v })) }}
            onKeyDown={e => { if (e.key === 'Enter') saveNote(noteAfter.id, noteAfter.kind); if (e.key === 'Escape') setNoteAfter(null) }}
            placeholder="Add a note — goes to the reservation in Guesty"
            className="flex-1 min-w-[180px] rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12.5px] text-ink focus:outline-none focus:border-brand-600" />
          <button onClick={() => saveNote(noteAfter.id, noteAfter.kind)} disabled={saving === noteAfter.id || !(draft[noteAfter.id] || '').trim()}
            className="inline-flex items-center gap-1 rounded-lg bg-ink text-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-40">{saving === noteAfter.id ? <Loader2 size={12} className="animate-spin" /> : <StickyNote size={12} />} Save note</button>
          <IconBtn title="No note — close" onClick={() => setNoteAfter(null)}><X size={14} /></IconBtn>
        </div>
      )}

      {tab === 'done' && <CompletedList rows={doneCalls} today={today} copied={copied} copyPhone={copyPhone} noteFor={noteFor} toggleNote={toggleNote} noteSaved={noteSaved} />}
      {tab === 'checks' && <GuestChecksDesk />}

      {tab === 'board' && (
        <div className="space-y-4">
          <DayScore today={today} mandatoryDone={kpis.mandatoryDoneToday} mandatoryOpen={kpis.mandatoryOpen} otherDone={oDone} otherOpen={Math.max(0, kpis.dueNow - kpis.mandatoryOpen) + kpis.postDue}
            chips={[
              kpis.recoveryFailed ? '' : `${kpis.recoveryUnits} unit${kpis.recoveryUnits === 1 ? '' : 's'} in recovery`,
              kpis.coverage == null ? '' : `${kpis.coverage}% of arrivals called, last 7 days`,
            ].filter(Boolean)} />
          <Scoreboard />
        </div>
      )}

      {tab === 'post' && (
        <PostCheckoutList rows={shownOut} openId={openId} setOpenId={setOpenId} draft={draft} setDraft={setDraft}
          busy={busy} onAct={post} copied={copied} copyPhone={copyPhone} today={today}
          saveNote={id => saveNote(id, 'post')} saving={saving} saved={saved} noteFor={noteFor} toggleNote={toggleNote} noteSaved={noteSaved}
          empty={mode === 'day' ? `No follow-up calls for ${dateLabel === 'Today' ? 'today' : dateLabel} — nobody checked out of a recovery unit that day.` : undefined} />
      )}

      {tab === 'welcome' && (
        due.length === 0 && postOpen.length === 0 ? (
          <div className="rounded-2xl border border-line bg-white px-4 py-8 text-center text-sm text-muted">
            {mode === 'day'
              ? (dayDone.length ? `All ${dayDone.length} arrival${dayDone.length === 1 ? '' : 's'} ${dateLabel === 'Today' ? 'today' : 'on ' + dateLabel} have had their call.` : `No arrivals ${dateLabel === 'Today' ? 'today' : 'on ' + dateLabel}.`)
              : 'Nothing due — everyone arriving in the next 72 hours has had their call.'}
            {moreDue > 0 && <button onClick={() => setMode('window')} className="ml-2 font-semibold text-brand-700 hover:underline">{moreDue} more due in the next 3 days — show them</button>}
          </div>
        ) : (
          <div className="space-y-4">
            {LANES.filter(l => l.must).map(lane => (
              <section key={lane.key}>
                <h2 className={`text-[11px] font-bold uppercase tracking-wider mb-1.5 px-1 flex items-center gap-2 ${lane.must ? 'text-rose-700' : 'text-muted'}`}>
                  {lane.title} <span className="tabular-nums">{lane.rows.length}</span>
                  {lane.must && <span className="normal-case tracking-normal font-semibold text-rose-600/80">· 100%</span>}
                </h2>
                <WelcomeList rows={byArrival(lane.rows)} {...listProps} />
              </section>
            ))}
            {/* FOLLOW-UPS AFTER CHECKOUT, in the same list (PR 6). They close 48 hours after checkout, so they sit after the
                must-call lanes and before everyone else. */}
            {postOpen.length > 0 && (
              <section>
                <h2 className="text-[11px] font-bold uppercase tracking-wider mb-1.5 px-1 flex items-center gap-2 text-violet-700">
                  Follow-up after checkout <span className="tabular-nums">{postOpen.length}</span>
                  <span className="normal-case tracking-normal font-semibold text-violet-600/80">· within 2 days of checkout</span>
                </h2>
                <PostCheckoutList rows={postOpen} openId={openId} setOpenId={setOpenId} draft={draft} setDraft={setDraft}
                  busy={busy} onAct={post} copied={copied} copyPhone={copyPhone} today={today}
                  saveNote={id => saveNote(id, 'post')} saving={saving} saved={saved} noteFor={noteFor} toggleNote={toggleNote} noteSaved={noteSaved} />
              </section>
            )}
            {LANES.filter(l => !l.must).map(lane => (
              <section key={lane.key}>
                <h2 className="text-[11px] font-bold uppercase tracking-wider mb-1.5 px-1 flex items-center gap-2 text-muted">
                  {lane.title} <span className="tabular-nums">{lane.rows.length}</span>
                </h2>
                <WelcomeList rows={byArrival(lane.rows)} {...listProps} />
              </section>
            ))}
          </div>
        )
      )}
      {tab === 'welcome' && mode === 'day' && due.length > 0 && (dayDone.length > 0 || moreDue > 0) && (
        <p className="text-[12px] text-muted px-1">
          {dayDone.length > 0 && <>{dayDone.length} arrival{dayDone.length === 1 ? '' : 's'} {dateLabel === 'Today' ? 'today' : 'on ' + dateLabel} already called — see Done.</>}
          {moreDue > 0 && <button onClick={() => setMode('window')} className={(dayDone.length > 0 ? 'ml-2 ' : '') + 'font-semibold text-brand-700 hover:underline'}>{moreDue} more due in the next 3 days</button>}
        </p>
      )}

      {tab === 'all' && (
        allSorted.length === 0
          ? <div className="rounded-2xl border border-line bg-white px-4 py-8 text-center text-sm text-muted">Every arrival in the next 14 days has had its call.</div>
          : <WelcomeList rows={allSorted} {...listProps} />
      )}

      <p className="text-[11px] text-muted/80">
        {talkroute
          ? 'Dial from the Call button — Talkroute marks answered calls complete on its own. Use ✓ / voicemail / no-answer for anything it can’t judge.'
          : '✓ and voicemail write the Welcome Call field and your note to Guesty.'}
      </p>
    </div>
  )
}

/**
 * COMPLETED CALLS (2026-09-21, Jon: "have a completed call section").
 *
 * Every call that closed, welcome and post-checkout together, newest first. Dense on purpose: one
 * line each, because this is a register to scan and audit rather than a worklist to act on. The
 * note from the recording sits underneath when there is one.
 */
function CompletedList({ rows, today, copied, copyPhone, noteFor, toggleNote, noteSaved }: NoteProps & { rows: any[]; today: string; copied: string | null; copyPhone: (id: string, p: string) => void }) {
  // Jon, 2026-09-25: "in the done, be able to click in to see details." Each row opens to the same
  // facts the live card carries — stay, phone, channel, outcome, who and when, the recording note,
  // promises and issues, the reservation notes — plus the transcript link when there is one.
  const [openId, setOpenId] = useState<string | null>(null)
  if (!rows.length) return <div className="rounded-2xl border border-line bg-white px-4 py-10 text-center text-sm text-muted">No calls completed yet.</div>
  const OUTCOME: Record<string, { label: string; cls: string }> = {
    reached: { label: 'Reached', cls: 'bg-emerald-100 text-emerald-800' }, done: { label: 'Reached', cls: 'bg-emerald-100 text-emerald-800' },
    voicemail: { label: 'Voicemail', cls: 'bg-amber-100 text-amber-800' }, happy: { label: 'All good', cls: 'bg-emerald-100 text-emerald-800' },
    issue: { label: 'Issue raised', cls: 'bg-rose-100 text-rose-700' },
  }
  return (
    <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70 [&>li:first-child]:rounded-t-2xl [&>li:last-child]:rounded-b-2xl">
      {rows.map(r => {
        const key = r.kind + r.id
        const open = openId === key
        const vm = r.outcome === 'voicemail'
        const oc = OUTCOME[r.outcome] || { label: r.outcome || 'Done', cls: 'bg-slate-100 text-slate-600' }
        const noteOpen = noteOpenFor(noteFor, r.kind, r.id)
        return (
          <li key={key} className="px-3 sm:px-4 py-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <DateBlock d={r.kind === 'welcome' ? r.checkIn : r.checkOut} today={today} label={r.kind === 'welcome' ? 'Arrives' : 'Checked out'} />
              <button onClick={() => setOpenId(open ? null : key)} className="flex-1 min-w-[50%] sm:min-w-0 text-left">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {vm ? <Voicemail size={13} className="text-amber-600 shrink-0" /> : <Check size={13} className="text-emerald-600 shrink-0" />}
                    <span className="text-[13.5px] font-semibold text-ink truncate max-w-[14rem]">{r.guest || 'Guest'}</span>
                  {(r as any).repeat >= 2 && <Tag tone="violet" title={`${(r as any).repeat} stays with us — open the booking for what we know about them`}>Returning</Tag>}
                    <Tag tone={r.kind === 'welcome' ? 'brand' : 'violet'}>{r.kind === 'welcome' ? 'Welcome call' : 'Follow-up call'}</Tag>
                    <span className="text-[12px] text-muted truncate max-w-[14rem]">{r.listing}</span>
                    <span className="text-[12px] text-ink tabular-nums whitespace-nowrap">In <b>{shortDay(r.checkIn)}</b>{r.checkOut ? <> → out <b>{shortDay(r.checkOut)}</b></> : null}{r.nights ? <span className="text-muted"> · {r.nights}n</span> : null}</span>
                    <Badge cls={oc.cls}>{oc.label}</Badge>
                    {r.proof && <ProofTags p={r.proof} done by={r.by} />}
                    {r.proof?.note && <Tag tone={r.proof.sentiment === 'unhappy' ? 'rose' : 'slate'}>Call notes</Tag>}
                    {r.callNote && <Tag tone="amber" title={r.callNote}>Note</Tag>}
                  </div>
                  <div className="text-[11.5px] text-muted mt-0.5">
                    {r.when ? day(r.when) : ''}{r.attempts > 1 ? ` · ${r.attempts} attempts` : ''}
                  </div>
                </div>
              </button>
              <CallNoteBtn note={r.callNote} open={noteOpen} onToggle={() => toggleNote(r.kind, r.id)} />
              <Tip label={open ? 'Close' : 'Details'}><button onClick={() => setOpenId(open ? null : key)} className="shrink-0 text-muted hover:text-ink p-1"><ChevronDown size={15} className={open ? 'rotate-180 transition' : 'transition'} /></button></Tip>
            </div>
            {noteOpen && <div className="pt-2 pl-0 sm:pl-[58px]"><CallNoteStrip kind={r.kind === 'post' ? 'post_checkout' : 'welcome'} reservationId={r.id} prior={r.callNote} onSaved={j => noteSaved(r.kind, r.id, j)} onClose={() => toggleNote(r.kind, r.id)} /></div>}
            {open && (
              <div className="pb-2 pt-2 pl-0 sm:pl-[58px] space-y-2 text-[12.5px]">
                <RowTools id={r.id} phone={r.phone} copied={copied} copyPhone={copyPhone} />
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Tag>{channelOf(r.source)}</Tag>
                  {r.building && <Tag>{r.building}</Tag>}
                  {r.value ? <Tag tone="emerald">{money(r.value)}</Tag> : null}
                  {r.tier === 'lux' && <Tag tone="violet">Luxury</Tag>}
                  {Array.isArray(r.reasons) && r.reasons.map((k: string) => { const m = REASON_TAG[k]; return m ? <Tag key={k} tone={m.tone}>{m.label}</Tag> : null })}
                </div>
                {r.proof && (r.proof.note || r.proof.promised?.length || r.proof.issues?.length) ? (
                  <div className="rounded-lg border border-line bg-app/50 px-3 py-2 space-y-1">
                    {r.proof.note && <p className="text-ink">{r.proof.note}{r.proof.noteBy ? <span className="text-muted"> — {who(r.proof.noteBy)}</span> : null}</p>}
                    {r.proof.promised?.length ? <p><b className="text-ink">We promised:</b> {r.proof.promised.join(' · ')}</p> : null}
                    {r.proof.issues?.length ? <p><b className="text-rose-700">Issues:</b> {r.proof.issues.join(' · ')}</p> : null}
                    {r.proof.callId && <a href={`/welcome-calls/call/${r.proof.callId}`} className="text-brand-600 hover:underline font-semibold">Open the transcript →</a>}
                  </div>
                ) : !r.callNote ? <p className="text-muted">No note from this call — the sticky note on the row adds one.</p> : null}
                {r.callNote && !noteOpen && <CallNoteText note={r.callNote} className="border-l-2 border-amber-200 pl-2" />}
                {Array.isArray(r.glitches) && r.glitches.length > 0 && (
                  <p className="text-muted"><b className="text-ink">Issues during the stay:</b> {r.glitches.map((g: any) => g.overview).filter(Boolean).join(' · ')}</p>
                )}
                {r.notes && <p className="text-muted whitespace-pre-line"><b className="text-ink">Reservation notes:</b> {r.notes}</p>}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function nextDay(ymd: string) { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }

// ── ONE LINE PER CALL (2026-09-22, Jon: "So noisy, should be clean, one liners and tags" · "Call
// button and essential info"). The line is: the Call button, who, where, then tags. Tags carry every
// flag the old card spelled out in sentences — the arrival day, why the call is mandatory, the
// channel, a balance to collect, what the phone system saw. Everything else (script, notes, the
// recording summary, Guesty, claim, undo) is one click away behind the row, not on it.
const TAG_TONE: Record<string, string> = {
  slate: 'bg-slate-100 text-slate-600',
  rose: 'bg-rose-100 text-rose-700',
  roseSolid: 'bg-rose-600 text-white',
  violet: 'bg-violet-100 text-violet-700',
  emerald: 'bg-emerald-100 text-emerald-700',
  amber: 'bg-amber-100 text-amber-800',
  brand: 'bg-brand-50 text-brand-700',
}
function Tag({ tone = 'slate', title, children }: { tone?: string; title?: string; children: ReactNode }) {
  return <span title={title} className={`shrink-0 whitespace-nowrap text-[10.5px] font-semibold leading-none px-1.5 py-[3px] rounded-md ${TAG_TONE[tone] || TAG_TONE.slate}`}>{children}</span>
}
function CallBtn({ phone }: { phone: string }) {
  if (!phone) return <Tip label="No phone number on file"><span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-400 px-2.5 h-8 text-[12px] font-semibold"><PhoneOff size={13} /> No #</span></Tip>
  return (
    <Tip label={`Call ${phone} in Talkroute`}><a href={`tel:${phone.replace(/[^+\d]/g, '')}`}
      className="shrink-0 inline-flex items-center gap-1 rounded-full bg-brand-600 text-white px-3 h-8 text-[12px] font-semibold hover:bg-brand-700 shadow-sm">
      <PhoneCall size={13} /> Call
    </a></Tip>
  )
}
/** The arrival date, big enough to read across the room (Jon, 2026-09-25: "see the arrival date
 *  easily"). Month over day, weekday under, in one fixed-width block at the left of the row. */
function DateBlock({ d, today, label }: { d: string; today: string; label: string }) {
  let mon = '', day = '', wd = ''
  try { const x = new Date(d + 'T12:00:00'); mon = x.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(); day = String(x.getDate()); wd = x.toLocaleDateString('en-US', { weekday: 'short' }) } catch { day = d }
  const isToday = d === today
  return (
    <div title={label + ' ' + d} className={`shrink-0 w-[46px] text-center rounded-lg px-1 py-0.5 leading-none ${isToday ? 'bg-rose-600 text-white' : 'bg-app text-ink border border-line'}`}>
      <div className={`text-[9px] font-bold tracking-wider ${isToday ? 'text-white/85' : 'text-muted'}`}>{mon}</div>
      <div className="text-[17px] font-bold tabular-nums">{day}</div>
      <div className={`text-[9.5px] font-semibold ${isToday ? 'text-white/85' : 'text-muted'}`}>{isToday ? 'Today' : wd}</div>
    </div>
  )
}
/** The small utility strip at the top of an opened row: number + copy, Guesty, claim / undo. */
function RowTools({ id, phone, copied, copyPhone, children }: { id: string; phone: string; copied: string | null; copyPhone: (id: string, p: string) => void; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 flex-wrap text-[12px] text-muted">
      {phone
        ? <span className="inline-flex items-center gap-1.5"><span className="font-semibold text-ink tabular-nums">{phone}</span>
            {copied === id ? <span className="text-emerald-700 inline-flex items-center gap-1"><Check size={11} /> Copied</span> : <button onClick={() => copyPhone(id, phone)} className="hover:text-ink inline-flex items-center gap-1"><Copy size={11} /> Copy</button>}
          </span>
        : <span>No phone on file</span>}
      <a href={`https://app.guesty.com/reservations/${id}/summary`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-ink"><Globe size={11} /> Guesty</a>
      {children}
    </div>
  )
}

/** The note strip plumbing every list shares (Jon, 2026-10-21: "add notes to all calls"). */
type NoteProps = {
  noteFor: { kind: 'welcome' | 'post'; id: string } | null
  toggleNote: (kind: 'welcome' | 'post', id: string) => void
  noteSaved: (kind: 'welcome' | 'post', id: string, j: CallNoteSaved) => void
}
const noteOpenFor = (n: NoteProps['noteFor'], kind: 'welcome' | 'post', id: string) => !!n && n.kind === kind && n.id === id

function WelcomeList({ rows, today, openId, setOpenId, draft, setDraft, busy, copied, copyPhone, welcome, saveNote, saving, saved, myName, failedId, error, noteFor, toggleNote, noteSaved }: NoteProps & {
  rows: Row[]; today: string; openId: string | null; setOpenId: (v: string | null) => void
  draft: Record<string, string>; setDraft: (f: (d: Record<string, string>) => Record<string, string>) => void
  busy: string | null; copied: string | null; copyPhone: (id: string, p: string) => void
  welcome: (id: string, o: 'reached' | 'voicemail' | 'no_answer' | 'claim' | 'undo') => void
  saveNote: (id: string) => void; saving: string | null; saved: string | null; myName: string
  failedId: string | null; error: string | null
}) {
  const rules = useCheckRules()
  return (
    <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70 [&>li:first-child]:rounded-t-2xl [&>li:last-child]:rounded-b-2xl">
      {rows.map(r => {
        const ch = channelOf(r.source)
        const pol = channelPolicy(ch, rules)
        const open = openId === r.id
        const live = !r.done && !r.closed
        const mine = !!r.claimedBy && !!myName && r.claimedBy.toLowerCase() === myName.toLowerCase()
        const isBusy = busy === r.id
        const owes = !pol.merchantOfRecord && !r.status.paidFull && r.status.balance > 0
        const noteOpen = noteOpenFor(noteFor, 'welcome', r.id)
        return (
          <li key={r.id} className={r.done ? 'bg-emerald-50/30' : ''}>
            <div className="flex items-center gap-x-2.5 gap-y-1.5 px-3 sm:px-4 py-2 flex-wrap sm:flex-nowrap">
              <DateBlock d={r.check_in} today={today} label="Arrives" />
              <CallBtn phone={r.phone} />
              <button onClick={() => setOpenId(open ? null : r.id)} className="flex-1 min-w-[50%] sm:min-w-0 text-left">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[13.5px] font-semibold text-ink truncate max-w-[14rem]">{r.guest || 'Guest'}</span>
                  {(r as any).repeat >= 2 && <Tag tone="violet" title={`${(r as any).repeat} stays with us — open the booking for what we know about them`}>Returning</Tag>}
                  {/* Jon, 2026-09-25: "make sure we know if it's a welcome call, show the check-in and
                      check-out day." The kind is a tag, the stay is in → out on every row. */}
                  <Tag tone="brand">Welcome call</Tag>
                  <span className="text-[12px] text-muted truncate max-w-[14rem]">{r.listing}</span>
                  <span className="text-[12px] text-ink tabular-nums whitespace-nowrap" title="Check-in → check-out">
                    In <b>{shortDay(r.check_in)}</b>{r.status.checkOut ? <> → out <b>{shortDay(r.status.checkOut)}</b></> : null}{r.status.nights ? <span className="text-muted"> · {r.status.nights}n</span> : null}
                  </span>
                  {r.check_in === nextDay(today) && <Tag tone="amber">Tomorrow</Tag>}
                  {r.tier === 'lux' && <Tag tone="violet">Luxury</Tag>}
                  {r.tier === 'big' && <Tag tone="emerald">Big {money(r.value)}</Tag>}
                  {r.recovery && <Tag tone="rose" title={`Last review ${recScore(r.recovery)} — ${r.recovery.openDays}d without a good one`}>Recovery {recScore(r.recovery)}</Tag>}
                  <Tag>{ch}</Tag>
                  {owes && <Tag tone="amber">Owes {money(r.status.balance)}</Tag>}
                  {r.sensitive && <Tag tone="rose">Sensitive</Tag>}
                  {r.done && <Tag tone="emerald">{r.outcome === 'voicemail' ? 'Voicemail' : 'Reached'}</Tag>}
                  <ProofTags p={r.proof} done={r.done} by={r.calledBy} pc={r.phoneCheck} />
                  {live && r.proof.lastResult !== 'answered' && r.attempts > 0 && <Tag>No answer ×{r.attempts}</Tag>}
                  {live && r.claimedBy && <Tag tone="amber">{mine ? 'You have it' : `Taken · ${r.claimedBy}`}</Tag>}
                  {r.closed && !r.done && <Tag>Closed · missed</Tag>}
                  {r.proof.note && <Tag tone={r.proof.sentiment === 'unhappy' ? 'rose' : 'slate'} title={r.proof.note}>Call notes</Tag>}
                  {r.callNote && <Tag tone="amber" title={r.callNote}>Note</Tag>}
                </div>
                {/* NEXT: per call (Lighthouse revamp PR 6): the line to open with, from the reservation. Rules only. */}
                {live && <div className="mt-0.5 text-[12px] text-muted"><span className="font-semibold text-ink">Next:</span> {welcomeNext({ repeat: (r as any).repeat, notes: r.notes, recovery: !!r.recovery, owes: owes ? r.status.balance : 0, parkingBooked: r.status.parking != null, sensitive: r.sensitive })}</div>}
              </button>
              {live && (
                <div className="flex items-center gap-1">
                  <IconBtn title="Reached the guest — mark complete" tone="ok" disabled={isBusy} onClick={() => welcome(r.id, 'reached')}>{isBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={15} />}</IconBtn>
                  <IconBtn title="Left a voicemail — counts as complete" disabled={isBusy} onClick={() => welcome(r.id, 'voicemail')}><Voicemail size={14} /></IconBtn>
                  <IconBtn title={`No answer${r.attempts ? ` (${r.attempts} so far)` : ''} — stays on the list to try again`} disabled={isBusy} onClick={() => welcome(r.id, 'no_answer')}><PhoneOff size={14} /></IconBtn>
                </div>
              )}
              <CallNoteBtn note={r.callNote} open={noteOpen} onToggle={() => toggleNote('welcome', r.id)} />
              <Tip label={open ? 'Close' : 'Script, notes & details'}><button onClick={() => setOpenId(open ? null : r.id)} className="shrink-0 text-muted hover:text-ink p-1"><ChevronDown size={15} className={open ? 'rotate-180 transition' : 'transition'} /></button></Tip>
            </div>
            {noteOpen && <div className="px-3 sm:px-4 pb-2.5"><CallNoteStrip kind="welcome" reservationId={r.id} prior={r.callNote} onSaved={j => noteSaved('welcome', r.id, j)} onClose={() => toggleNote('welcome', r.id)} /></div>}
            {failedId === r.id && error && !open && <p className="px-4 pb-2 text-[12px] text-rose-700 flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {error}</p>}
            {open && (
              <div className="px-3 sm:px-4 pb-3 space-y-2">
                <RowTools id={r.id} phone={r.phone} copied={copied} copyPhone={copyPhone}>
                  {live && !r.claimedBy && <button onClick={() => welcome(r.id, 'claim')} disabled={isBusy} className="inline-flex items-center gap-1 hover:text-ink"><Hand size={11} /> Take it</button>}
                  {r.done && <button onClick={() => welcome(r.id, 'undo')} disabled={isBusy} className="inline-flex items-center gap-1 hover:text-ink">Undo</button>}
                </RowTools>
                <ProofLine p={r.proof} done={r.done} kind="welcome" />
                <CallNote p={r.proof} />
                {r.callNote && !noteOpen && <CallNoteText note={r.callNote} className="border-l-2 border-amber-200 pl-2" />}
                <StayPanel reservationId={r.id} compact />
                {r.recovery && !r.done && <RecoveryNote rec={r.recovery} unit={r.listing} />}
                <WelcomeScript r={r} draft={draft} setDraft={setDraft} onSaveNote={() => saveNote(r.id)} saving={saving === r.id} saved={saved === r.id} myName={myName} />
                {failedId === r.id && error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700 flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> <span>{error}</span></p>}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// ── POST-CHECKOUT ───────────────────────────────────────────────────────────────────────────────
// Only guests leaving a RECOVERY unit (Jon). Same one-line shape; the three outcomes are
// All good / They raised an issue / No answer.
const REASON_TAG: Record<string, { label: string; tone: string }> = {
  glitch: { label: 'Issue in stay', tone: 'rose' },
  recovery: { label: 'Recovery', tone: 'rose' },
  direct: { label: 'Direct', tone: 'brand' },
  value: { label: 'High value', tone: 'emerald' },
}
function PostCheckoutList({ rows, openId, setOpenId, draft, setDraft, busy, onAct, copied, copyPhone, empty, today, saveNote, saving, saved, noteFor, toggleNote, noteSaved }: NoteProps & {
  empty?: string; today: string
  rows: OutRow[]; openId: string | null; setOpenId: (v: string | null) => void
  draft: Record<string, string>; setDraft: (f: (d: Record<string, string>) => Record<string, string>) => void
  busy: string | null; onAct: (id: string, o: 'happy' | 'issue' | 'no_answer' | 'claim' | 'undo') => void
  copied: string | null; copyPhone: (id: string, p: string) => void
  saveNote: (id: string) => void; saving: string | null; saved: string | null
}) {
  if (rows.length === 0) return <div className="rounded-2xl border border-line bg-white px-4 py-8 text-center text-sm text-muted">{empty || 'Nobody checked out of a recovery unit in the last 48 hours.'}</div>
  return (
    <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70 [&>li:first-child]:rounded-t-2xl [&>li:last-child]:rounded-b-2xl">
      {rows.map(r => {
        const open = openId === r.id
        const live = !r.done && !r.closed
        const isBusy = busy === r.id
        const noteOpen = noteOpenFor(noteFor, 'post', r.id)
        return (
          <li key={r.id} className={r.done ? 'bg-emerald-50/30' : ''}>
            <div className="flex items-center gap-x-2.5 gap-y-1.5 px-3 sm:px-4 py-2 flex-wrap sm:flex-nowrap">
              <DateBlock d={r.check_out} today={today} label="Checked out" />
              <CallBtn phone={r.phone} />
              <button onClick={() => setOpenId(open ? null : r.id)} className="flex-1 min-w-[50%] sm:min-w-0 text-left">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[13.5px] font-semibold text-ink truncate max-w-[14rem]">{r.guest || 'Guest'}</span>
                  {(r as any).repeat >= 2 && <Tag tone="violet" title={`${(r as any).repeat} stays with us — open the booking for what we know about them`}>Returning</Tag>}
                  <Tag tone="violet">Follow-up call</Tag>
                  <span className="text-[12px] text-muted truncate max-w-[14rem]">{r.listing}</span>
                  <span className="text-[12px] text-ink tabular-nums whitespace-nowrap" title="Check-in → check-out">
                    In <b>{shortDay(r.check_in)}</b> → out <b>{shortDay(r.check_out)}</b>{r.nights ? <span className="text-muted"> · {r.nights}n</span> : null}
                  </span>
                  {r.reasons.map(k => { const m = REASON_TAG[k]; return m ? <Tag key={k} tone={m.tone}>{m.label}{k === 'value' && r.value ? ` ${money(r.value)}` : ''}</Tag> : null })}
                  {r.done && <Tag tone={r.outcome === 'issue' ? 'rose' : 'emerald'}>{r.outcome === 'issue' ? 'Issue raised' : 'All good'}</Tag>}
                  <ProofTags p={r.proof} done={r.done} by={r.calledBy} pc={r.phoneCheck} />
                  {live && r.proof.lastResult !== 'answered' && r.attempts > 0 && <Tag>No answer ×{r.attempts}</Tag>}
                  {live && r.claimedBy && <Tag tone="amber">Taken · {r.claimedBy}</Tag>}
                  {r.closed && !r.done && <Tag>Closed · missed</Tag>}
                  {r.proof.note && <Tag tone={r.proof.sentiment === 'unhappy' ? 'rose' : 'slate'} title={r.proof.note}>Call notes</Tag>}
                  {r.callNote && <Tag tone="amber" title={r.callNote}>Note</Tag>}
                </div>
                {live && <div className="mt-0.5 text-[12px] text-muted"><span className="font-semibold text-ink">Next:</span> {postNext({ repeat: (r as any).repeat, glitches: r.glitches.length, recovery: !!r.recovery })}</div>}
              </button>
              {live && (
                <div className="flex items-center gap-1">
                  <IconBtn title="Guest was happy — all good" tone="ok" disabled={isBusy} onClick={() => onAct(r.id, 'happy')}>{isBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={15} />}</IconBtn>
                  <IconBtn title="Guest raised an issue" tone="bad" disabled={isBusy} onClick={() => onAct(r.id, 'issue')}><AlertTriangle size={14} /></IconBtn>
                  <IconBtn title={`No answer${r.attempts ? ` (${r.attempts} so far)` : ''} — try again later`} disabled={isBusy} onClick={() => onAct(r.id, 'no_answer')}><PhoneOff size={14} /></IconBtn>
                </div>
              )}
              <CallNoteBtn note={r.callNote} open={noteOpen} onToggle={() => toggleNote('post', r.id)} />
              <Tip label={open ? 'Close' : 'Script, notes & details'}><button onClick={() => setOpenId(open ? null : r.id)} className="shrink-0 text-muted hover:text-ink p-1"><ChevronDown size={15} className={open ? 'rotate-180 transition' : 'transition'} /></button></Tip>
            </div>
            {noteOpen && <div className="px-3 sm:px-4 pb-2.5"><CallNoteStrip kind="post_checkout" reservationId={r.id} prior={r.callNote} onSaved={j => noteSaved('post', r.id, j)} onClose={() => toggleNote('post', r.id)} /></div>}
            {open && (
              <div className="px-3 sm:px-4 pb-3 space-y-2">
                <RowTools id={r.id} phone={r.phone} copied={copied} copyPhone={copyPhone}>
                  {live && !r.claimedBy && <button onClick={() => onAct(r.id, 'claim')} disabled={isBusy} className="inline-flex items-center gap-1 hover:text-ink"><Hand size={11} /> Take it</button>}
                  {r.done && <button onClick={() => onAct(r.id, 'undo')} disabled={isBusy} className="inline-flex items-center gap-1 hover:text-ink">Undo</button>}
                  <a href="/glitches" className="inline-flex items-center gap-1 hover:text-ink"><Wrench size={11} /> Log an issue</a>
                </RowTools>
                <ProofLine p={r.proof} done={r.done} kind="post" />
                <CallNote p={r.proof} />
                {r.callNote && !noteOpen && <CallNoteText note={r.callNote} className="border-l-2 border-amber-200 pl-2" />}
                <StayPanel reservationId={r.id} compact />
                {r.glitches.length > 0 && (
                  <div className="text-[12px] text-rose-800"><b>Logged during stay:</b> {r.glitches.map(g => `${shortDay(g.at)} ${g.overview || 'Issue'} (${g.status || 'open'})`).join(' · ')}</div>
                )}
                {r.recovery && !r.done && <RecoveryNote rec={r.recovery} unit={r.listing} />}
                <div className="rounded-xl border border-line bg-slate-50 p-3 text-[12.5px] leading-relaxed">
                  <ol className="list-decimal pl-5 space-y-1 text-muted marker:text-muted/60">
                    <li>&ldquo;Hi {r.guest || 'there'}, this is [you] with Stay Hospitality — I saw you checked out {shortDay(r.check_out)} and wanted to thank you personally. Do you have a minute?&rdquo;</li>
                    {r.glitches.length > 0
                      ? <li className="text-rose-800"><b>Name it first:</b> &ldquo;I know {r.glitches[0].overview ? r.glitches[0].overview.toLowerCase() : 'something came up'} during your stay — how was that handled from your side?&rdquo;</li>
                      : <li><b>The one question:</b> &ldquo;Was there anything that wasn&rsquo;t right, even something small?&rdquo; Then wait.</li>}
                    <li>Issue raised: apologise once, say what will be fixed, mark it <b>Issue</b>.</li>
                    <li>Happy: ask for a review. Close: &ldquo;Book with us directly next time.&rdquo;</li>
                  </ol>
                </div>
                <NoteBox id={r.id} prior={r.notes} draft={draft} setDraft={setDraft} onSave={() => saveNote(r.id)} saving={saving === r.id} saved={saved === r.id}
                  placeholder="What they said — Save note keeps it on the call and in Guesty; picking an outcome saves it too." />
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// ── SCOREBOARD ──────────────────────────────────────────────────────────────────────────────────
// Everything here comes from guest_calls — rows a person wrote by pressing a button, or the
// nightly close-out wrote by finding nothing pressed. Nothing is recomputed from bookings, so the
// numbers hold still. Mandatory completion leads: it is the one figure that says whether the desk
// is doing the job it exists for.
type Agg = { completed: number; late: number; incomplete: number; open: number; attempts: number; noAnswer: number; rate: number | null }
type Stats = {
  window: { from: string; to: string; days: number }
  totals: Agg; mandatory: Agg; byTier: Record<string, Agg>
  byDay: (Agg & { day: string })[]
  byCaller: (Agg & { name: string; email: string; reached: number; lastAt: string; reachRate: number | null })[]
  recentIncomplete: { id: string; kind: string; tier: string; guest: string; day: string; attempts: number; note: string }[]
  truncated: boolean
}
const TIER_ORDER = ['recovery', 'lux', 'big', 'standard', 'post_checkout']
const TIER_NAME: Record<string, string> = { recovery: 'Recovery', lux: 'Luxury', big: 'Big booking', standard: 'Standard', post_checkout: 'Post-checkout' }

function Scoreboard() {
  const [days, setDays] = useState<7 | 14 | 30>(14)
  const [s, setS] = useState<Stats | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    setS(null); setErr('')
    fetch(`/api/calls/stats?days=${days}`, { cache: 'no-store' }).then(r => r.json()).then(j => { if (!live) return; if (j?.error) setErr(j.error); else setS(j) }).catch(e => live && setErr(String(e)))
    return () => { live = false }
  }, [days])

  const pct = (n: number | null) => n == null ? '—' : n + '%'
  const tone = (n: number | null) => n == null ? '' : n >= 90 ? 'text-emerald-600' : n < 70 ? 'text-rose-600' : 'text-amber-700'
  const maxDay = s ? Math.max(1, ...s.byDay.map(d => d.completed + d.incomplete)) : 1

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[12px] text-muted cursor-help" title="A call is only a verdict once it is done or the night has closed it — open calls are shown but not counted against anyone yet.">Completed vs closed-incomplete, by tier and by person</p>
        <div className="inline-flex rounded-xl border border-line overflow-hidden text-[12px]">
          {([7, 14, 30] as const).map(n => <button key={n} onClick={() => setDays(n)} className={`px-3 py-1.5 font-semibold border-l border-line first:border-l-0 ${days === n ? 'bg-ink text-white' : 'bg-white text-muted hover:text-ink'}`}>{n} days</button>)}
        </div>
      </div>
      {err && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] text-rose-700">{err}</div>}
      {!s && !err && <div className="rounded-2xl border border-line bg-white px-4 py-10 text-center text-sm text-muted inline-flex items-center gap-2 w-full justify-center"><Loader2 size={14} className="animate-spin" /> Loading the record…</div>}
      {s && (
        <>
          {s.truncated && <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-[12px] text-amber-800">The log read came back short — these numbers are a floor, not the total.</div>}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="rounded-2xl border border-brand-200 bg-brand-50 px-3.5 py-3 col-span-2">
              <div className={`text-3xl font-bold tabular-nums leading-none ${tone(s.mandatory.rate) || 'text-brand-700'}`}>{pct(s.mandatory.rate)}</div>
              <div className="text-[10.5px] uppercase tracking-wider text-brand-700/80 font-semibold mt-1.5">Mandatory completion</div>
              <div className="text-[11px] text-brand-700/70 mt-0.5">{s.mandatory.completed} done{s.mandatory.late ? ` (${s.mandatory.late} after arrival)` : ''} · {s.mandatory.incomplete} closed incomplete · {s.mandatory.open} still open</div>
            </div>
            <Kpi label="All calls" value={pct(s.totals.rate)} sub={`${s.totals.completed} done · ${s.totals.incomplete} incomplete`} tone={s.totals.rate != null && s.totals.rate >= 90 ? 'emerald' : s.totals.rate != null && s.totals.rate < 70 ? 'rose' : 'amber'} />
            <Kpi label="Completed" value={s.totals.completed} sub={s.totals.late ? `${s.totals.late} made after the guest arrived` : `last ${s.window.days} days`} tone="emerald" />
            <Kpi label="Closed incomplete" value={s.totals.incomplete} sub="never completed by end of day" tone={s.totals.incomplete ? 'rose' : undefined} />
            <Kpi label="Attempts / call" value={s.totals.completed + s.totals.incomplete ? (s.totals.attempts / (s.totals.completed + s.totals.incomplete)).toFixed(1) : '—'} sub={`${s.totals.noAnswer} currently at no-answer`} />
          </div>

          {/* Day by day — completed stacked over incomplete, so a bad day reads as a red day. */}
          <div className="rounded-2xl border border-line bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-2">Day by day</div>
            <div className="flex items-end gap-1 h-24">
              {s.byDay.map(d => {
                const total = d.completed + d.incomplete
                const h = (n: number) => Math.round((n / maxDay) * 88)
                return (
                  <div key={d.day} className="flex-1 min-w-0 flex flex-col items-center justify-end gap-0.5" title={`${shortDay(d.day)}: ${d.completed} done, ${d.incomplete} incomplete${d.open ? `, ${d.open} open` : ''}`}>
                    <div className="w-full flex flex-col justify-end" style={{ height: 88 }}>
                      {d.incomplete > 0 && <div className="w-full bg-rose-400 rounded-t-sm" style={{ height: h(d.incomplete) }} />}
                      {d.completed > 0 && <div className={`w-full bg-emerald-500 ${d.incomplete ? '' : 'rounded-t-sm'}`} style={{ height: h(d.completed) }} />}
                      {total === 0 && <div className="w-full bg-slate-100 rounded-t-sm" style={{ height: 2 }} />}
                    </div>
                    <div className="text-[9px] text-muted tabular-nums">{d.day.slice(8, 10)}</div>
                  </div>
                )
              })}
            </div>
            <div className="mt-1.5 text-[11px] text-muted flex items-center gap-3"><span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> completed</span><span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-rose-400 inline-block" /> closed incomplete</span></div>
          </div>

          <div className="grid lg:grid-cols-2 gap-3">
            {/* By tier */}
            <div className="rounded-2xl border border-line bg-white overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-line text-[11px] font-bold uppercase tracking-wider text-muted">By tier</div>
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-[10.5px] uppercase tracking-wider text-muted"><th className="text-left px-3.5 py-2 font-semibold">Tier</th><th className="text-right px-2 py-2 font-semibold">Done</th><th className="text-right px-2 py-2 font-semibold">Late</th><th className="text-right px-2 py-2 font-semibold">Incomplete</th><th className="text-right px-2 py-2 font-semibold">Open</th><th className="text-right px-3.5 py-2 font-semibold">Rate</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {TIER_ORDER.filter(t => s.byTier[t]).map(t => { const a = s.byTier[t]; return (
                    <tr key={t}><td className="px-3.5 py-2 font-semibold text-ink">{TIER_NAME[t] || t}{t !== 'standard' && t !== 'post_checkout' ? <span className="ml-1.5 text-[10px] font-bold uppercase text-rose-600">mandatory</span> : null}</td><td className="text-right px-2 py-2 tabular-nums text-emerald-700">{a.completed}</td><td className="text-right px-2 py-2 tabular-nums text-amber-700">{a.late || '—'}</td><td className="text-right px-2 py-2 tabular-nums text-rose-700">{a.incomplete}</td><td className="text-right px-2 py-2 tabular-nums text-muted">{a.open}</td><td className={`text-right px-3.5 py-2 tabular-nums font-bold ${tone(a.rate)}`}>{pct(a.rate)}</td></tr>
                  )})}
                  {Object.keys(s.byTier).length === 0 && <tr><td colSpan={6} className="px-3.5 py-6 text-center text-muted">No calls logged in this window yet.</td></tr>}
                </tbody>
              </table>
            </div>

            {/* By person */}
            <div className="rounded-2xl border border-line bg-white overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-line text-[11px] font-bold uppercase tracking-wider text-muted flex items-center gap-1.5"><UserCheck size={12} /> By person</div>
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-[10.5px] uppercase tracking-wider text-muted"><th className="text-left px-3.5 py-2 font-semibold">Caller</th><th className="text-right px-2 py-2 font-semibold">Done</th><th className="text-right px-2 py-2 font-semibold">Reached</th><th className="text-right px-2 py-2 font-semibold">Att/call</th><th className="text-right px-3.5 py-2 font-semibold">Last</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {s.byCaller.map(c => (
                    <tr key={c.email || c.name}><td className="px-3.5 py-2 font-semibold text-ink">{c.name}{c.open ? <span className="ml-1.5 text-[10px] text-amber-700">{c.open} open</span> : null}</td><td className="text-right px-2 py-2 tabular-nums text-emerald-700">{c.completed}</td><td className="text-right px-2 py-2 tabular-nums">{c.reachRate == null ? '—' : c.reachRate + '%'}</td><td className="text-right px-2 py-2 tabular-nums text-muted">{c.completed ? (c.attempts / Math.max(1, c.completed + c.incomplete)).toFixed(1) : '—'}</td><td className="text-right px-3.5 py-2 text-muted">{c.lastAt ? day(c.lastAt) : '—'}</td></tr>
                  ))}
                  {s.byCaller.length === 0 && <tr><td colSpan={5} className="px-3.5 py-6 text-center text-muted">Nobody has logged a call in this window.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          {s.recentIncomplete.length > 0 && (
            <div className="rounded-2xl border border-line bg-white overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-line text-[11px] font-bold uppercase tracking-wider text-rose-700 flex items-center gap-1.5"><PhoneOff size={12} /> Closed incomplete — most recent</div>
              <ul className="divide-y divide-line text-[12.5px]">
                {s.recentIncomplete.map(r => (
                  <li key={r.kind + r.id} className="px-3.5 py-2 flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-ink">{r.guest || 'Guest'}</span>
                    <Badge cls={r.tier === 'standard' ? 'bg-slate-100 text-slate-600' : r.tier === 'post_checkout' ? 'bg-indigo-100 text-indigo-700' : 'bg-rose-600 text-white'}>{TIER_NAME[r.tier] || r.tier}</Badge>
                    <span className="text-muted">{r.kind === 'post_checkout' ? 'checked out' : 'arrived'} {shortDay(r.day)}</span>
                    <span className="text-muted">· {r.attempts ? `${r.attempts} attempt${r.attempts === 1 ? '' : 's'}` : 'never tried'}</span>
                    {r.note && <span className="text-muted/80 truncate max-w-[40ch]">· {r.note}</span>}
                    <a href={`https://app.guesty.com/reservations/${r.id}/summary`} target="_blank" rel="noopener noreferrer" className="ml-auto text-[11.5px] font-semibold text-brand-600 hover:underline">Guesty</a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  )
}
