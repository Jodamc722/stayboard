'use client'
// OWNER STATEMENT AUDIT BOARD — one board, two homes: the internal /owner-audit page and the
// reviewer-facing /report/owner-audit share link (its own password). This replaces the monthly
// Google-Sheet download / edit / re-download cycle: the audit is computed live from the
// generated statements, and the review state (status, notes, comments) saves in place.
//
// Two ways in, same data:
//   WORKLIST    exception-first: every row across every owner, filterable by status and flag.
//   STATEMENTS  statement-first: an overview of every owner statement (payout, flags, progress,
//               sign-off), and a one-by-one statement view with prev/next — the format the
//               month-end review has always been done in.
//
// Statuses are deliberately simple: Needs review -> Action needed -> Completed. Flagged rows
// start at Needs review; clean rows start Completed so the reviewer only touches exceptions.
// A statement can be SIGNED OFF (by anyone with access) once every row on it is completed —
// that is the per-statement audit trail. Audit notes can be stamped onto the booking's Guesty
// "Reservation Notes" field (same field and safe-merge writer as the Claims board), and each
// row shows what is already written on the reservation in Guesty.
import { OwnerFinancials } from '@/components/OwnerFinancials'
import { OwnerMail } from '@/components/OwnerMail'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, Download,
  ExternalLink, FileText, Lock, MessageSquare, RefreshCw, RotateCw, Scissors, Search,
  Send, Settings2, ShieldAlert, ShieldCheck, StickyNote, X, HelpCircle,
} from 'lucide-react'

// STATEMENT LINE CODES IN WORDS. Guesty's codes mean nothing to a reviewer; the table used to print
// the code twice ("AF  AF") when a line had no name. The code stays as the small grey word.
const CODE_WORD: Record<string, string> = {
  AF: 'Nightly income', CMS: 'Commission', CF: 'Cleaning fee', RM: 'Revenue management', OC: 'Owner charge', PO: 'Payout',
  GF: 'Guest fee', RF: 'Reimbursement', TX: 'Tax', DEP: 'Deposit', AD: 'Adjustment',
}
const lineWord = (l: { label: string; code: string }) => (l.label && l.label !== l.code ? l.label : (CODE_WORD[l.code] || l.label || l.code))
import { LeanHead, Pill, Tag, LeanTabs, LeanList, LeanEmpty, IconBtn, Tip } from '@/components/lean'

type FlagType = 'negative' | 'low_rate' | 'orphan_reimb' | 'refund' | 'zero_rev' | 'passthru' | 'no_reservation' | 'commission_off' | 'off_booking' | 'empty_statement' | 'owner_stay' | 'owner_stay_cleaning' | 'cleaning_fee' | 'resolution' | 'double_commission' | 'ota_overpaid'
type Severity = 'high' | 'review' | 'info'
// 'clear' = the engine found nothing and no human decision is needed. It is computed, never saved,
// and never counted as completed work — see the ladder in lib/owner-audit.ts.
type Status = 'review' | 'action' | 'done' | 'clear'
type Flag = { type: FlagType; severity: Severity; detail: string; amount?: number }
type Line = { date: string; label: string; code: string; amount: number }
type FolioItem = { title: string; type: string; amount: number; note: string; by: string }
type Allocation = {
  state: 'unallocated' | 'allocated' | 'unposted' | 'refund'
  arc: number; original: number; what: string; by: string
  service: { title: string; amount: number }[]
  ownerShare: number | null; pmcShare: number | null
  expectedOwner?: number | null; splitOk?: boolean | null
}
type Comment = { author: string; body: string; at: string }
type SignOff = { by: string; at: string }
type Rules = {
  lowRateMode: 'relative' | 'absolute'
  lowRatePct: number; lowRateFloor: number; lastMinDays: number; lastMinExtra: number; lowRate: number
  passthruLo: number; passthruHi: number
  commTolerance: number
  offBookingMin: number
  cleaningPeerMin: number
  enabled: Record<FlagType, boolean>
}
type PrepItem = {
  ownerId: string; ownerName: string; resCode: string; guest: string; unit: string
  checkIn: string; checkOut: string; source: string; reservationId: string
  onStatement: boolean; rental: number; monthNights: number
  cleaningAmt: number | null; rmAmt: number | null
  folioClean: number | null; folioRm: number | null; folioLump: number | null
  splitDone: boolean; noFees: boolean
  saved: { by: string; at: string } | null
  note: string
}
// No fees on an Expedia folio = fees never set up — that's a WARNING, not a resolved row.
const prepResolved = (p: PrepItem) => p.splitDone || (p.cleaningAmt != null && p.rmAmt != null) || !!p.saved
type PrepFilter = '' | 'open' | 'nofees' | 'split' | 'marked'
type ResolutionClaim = {
  channel: string; outcome: string; ownerAdjusted: boolean; paymentVerified: boolean
  id: string; guest: string; property: string; unit: string
  resCode: string; reservationId: string; stage: string
  amountSought: number | null; amountPaid: number | null
  decidedOn: string; paidOn: string; summary: string
  onStatement: boolean; stmtAmount: number | null
  note: string
}
type ResolutionLine = {
  ownerId: string; ownerName: string; resCode: string
  label: string; date: string; amount: number; hasClaim: boolean
}
type Item = {
  key: string; kind: 'reservation' | 'line'; ownerId: string; resCode: string
  guest: string; checkIn: string; checkOut: string
  totalNights: number; monthNights: number; splitMonth: boolean
  listingId: string; unit: string; source: string; reservationId: string; resNote: string
  benchRate: number | null; benchLabel: string; benchPct: number | null; benchPrev: number | null
  mixWeekday: number; mixWeekend: number; leadDays: number | null
  stayTag: 'owner' | 'owner_guest' | 'ff' | null
  canceled: boolean
  statusTag: 'canceled' | 'inquiry' | 'declined' | 'expired' | null
  rental: number; commission: number; other: number; net: number
  rate: number | null; avgRate: number | null
  lines: Line[]; lineCount: number; lastPosted: string; posted: number; reversed: number; resValue: number | null
  folio?: FolioItem[]; allocation?: Allocation | null
  flags: Flag[]; needsReview: boolean
  status: Status; touched: boolean; note: string; comments: Comment[]
  updatedBy: string | null; updatedAt: string | null
  // The list arrives without each row's line items and folio (slim); they are fetched when the row
  // is opened. cancelFeeLine is the server's answer to "does a line item name itself a cancellation
  // fee", worked out on the lines before they were left behind.
  slim?: boolean; cancelFeeLine?: boolean
  // With slim: the Guesty reservation note exists but arrives with the row's detail.
  hasResNote?: boolean
}
// The rows arrive as a table (field names once, one array per row) and are rebuilt here into the
// same objects the API used to send one by one. Nothing is computed — it is only unpacked.
function unpackItems(p: any): Item[] | null {
  if (!p || !Array.isArray(p.cols) || !Array.isArray(p.rows)) return null
  const cols: string[] = p.cols
  return (p.rows as any[][]).map(r => { const o: Record<string, any> = {}; for (let i = 0; i < cols.length; i++) o[cols[i]] = r[i]; return o as Item })
}
type Owner = {
  ownerId: string; ownerName: string; hasStatement: boolean; dueToOwner: number | null
  rental: number; commission: number; other: number; net: number; paid: number
  hasPayout: boolean; ties: boolean; stmtStatus: string; isDraft: boolean; generatedAt: string
  items: number; open: number; done: number; clear: number
  high: number; reviewFlags: number; notes: number; commentCount: number
  signOff: SignOff | null
  stmtNote: string
}
type MonthPick = { m: string; label: string; statements: number }
type Data = {
  month: string; label: string; owners: Owner[]; items: Item[]
  totals: {
    owners: number; statements: number; reservations: number; flagged: number; high: number
    review: number; action: number; done: number; clear: number; postedThisWeek: number; signedOff: number; prepOpen: number
    rental: number; commission: number; net: number; paid: number; dueToOwner: number
  }
  coverage: { ready: boolean; missing: string[]; syncedAt: string | null; resScanned: number; ownerStaysFound: number; twins?: number }
  rules: Rules
  prep: PrepItem[]
  resolutions: { claims: ResolutionClaim[]; lines: ResolutionLine[] }
  warnings?: string[]
}

const FLAG_LABEL: Record<FlagType, string> = {
  double_commission: 'Channel commission ×2',
  ota_overpaid: 'OTA overpaid',
  negative: 'Negative', low_rate: 'Low rate', orphan_reimb: 'Fees with no rental',
  refund: 'Refund', zero_rev: '$0 revenue', passthru: 'Pass-through (commission ≈ rental)', no_reservation: 'No booking found',
  commission_off: 'Commission off', off_booking: 'No booking behind it',
  empty_statement: 'Empty statement', owner_stay: 'Owner / F&F stay',
  owner_stay_cleaning: 'Owner stay cleaning',
  cleaning_fee: 'No cleaning fee',
  resolution: 'Airbnb resolution',
}
const FLAG_HELP: Record<FlagType, string> = {
  ota_overpaid: 'The channel paid us more than the booking earns — usually a resolution or damage payout. Match it to the claim and allocate it on the folio so it reaches the owner.',
  double_commission: 'Owner rental should be accommodation + markup minus the channel commission. When the shortfall is about twice the commission, Guesty deducted it twice — re-process the reservation in Guesty, then pull the month again.',
  negative: 'Rental income below zero — erroneous refund, chargeback or duplicate reversal.',
  low_rate: 'Revenue far below what this stay’s night mix (midweek vs weekend) normally earns in its building/size cohort, with slack for last-minute bookings — or under the hard floor.',
  orphan_reimb: 'A REIMBURSEMENT with no stay behind it — an RM or channel-fee reimbursement, or a cleaning fee, standing on a booking with zero rental income. Netted, so a posting that was fully reversed does not count, and never fired on an owner stay: a bare owner charge there is the turnover, and it has its own category. Parking and other non-reimbursement revenue on a $0 booking is picked up by $0 revenue instead.',
  refund: 'Any refund-looking line, captured with its amount.',
  zero_rev: '$0 reservations that are not obviously owner stays.',
  passthru: 'Commission fully offsets rental — a wash by design (informational).',
  no_reservation: 'Statement line items whose reservation code has no matching booking (informational).',
  commission_off: 'Commission % on this reservation strays from the owner’s usual rate — most often a canceled booking whose whole cancellation fee was taken as commission.',
  off_booking: 'Money on the statement with no booking behind it — management fees, owner charges, one-off adjustments.',
  empty_statement: 'A statement was generated with no line items at all — usually a listing that is not mapped to the owner.',
  owner_stay: 'Owner stays and friends & family stays. Discounted by design, never a pricing error — noted so each one is confirmed as authorised and its costs land correctly.',
  owner_stay_cleaning: 'Every owner and owner-guest stay still costs a turnover, so the owner must be charged for it. Green when the cleaning fee is on the guest folio; amber when it is on the statement only, or posted as a bare "Owner charge" that needs labelling as cleaning; red when nothing was charged at all.',
  cleaning_fee: 'Every reservation should collect a cleaning fee, and the fee is judged by what it NETS to — one that was charged and refunded counts as none. A channel that bills a single lump instead of itemising (Expedia\u2019s "Service" line) HAS collected the fee, so it is noted but never flagged; splitting it out is the Expedia prep list\u2019s job. Where a unit has charged nobody all month the listing is the finding, flagged once on its earliest stay instead of once per booking.',
  resolution: 'An Airbnb Resolution Center payment or AirCover reimbursement on this reservation — a folio line item (or a statement line) whose name says resolution, AirCover, damage protection or guest damage. Shows the folio amounts and whether the money is on this month\u2019s statement, so you can check it belongs to this stay and the owner gets the right share.',
}
// THE FILTER MATRIX (Jon, 2026-11-06: "explain each of these filters and what they mean and add a
// matrix to the statement review so we can understand what you are looking at"). One row per
// filter: where the numbers come from, the exact rule, how loud it is, and what to do about it.
const FLAG_MATRIX: { f: FlagType; source: string; rule: string; sev: string; action: string }[] = [
  { f: 'double_commission', source: 'Guest folio (accommodation + markup) · the channel commission Guesty recorded · statement rental lines', rule: 'Booking.com only (the rule is proven there). Per night: what came off the owner’s rental ÷ the channel commission. Normal is 1×; about 2× (judged against the same building + channel this month) and $5 or more = deducted twice.', sev: 'High', action: 'Guesty → reservation → Accounting → Re-process reservation, then pull the month again. The owner was underpaid by the amount shown.' },
  { f: 'ota_overpaid', source: 'Guesty money on the booking: received (total paid) vs the booking’s own payout, and balance due', rule: 'OTA bookings only (Airbnb, Booking.com, Vrbo, Expedia). Received is $5+ more than the booking pays out, or the balance due is negative.', sev: 'Review', action: 'Usually a Resolution Center / damage payout. Match it to the claim, add it to the folio as the service it paid for so it splits to the owner, and mark the claim paid.' },
  { f: 'negative', source: 'Statement rental lines for the booking', rule: 'Rental income for the month is below $0.', sev: 'High', action: 'Find the refund, chargeback or reversal that caused it; often a mis-processed folio — re-process in Guesty.' },
  { f: 'low_rate', source: 'Whole-stay average nightly rental vs the building/size cohort for the same night mix', rule: 'Under the set % of the cohort (with slack for last-minute bookings) or under the hard floor.', sev: 'Review / info on owner, F&F and tagged stays', action: 'Confirm the rate was intended (promo, long stay, owner deal) or fix the pricing.' },
  { f: 'orphan_reimb', source: 'Statement lines for the booking', rule: 'A reimbursement (RM, channel fee, cleaning) with $0 rental behind it, netted; never on owner stays.', sev: 'Review', action: 'Reverse it or attach it to the stay it belongs to.' },
  { f: 'refund', source: 'Statement lines + guest folio', rule: 'Any line whose name looks like a refund, and any NEGATIVE Airbnb resolution (money back to the guest).', sev: 'Review', action: 'Confirm the refund was authorised and charged to the right party.' },
  { f: 'zero_rev', source: 'Statement lines', rule: 'Booking with $0 rental that is not an obvious owner / F&F stay.', sev: 'Review (info when tagged)', action: 'Confirm it is a comp, owner stay or cancellation; otherwise the revenue is missing.' },
  { f: 'passthru', source: 'Rental vs commission on the booking', rule: 'Commission is 90–110% of rental — a wash.', sev: 'Info', action: 'Usually by design; just confirm.' },
  { f: 'no_reservation', source: 'Statement lines vs our reservations mirror', rule: 'The confirmation code on the line has no booking in Lighthouse.', sev: 'Info', action: 'Check the code in Guesty; dates and links are unavailable until it syncs.' },
  { f: 'commission_off', source: 'Commission ÷ rental on the booking vs the owner’s usual rate', rule: 'More than the set tolerance away from the owner’s normal %; high when it leaves the owner negative.', sev: 'High / review', action: 'Most often a cancellation fee taken entirely as commission — correct the split.' },
  { f: 'off_booking', source: 'Statement lines with no booking code', rule: '$25 or more moving with no booking behind it.', sev: 'Review (info when small)', action: 'Confirm what it is (management fee, owner charge, adjustment) and that it belongs on this statement.' },
  { f: 'empty_statement', source: 'Owner statements', rule: 'A statement generated with no line items.', sev: 'Review', action: 'Usually a listing not mapped to the owner in Guesty — map it and regenerate.' },
  { f: 'owner_stay', source: 'Booking source / tags', rule: 'Owner or friends & family stay.', sev: 'Info', action: 'Confirm it was authorised and its costs landed correctly.' },
  { f: 'owner_stay_cleaning', source: 'Guest folio + statement lines on owner stays', rule: 'No cleaning charged to the owner (red), or only as a bare owner charge / statement line (amber).', sev: 'High / review', action: 'Charge the turnover to the owner, labelled as cleaning.' },
  { f: 'cleaning_fee', source: 'Guest folio, netted', rule: 'The booking nets $0 cleaning while the unit normally charges (3+ charged stays). Lump-sum channels are noted, never flagged.', sev: 'Review', action: 'Add the cleaning fee or confirm the waiver; if the whole unit charges nobody, fix the listing.' },
  { f: 'resolution', source: 'Guest folio + statement lines named resolution / AirCover / damage', rule: 'Money IN from the Resolution Center still sitting on the resolution item (not allocated), or a "resolution" line on the statement. Negative resolutions are filed under Refund.', sev: 'Review (info when it is a standing pattern)', action: 'Adjust the resolution item to $0 and add the money as the service it paid for, so it splits by the management fee.' },
]

const FLAG_CLS: Record<Severity, string> = {
  high: 'bg-rose-50 text-rose-700 ring-rose-200',
  review: 'bg-amber-50 text-amber-700 ring-amber-200',
  info: 'bg-neutral-100 text-neutral-600 ring-neutral-200',
}
// Guesty books the owner and the owner's guest as two different sources, and the team treats them
// as two different things — one tag for both hid which was which.
const STAY_LABEL: Record<'owner' | 'owner_guest' | 'ff', string> = {
  owner: 'Owner stay', owner_guest: 'Owner’s guest', ff: 'Friends & family',
}
type TagKey = 'canceled' | 'cancel_fee' | 'inquiry' | 'declined' | 'expired' | 'owner' | 'owner_guest' | 'ff'
type Lens = '' | 'action' | 'fresh' | `flag:${FlagType}` | `tag:${TagKey}`
type Scope = 'review' | 'done' | 'all'
const TAG_CHIPS: [TagKey, string][] = [['canceled', 'Canceled'], ['cancel_fee', 'Cancellation fee'], ['inquiry', 'Inquiry'], ['declined', 'Declined'], ['expired', 'Expired'], ['owner', 'Owner stay'], ['owner_guest', 'Owner’s guest'], ['ff', 'Friends & family']]
const STATUS_LABEL: Record<Status, string> = {
  review: 'Needs review', action: 'Action needed', done: 'Approved', clear: 'No issues found',
}
const STATUS_CLS: Record<Status, string> = {
  review: 'bg-amber-50 text-amber-700 ring-amber-200',
  action: 'bg-rose-50 text-rose-700 ring-rose-200',
  done: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  clear: 'bg-neutral-100 text-neutral-500 ring-neutral-200',
}
// The four buckets the worklist is organised into, worst first. Approving a row moves it out of
// the top two and into "Approved & closed", which is the whole point: the open list shrinks as
// the work gets done instead of every row sitting in one undifferentiated pile.
const SECTIONS: { key: Status; title: string; blurb: string; collapsed: boolean }[] = [
  { key: 'action', title: 'Action needed', blurb: 'someone has to fix these in Guesty', collapsed: false },
  { key: 'review', title: 'Needs review', blurb: 'flagged and waiting on a decision', collapsed: false },
  { key: 'done', title: 'Approved & closed', blurb: 'reviewed and signed off on', collapsed: true },
  { key: 'clear', title: 'No issues found', blurb: 'nothing flagged — no decision needed', collapsed: true },
]

// A CANCELLATION FEE (Jon, 2026-10-21: "we need to filter also for cancellation fees"): a canceled
// booking that still left money on the statement this month — the fee the owner keeps (or that went
// to commission) — or any line item that names itself one. A canceled booking whose lines net to
// nothing is "Canceled", not a fee.
const CANCEL_FEE_LINE = /cancel+ation|cancel+ed?\s*fee|cancel+\s*(charge|penalty)/i
const isCancelFee = (it: Item) =>
  (it.statusTag === 'canceled' && (Math.abs(it.rental) > 0.005 || Math.abs(it.net) > 0.005 || Math.abs(it.commission) > 0.005))
  || !!it.cancelFeeLine
  || it.lines.some(l => CANCEL_FEE_LINE.test(l.label) && Math.abs(l.amount) > 0.005)

const fmt = (n: number) => {
  const sign = n < 0 ? '-' : ''
  return sign + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const fmt0 = (n: number) => {
  const sign = n < 0 ? '-' : ''
  return sign + '$' + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 })
}
const dateShort = (d: string) => {
  if (!d) return ''
  const t = new Date(d + 'T00:00:00Z')
  return isNaN(t.getTime()) ? d : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
const shortWho = (s: string | null) => (s || '').replace(/^link · /, '').split('@')[0]
// Plain-language age of a timestamp, for the "how fresh is this data" line.
const hoursSince = (iso: string | null): number | null => {
  if (!iso) return null
  const t = new Date(iso).getTime()
  return isNaN(t) ? null : (Date.now() - t) / 3600000
}
const agoLabel = (iso: string | null): string => {
  const h = hoursSince(iso)
  if (h == null) return 'never'
  if (h < 1) return 'less than an hour ago'
  if (h < 2) return 'an hour ago'
  if (h < 24) return Math.round(h) + ' hours ago'
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : d + ' days ago (' + when(iso) + ')'
}
// Short age for a tag ("3h ago", "2d ago"); the long form stays in the hover.
const agoShort = (iso: string | null): string => {
  const h = hoursSince(iso)
  if (h == null) return 'never'
  if (h < 1) return 'just now'
  if (h < 24) return Math.round(h) + 'h ago'
  return Math.round(h / 24) + 'd ago'
}
const gyUrl = (id: string) => 'https://app.guesty.com/reservations/' + id + '/summary'

// Booking-source display: friendly labels + a tone per channel family.
const sourceLabel = (s: string): string => {
  const v = s.toLowerCase()
  if (!v) return ''
  if (v.includes('airbnb')) return 'Airbnb'
  if (v.includes('booking')) return 'Booking.com'
  if (v === 'be-api' || v.includes('bookingengine')) return 'Direct'
  if (v.includes('expedia')) return 'Expedia'
  if (v.includes('hotels')) return 'Hotels.com'
  if (v.includes('orbitz')) return 'Orbitz'
  if (v.includes('travelocity')) return 'Travelocity'
  if (v.includes('vrbo') || v.includes('homeaway')) return 'Vrbo'
  if (v.includes('owner')) return 'Owner'
  if (v.includes('manual')) return 'Manual'
  return s
}
const SOURCE_CLS: Record<string, string> = {
  Airbnb: 'bg-rose-50 text-rose-700 ring-rose-200',
  'Booking.com': 'bg-blue-50 text-blue-700 ring-blue-200',
  Direct: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Expedia: 'bg-sky-50 text-sky-700 ring-sky-200',
  'Hotels.com': 'bg-sky-50 text-sky-700 ring-sky-200',
  Orbitz: 'bg-sky-50 text-sky-700 ring-sky-200',
  Travelocity: 'bg-sky-50 text-sky-700 ring-sky-200',
  Vrbo: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  Owner: 'bg-neutral-100 text-neutral-600 ring-neutral-200',
  Manual: 'bg-neutral-100 text-neutral-600 ring-neutral-200',
}
const SourceChip = ({ source }: { source: string }) => {
  const label = sourceLabel(source)
  if (!label) return null
  return (
    <span title={source !== label ? source : undefined}
      className={'text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset ' + (SOURCE_CLS[label] || 'bg-neutral-100 text-neutral-600 ring-neutral-200')}>
      {label}
    </span>
  )
}

// What "Ties / Off by" actually means — owner statements are ACCOUNTING-level documents.
const TIE_HELP = 'Ties = adding up every line item on this statement (rental − commission + fees) lands on the money that actually moved to the owner. Once a payout has posted, that is the comparison. Until then the only figure available is the statement’s closing balance, which is NOT earnings — it carries prior balances and statement-level deductions, so a difference against it is normal and is not an error.'
// Shown when a statement has no payout posted yet: the difference against the closing balance is
// a balance difference, not money gone missing. This distinction is the whole reason 28 July
// statements looked "off by $113,067" when nothing was actually wrong.
const BALANCE_HELP = 'No payout has posted for this statement yet, so this compares earnings from the line items against the statement’s closing balance. The balance carries prior balances and statement-level deductions — expect a difference, and re-check once the payout posts.'
// Why a draft statement's balance is not something to reconcile against. This is the answer to
// "why is 3020 Seville off by $16,950.75": it isn't — Guesty had not finished the statement.
const DRAFT_HELP = 'Guesty still has this statement as a draft (PENDING). Its due-to-owner is provisional and is recalculated every time we pull — the balance and the line items will not agree until Guesty finalises it. Work the flagged rows now; reconcile the total once the statement is final and the payout posts.'

// One badge, four honest states, in the order that decides which comparison is even possible:
//   1. Guesty still calls the statement a DRAFT → its balance is provisional, so there is nothing
//      to reconcile against yet. Neutral, and it says draft rather than implying a discrepancy.
//   2. A payout posted and matches → ties.
//   3. A payout posted and does not match → a real gap, in red.
//   4. Statement final, no payout yet → note the balance difference, neutral.
function tieBadge(o: Owner): { text: string; cls: string; help: string } {
  const diff = Math.round((o.net - (o.hasPayout ? o.paid : (o.dueToOwner ?? o.net))) * 100) / 100
  if (o.isDraft && !o.hasPayout) {
    return {
      text: 'Draft in Guesty' + (o.generatedAt ? ' · rebuilt ' + agoLabel(o.generatedAt) : ''),
      cls: 'bg-sky-50 text-sky-700 ring-sky-200', help: DRAFT_HELP,
    }
  }
  if (o.ties) return { text: o.hasPayout ? 'Ties to payout' : 'Ties to statement', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200', help: TIE_HELP }
  if (o.hasPayout) return { text: 'Earnings − payout: ' + fmt(diff), cls: 'bg-rose-50 text-rose-700 ring-rose-200', help: TIE_HELP }
  return { text: 'Payout not posted yet · balance differs by ' + fmt(diff), cls: 'bg-neutral-100 text-neutral-600 ring-neutral-200', help: BALANCE_HELP }
}

// Plain words for what a failed save was trying to do, so the Retry chip says something useful.
function describeSave(body: Record<string, any>): string {
  if (body.status) return body.status === 'done' ? 'approval' : body.status === 'action' ? 'action flag' : 'reopen'
  if (body.comment) return 'comment'
  if (body.note !== undefined) return 'note'
  return 'change'
}

function worstOf(it: Item): Severity | null {
  if (it.flags.some(f => f.severity === 'high')) return 'high'
  if (it.flags.some(f => f.severity === 'review')) return 'review'
  if (it.flags.length) return 'info'
  return null
}

export function OwnerAuditBoard({ share }: { share?: boolean }) {
  const [months, setMonths] = useState<MonthPick[]>([])
  const [month, setMonth] = useState('')
  const [data, setData] = useState<Data | null>(null)
  // SUMMARY FIRST (2026-11-09). On a first open or a month switch the header, the month picker and
  // the statement list are painted from a small answer while the rows are still on their way.
  // itemsPending = "the rows shown are not the month's rows yet" — nothing may read an empty list
  // as "no line items" while it is true.
  const [itemsPending, setItemsPending] = useState(false)
  const dataRef = useRef<Data | null>(null)
  dataRef.current = data
  const [internal, setInternal] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [flash, setFlash] = useState('')
  const [needsPw, setNeedsPw] = useState(false)
  const [pw, setPw] = useState('')
  const [pwErr, setPwErr] = useState('')
  const [pwBusy, setPwBusy] = useState(false)

  const [view, setView] = useState<'work' | 'stmt' | 'prep' | 'fin' | 'mail'>('work')
  const [stmtOwner, setStmtOwner] = useState('')          // '' = overview grid

  const [q, setQ] = useState('')
  // WHAT THE BOARD IS FOR (Jon, 2026-11-05: "the tags are for only items that need to be reviewed.
  // Completed should live in approved… when selected can open up filters in separate view if you
  // want to audit. But it should default to needs review"). Two layers:
  //   scope  Needs review (the default — open rows a person still has to approve, update or fix)
  //          · Approved (Lighthouse pre-approved + approved by a team member — the audit view)
  //          · Everything (the whole statement)
  //   lens   one tag at a time — a flag type, a booking kind, Action needed or Posted this week —
  //          counted and applied INSIDE the scope, so an approved row never shows up in a tag
  //          while you are working the review pile.
  // Channel, owner and search narrow whichever scope and tag are on.
  const [scope, setScope] = useState<Scope>('review')
  const [lens, setLens] = useState<Lens>('')
  const [fOwner, setFOwner] = useState('')
  const [fSource, setFSource] = useState('')                                 // channel filter (label)
  const [openItems, setOpenItems] = useState<Record<string, boolean>>({})
  // Worklist opens CLEAN: every statement collapsed to its totals row. expandedOwners is the
  // explicit open/close override; sections auto-open while filters or a search are active.
  const [expandedOwners, setExpandedOwners] = useState<Record<string, boolean>>({})
  const [showAllRows, setShowAllRows] = useState<Record<string, boolean>>({})
  const [expandedUnits, setExpandedUnits] = useState<Record<string, boolean>>({})
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({})   // owner::status → expanded
  const [prepBusy, setPrepBusy] = useState('')
  const [fPrep, setFPrep] = useState<PrepFilter>('')
  // OLDEST FIRST, AND SORTABLE (Jon, 2026-11-18: "the oldest one first at top, have sorting features"). The list
  // used to come grouped by owner; it now opens with the earliest check-in at the top, and can be re-sorted.
  const [prepSort, setPrepSort] = useState<'oldest' | 'newest' | 'open' | 'owner' | 'guest' | 'rental'>('oldest')
  const [recheckBusy, setRecheckBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [rowSync, setRowSync] = useState('')   // item key currently being re-pulled from Guesty
  const [covBusy, setCovBusy] = useState(false)
  const [cov, setCov] = useState<any>(null)    // coverage check result (revenue not reaching the ledger)
  const [routineOpen, setRoutineOpen] = useState(false)
  const [matrixOpen, setMatrixOpen] = useState(false)
  // LEAN PASS (2026-09-22): rarely used worklist filters and the per-row note boxes on the prep and
  // resolution lists open on demand instead of standing on every row.
  const [noteOpen, setNoteOpen] = useState<Record<string, boolean>>({})
  // Changes the server never confirmed, keyed by row — shown on the row with a Retry button so a
  // dropped connection can never look like saved work.
  const [unsaved, setUnsaved] = useState<Record<string, { body: Record<string, any>; label: string }>>({})
  const [eNotes, setENotes] = useState<Record<string, string>>({})     // entity note drafts (statement / prep / resolution)
  const [drafts, setDrafts] = useState<Record<string, string>>({})           // note drafts
  const [cDrafts, setCDrafts] = useState<Record<string, string>>({})         // comment drafts
  const [savingKey, setSavingKey] = useState('')
  const [stamped, setStamped] = useState<Record<string, boolean>>({})        // stamp confirmations
  const [signBusy, setSignBusy] = useState('')
  const [me, setMe] = useState('')                                           // share-mode display name

  const [rulesOpen, setRulesOpen] = useState(false)
  const [rulesDraft, setRulesDraft] = useState<Rules | null>(null)
  const [rulesBusy, setRulesBusy] = useState(false)

  useEffect(() => {
    if (share) { try { setMe(localStorage.getItem('oa_name') || '') } catch { /* private mode */ } }
  }, [share])

  // THE LAST REQUEST WINS (2026-11-02). Switching months twice in a row used to race: the slower
  // first response could land after the second and show the wrong month under the right title.
  const loadSeq = useRef(0)
  const load = useCallback(async (m?: string) => {
    const seq = ++loadSeq.current
    setLoading(true); setError('')
    let fullDone = false
    try {
      const url = '/api/owner-audit' + (m ? '?month=' + m : '')
      // Both are asked for at once: on the server they share one build, so the summary costs no
      // extra work and simply arrives sooner (it is a few KB; the rows are well over a megabyte).
      // Skipped on a plain reload of the month already on screen — that keeps its rows in place.
      const have = dataRef.current
      if (!have || (!!m && have.month !== m)) {
        fetch(url + (m ? '&' : '?') + 'summary=1', { cache: 'no-store' }).then(async sr => {
          const sj = await sr.json().catch(() => null)
          if (seq !== loadSeq.current || fullDone || !sr.ok || !sj || !sj.ok || !sj.data) return
          setNeedsPw(false)
          setInternal(!!sj.internal)
          setMonths(sj.months || [])
          setItemsPending(true)
          setData(sj.data)
          setMonth(sj.data.month)
          setOpenItems({})
          setStamped({})
        }).catch(() => { /* the full answer is on its way regardless */ })
      }
      const r = await fetch(url, { cache: 'no-store' })
      const j = await r.json()
      if (seq !== loadSeq.current) return
      fullDone = true
      if (j && j.data && j.data.itemsPacked) { const un = unpackItems(j.data.itemsPacked); if (un) j.data.items = un; delete j.data.itemsPacked }
      if (r.status === 401 || j.needsPassword) { setNeedsPw(true); setLoading(false); return }
      if (!j.ok) { setError(j.error || 'Could not load the audit'); setLoading(false); return }
      setNeedsPw(false)
      setInternal(!!j.internal)
      setMonths(j.months || [])
      setItemsPending(false)
      setData(j.data || null)
      setMonth(j.data ? j.data.month : (m || ''))
      setOpenItems({})
      setStamped({})
      // Deep links work: /owner-audit?month=2026-10&owner=<id> opens that month on that owner
      // (the Messages notification for a statement comment points here).
      try {
        const u = new URL(window.location.href)
        if (j.data) { u.searchParams.set('month', j.data.month); window.history.replaceState(null, '', u.toString()) }
        const ownerQ = u.searchParams.get('owner')
        if (ownerQ && j.data) { setExpandedOwners({ [ownerQ]: true }); u.searchParams.delete('owner'); window.history.replaceState(null, '', u.toString()) }
      } catch { /* fine */ }
    } catch (e: any) {
      if (seq !== loadSeq.current) return
      fullDone = true
      setError(String(e?.message || e))
    }
    if (seq === loadSeq.current) setLoading(false)
  }, [])

  useEffect(() => {
    let m: string | undefined
    try { const q = new URL(window.location.href).searchParams.get('month') || ''; if (/^\d{4}-\d{2}$/.test(q)) m = q } catch { /* fine */ }
    load(m)
  }, [load])

  // FOLIO FIXES SHOW UP ON THEIR OWN (Jon, 2026-10-21: "if we fix the folio it should update the
  // report"). Once per open of the desk, after the first load, the open Expedia folios are re-pulled
  // from Guesty in the background (server-throttled to every ten minutes); if any came back fixed,
  // the month is reloaded so the row clears without anyone pressing Re-check.
  const autoChecked = useRef(false)
  useEffect(() => {
    if (!data || itemsPending || !internal || share || autoChecked.current) return
    if (!data.prep.some(p => !prepResolved(p))) return
    autoChecked.current = true
    ;(async () => {
      try {
        const r = await fetch('/api/owner-audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'prep-recheck', auto: true }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok || !j.ok || !j.ran) return
        if (j.fixed > 0) {
          setFlash(j.fixed + ' folio' + (j.fixed === 1 ? ' was' : 's were') + ' fixed in Guesty since the last check — updating.')
          setTimeout(() => setFlash(''), 4000)
          await load(data.month)
        }
      } catch { /* the hourly feed catches it */ }
    })()
  }, [data, itemsPending, internal, share, load])

  // A FILTER CHANGE STARTS FRESH (Jon, 2026-10-21: "the filters when I click don't always populate").
  // Owner cards and status sections remember being clicked shut, and that memory used to beat the
  // filter: an owner collapsed by hand stayed collapsed when a chip was clicked, and the Approved /
  // No-issues sections are shut by default, so the Approved chip opened every owner onto a shut
  // section with the count on it and no rows. Any change to the filters clears those overrides.
  const filterKey = [q.trim(), scope, lens, fOwner, fSource].join('|')
  useEffect(() => { setExpandedOwners({}); setOpenSections({}); setShowAllRows({}) }, [filterKey])

  const unlock = async () => {
    setPwBusy(true); setPwErr('')
    try {
      const r = await fetch('/api/public/link-auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'owner-audit', password: pw }) })
      const j = await r.json()
      if (!r.ok || !j.ok) { setPwErr(j.error || 'Wrong password'); setPwBusy(false); return }
      setPw(''); setPwBusy(false)
      load()
    } catch (e: any) { setPwErr(String(e?.message || e)); setPwBusy(false) }
  }

  const patchItem = (it: Item, patch: Partial<Item>) => {
    setData(d => {
      if (!d) return d
      const items = d.items.map(x => (x.ownerId === it.ownerId && x.key === it.key) ? { ...x, ...patch } : x)
      const owners = d.owners.map(o => {
        if (o.ownerId !== it.ownerId) return o
        const mine = items.filter(x => x.ownerId === o.ownerId)
        // Open = waiting on a person. Rows with nothing flagged are NOT open — counting them
        // here would put 1,193 clean rows back in the way of sign-off the moment anyone clicks.
        const open = mine.filter(x => x.status === 'review' || x.status === 'action').length
        const done = mine.filter(x => x.status === 'done').length
        // A statement with open rows again loses its signature — same rule the server applies.
        return { ...o, open, done, clear: mine.length - open - done, signOff: open > 0 ? null : o.signOff }
      })
      const totals = {
        ...d.totals,
        review: items.filter(x => x.status === 'review').length,
        action: items.filter(x => x.status === 'action').length,
        done: items.filter(x => x.status === 'done').length,
        clear: items.filter(x => x.status === 'clear').length,
        signedOff: owners.filter(o => o.signOff).length,
      }
      return { ...d, items, owners, totals }
    })
  }

  // EVERY CLICK IS A SERVER WRITE, AND A FAILED WRITE MUST LOOK FAILED.
  // The board is worked on phones, on hotel wifi, halfway through a battery. The old version
  // painted the new status immediately and only whispered an error if the request died — so a
  // dropped connection left rows LOOKING approved that were never saved, and a refresh silently
  // undid the afternoon. Now a failure rolls the row back to what the server actually holds and
  // parks it in `unsaved` with a Retry button, so nothing is ever quietly lost.
  const save = async (it: Item, body: Record<string, any>, prev?: Partial<Item>) => {
    if (!data) return false
    const key = it.ownerId + '|' + it.key
    setSavingKey(key)
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: data.month, ownerId: it.ownerId, itemKey: it.key, ...body }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) {
        if (prev) patchItem(it, prev)
        setUnsaved(u => ({ ...u, [key]: { body, label: describeSave(body) } }))
        setError((j && j.error) || 'That did not save. Nothing was lost — press Retry on the row.')
        setSavingKey(''); return false
      }
      setUnsaved(u => { if (!u[key]) return u; const n = { ...u }; delete n[key]; return n })
      patchItem(it, { status: j.status, note: j.note, comments: j.comments || it.comments, touched: true, updatedBy: j.updatedBy, updatedAt: j.updatedAt })
    } catch (e: any) {
      if (prev) patchItem(it, prev)
      setUnsaved(u => ({ ...u, [key]: { body, label: describeSave(body) } }))
      setError('No connection — that change did not save. Press Retry on the row when you are back online.')
      setSavingKey(''); return false
    }
    setSavingKey('')
    return true
  }

  const retrySave = async (it: Item) => {
    const key = it.ownerId + '|' + it.key
    const pending = unsaved[key]
    if (!pending) return
    if (pending.body.status) patchItem(it, { status: pending.body.status as Status, touched: true })
    await save(it, pending.body, { status: it.status, touched: it.touched })
  }

  const setStatus = async (it: Item, s: Status) => {
    const prev = { status: it.status, touched: it.touched }
    // TOGGLE OFF (bookkeeper request): pressing the active Action button un-marks the row —
    // back to Needs review if it carries flags, back to No issues found if it does not. The
    // server stores 'clear', which the reader ignores, so the row reverts to its computed state.
    if (s === it.status && s === 'action') {
      const back: Status = it.needsReview ? 'review' : 'clear'
      patchItem(it, { status: back, touched: true })
      const ok = await save(it, { status: 'clear' }, prev)
      if (ok) patchItem(it, { status: back })
      return
    }
    if (it.status === s) return
    patchItem(it, { status: s, touched: true })
    save(it, { status: s }, prev)
  }

  const saveNote = (it: Item) => {
    const k = it.ownerId + '|' + it.key
    const v = drafts[k]
    if (v === undefined || v === it.note) return
    save(it, { note: v }, { note: it.note })
  }

  const addComment = (it: Item) => {
    const k = it.ownerId + '|' + it.key
    const v = (cDrafts[k] || '').trim()
    if (!v) return
    if (share && me.trim()) { try { localStorage.setItem('oa_name', me.trim()) } catch { /* private mode */ } }
    setCDrafts(prev => ({ ...prev, [k]: '' }))
    save(it, { comment: { body: v, author: me.trim() || 'reviewer' } })
  }

  // Stamp the audit note onto the reservation in Guesty (append, never overwrite).
  const stampToGuesty = async (it: Item) => {
    if (!data || !it.reservationId) return
    const k = it.ownerId + '|' + it.key
    const noteText = ((drafts[k] !== undefined ? drafts[k] : it.note) || '').trim()
    if (!noteText) { setError('Write the note first — that is what gets stamped onto the reservation.'); return }
    if (drafts[k] !== undefined && drafts[k] !== it.note) await save(it, { note: drafts[k] })
    setSavingKey(k)
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stamp', month: data.month, ownerId: it.ownerId, itemKey: it.key, reservationId: it.reservationId, note: noteText, author: me.trim() || 'reviewer' }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) { setError(j.error || 'Guesty stamp failed'); setSavingKey(''); return }
      patchItem(it, { resNote: it.resNote ? it.resNote + '\n' + j.line : j.line })
      setStamped(prev => ({ ...prev, [k]: true }))
      setFlash('Stamped onto the reservation in Guesty.')
      setTimeout(() => setFlash(''), 3000)
    } catch (e: any) { setError(String(e?.message || e)) }
    setSavingKey('')
  }

  const signOff = async (ownerId: string, on: boolean) => {
    if (!data) return
    if (share && !me.trim()) { setError('Add your name first — the sign-off records who audited the statement.'); return }
    if (share && me.trim()) { try { localStorage.setItem('oa_name', me.trim()) } catch { /* private mode */ } }
    setSignBusy(ownerId)
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'signoff', month: data.month, ownerId, on, author: me.trim() || 'reviewer' }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) { setError(j.error || 'Sign-off failed'); setSignBusy(''); return }
      setData(d => {
        if (!d) return d
        const owners = d.owners.map(o => o.ownerId === ownerId ? { ...o, signOff: j.signOff || null } : o)
        return { ...d, owners, totals: { ...d.totals, signedOff: owners.filter(o => o.signOff).length } }
      })
      if (on) { setFlash('Statement signed off.'); setTimeout(() => setFlash(''), 3000) }
    } catch (e: any) { setError(String(e?.message || e)) }
    setSignBusy('')
  }

  const patchPrep = (p: PrepItem, saved: PrepItem['saved']) => {
    setData(d => {
      if (!d) return d
      const prepList = d.prep.map(x => x.resCode === p.resCode ? { ...x, saved } : x)
      const prepOpen = prepList.filter(x => !prepResolved(x)).length
      return { ...d, prep: prepList, totals: { ...d.totals, prepOpen } }
    })
  }

  // Mark one reservation's fee breakout done (the split itself is entered in Guesty).
  const savePrep = async (p: PrepItem, on: boolean) => {
    if (!data) return
    if (share && me.trim()) { try { localStorage.setItem('oa_name', me.trim()) } catch { /* private mode */ } }
    setPrepBusy(p.resCode)
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'prep', month: data.month, ownerId: '-', itemKey: 'prep:' + p.resCode, on, author: me.trim() || 'reviewer' }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) { setError(j.error || 'Prep save failed'); setPrepBusy(''); return }
      patchPrep(p, j.saved || null)
    } catch (e: any) { setError(String(e?.message || e)) }
    setPrepBusy('')
  }

  // ALLOCATE A PAID CLAIM TO THE OWNER (Jon, 2026-11-06). The same box as "Owner adjusted" on the
  // claims board — one fact, two places to tick it — so the claims board's close-out and this
  // statement-prep list never disagree.
  const [allocBusy, setAllocBusy] = useState('')
  const allocateClaim = async (id: string, on: boolean) => {
    setAllocBusy(id)
    try {
      const r = await fetch('/api/claims/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ owner_adjusted: on }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.ok === false) setError(j.error || 'Could not save the allocation.')
      else setData(d => d ? { ...d, resolutions: { ...d.resolutions, claims: d.resolutions.claims.map(x => x.id === id ? { ...x, ownerAdjusted: on } : x) } } : d)
    } catch (e: any) { setError(String(e?.message || e)) }
    setAllocBusy('')
  }

  // A note on ANYTHING — statement, prep row, resolution. Saves only the note; whatever
  // status or sign-off the row carries is preserved server-side.
  const saveEntityNote = async (ownerId: string, itemKey: string, current: string, apply: (v: string) => void) => {
    if (!data) return
    const k = ownerId + '|' + itemKey
    const v = eNotes[k]
    if (v === undefined || v === current) return
    if (share && me.trim()) { try { localStorage.setItem('oa_name', me.trim()) } catch { /* private mode */ } }
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'note', month: data.month, ownerId, itemKey, note: v, author: me.trim() || 'reviewer' }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) { setError(j.error || 'Note save failed'); return }
      apply(j.note)
    } catch (e: any) { setError(String(e?.message || e)) }
  }

  // Pull the outstanding prep reservations fresh from Guesty, then rebuild the month —
  // fee breakouts done on the reservation map straight back into the app.
  const recheckGuesty = async () => {
    if (!data) return
    const ids = data.prep.filter(p => !prepResolved(p)).map(p => p.reservationId).filter(Boolean)
    if (!ids.length) { setFlash('Nothing outstanding to re-check.'); setTimeout(() => setFlash(''), 2500); return }
    setRecheckBusy(true)
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'prep-recheck', reservationIds: ids }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) { setError(j.error || 'Re-check failed'); setRecheckBusy(false); return }
      setFlash('Pulled ' + j.pulled + ' reservation' + (j.pulled === 1 ? '' : 's') + ' fresh from Guesty.')
      setTimeout(() => setFlash(''), 3000)
      await load(month)
    } catch (e: any) { setError(String(e?.message || e)) }
    setRecheckBusy(false)
  }

  // Re-pull ONE booking from Guesty — the folio, notes, status and tags on that reservation.
  // Same engine as the Prep tab's bulk re-check, aimed at the row you are looking at.
  const refreshRow = async (it: Item) => {
    if (!it.reservationId || rowSync) return
    const k = it.ownerId + '|' + it.key
    setRowSync(k); setError('')
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        // The folio AND the statement lines for the stay's own dates — a correction made in Guesty
        // (a resolution adjusted and re-added) shows up here without waiting for the twice-daily sweep.
        body: JSON.stringify({ action: 'refresh', reservationId: it.reservationId, from: (it.checkIn || '').slice(0, 10), to: (it.checkOut || it.checkIn || '').slice(0, 10) }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) { setError(j.error || 'Could not reach Guesty for that booking.'); setRowSync(''); return }
      setFlash('Pulled this booking and its statement lines fresh from Guesty.')
      setTimeout(() => setFlash(''), 2500)
      await load(month)
    } catch (e: any) { setError(String(e?.message || e)) }
    setRowSync('')
  }

  // COVERAGE — the other direction. The audit reads what IS on the statements; this asks what
  // never arrived: bookings with guest revenue and no line in the month's ledger. Run weekly, it
  // catches an unmapped listing in week one instead of on statement day.
  const checkCoverage = async () => {
    if (!month || covBusy) return
    setCovBusy(true); setCov(null)
    try {
      const r = await fetch('/api/sync/owner-statements?gap=1&month=' + month, { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) { setError(j.error || 'Coverage check failed — try again in a minute.'); setCovBusy(false); return }
      setCov(j)
    } catch (e: any) { setError(String(e?.message || e)) }
    setCovBusy(false)
  }

  // Pull this month's statements + line items straight from Guesty. The hourly sync keeps the
  // mirror current by itself; this is for the moment right after someone generates or re-recognizes
  // statements in Guesty and wants the board to reflect it immediately.
  const syncNow = async () => {
    if (!month || syncing) return
    setSyncing(true); setError('')
    setFlash('Pulling ' + (data ? data.label : 'this month') + ' from Guesty — this takes a minute or two.')
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync', month }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) {
        setFlash('')
        setError(j.error || 'The Guesty pull did not finish. It runs hourly on its own — try again in a minute.')
        setSyncing(false); return
      }
      setFlash('Statements refreshed from Guesty.')
      setTimeout(() => setFlash(''), 3000)
      await load(month)
    } catch (e: any) {
      setFlash('')
      setError(String(e?.message || e))
    }
    setSyncing(false)
  }

  const saveRules = async () => {
    if (!rulesDraft) return
    setRulesBusy(true)
    try {
      const r = await fetch('/api/owner-audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rules', rules: rulesDraft }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) { setError(j.error || 'Rules save failed'); setRulesBusy(false); return }
      setRulesOpen(false); setRulesBusy(false)
      setFlash('Rules saved — re-checking the month against them.')
      setTimeout(() => setFlash(''), 3000)
      load(month)                                   // flags are computed server-side; rebuild
    } catch (e: any) { setError(String(e?.message || e)); setRulesBusy(false) }
  }

  const ownerName = useMemo(() => {
    const m: Record<string, string> = {}
    for (const o of (data?.owners || [])) m[o.ownerId] = o.ownerName
    return m
  }, [data])

  // Live per-owner rollups (note/comment counts move as the reviewer works).
  const stats = useMemo(() => {
    const m: Record<string, { notes: number; comments: number }> = {}
    for (const it of (data?.items || [])) {
      const s = m[it.ownerId] || (m[it.ownerId] = { notes: 0, comments: 0 })
      if (it.note) s.notes++
      s.comments += it.comments.length
    }
    return m
  }, [data])

  // ONE TEST, USED TWICE (Jon, 2026-11-04: "the filters don't work perfectly, don't show everything
  // properly"). `passes(it, skip)` is the whole filter with one axis left out, so every chip can show
  // the count it would actually return next to the OTHER filters that are on — a count that then
  // matches what appears. Before, chip counts were whole-month totals and the flag chips counted open
  // rows only, so "Approved + Resolution" showed a chip for a number you could never reach.
  const weekAgo = useMemo(() => new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10), [])
  const needle = q.trim().toLowerCase()
  const tagPass = (it: Item, t: TagKey) => t === 'owner' || t === 'owner_guest' || t === 'ff' ? it.stayTag === t : t === 'cancel_fee' ? isCancelFee(it) : it.statusTag === t
  const scopePass = useCallback((it: Item, S: Scope): boolean =>
    S === 'review' ? (it.status === 'review' || it.status === 'action')
      : S === 'done' ? (it.status === 'done' || it.status === 'clear') : true, [])
  const lensPass = useCallback((it: Item, L: Lens): boolean => {
    if (!L) return true
    if (L === 'action') return it.status === 'action'
    if (L === 'fresh') return !!it.lastPosted && it.lastPosted >= weekAgo
    if (L.startsWith('flag:')) { const t = L.slice(5); return it.flags.some(f => f.type === t) }
    if (L.startsWith('tag:')) return tagPass(it, L.slice(4) as TagKey)
    return true
  }, [weekAgo])
  const passes = useCallback((it: Item, skip: '' | 'scope' | 'lens' | 'owner' | 'source' | 'q' = '') => {
    if (skip !== 'scope' && skip !== 'lens' && !scopePass(it, scope)) return false
    if (skip !== 'lens' && !lensPass(it, lens)) return false
    if (skip !== 'owner' && fOwner && it.ownerId !== fOwner) return false
    if (skip !== 'source' && fSource && sourceLabel(it.source) !== fSource) return false
    if (skip !== 'q' && needle) {
      // Everything a reviewer might type: guest, code, unit, owner, channel, flag names, dates,
      // the note and the comments, and the money (so "350" finds a $350 row).
      const hay = [it.guest, it.resCode, it.unit, ownerName[it.ownerId] || '', sourceLabel(it.source), it.source,
        it.flags.map(f => FLAG_LABEL[f.type] + ' ' + f.detail).join(' '), it.checkIn, it.checkOut, it.note,
        it.comments.map(c => c.body).join(' '), String(it.rental), String(it.net), String(it.rate ?? ''), it.statusTag || '', it.stayTag || ''].join(' ').toLowerCase()
      if (hay.indexOf(needle) < 0) return false
    }
    return true
  }, [scope, scopePass, lens, lensPass, fOwner, fSource, needle, ownerName])
  const filtered = useMemo(() => (data ? data.items.filter(it => passes(it)) : [] as Item[]), [data, passes])
  // What each chip would return, given the channel / owner / search — the number printed on it.
  const facet = useMemo(() => {
    const items = data?.items || []
    const lensN: Record<string, number> = {}, scopeN: Record<string, number> = {}, src: Record<string, number> = {}, owner: Record<string, number> = {}
    const lenses: Lens[] = ['action', 'fresh', ...(Object.keys(FLAG_LABEL) as FlagType[]).map(f => ('flag:' + f) as Lens), ...TAG_CHIPS.map(([k]) => ('tag:' + k) as Lens)]
    for (const it of items) {
      // Tag counts live inside the current scope: in Needs review, an approved row counts nowhere.
      if (passes(it, 'lens') && scopePass(it, scope)) for (const L of lenses) if (lensPass(it, L)) lensN[L] = (lensN[L] || 0) + 1
      if (passes(it, 'scope')) for (const S of ['review', 'done', 'all'] as Scope[]) if (scopePass(it, S)) scopeN[S] = (scopeN[S] || 0) + 1
      if (passes(it, 'source')) { const l = sourceLabel(it.source); if (l) src[l] = (src[l] || 0) + 1 }
      if (passes(it, 'owner')) owner[it.ownerId] = (owner[it.ownerId] || 0) + 1
    }
    return { lens: lensN, scope: scopeN, src, owner }
  }, [data, passes, lensPass, scopePass, scope])

  // Tag + channel counts for the filter chips.
  const tagCounts = useMemo(() => {
    const t: Record<string, number> = {}
    const src: Record<string, number> = {}
    for (const it of (data?.items || [])) {
      if (it.statusTag) t[it.statusTag] = (t[it.statusTag] || 0) + 1
      if (it.stayTag) t[it.stayTag] = (t[it.stayTag] || 0) + 1
      if (isCancelFee(it)) t.cancel_fee = (t.cancel_fee || 0) + 1
      const s = sourceLabel(it.source)
      if (s) src[s] = (src[s] || 0) + 1
    }
    return { t, src }
  }, [data])

  const byOwner = useMemo(() => {
    const m: Record<string, Item[]> = {}
    for (const it of filtered) (m[it.ownerId] = m[it.ownerId] || []).push(it)
    return m
  }, [filtered])

  // CLEAN-UP (Jon, 2026-11-20): signal. Needs review lists the owners by what could make a statement
  // wrong — rows with a high flag first, then the dollars sitting on their open rows — instead of
  // A to Z. The order is worked out once per month and filter and then HELD, so approving a row
  // never moves the statement being worked out from under the reviewer. Approved and Everything
  // stay A to Z, as does the Statements tab.
  const rankHeld = useRef<{ key: string; order: Record<string, number> }>({ key: '', order: {} })
  const rankKey = (data ? data.month : '') + '|' + filterKey + '|' + (itemsPending ? 'pending' : 'rows')
  if (data && scope === 'review' && rankHeld.current.key !== rankKey) {
    const ranked = Object.keys(byOwner).map(id => ({
      id,
      high: byOwner[id].filter(it => it.flags.some(f => f.severity === 'high')).length,
      money: byOwner[id].reduce((a, it) => a + Math.abs(Number(it.net) || 0), 0),
    })).sort((a, b) => b.high - a.high || b.money - a.money || (ownerName[a.id] || '').localeCompare(ownerName[b.id] || ''))
    const order: Record<string, number> = {}
    ranked.forEach((r, i) => { order[r.id] = i })
    rankHeld.current = { key: rankKey, order }
  }
  const worklistOwners = (list: Owner[]): Owner[] => {
    if (scope !== 'review') return list
    const order = rankHeld.current.order
    const at = (o: Owner) => (order[o.ownerId] !== undefined ? order[o.ownerId] : 1e9)
    return list.slice().sort((a, b) => at(a) - at(b) || a.ownerName.localeCompare(b.ownerName))
  }


  // THE CSV PRINTS EVERY ROW'S GUESTY NOTE, which the list no longer carries — so the export asks
  // for the whole audit first (?full=1) and takes the notes from it. If that read fails there is
  // no export: a CSV with the notes column quietly blank would be worse than an error.
  const [exporting, setExporting] = useState(false)
  const exportCsv = async () => {
    if (!data || exporting) return
    setExporting(true); setError('')
    const noteOf: Record<string, string> = {}
    try {
      const r = await fetch('/api/owner-audit?month=' + encodeURIComponent(data.month) + '&full=1', { cache: 'no-store' })
      const j = await r.json().catch(() => ({} as any))
      if (!r.ok || !j.ok || !j.data || !Array.isArray(j.data.items)) throw new Error(j.error || 'the full audit could not be read')
      for (const x of j.data.items as Item[]) noteOf[x.ownerId + '|' + x.key] = x.resNote || ''
    } catch (e: any) {
      setError('The CSV was not made — ' + String(e?.message || e) + '. Try again.')
      setExporting(false)
      return
    }
    setExporting(false)
    const esc = (v: any) => '"' + String(v ?? '').split('"').join('""') + '"'
    const head = ['Owner', 'Unit', 'Guest', 'Code', 'Source', 'Stay type', 'Check-in', 'Check-out', 'Nights (month)', 'Rental', 'Rate (month)', 'Avg rate (stay)', 'Expected/n', '% of expected', 'Commission', 'Net', 'Flags', 'Status', 'Note', 'Comments', 'Guesty note', 'Last touched by', 'Statement signed off']
    const src = view === 'stmt' && stmtOwner ? data.items.filter(i => i.ownerId === stmtOwner) : filtered
    const lines = src.map(it => {
      const o = data.owners.find(x => x.ownerId === it.ownerId)
      return [
        ownerName[it.ownerId] || it.ownerId, it.unit, it.guest, it.resCode || it.key,
        sourceLabel(it.source), (it.statusTag ? it.statusTag.charAt(0).toUpperCase() + it.statusTag.slice(1) : it.stayTag ? STAY_LABEL[it.stayTag] : '') + (isCancelFee(it) ? (it.statusTag ? ' · ' : '') + 'Cancellation fee' : ''),
        it.checkIn, it.checkOut, it.monthNights,
        it.rental.toFixed(2), it.rate == null ? '' : it.rate.toFixed(2), it.avgRate == null ? '' : it.avgRate.toFixed(2),
        it.benchRate == null ? '' : it.benchRate.toFixed(2), it.benchPct == null ? '' : it.benchPct + '%',
        it.commission.toFixed(2), it.net.toFixed(2),
        it.flags.map(f => FLAG_LABEL[f.type]).join('; '), STATUS_LABEL[it.status], it.note,
        it.comments.map(c => c.author + ': ' + c.body).join(' | '), (it.resNote || noteOf[it.ownerId + '|' + it.key] || '').split('\n').join(' / '),
        it.updatedBy || '', o?.signOff ? 'by ' + o.signOff.by + ' ' + o.signOff.at.slice(0, 10) : '',
      ].map(esc).join(',')
    })
    const blob = new Blob([head.map(esc).join(',') + '\n' + lines.join('\n')], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'owner-audit-' + data.month + (view === 'stmt' && stmtOwner ? '-' + (ownerName[stmtOwner] || stmtOwner).replace(/[^a-z0-9]+/gi, '-').toLowerCase() : '') + '.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  // The Prep tab's own download — the Download button used to export the worklist from here.
  const exportPrepCsv = () => {
    if (!data) return
    const esc = (v: any) => '"' + String(v ?? '').split('"').join('""') + '"'
    const head = ['Owner', 'Guest', 'Code', 'Unit', 'Check-in', 'Check-out', 'Nights (month)', 'Channel', 'On statement', 'Folio cleaning', 'Folio revenue fee', 'Folio lump', 'Statement cleaning', 'Statement revenue fee', 'State', 'Marked by', 'Note']
    const state = (p: PrepItem) => p.saved ? 'Marked broken out' : p.splitDone ? 'Split already' : p.noFees ? 'Fees not set up' : 'To break out'
    const lines = data.prep.map(p => [p.ownerName, p.guest, p.resCode, p.unit, p.checkIn, p.checkOut, p.monthNights, sourceLabel(p.source), p.onStatement ? 'yes' : 'no',
      p.folioClean ?? '', p.folioRm ?? '', p.folioLump ?? '', p.cleaningAmt ?? '', p.rmAmt ?? '', state(p), p.saved ? p.saved.by + ' ' + String(p.saved.at).slice(0, 10) : '', p.note || ''].map(esc).join(','))
    const blob = new Blob([head.map(esc).join(',') + '\n' + lines.join('\n')], { type: 'text/csv' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'expedia-prep-' + data.month + '.csv'; a.click(); URL.revokeObjectURL(a.href)
  }

  // AN OPENED ROW FETCHES ITS OWN DETAIL (2026-11-09). The list no longer carries every row's line
  // items and guest folio (3.5 MB on a phone); opening a row asks for that one row's. Nothing on
  // the row's own line depends on it — the totals, flags and rates came with the list.
  const detailBusy = useRef<Record<string, boolean>>({})
  const [detailErr, setDetailErr] = useState<Record<string, string>>({})
  const loadDetail = async (it: Item) => {
    const k = it.ownerId + '|' + it.key
    if (!it.slim || detailBusy.current[k] || !data) return
    detailBusy.current[k] = true
    setDetailErr(prev => { if (!prev[k]) return prev; const n = { ...prev }; delete n[k]; return n })
    const forMonth = data.month
    try {
      const r = await fetch('/api/owner-audit?month=' + encodeURIComponent(forMonth) + '&owner=' + encodeURIComponent(it.ownerId) + '&item=' + encodeURIComponent(it.key), { cache: 'no-store' })
      const j = await r.json().catch(() => ({} as any))
      if (!r.ok || !j.ok) throw new Error(j.error || 'Could not load the line items')
      const lines: Line[] = Array.isArray(j.lines) ? j.lines : []
      const folio: FolioItem[] = Array.isArray(j.folio) ? j.folio : []
      const resNote: string = typeof j.resNote === 'string' ? j.resNote : ''
      const allocation: Allocation | null = j.allocation || null
      // Only into the month it was asked for — a month switch mid-flight must not be written over.
      // A note stamped onto the row meanwhile (x.resNote) is newer than the detail and is kept.
      setData(d => (d && d.month === forMonth)
        ? { ...d, items: d.items.map(x => (x.ownerId === it.ownerId && x.key === it.key) ? { ...x, lines, folio, allocation, resNote: x.resNote || resNote, slim: false } : x) }
        : d)
    } catch (e: any) {
      setDetailErr(prev => ({ ...prev, [k]: String(e?.message || e).slice(0, 160) }))
    } finally {
      detailBusy.current[k] = false
    }
  }
  const toggleRow = (it: Item, open: boolean) => {
    const k = it.ownerId + '|' + it.key
    setOpenItems(prev => ({ ...prev, [k]: !open }))
    if (!open) loadDetail(it)
  }

  // ── one audited row (shared by the worklist and the statement view) ────────
  const renderItem = (it: Item) => {
    const k = it.ownerId + '|' + it.key
    const open = !!openItems[k]
    const worst = worstOf(it)
    const saving = savingKey === k
    const done = it.status === 'done'
    const noteShown = drafts[k] !== undefined ? drafts[k] : it.note
    return (
      <div key={k} className={'border-l-2 ' + (done ? 'border-l-emerald-300 opacity-90' : it.status === 'action' ? 'border-l-rose-300' : worst === 'high' ? 'border-l-rose-400' : worst === 'review' ? 'border-l-amber-300' : 'border-l-transparent')}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          <Tip label={open ? 'Close the row' : 'Open: payout, line items, notes'}>
            <button onClick={() => toggleRow(it, open)} aria-label={open ? 'Close the row' : 'Open the row'} className="shrink-0 text-muted hover:text-ink">
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          </Tip>
          {/* ONE LINE: who · code, then where and when, then every tag. */}
          <div onClick={() => toggleRow(it, open)} className="min-w-[180px] flex-1 cursor-pointer">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[13.5px] font-semibold text-ink truncate max-w-[18rem]">
                {done && it.touched && <Check size={12} className="inline -mt-0.5 mr-1 text-emerald-600" />}
                {it.kind === 'reservation' ? (it.guest || '(guest unknown)') : it.guest}
                {it.resCode && <span className="text-muted font-normal"> · {it.resCode}</span>}
              </span>
              <span className="text-[12px] text-muted truncate max-w-[18rem]">
                {it.unit || (it.kind === 'line' ? 'Owner-level line items' : '')}
                {it.checkIn ? ' · ' + dateShort(it.checkIn) + '–' + dateShort(it.checkOut) + ' · ' + it.monthNights + 'n' + (it.splitMonth ? '/' + it.totalNights : '') : ''}
                {!it.checkIn && it.kind === 'reservation' && it.monthNights > 0 ? ' · ~' + it.monthNights + 'n' : ''}
              </span>
              {it.kind === 'reservation' && <SourceChip source={it.source} />}
              {it.stayTag && <Tag tone="violet">{STAY_LABEL[it.stayTag]}</Tag>}
              {it.splitMonth && <Tag title={it.monthNights + ' of the stay’s ' + it.totalNights + ' nights fall in this month'}>split</Tag>}
              {it.lastPosted && it.lastPosted >= freshCut && <Tag tone="sky" title={'Line items posted ' + dateShort(it.lastPosted) + ' — new activity since last week'}>posted {dateShort(it.lastPosted)}</Tag>}
              {it.statusTag === 'canceled' && <Tag>Canceled</Tag>}
              {isCancelFee(it) && <Tag tone="amber" title="Money on the statement for a canceled booking — a cancellation fee">Cancellation fee</Tag>}
              {it.statusTag === 'inquiry' && <Tag tone="violet" title="Never a confirmed booking — worth checking why it carries statement line items">Inquiry</Tag>}
              {it.statusTag === 'declined' && <Tag>Declined</Tag>}
              {it.statusTag === 'expired' && <Tag>Expired</Tag>}
              {it.leadDays != null && it.leadDays <= (data?.rules.lastMinDays ?? 3) && <Tag tone="sky" title={'Booked ' + it.leadDays + ' days before check-in — last-minute stays get rate slack'}>last-minute</Tag>}
              {it.flags.filter(f => f.severity !== 'info').map((f, i) => (
                <span key={i} title={f.detail} className={'shrink-0 whitespace-nowrap text-[10.5px] font-semibold leading-none px-1.5 py-[3px] rounded-md ring-1 ring-inset ' + FLAG_CLS[f.severity]}>
                  {FLAG_LABEL[f.type]}{(f.type === 'orphan_reimb' || f.type === 'owner_stay_cleaning' || f.type === 'resolution' || f.type === 'double_commission' || f.type === 'ota_overpaid') && f.amount !== undefined ? ' ' + fmt(f.amount) : ''}
                </span>
              ))}
              {it.flags.filter(f => f.severity === 'info').map((f, i) => (
                <span key={'i' + i} title={f.detail} className={'shrink-0 whitespace-nowrap text-[10.5px] leading-none px-1.5 py-[3px] rounded-md ring-1 ring-inset ' + FLAG_CLS.info}>{FLAG_LABEL[f.type]}</span>
              ))}
              {!it.flags.length && <Tag tone="emerald" title="Nothing flagged on this row">Clean</Tag>}
              {done && it.touched && it.updatedBy && <Tag tone="emerald" title={'Completed by ' + it.updatedBy + (it.updatedAt ? ' · ' + when(it.updatedAt) : '')}>{shortWho(it.updatedBy)}</Tag>}
              {it.comments.length > 0 && (
                <span title={it.comments.slice(-3).map(c => shortWho(c.author) + ': ' + c.body).join('\n')} className="shrink-0 inline-flex items-center gap-0.5 text-[10.5px] font-semibold leading-none px-1.5 py-[3px] rounded-md bg-brand-50 text-brand-700">
                  <MessageSquare size={10} /> {it.comments.length}
                </span>
              )}
            </div>
          </div>
          <div className="text-right w-24" title={it.benchRate != null ? 'Vs ' + it.benchLabel + ': ' + fmt(it.benchRate) + '/n (this + last month)' + (it.benchPrev != null ? ' · last month ' + fmt(it.benchPrev) + '/n' : '') : undefined}>
            <div className="text-[13px] font-semibold text-ink tabular-nums">{fmt(it.rental)}</div>
            <div className="text-[11px] text-muted tabular-nums">
              {it.avgRate != null ? fmt(it.avgRate) + '/n' : it.rate != null ? fmt(it.rate) + '/n' : ''}
              {it.benchPct != null && (
                <span className={it.benchPct < (data?.rules.lowRatePct ?? 55) ? ' text-rose-600 font-semibold' : it.benchPct > 130 ? ' text-emerald-600' : ''}> · {it.benchPct}%</span>
              )}
            </div>
          </div>
          {/* Approving moves the row into "Approved & closed" — the list you are working shrinks. */}
          <div className="flex items-center gap-1">
            {unsaved[k] && (
              <button onClick={() => retrySave(it)} disabled={savingKey === k}
                title={'Your ' + unsaved[k].label + ' never reached the server — press to try again'}
                className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg ring-1 ring-inset bg-rose-50 text-rose-700 ring-rose-200 hover:bg-rose-100">
                <AlertTriangle size={10} /> Not saved · Retry
              </button>
            )}
            {it.status === 'done' ? (
              <>
                <span className={'inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg ring-1 ring-inset ' + STATUS_CLS.done}>
                  <Check size={10} /> Approved
                </span>
                {/* NEW MONEY AFTER THE APPROVAL (2026-11-02): an approval used to hide anything that
                    posted later. The row stays approved, but says a line landed after it was signed. */}
                {it.updatedAt && it.lastPosted && it.lastPosted > String(it.updatedAt).slice(0, 10) && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg ring-1 ring-inset bg-amber-50 text-amber-800 ring-amber-200" title={'A statement line was posted on ' + dateShort(it.lastPosted) + ', after this row was approved on ' + String(it.updatedAt).slice(0, 10) + '. Look again.'}>
                    <AlertTriangle size={10} /> Posted after approval
                  </span>
                )}
                <button onClick={() => setStatus(it, 'clear')} disabled={saving}
                  title="Reopen — back to automatic: on the review list if it is flagged, under No issues if it is not"
                  className="text-[10px] font-semibold px-2 py-1 rounded-lg ring-1 ring-inset bg-white text-muted ring-line hover:text-ink">Reopen</button>
              </>
            ) : (
              <>
                <button onClick={() => setStatus(it, 'done')} disabled={saving}
                  title="Approve and close this row out"
                  className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg ring-1 ring-inset bg-white text-emerald-700 ring-emerald-200 hover:bg-emerald-50">
                  <Check size={10} /> Approve
                </button>
                <button onClick={() => setStatus(it, 'action')} disabled={saving}
                  title={it.status === 'action' ? 'Un-mark — press again to take the Action flag off' : 'Needs fixing in Guesty — keep it open'}
                  className={'text-[10px] font-semibold px-2 py-1 rounded-lg ring-1 ring-inset transition ' + (it.status === 'action' ? STATUS_CLS.action : 'bg-white text-muted ring-line hover:text-ink')}>
                  Action
                </button>
              </>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-muted">
            {(it.resNote || it.hasResNote) && <Tip label="Has a Guesty reservation note — open the row"><span aria-label="Guesty reservation note"><FileText size={13} className="text-muted" /></span></Tip>}
            {it.reservationId && (
              <Tip label="Open in Guesty"><a href={gyUrl(it.reservationId)} target="_blank" rel="noopener noreferrer" aria-label="Open in Guesty"
                className="p-1 rounded-md hover:bg-app text-muted hover:text-brand-700 inline-flex"><ExternalLink size={13} /></a></Tip>
            )}
          </div>
        </div>

        {/* The audit note stays ON the row (one line, the full text on hover) — a finding never
            hides behind a click. Comments are the count tag above; the thread is in the expand. */}
        {!open && it.note && (
          <div className="px-4 pb-2 sm:pl-11 -mt-1">
            <div title={it.note} className="flex items-center gap-1.5 max-w-2xl text-[11.5px] text-amber-900 bg-amber-50 ring-1 ring-inset ring-amber-200 rounded-lg px-2 py-0.5">
              <StickyNote size={11} className="shrink-0 text-amber-600" />
              <span className="truncate">{it.note}</span>
            </div>
          </div>
        )}

        {open && (
          <div className="px-4 pb-3 sm:pl-11">
            {worst && (
              <div className="space-y-1 mb-2">
                {it.flags.map((f, i) => (
                  <div key={i} className="text-xs text-ink flex items-start gap-1.5">
                    <span className={'mt-0.5 shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset ' + FLAG_CLS[f.severity]}>{FLAG_LABEL[f.type]}</span>
                    <span className="text-muted">{f.detail}{f.amount !== undefined ? ' (' + fmt(f.amount) + ')' : ''}</span>
                  </div>
                ))}
              </div>
            )}
            {it.benchRate != null && (
              <div className="text-xs text-muted mb-2">
                Expected for this stay ({it.mixWeekday} midweek · {it.mixWeekend} weekend): <span className="font-semibold text-ink">{fmt(it.benchRate)}/n</span>
                <span className="text-[10px]"> ({it.benchLabel}, this + last month)</span>
                {it.benchPrev != null && <span> · last month blended {fmt(it.benchPrev)}/n</span>}
                {it.avgRate != null && it.benchPct != null && <span> — whole-stay avg <span className={'font-semibold ' + (it.benchPct < (data?.rules.lowRatePct ?? 55) ? 'text-rose-600' : 'text-ink')}>{fmt(it.avgRate)}/n ({it.benchPct}%)</span></span>}
                {it.leadDays != null && <span> · booked {it.leadDays}d before check-in</span>}
              </div>
            )}
            {/* WHAT THE OWNER GETS PAID ON THIS BOOKING — the question every row is really about,
                answered before the line items rather than left to be added up by eye. */}
            <div className="rounded-xl border border-line bg-app/40 px-3 py-2 mb-2 max-w-2xl">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-muted mb-1">What the owner is paid on this booking</div>
              <div className="flex flex-wrap items-end gap-x-5 gap-y-1 text-xs">
                <span>Room revenue <span className="font-semibold text-ink tabular-nums">{fmt(it.rental)}</span></span>
                <span className="text-muted">−</span>
                <span>Our commission <span className="font-semibold text-rose-700 tabular-nums">{fmt(it.commission)}</span>
                  {it.rental > 0.5 && it.commission > 0.005 && <span className="text-[10px] text-muted"> ({Math.round((it.commission / it.rental) * 100)}%)</span>}
                </span>
                <span className="text-muted">+</span>
                <span>Cleaning, fees &amp; reimbursements <span className={'font-semibold tabular-nums ' + (it.other < 0 ? 'text-rose-700' : 'text-ink')}>{fmt(it.other)}</span></span>
                <span className="ml-auto pl-3 border-l border-line">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-muted block leading-tight">Owner payout</span>
                  <span className={'text-base font-bold tabular-nums ' + (it.net < 0 ? 'text-rose-700' : 'text-emerald-700')}>{fmt(it.net)}</span>
                </span>
              </div>
              {it.monthNights > 0 && it.net > 0 && (
                <div className="text-[10px] text-muted mt-1">
                  {fmt(it.net / it.monthNights)} per night across the {it.monthNights} night{it.monthNights === 1 ? '' : 's'} on this statement
                  {it.splitMonth ? ' (the rest of the stay pays out on another statement)' : ''}
                </div>
              )}
              {/* WHY THIS NUMBER IS NOT THE NUMBER ON THE BOOKING. Shown whenever the month
                  contains reversals, or the booking's own value differs — the exact confusion
                  the team hit on cancellations. */}
              {(it.reversed < -0.005 || (it.resValue != null && Math.abs(it.resValue - it.net) > 1)) && (
                <div className="mt-2 pt-2 border-t border-line text-[11px] text-muted space-y-0.5">
                  <div className="font-semibold text-ink text-[10px] uppercase tracking-wide">How this total was built</div>
                  <div>
                    Posted this month <span className="font-semibold text-ink tabular-nums">{fmt(it.posted)}</span>
                    {it.reversed < -0.005 && <> · taken back <span className="font-semibold text-rose-700 tabular-nums">{fmt(it.reversed)}</span></>}
                    {' '}· leaves <span className="font-semibold text-ink tabular-nums">{fmt(it.net)}</span>
                  </div>
                  {it.resValue != null && (
                    <div>
                      The booking in Guesty is worth <span className="font-semibold text-ink tabular-nums">{fmt(it.resValue)}</span> in total
                      {it.splitMonth ? ' across the whole stay, which spans two statements' : ''}
                      {it.canceled ? ' — it was canceled, so the statement carries only what was kept or reversed, not the full stay' : ''}
                      {!it.canceled && !it.splitMonth && ' — the statement figure is the owner’s share after commission and fees, so the two are not the same number'}
                      .
                    </div>
                  )}
                </div>
              )}
            </div>
            {it.slim && (
              detailErr[k]
                ? <div className="mb-2 max-w-2xl rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    Line items did not load ({detailErr[k]}). <button onClick={() => loadDetail(it)} className="font-semibold underline">Try again</button>
                  </div>
                : <div className="mb-2 max-w-2xl rounded-xl border border-line px-3 py-2 text-xs text-muted">
                    Loading {it.lineCount} line item{it.lineCount === 1 ? '' : 's'} and the guest folio…
                    <div className="mt-2 h-10 rounded-lg bg-app animate-pulse" />
                  </div>
            )}
            {it.lines.length > 0 && (
              /* Four columns of statement detail (date, label, code, amount). On a phone the code
                 and the amount were being crushed to a couple of characters each, so the table
                 keeps its widths and scrolls inside the card instead. */
              <div className="rounded-xl border border-line overflow-hidden mb-2 max-w-2xl">
                <div className="lh-hscroll">
                <table className="w-full min-w-[400px] sm:min-w-0 text-xs">
                  <tbody>
                    {it.lines.map((l, i) => (
                      <tr key={i} className={i % 2 ? 'bg-app/50' : 'bg-white'}>
                        <td className="px-2.5 py-1 text-muted whitespace-nowrap">{dateShort(l.date)}</td>
                        <td className="px-2.5 py-1 text-ink">{lineWord(l)}</td>
                        <td className="px-2.5 py-1 text-muted" title={CODE_WORD[l.code] || ''}>{l.code}</td>
                        <td className={'px-2.5 py-1 text-right font-medium whitespace-nowrap ' + (l.amount < 0 ? 'text-rose-700' : 'text-ink')}>{fmt(l.amount)}</td>
                      </tr>
                    ))}
                    {/* Long stays post a line per night, so the table is capped. Say so out loud —
                        a truncated table whose numbers do not add up reads as a broken statement. */}
                    {it.lineCount > it.lines.length && (
                      <tr className="bg-white">
                        <td className="px-2.5 py-1 text-muted italic" colSpan={4}>
                          showing the first {it.lines.length} of {it.lineCount} line items — the payout above covers all {it.lineCount}
                        </td>
                      </tr>
                    )}
                    <tr className="border-t border-line bg-white">
                      <td className="px-2.5 py-1 font-semibold text-ink" colSpan={3}>Owner payout on this booking</td>
                      <td className={'px-2.5 py-1 text-right font-semibold whitespace-nowrap ' + (it.net < 0 ? 'text-rose-700' : 'text-ink')}>{fmt(it.net)}</td>
                    </tr>
                  </tbody>
                </table>
                </div>
              </div>
            )}
            {/* THE WHOLE GUEST FOLIO (Jon, 2026-11-04: "we should see the whole folio as is in the
                statement review") — every invoice item as Guesty shows it, and how the Airbnb
                resolution on it was handled. */}
            {it.allocation && (() => {
              const a = it.allocation!
              const cls = (a.state === 'allocated' && a.splitOk !== false) || a.state === 'unposted' ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : a.state === 'refund' ? 'bg-rose-50 text-rose-800 ring-rose-200' : 'bg-amber-50 text-amber-800 ring-amber-200'
              const svc = a.service.map(x => x.title + ' ' + fmt(x.amount)).join(', ')
              return (
                <div className={'max-w-2xl mb-2 rounded-xl ring-1 ring-inset px-3 py-2 text-[12px] ' + cls}>
                  <div className="font-semibold">
                    {a.state === 'allocated' ? (a.splitOk === false ? 'Airbnb resolution allocated — split is off' : 'Airbnb resolution allocated') : a.state === 'unposted' ? 'Airbnb resolution handled on the folio' : a.state === 'refund' ? 'Airbnb resolution — refund to the guest' : 'Airbnb resolution not allocated'}
                    {a.what ? <span className="font-normal opacity-80"> · {a.what}</span> : null}
                  </div>
                  <div className="mt-0.5">
                    {a.state === 'unallocated' && <>Resolution Center item still carries <b className="tabular-nums">{fmt(a.arc)}</b>. Adjust it to $0 and add the money as the service it paid for, so it splits to the owner by the management fee.</>}
                    {a.state === 'refund' && <>Resolution Center item carries <b className="tabular-nums">{fmt(a.arc)}</b> going back to the guest — confirm it was authorized and the owner side was adjusted.</>}
                    {a.state === 'unposted' && <>{a.original ? <>Was <b className="tabular-nums">{fmt(a.original)}</b>, adjusted</> : 'Adjusted'} to $0{a.by ? ' by ' + a.by : ''} — the folio carries the right charge{svc ? ' (' + svc + ')' : ' (refund, parking, extension, extra cleaning…)'}. Nothing to do.</>}
                    {a.state === 'allocated' && <>Adjusted to $0{a.by ? ' by ' + a.by : ''} and re-added as {svc} → owner <b className="tabular-nums">{fmt(a.ownerShare || 0)}</b>, Stay <b className="tabular-nums">{fmt(a.pmcShare || 0)}</b>{a.splitOk === false && a.expectedOwner != null ? <> — the split says the owner should get <b className="tabular-nums">{fmt(a.expectedOwner)}</b></> : a.splitOk ? ' — split checks out' : ''}.</>}
                  </div>
                </div>
              )
            })()}
            {it.folio && it.folio.length > 0 && (
              <div className="rounded-xl border border-line overflow-hidden mb-2 max-w-2xl">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted bg-app/60 border-b border-line">Guest folio in Guesty · {it.folio.length} item{it.folio.length === 1 ? '' : 's'}</div>
                <div className="lh-hscroll">
                <table className="w-full min-w-[400px] sm:min-w-0 text-xs">
                  <tbody>
                    {it.folio.map((f, i) => {
                      const isRes = /resolution|aircover/i.test(f.title + ' ' + f.type)
                      return (
                        <tr key={i} className={(i % 2 ? 'bg-app/50' : 'bg-white') + (isRes ? ' font-medium' : '')}>
                          <td className="px-2.5 py-1 text-ink">{f.title}{f.note ? <span className="text-muted font-normal"> · {f.note}</span> : null}{f.by ? <span className="text-muted font-normal italic"> · adjusted by {f.by}</span> : null}</td>
                          <td className="px-2.5 py-1 text-muted whitespace-nowrap">{f.type}</td>
                          <td className={'px-2.5 py-1 text-right font-medium whitespace-nowrap ' + (f.amount < 0 ? 'text-rose-700' : f.amount === 0 ? 'text-muted' : 'text-ink')}>{fmt(f.amount)}</td>
                        </tr>
                      )
                    })}
                    <tr className="border-t border-line bg-white">
                      <td className="px-2.5 py-1 font-semibold text-ink" colSpan={2}>Guest total</td>
                      <td className="px-2.5 py-1 text-right font-semibold whitespace-nowrap text-ink">{fmt(it.folio.reduce((a, f) => a + f.amount, 0))}</td>
                    </tr>
                  </tbody>
                </table>
                </div>
              </div>
            )}
            {/* Pull THIS booking again from Guesty. Folio edits (fee breakouts, corrections) are
                made on the reservation; without this you would be reading yesterday's copy of a
                booking you just fixed. Statement line items come from the monthly sync above. */}
            {it.reservationId && internal && !share && (
              <div className="mb-2 flex items-center gap-2 flex-wrap">
                <button onClick={() => refreshRow(it)} disabled={rowSync === k}
                  title="Pull this booking's folio and the statement lines for its dates from Guesty again — use this right after fixing the booking in Guesty"
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-lg ring-1 ring-inset bg-white text-brand-700 ring-line hover:bg-app disabled:opacity-50">
                  <RefreshCw size={11} className={rowSync === k ? 'animate-spin' : ''} />
                  {rowSync === k ? 'Refreshing from Guesty…' : 'Refresh from Guesty'}
                </button>
              </div>
            )}
            {it.resNote && (
              <div className="max-w-2xl mb-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-muted flex items-center gap-1"><FileText size={11} /> On the reservation in Guesty</div>
                <div className="mt-0.5 text-xs text-ink bg-app/70 border border-line rounded-lg px-2.5 py-1.5 whitespace-pre-wrap max-h-32 overflow-y-auto">{it.resNote}</div>
              </div>
            )}
            <div className="max-w-2xl">
              <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Audit note</label>
              <div className="flex gap-2 mt-0.5">
                <input
                  value={noteShown}
                  onChange={e => setDrafts(prev => ({ ...prev, [k]: e.target.value }))}
                  onBlur={() => saveNote(it)}
                  onKeyDown={e => { if (e.key === 'Enter') saveNote(it) }}
                  placeholder="What was found / what was done…"
                  className="flex-1 text-xs border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200"
                />
                {it.reservationId && (
                  <button onClick={() => stampToGuesty(it)} disabled={saving || !(noteShown || '').trim() || stamped[k]}
                    title="Append this note to the reservation's Guesty notes, stamped with month and author"
                    className={'shrink-0 inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-lg ring-1 ring-inset transition ' + (stamped[k] ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-white text-muted ring-line hover:text-brand-700 disabled:opacity-40')}>
                    {stamped[k] ? <><Check size={11} /> Stamped</> : <><Send size={11} /> Send to Guesty</>}
                  </button>
                )}
              </div>
              {it.comments.length > 0 && (
                <div className="mt-2 space-y-1">
                  {it.comments.map((c, i) => (
                    <div key={i} className="text-xs">
                      <span className="font-semibold text-ink">{c.author}</span>
                      <span className="text-muted"> · {new Date(c.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                      <div className="text-ink">{c.body}</div>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2 mt-2">
                {share && (
                  <input value={me} onChange={e => setMe(e.target.value)} placeholder="Your name"
                    className="w-28 text-xs border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                )}
                <input
                  value={cDrafts[k] || ''}
                  onChange={e => setCDrafts(prev => ({ ...prev, [k]: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') addComment(it) }}
                  placeholder="Add a comment…"
                  className="flex-1 text-xs border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200"
                />
                <button onClick={() => addComment(it)} disabled={saving || !(cDrafts[k] || '').trim()}
                  className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-ink text-white disabled:opacity-40">Post</button>
              </div>
              {it.updatedBy && (
                <div className="text-[10px] text-muted mt-1.5">Last touched by {it.updatedBy}{it.updatedAt ? ' · ' + when(it.updatedAt) : ''}</div>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  // ── password gate (share link) ─────────────────────────────────────────────
  if (needsPw) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-6 shadow-soft">
          <div className="flex items-center gap-2 mb-1"><Lock size={16} className="text-muted" /><h1 className="font-semibold text-ink">Owner statement audit</h1></div>
          <p className="text-sm text-muted mb-4">Enter this link&rsquo;s passcode to review this month&rsquo;s statements. Don&rsquo;t have it? Ask Jon for this link&rsquo;s passcode.</p>
          <input
            type="password" value={pw} autoFocus
            onChange={e => setPw(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') unlock() }}
            placeholder="Password"
            className="w-full text-sm border border-line rounded-lg px-3 py-2 mb-2 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
          {pwErr && <div className="text-xs text-red-600 mb-2">{pwErr}</div>}
          <button onClick={unlock} disabled={pwBusy || !pw} className="w-full text-sm font-medium px-3 py-2 rounded-lg bg-ink text-white disabled:opacity-40">{pwBusy ? 'Checking…' : 'Open the audit'}</button>
        </div>
      </div>
    )
  }

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-line bg-white p-6 shadow-soft">
        <div className="text-sm text-muted">Loading the audit…</div>
        <div className="mt-3 h-24 rounded-xl bg-app animate-pulse" />
      </div>
    )
  }

  const staleHours = data ? hoursSince(data.coverage.syncedAt) : null
  const draftCount = data ? data.owners.filter(o => o.hasStatement && o.isDraft).length : 0
  const freshCut = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
  // A month being audited BEFORE its statements exist — the daily/weekly mode.
  const preStatement = !!data && data.totals.statements === 0 && data.items.length > 0
  const t = data?.totals
  const total = t ? t.review + t.action + t.done : 0
  const pct = total ? Math.round((t!.done / total) * 100) : 0
  const curOwner = data && stmtOwner ? data.owners.find(o => o.ownerId === stmtOwner) || null : null
  const stmtIdx = data && curOwner ? data.owners.indexOf(curOwner) : -1

  return (
    <div className="space-y-4">
      {/* ONE LINE: title + the month's numbers. Progress counts ONLY rows that needed a person;
          owed and paid are two different numbers, never blended. */}
      <LeanHead title={'Statement review' + (data ? ' · ' + data.label : '')}>
        {data && t ? <>
          <Pill tone="brand" title={t.clear.toLocaleString() + ' more rows had nothing flagged'}>{total === 0 ? 'Nothing flagged' : t.done + '/' + total + ' reviewed · ' + pct + '%'}</Pill>
          {/* CLEAN-UP (Jon, 2026-11-20): a month with no statements yet has nothing to sign, owe or pay —
              "0/0 signed · $0 owed · none paid" read as three real figures. They appear with the statements. */}
          {t.statements > 0 && <>
            <Pill tone={t.signedOff === t.statements ? 'emerald' : 'slate'} title="Statements signed off">{t.signedOff}/{t.statements} signed</Pill>
            <Pill title="Owed to owners — total of the statements’ closing balances (due to owner)">{fmt0(t.dueToOwner)} owed</Pill>
            <Pill title="Paid out so far — payout movements posted on these statements">{t.paid ? fmt0(t.paid) + ' paid' : 'none paid'}</Pill>
          </>}
          <Pill title={'Owner earnings: rental − commission + fees, from the statement line items. ' + t.statements + ' statements · ' + t.owners + ' owners · ' + t.reservations + ' reservations · rental ' + fmt0(t.rental) + ' · commission ' + fmt0(t.commission)}>{fmt0(t.net)} earned</Pill>
        </> : null}
      </LeanHead>

      {/* views + month + tools, one line */}
      <LeanTabs
        tabs={[
          { key: 'work' as const, label: 'Worklist', n: t ? t.review + t.action : null },
          { key: 'stmt' as const, label: 'Statements', n: t ? t.statements : null },
          { key: 'prep' as const, label: 'Prep', n: data ? data.totals.prepOpen : null },
          { key: 'fin' as const, label: 'Financials', n: null },
          { key: 'mail' as const, label: 'Owner emails', n: null },
        ]}
        value={view} onChange={v => { setView(v); if (v === 'stmt') setStmtOwner('') }}
        right={<>
          <select
            value={month}
            onChange={e => { setStmtOwner(''); load(e.target.value) }}
            aria-label="Month"
            className="text-[12px] border border-line rounded-lg px-2 py-1 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
          >
            {months.map(m => <option key={m.m} value={m.m}>{m.label} ({m.statements})</option>)}
            {months.length === 0 && <option value="">No statements yet</option>}
          </select>
          {internal && data && (
            <IconBtn title="Edit the flag rules" onClick={() => { setRulesDraft({ ...data.rules, enabled: { ...data.rules.enabled } }); setRulesOpen(true) }}><Settings2 size={14} /></IconBtn>
          )}
          <IconBtn title="Reload this page (no pull from Guesty)" onClick={() => load(month)}><RotateCw size={14} className={loading ? 'animate-spin' : ''} /></IconBtn>
          <IconBtn title={view === 'prep' ? 'Download the Expedia prep list (CSV)' : 'Download CSV of this view'} onClick={view === 'prep' ? exportPrepCsv : exportCsv}><Download size={14} /></IconBtn>
          {data && <button onClick={() => setMatrixOpen(v => !v)} title="What every filter checks, the rule, and what to do"
            className="text-[12px] font-semibold px-2 py-1 rounded-lg border border-line bg-white text-ink hover:bg-app">Filter guide</button>}
          {data && <IconBtn title="How to run the week" onClick={() => setRoutineOpen(v => !v)}><HelpCircle size={14} /></IconBtn>}
        </>} />

      {/* DATA STATE, one line of tags — freshness (a sync that quietly stopped is invisible unless the
          page says so), still-syncing, pre-statement month, draft statements — plus the two pulls. */}
      {data && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <Tag tone={staleHours != null && staleHours > 26 ? 'amber' : staleHours == null ? 'slate' : 'emerald'}
            title={data.coverage.syncedAt
              ? 'Statement data for ' + data.label + ' last pulled from Guesty ' + agoLabel(data.coverage.syncedAt) + '.' + (staleHours != null && staleHours > 26 ? ' It refreshes hourly on its own — if this keeps growing, the sync has stopped.' : '')
              : 'This month has never been pulled from Guesty.'}>
            {data.coverage.syncedAt ? 'Synced ' + agoShort(data.coverage.syncedAt) : 'Never synced'}
          </Tag>
          {!data.coverage.ready && <Tag tone="amber" title={'The statement line items for ' + data.label + ' are still syncing from Guesty — rows may be incomplete until the sync finishes.'}>Still syncing</Tag>}
          {(data.coverage.twins || 0) > 0 && <Tag tone={(data.coverage.twins || 0) > 2000 ? 'rose' : 'slate'} title={(data.coverage.twins || 0).toLocaleString() + ' lines in this month repeat another line exactly (same day, booking, name and amount). A few hundred is normal — Guesty posts per-night adjustments as identical lines on one day. Thousands means Guesty re-issued the statement and our mirror still holds the old copies: press Sync Guesty and the full sweep retires them.'}>{(data.coverage.twins || 0).toLocaleString()} duplicate lines</Tag>}
          {/* PRE-STATEMENT MONTH — the daily/weekly mode: audit the month as it accrues. */}
          {preStatement && <Tag tone="violet" title={'No statements generated for ' + data.label + ' yet — you are auditing the month as it builds. Work the flagged rows and Posted this week each week, and by generation day there is nothing left to find.'}>No statements yet</Tag>}
          {/* DRAFT MONTH — balances still moving, so nothing to reconcile against yet. */}
          {draftCount > 0 && <Tag tone="sky" title={(draftCount === data.owners.filter(o => o.hasStatement).length ? 'Guesty still has every ' + data.label + ' statement as a draft. ' : draftCount + ' of ' + data.owners.filter(o => o.hasStatement).length + ' statements are still drafts in Guesty. ') + 'Their due-to-owner totals are provisional and change on every pull — work the flagged rows, and reconcile the totals once Guesty finalises them.'}>{draftCount} draft{draftCount === 1 ? '' : 's'}</Tag>}
          {internal && (
            <span className="ml-auto flex items-center gap-1.5">
              <button onClick={checkCoverage} disabled={covBusy}
                title="Find bookings earning money that isn't reaching the ledger — unmapped listings, unrecognised stays"
                className="inline-flex items-center gap-1 text-[12px] font-medium px-2 py-1 rounded-lg border border-line bg-white text-ink hover:bg-app disabled:opacity-50">
                <ShieldAlert size={12} /> {covBusy ? 'Checking…' : 'Coverage'}
              </button>
              <button onClick={syncNow} disabled={syncing}
                title="Pull this month's statements and line items from Guesty right now"
                className="inline-flex items-center gap-1 text-[12px] font-medium px-2 py-1 rounded-lg border border-line bg-white text-ink hover:bg-app disabled:opacity-50">
                <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} /> {syncing ? 'Pulling…' : 'Sync Guesty'}
              </button>
            </span>
          )}
        </div>
      )}
      {/* PARTIAL AUDIT (2026-11-02). A best-effort read that failed used to be invisible — the page
          just flagged what it could not see. Now it says so, with what is missing. */}
      {data && (data.warnings || []).length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-[12.5px] px-3 py-2 space-y-0.5">
          <div className="font-semibold flex items-center gap-1.5"><AlertTriangle size={13} /> This load is incomplete — reload before approving or signing off.</div>
          {(data.warnings || []).map((w, i) => <div key={i}>· {w}</div>)}
        </div>
      )}
      {/* WEEKLY ROUTINE — the team's checklist, one click away (the ? button). */}
      {data && matrixOpen && (
        <div className="rounded-2xl border border-line bg-white shadow-soft overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-2.5 border-b border-line">
            <span className="text-[13.5px] font-semibold text-ink">Filter guide — what the statement review checks</span>
            <span className="text-[11.5px] text-muted">count = rows with that flag in the current scope</span>
            <span className="ml-auto"><IconBtn title="Close" onClick={() => setMatrixOpen(false)}><X size={13} /></IconBtn></span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] align-top">
              <thead className="bg-app text-muted text-[10.5px] uppercase tracking-wide">
                <tr>{['Filter', 'Looks at', 'Flags it when', 'Severity', 'What to do'].map(h => <th key={h} className="text-left font-semibold px-3 py-2 whitespace-nowrap">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {FLAG_MATRIX.map(m => (
                  <tr key={m.f} className="align-top">
                    <td className="px-3 py-2 whitespace-nowrap">
                      <button onClick={() => { setLens(('flag:' + m.f) as Lens); setMatrixOpen(false) }} className="font-semibold text-ink hover:underline" title="Show these rows">{FLAG_LABEL[m.f]}</button>
                      <span className="ml-1 text-muted tabular-nums">{data.rules?.enabled && (data.rules.enabled as any)[m.f] === false ? 'off' : ''}</span>
                    </td>
                    <td className="px-3 py-2 text-muted min-w-[180px]">{m.source}</td>
                    <td className="px-3 py-2 text-ink min-w-[220px]">{m.rule}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{m.sev}</td>
                    <td className="px-3 py-2 text-muted min-w-[220px]">{m.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {data && routineOpen && (
        <div className="rounded-xl border border-line bg-white px-4 py-3 text-[12.5px] text-ink space-y-1">
          <div className="flex items-center gap-2 mb-1">
            <span className="font-semibold">How to run the week</span>
            <span className="ml-auto"><IconBtn title="Close" onClick={() => setRoutineOpen(false)}><X size={13} /></IconBtn></span>
          </div>
          <div><span className="font-semibold">1 · Sync.</span> Press <span className="font-semibold">Sync Guesty</span> so the board reflects Guesty as of this morning (it also refreshes hourly).</div>
          <div><span className="font-semibold">2 · Work what changed.</span> Turn on <span className="font-semibold">Posted this week</span>. Approve the clean ones, mark Action on anything that needs fixing in Guesty.</div>
          <div><span className="font-semibold">3 · Check coverage.</span> Run <span className="font-semibold">Coverage</span> — bookings earning money that isn&rsquo;t reaching the ledger.</div>
          <div><span className="font-semibold">4 · Prep + owner stays.</span> The Prep tab for Expedia fee breakouts; the <span className="font-semibold">Owner / F&amp;F stay</span> flags for cleaning fees never charged.</div>
          <div><span className="font-semibold">5 · Statement week.</span> Confirm each statement ties to the rows you approved, then sign off owner by owner.</div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-[12.5px] px-3 py-1.5 flex items-center gap-2">
          <AlertTriangle size={14} /> {error}
          <button onClick={() => setError('')} className="ml-auto text-xs font-semibold hover:underline">Dismiss</button>
        </div>
      )}
      {flash && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-[12.5px] px-3 py-1.5 flex items-center gap-2">
          <Check size={14} /> {flash}
        </div>
      )}
      {/* COVERAGE RESULT — revenue that exists on bookings but not in the month's ledger. */}
      {cov && (
        <div className={'rounded-xl border text-sm px-3 py-2 ' + (cov.earnedButNotOnAnyStatement.count ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800')}>
          <div className="flex items-center gap-2">
            {cov.earnedButNotOnAnyStatement.count ? <AlertTriangle size={14} className="shrink-0" /> : <Check size={14} className="shrink-0" />}
            <span className="font-semibold">
              {cov.earnedButNotOnAnyStatement.count
                ? cov.earnedButNotOnAnyStatement.count + ' booking' + (cov.earnedButNotOnAnyStatement.count === 1 ? '' : 's') + ' · ' + fmt0(cov.earnedButNotOnAnyStatement.money) + ' of guest revenue is not ' + (cov.mode === 'pre-statement' ? 'reaching the ledger' : 'on any statement')
                : 'Every booking with revenue this month is ' + (cov.mode === 'pre-statement' ? 'flowing into the ledger' : 'on a statement') + '.'}
            </span>
            <button onClick={() => setCov(null)} className="ml-auto text-xs font-semibold hover:underline">Dismiss</button>
          </div>
          {cov.earnedButNotOnAnyStatement.count > 0 && (
            <div className="mt-1.5 text-xs space-y-0.5 max-h-44 overflow-y-auto">
              {cov.earnedButNotOnAnyStatement.rows.slice(0, 25).map((r: any, i: number) => (
                <div key={i} className="flex flex-wrap gap-x-2">
                  <span className="font-medium">{r.unit}</span>
                  <span>{r.guest}</span>
                  <span className="opacity-70">{dateShort(r.checkIn)}–{dateShort(r.checkOut)}</span>
                  <span className="font-semibold tabular-nums ml-auto">{fmt(r.money)}</span>
                  <span className="opacity-70">{r.owner}</span>
                </div>
              ))}
              {cov.earnedButNotOnAnyStatement.count > 25 && <div className="italic opacity-70">…and {cov.earnedButNotOnAnyStatement.count - 25} more</div>}
            </div>
          )}
        </div>
      )}

      {/* rules editor */}
      {rulesOpen && rulesDraft && (
        <div className="rounded-2xl border border-line bg-white shadow-soft p-4">
          <div className="flex items-center gap-2 mb-3">
            <Settings2 size={15} className="text-muted" />
            <div className="text-sm font-semibold text-ink">Audit rules</div>
            <span className="text-[11px] text-muted">changes re-check every month against the new rules</span>
            <span className="ml-auto"><IconBtn title="Close the rules" onClick={() => setRulesOpen(false)}><X size={14} /></IconBtn></span>
          </div>
          <div className="flex flex-wrap items-end gap-4 mb-3">
            <div>
              <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Low-rate check</label>
              <select value={rulesDraft.lowRateMode}
                onChange={e => setRulesDraft(rd => rd ? { ...rd, lowRateMode: e.target.value as Rules['lowRateMode'] } : rd)}
                className="block mt-0.5 text-sm border border-line rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200">
                <option value="relative">Vs building average (recommended)</option>
                <option value="absolute">Flat $/night threshold</option>
              </select>
              <div className="text-[10px] text-muted mt-0.5">
                {rulesDraft.lowRateMode === 'relative'
                  ? 'Each stay vs its building + size average, this month + last month, in-month nights only.'
                  : 'Every stay against one flat number, in-month nights only.'}
              </div>
            </div>
            {rulesDraft.lowRateMode === 'relative' ? (
              <>
                <div>
                  <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Flag under (% of average)</label>
                  <input type="number" min={10} max={95} step={5} value={rulesDraft.lowRatePct}
                    onChange={e => setRulesDraft(rd => rd ? { ...rd, lowRatePct: Number(e.target.value) } : rd)}
                    className="block mt-0.5 w-24 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                  <div className="text-[10px] text-muted mt-0.5">e.g. 55 = flag below 55% of the average.</div>
                </div>
                <div>
                  <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Hard floor ($/night)</label>
                  <input type="number" min={0} step={5} value={rulesDraft.lowRateFloor}
                    onChange={e => setRulesDraft(rd => rd ? { ...rd, lowRateFloor: Number(e.target.value) } : rd)}
                    className="block mt-0.5 w-24 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                  <div className="text-[10px] text-muted mt-0.5">Always flag under this, any building.</div>
                </div>
                <div>
                  <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Last-minute = booked within (days)</label>
                  <input type="number" min={0} max={30} step={1} value={rulesDraft.lastMinDays}
                    onChange={e => setRulesDraft(rd => rd ? { ...rd, lastMinDays: Number(e.target.value) } : rd)}
                    className="block mt-0.5 w-24 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                  <div className="text-[10px] text-muted mt-0.5">We cut rates to fill these nights.</div>
                </div>
                <div>
                  <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Last-minute slack (pts)</label>
                  <input type="number" min={0} max={40} step={5} value={rulesDraft.lastMinExtra}
                    onChange={e => setRulesDraft(rd => rd ? { ...rd, lastMinExtra: Number(e.target.value) } : rd)}
                    className="block mt-0.5 w-24 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                  <div className="text-[10px] text-muted mt-0.5">e.g. 20 → last-minute flags below {Math.max(10, rulesDraft.lowRatePct - rulesDraft.lastMinExtra)}%.</div>
                </div>
              </>
            ) : (
              <div>
                <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Threshold ($/night)</label>
                <input type="number" min={0} step={5} value={rulesDraft.lowRate}
                  onChange={e => setRulesDraft(rd => rd ? { ...rd, lowRate: Number(e.target.value) } : rd)}
                  className="block mt-0.5 w-28 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                <div className="text-[10px] text-muted mt-0.5">Computed on in-month nights only.</div>
              </div>
            )}
            <div>
              <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Pass-through band (commission ÷ rental)</label>
              <div className="flex items-center gap-1.5 mt-0.5">
                <input type="number" min={0.5} max={1} step={0.05} value={rulesDraft.passthruLo}
                  onChange={e => setRulesDraft(rd => rd ? { ...rd, passthruLo: Number(e.target.value) } : rd)}
                  className="w-20 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                <span className="text-xs text-muted">to</span>
                <input type="number" min={1} max={2} step={0.05} value={rulesDraft.passthruHi}
                  onChange={e => setRulesDraft(rd => rd ? { ...rd, passthruHi: Number(e.target.value) } : rd)}
                  className="w-20 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
              </div>
              <div className="text-[10px] text-muted mt-0.5">Ratio treated as a wash (informational flag).</div>
            </div>
            <div>
              <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Commission tolerance (pts)</label>
              <input type="number" min={1} max={30} step={1} value={rulesDraft.commTolerance}
                onChange={e => setRulesDraft(rd => rd ? { ...rd, commTolerance: Number(e.target.value) } : rd)}
                className="block mt-0.5 w-24 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
              <div className="text-[10px] text-muted mt-0.5">Flag when a reservation’s commission % strays this far from the owner’s usual rate.</div>
            </div>
            <div>
              <label className="text-[10px] font-semibold uppercase tracking-wide text-muted">Money with no revenue behind it ($)</label>
              <input type="number" min={0} step={5} value={rulesDraft.offBookingMin}
                onChange={e => setRulesDraft(rd => rd ? { ...rd, offBookingMin: Number(e.target.value) } : rd)}
                className="block mt-0.5 w-24 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
              <div className="text-[10px] text-muted mt-0.5">Owner charges, and money on bookings with no room revenue, from this size up.</div>
            </div>
            <div>
              <label className="text-[10px] font-semibold uppercase tracking-wide text-muted cursor-help" title="A $0 cleaning fee is only called a gap once the unit has charged at least this many other stays in the month. Below it the stay is raised for a look, not as a finding.">Cleaning fee — stays before a unit “normally charges”</label>
              <input type="number" min={1} max={20} step={1} value={rulesDraft.cleaningPeerMin}
                onChange={e => setRulesDraft(rd => rd ? { ...rd, cleaningPeerMin: Number(e.target.value) } : rd)}
                className="block mt-0.5 w-24 text-sm border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
              <div className="text-[10px] text-muted mt-0.5">Below it a $0 fee is a look, not a finding.</div>
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-1.5 max-w-2xl">
            {(Object.keys(FLAG_LABEL) as FlagType[]).map(f => (
              <label key={f} className="flex items-start gap-2 text-xs rounded-lg border border-line px-2.5 py-1.5 cursor-pointer hover:bg-app/60">
                <input type="checkbox" checked={rulesDraft.enabled[f]}
                  onChange={e => setRulesDraft(rd => rd ? { ...rd, enabled: { ...rd.enabled, [f]: e.target.checked } } : rd)}
                  className="mt-0.5 accent-ink" />
                <span><span className="font-semibold text-ink">{FLAG_LABEL[f]}</span> <span className="text-muted">— {FLAG_HELP[f]}</span></span>
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2 mt-3">
            <button onClick={saveRules} disabled={rulesBusy}
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-ink text-white disabled:opacity-40">{rulesBusy ? 'Saving…' : 'Save rules'}</button>
            <button onClick={() => setRulesOpen(false)} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-line bg-white text-muted hover:text-ink">Cancel</button>
          </div>
        </div>
      )}

      {data && (
        <>
          {/* ═══ STATEMENTS: overview grid ═══ */}
          {view === 'stmt' && !curOwner && (
            /* One row per statement, phone and desktop alike: owner, payout, then the state as tags. */
            <LeanList>
              {data.owners.map(o => {
                const s = stats[o.ownerId] || { notes: 0, comments: 0 }
                const off = o.dueToOwner == null ? null : Math.round((o.net - o.dueToOwner) * 100) / 100
                // Progress across the rows that actually needed a decision, not every row.
                const toClose = o.done + o.open
                return (
                  <li key={o.ownerId}>
                    <button onClick={() => { setStmtOwner(o.ownerId); window.scrollTo({ top: 0 }) }}
                      className="w-full text-left flex items-center gap-2.5 px-3 sm:px-4 py-2 hover:bg-app/60">
                      <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[13.5px] font-semibold text-ink truncate max-w-[18rem]">{o.ownerName}</span>
                        <span className="text-[12px] text-muted tabular-nums" title={o.dueToOwner != null ? (o.hasPayout ? 'Statement balance (a payout has posted — the tie badge compares earnings to what was paid)' : 'Statement closing balance — not earnings; carries prior balances and statement-level deductions') : 'Owner earnings from the line items (no statement balance yet)'}>{o.dueToOwner != null ? fmt(o.dueToOwner) : fmt(o.net)} · {o.items} row{o.items === 1 ? '' : 's'}</span>
                        {!o.hasStatement
                          ? <Tag tone="amber" title="No statement generated for this owner">No stmt</Tag>
                          : (() => { const b = tieBadge(o); return <span title={b.help} className={'shrink-0 whitespace-nowrap text-[10.5px] font-semibold leading-none px-1.5 py-[3px] rounded-md ring-1 ring-inset ' + b.cls}>{o.isDraft && !o.hasPayout ? 'Draft' : o.ties ? b.text : (o.hasPayout ? fmt(off || 0) : 'balance ' + fmt(off || 0))}</span> })()}
                        {o.high > 0 && <Tag tone="rose" title="High-severity flags">{o.high} high</Tag>}
                        {o.reviewFlags > 0 && <Tag tone="amber" title="Flags waiting on review">{o.reviewFlags} review</Tag>}
                        {o.stmtNote && <Tag tone="amber" title={'Statement note: ' + o.stmtNote}><StickyNote size={10} className="inline -mt-0.5" /></Tag>}
                        {s.notes > 0 && <Tag tone="amber" title="Rows with an audit note"><StickyNote size={10} className="inline -mt-0.5 mr-0.5" />{s.notes}</Tag>}
                        {s.comments > 0 && <Tag tone="brand" title="Comments on rows"><MessageSquare size={10} className="inline -mt-0.5 mr-0.5" />{s.comments}</Tag>}
                        <Tag tone={toClose && o.done === toClose ? 'emerald' : 'slate'} title={o.clear + ' rows had nothing flagged'}>{toClose ? o.done + '/' + toClose + ' reviewed' : 'nothing flagged'}</Tag>
                        {o.signOff
                          ? <Tag tone="emerald" title={'Signed off by ' + o.signOff.by + (o.signOff.at ? ' · ' + when(o.signOff.at) : '')}><ShieldCheck size={10} className="inline -mt-0.5 mr-0.5" />{shortWho(o.signOff.by)}</Tag>
                          : o.open > 0 ? null : <Tag tone="brand">Ready to sign</Tag>}
                      </div>
                      <ChevronRight size={15} className="text-muted shrink-0" />
                    </button>
                  </li>
                )
              })}
            </LeanList>
          )}

          {/* ═══ STATEMENTS: one statement, one by one ═══ */}
          {view === 'stmt' && curOwner && (
            <>
              <div className="rounded-2xl border border-line bg-white shadow-soft px-4 py-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <IconBtn title="Back to all statements" onClick={() => setStmtOwner('')}><ArrowLeft size={14} /></IconBtn>
                  <span className="text-[15px] font-semibold text-ink mr-1">{curOwner.ownerName}</span>
                  {!curOwner.hasStatement && <Tag tone="amber">No statement generated</Tag>}
                  {curOwner.hasStatement && (() => { const b = tieBadge(curOwner); return (
                    <span title={b.help} className={'shrink-0 whitespace-nowrap text-[10.5px] font-semibold leading-none px-1.5 py-[3px] rounded-md ring-1 ring-inset ' + b.cls}>{b.text}</span>
                  ) })()}
                  <span className="ml-auto flex items-center gap-1">
                    <span className="text-[11px] text-muted mr-1">{stmtIdx + 1} / {data.owners.length}</span>
                    <IconBtn title="Previous statement" disabled={stmtIdx <= 0} onClick={() => { setStmtOwner(data.owners[stmtIdx - 1].ownerId); window.scrollTo({ top: 0 }) }}><ChevronLeft size={14} /></IconBtn>
                    <IconBtn title="Next statement" disabled={stmtIdx >= data.owners.length - 1} onClick={() => { setStmtOwner(data.owners[stmtIdx + 1].ownerId); window.scrollTo({ top: 0 }) }}><ChevronRight size={14} /></IconBtn>
                  </span>
                </div>
                {/* The money, in the order it happens: what the bookings earned, what we took, what
                    the owner is owed, and what has actually been paid. */}
                <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                  <Pill tone="brand" title={'Owner earnings — from this statement’s line items (' + data.label + ')'}>{fmt(curOwner.net)} earned</Pill>
                  <Pill title="Room revenue">{fmt(curOwner.rental)} rental</Pill>
                  <Pill title="Our commission">{fmt(curOwner.commission)} commission</Pill>
                  <Pill title="Fees & reimbursements">{fmt(curOwner.other)} fees</Pill>
                  <Pill title={'Statement balance — ' + (curOwner.isDraft ? 'draft, still moving' : 'due to owner')}>{curOwner.dueToOwner != null ? fmt(curOwner.dueToOwner) : '—'} balance{curOwner.isDraft ? ' (draft)' : ''}</Pill>
                  <Pill tone={curOwner.hasPayout ? 'emerald' : 'slate'} title="Actually paid out">{curOwner.hasPayout ? fmt(curOwner.paid) + ' paid' : 'not paid yet'}</Pill>
                </div>
                {/* statement-level note — always visible, saves on blur */}
                <div className="mt-2 flex items-center gap-1.5 max-w-3xl">
                  <StickyNote size={13} className="text-amber-600 shrink-0" />
                  <input
                    value={eNotes[curOwner.ownerId + '|__statement__'] !== undefined ? eNotes[curOwner.ownerId + '|__statement__'] : curOwner.stmtNote}
                    onChange={e => setENotes(prev => ({ ...prev, [curOwner.ownerId + '|__statement__']: e.target.value }))}
                    onBlur={() => saveEntityNote(curOwner.ownerId, '__statement__', curOwner.stmtNote, v => setData(d => d ? { ...d, owners: d.owners.map(o => o.ownerId === curOwner.ownerId ? { ...o, stmtNote: v } : o) } : d))}
                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                    placeholder="Statement note…"
                    className="flex-1 text-xs border border-amber-200 bg-amber-50/60 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200"
                  />
                </div>
              </div>

              {/* UNIT SUMMARY — the statement rolls up per unit; reservation detail only opens
                  when a unit is clicked. High level first, detail on demand. */}
              {(() => {
                const mine = data.items.filter(i => i.ownerId === curOwner.ownerId)
                if (mine.length === 0) {
                  return (
                    <LeanEmpty>{itemsPending ? 'Loading the rows for ' + data.label + '…' : 'No statement line items for ' + data.label + '.'}</LeanEmpty>
                  )
                }
                const byUnit: Record<string, Item[]> = {}
                for (const it of mine) {
                  const u = it.unit || (it.kind === 'line' ? 'Owner-level items' : '(no unit)')
                  ;(byUnit[u] = byUnit[u] || []).push(it)
                }
                const units = Object.keys(byUnit).sort((a, b) => a.localeCompare(b))
                return (
                  <div className="rounded-2xl border border-line bg-white shadow-soft overflow-hidden divide-y divide-line">
                    {units.map(u => {
                      const rows = byUnit[u]
                      const nights = rows.reduce((a, r) => a + r.monthNights, 0)
                      const rental = rows.reduce((a, r) => a + r.rental, 0)
                      const commission = rows.reduce((a, r) => a + r.commission, 0)
                      const netU = rows.reduce((a, r) => a + r.net, 0)
                      const resCount = rows.filter(r => r.kind === 'reservation').length
                      const flagged = rows.filter(r => r.flags.some(f => f.severity !== 'info')).length
                      const openN = rows.filter(r => r.status !== 'done').length
                      const notesN = rows.filter(r => r.note || r.comments.length).length
                      const uk = curOwner.ownerId + '|' + u
                      const openU = !!expandedUnits[uk]
                      return (
                        <div key={uk}>
                          <button onClick={() => setExpandedUnits(prev => ({ ...prev, [uk]: !openU }))}
                            className="w-full flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 text-left hover:bg-app/60">
                            {openU ? <ChevronDown size={14} className="text-muted shrink-0" /> : <ChevronRight size={14} className="text-muted shrink-0" />}
                            <span className="text-[13.5px] font-semibold text-ink">{u}</span>
                            <span className="text-[12px] text-muted">{resCount} res · {nights}n</span>
                            {flagged > 0 && <Tag tone="amber" title="Rows with a flag">{flagged} flagged</Tag>}
                            {openN > 0 && <Tag tone="amber" title="Rows not approved yet">{openN} open</Tag>}
                            {notesN > 0 && <Tag tone="brand" title="Rows with a note or comment"><MessageSquare size={10} className="inline -mt-0.5 mr-0.5" />{notesN}</Tag>}
                            {/* Net leads; rental, average rate and commission sit beside it, muted. */}
                            <span className="ml-auto text-[12px] text-muted tabular-nums whitespace-nowrap">
                              <span title="Rental">{fmt0(rental)}</span> · <span title="Average rate per night">{nights > 0 ? fmt0(rental / nights) : '—'}/n</span> · <span title="Commission">{fmt0(commission)} comm</span> · <span title="Net to owner" className={'font-semibold ' + (netU < 0 ? 'text-rose-700' : 'text-ink')}>{fmt0(netU)}</span>
                            </span>
                          </button>
                          {openU && (
                            <div className="border-t border-line divide-y divide-line bg-app/20">
                              {rows.map(it => renderItem(it))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )
              })()}

              {/* sign-off */}
              <div className={'rounded-2xl border px-4 py-2.5 shadow-soft ' + (curOwner.signOff ? 'border-emerald-200 bg-emerald-50' : 'border-line bg-white')}>
                {curOwner.signOff ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <ShieldCheck size={18} className="text-emerald-600" />
                    <div className="text-[13px] text-emerald-800">
                      <span className="font-semibold">Signed off</span> by {curOwner.signOff.by}{curOwner.signOff.at ? ' · ' + when(curOwner.signOff.at) : ''}
                    </div>
                    <button onClick={() => signOff(curOwner.ownerId, false)} disabled={signBusy === curOwner.ownerId}
                      className="ml-auto text-xs font-medium px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-100 disabled:opacity-40">Reopen</button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <ShieldCheck size={18} className={curOwner.open === 0 ? 'text-brand-600' : 'text-muted'} />
                    <div className="text-[13px] text-ink">
                      {curOwner.open === 0
                        ? <span>{curOwner.done > 0 ? 'All flagged rows closed' : 'Nothing flagged'} — ready to sign off.</span>
                        : <span className="text-muted">{curOwner.open} open row{curOwner.open === 1 ? '' : 's'} — close {curOwner.open === 1 ? 'it' : 'them'} to sign off.</span>}
                    </div>
                    <div className="ml-auto flex items-center gap-2">
                      {share && (
                        <input value={me} onChange={e => setMe(e.target.value)} placeholder="Your name"
                          className="w-32 text-xs border border-line rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                      )}
                      <button onClick={() => signOff(curOwner.ownerId, true)} disabled={curOwner.open > 0 || signBusy === curOwner.ownerId}
                        className="text-xs font-medium px-3 py-1.5 rounded-lg bg-ink text-white disabled:opacity-40">
                        {signBusy === curOwner.ownerId ? 'Signing…' : 'Sign off this statement'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ═══ OWNER PREP — the Expedia fee breakout ═══ */}
          {/* FINANCIALS: the P&L across months, its own period picker (components/OwnerFinancials) */}
          {view === 'fin' && <OwnerFinancials />}
          {/* OWNER EMAILS: conversations BCC'd to Lighthouse, matched to owners (components/OwnerMail) */}
          {view === 'mail' && <OwnerMail />}
          {view === 'prep' && (() => {
            const isSplit = (p: PrepItem) => p.splitDone || (p.cleaningAmt != null && p.rmAmt != null)
            const total = data.prep.length
            const split = data.prep.filter(isSplit).length
            const marked = data.prep.filter(p => !isSplit(p) && p.saved).length
            const noFees = data.prep.filter(p => !prepResolved(p) && p.noFees).length
            const outstanding = data.prep.filter(p => !prepResolved(p) && !p.noFees).length
            const chip = (key: PrepFilter, label: string, cls: string) => (
              <button onClick={() => setFPrep(fPrep === key ? '' : key)}
                className={'text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset transition ' + cls + (fPrep === key ? ' outline outline-2 outline-offset-1 outline-brand-300' : '')}>
                {label}
              </button>
            )
            // CLEAN-UP (Jon, 2026-11-20): a booking that has not arrived has no ledger line yet, so it came
            // with no owner (the morning brief files these under "No owner"). The unit's other rows this
            // month say whose it is; a unit seen under two owners is left blank instead of guessed.
            const unitOwner: Record<string, string> = {}
            for (const it of data.items) {
              if (!it.unit || !it.ownerId) continue
              if (unitOwner[it.unit] === undefined) unitOwner[it.unit] = it.ownerId
              else if (unitOwner[it.unit] !== it.ownerId) unitOwner[it.unit] = ''
            }
            const prepOwner = (p: PrepItem) => String(p.ownerName || ownerName[p.ownerId] || (p.onStatement ? p.ownerId : '') || (p.unit && unitOwner[p.unit] ? ownerName[unitOwner[p.unit]] || '' : ''))
            const todayEt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
            const list = data.prep.filter(p => {
              switch (fPrep) {
                case 'open': return !prepResolved(p) && !p.noFees
                case 'nofees': return !prepResolved(p) && p.noFees
                case 'split': return isSplit(p)
                case 'marked': return !isSplit(p) && !!p.saved
                default: return true
              }
            }).slice().sort((a, b) => {
              const owner = (p: PrepItem) => prepOwner(p) || '~'
              const byDate = String(a.checkIn || '').localeCompare(String(b.checkIn || '')) || String(a.checkOut || '').localeCompare(String(b.checkOut || '')) || a.resCode.localeCompare(b.resCode)
              switch (prepSort) {
                case 'newest': return -byDate
                case 'open': return Number(prepResolved(a)) - Number(prepResolved(b)) || Number(!a.noFees) - Number(!b.noFees) || byDate
                case 'owner': return owner(a).localeCompare(owner(b)) || String(a.unit || '').localeCompare(String(b.unit || ''), undefined, { numeric: true }) || byDate
                case 'guest': return String(a.guest || '~').localeCompare(String(b.guest || '~')) || byDate
                case 'rental': return (Number(b.onStatement ? b.rental : 0) || 0) - (Number(a.onStatement ? a.rental : 0) || 0) || byDate
                // CLEAN-UP (Jon, 2026-11-20): the oldest check-in STILL TO DO leads; rows already split or
                // marked done follow in the same oldest-first order instead of sitting on top of the work.
                default: return Number(prepResolved(a)) - Number(prepResolved(b)) || byDate
              }
            })
            return (
              <>
                <div className="rounded-2xl border border-line bg-white shadow-soft px-4 py-3">
                  <div className="flex items-center gap-2"
                    title={'Every Expedia-family booking (Expedia, Hotels.com, Orbitz, Travelocity…) touching ' + data.label + ', pulled from reservations — not just what is on a statement. The split is entered on the reservation in Guesty (Cleaning fee + Revenue fee on the guest folio); rows where the folio already shows the split clear automatically. For the rest: open the reservation, break out the fees, then mark it done.'}>
                    <Scissors size={15} className="text-muted" />
                    <div className="text-[13.5px] font-semibold text-ink">Expedia fee breakout</div>
                  </div>
                  <div className="lh-actions flex flex-wrap items-center gap-2 mt-2">
                    {chip('', total + ' Expedia-family', 'bg-white text-ink ring-line')}
                    {chip('open', outstanding + ' to break out', outstanding ? 'bg-amber-50 text-amber-700 ring-amber-200' : 'bg-emerald-50 text-emerald-700 ring-emerald-200')}
                    {chip('nofees', noFees + ' fees not set up', noFees ? 'bg-rose-50 text-rose-700 ring-rose-200' : 'bg-neutral-100 text-neutral-600 ring-neutral-200')}
                    {chip('split', split + ' split already', 'bg-emerald-50 text-emerald-700 ring-emerald-200')}
                    {marked > 0 && chip('marked', marked + ' marked done', 'bg-emerald-50 text-emerald-700 ring-emerald-200')}
                    <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted">Sort
                      <select value={prepSort} onChange={e => setPrepSort(e.target.value as typeof prepSort)} aria-label="Sort the list"
                        className="text-xs font-medium text-ink border border-line rounded-lg bg-white px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200">
                        <option value="oldest">Oldest still to do first</option>
                        <option value="newest">Newest check-in first</option>
                        <option value="open">To break out first</option>
                        <option value="owner">Owner, then unit</option>
                        <option value="guest">Guest A to Z</option>
                        <option value="rental">Rental, highest first</option>
                      </select>
                    </label>
                    {internal && !share && <button onClick={recheckGuesty} disabled={recheckBusy}
                      title="Pull the outstanding reservations fresh from Guesty so folio edits show up now"
                      className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border border-line bg-white text-brand-700 hover:bg-app disabled:opacity-40">
                      <RefreshCw size={12} className={recheckBusy ? 'animate-spin' : ''} /> {recheckBusy ? 'Re-checking…' : 'Re-check Guesty'}
                    </button>}
                    {/* The split itself, done from Lighthouse (Jon, 2026-12-16): paid bookings, before → after, verified. */}
                    {internal && !share && <a href="/owner-audit/expedia-split"
                      title="Split the paid ones in Lighthouse: Revenue Fee + Cleaning fee added, Service to $0, taxes squared to what was paid, verified on Guesty"
                      className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border border-line bg-white text-brand-700 hover:bg-app">
                      <Scissors size={12} /> Split in Lighthouse
                    </a>}
                  </div>
                </div>

                <div className="rounded-2xl border border-line bg-white shadow-soft overflow-hidden">
                  <div className="divide-y divide-line">
                    {list.map(p => {
                      const resolved = prepResolved(p)
                      const busy = prepBusy === p.resCode
                      return (
                        <div key={p.resCode} className={'flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 border-l-2 ' + (resolved ? 'border-l-emerald-300' : p.noFees ? 'border-l-rose-400' : 'border-l-amber-300')}>
                          <div className="min-w-[200px] flex-1">
                            <div className="text-sm font-medium text-ink truncate">
                              {resolved && <Check size={12} className="inline -mt-0.5 mr-1 text-emerald-600" />}
                              {p.guest || '(guest unknown)'} <span className="text-muted font-normal">· {p.resCode}</span>
                            </div>
                            <div className="text-[11px] text-muted truncate">
                              {prepOwner(p)}{p.unit ? (prepOwner(p) ? ' · ' : '') + p.unit : ''} · {dateShort(p.checkIn)} &ndash; {dateShort(p.checkOut)} · {p.monthNights}n in month
                              <span className="ml-1"><SourceChip source={p.source} /></span>
                              {/* CLEAN-UP (Jon, 2026-11-20): amber only when it needs a look. A booking that has not
                                  arrived cannot be on the ledger yet; the amount column says "not arrived" in plain text. */}
                              {!p.onStatement && p.checkIn <= todayEt && (
                                <span title="This booking has arrived but has no line items on any owner statement for this month yet" className="ml-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset bg-amber-50 text-amber-700 ring-amber-200">Not on statement</span>
                              )}
                            </div>
                          </div>
                          <div className="text-right w-24">
                            <div className="text-sm font-semibold text-ink">{p.onStatement ? fmt(p.rental) : '—'}</div>
                            <div className="text-[11px] text-muted">{p.onStatement ? 'rental' : p.checkIn > todayEt ? 'not arrived' : 'no stmt yet'}</div>
                          </div>
                          {p.splitDone ? (
                            <div className="text-xs text-emerald-700 font-medium">
                              Split on reservation · Cleaning {fmt(Math.abs(p.folioClean || 0))} · Revenue {fmt(Math.abs(p.folioRm || 0))}
                            </div>
                          ) : (p.cleaningAmt != null && p.rmAmt != null) ? (
                            <div className="text-xs text-emerald-700 font-medium">
                              Split on statement · Cleaning {fmt(Math.abs(p.cleaningAmt))} · RM {fmt(Math.abs(p.rmAmt))}
                            </div>
                          ) : p.saved ? (
                            <div className="flex items-center gap-2">
                              <div className="text-xs text-emerald-700 font-medium">
                                Marked broken out<span className="text-muted font-normal"> — {shortWho(p.saved.by)}{p.saved.at ? ' · ' + when(p.saved.at) : ''}</span>
                              </div>
                              <button onClick={() => savePrep(p, false)} disabled={busy}
                                className="text-[11px] font-medium px-2 py-1 rounded-lg border border-line bg-white text-muted hover:text-ink disabled:opacity-40">Reopen</button>
                            </div>
                          ) : (
                            /* Chips + "Edit in Guesty" + the name box + "Mark broken out" is far
                               wider than a phone; without wrap the row ran off the screen. */
                            <div className="flex flex-wrap items-center gap-1.5">
                              {p.noFees && (
                                <Tag tone="rose" title="Expedia-family booking with NO fees on the folio at all — the fees were never set up on this reservation">Fees not set up</Tag>
                              )}
                              {!p.noFees && p.folioLump != null && p.folioLump > 0.5 && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset bg-amber-50 text-amber-700 ring-amber-200">Lump {fmt(p.folioLump)} on folio</span>
                              )}
                              {!p.noFees && p.folioLump == null && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full ring-1 ring-inset bg-neutral-100 text-neutral-600 ring-neutral-200" title="The reservation's folio isn't in the mirror yet — verify in Guesty">folio unknown</span>
                              )}
                              {p.reservationId && (
                                <a href={gyUrl(p.reservationId)} target="_blank" rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg border border-line bg-white text-brand-700 hover:bg-app">
                                  <ExternalLink size={12} /> Edit in Guesty
                                </a>
                              )}
                              {share && (
                                <input value={me} onChange={e => setMe(e.target.value)} placeholder="Your name"
                                  className="w-24 text-xs border border-line rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                              )}
                              <button onClick={() => savePrep(p, true)} disabled={busy}
                                className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-ink text-white disabled:opacity-40">{busy ? 'Saving…' : 'Mark broken out'}</button>
                            </div>
                          )}
                          {resolved && p.reservationId && (
                            <Tip label="Open in Guesty"><a href={gyUrl(p.reservationId)} target="_blank" rel="noopener noreferrer" aria-label="Open in Guesty"
                              className="p-1 rounded-md hover:bg-app text-muted hover:text-brand-700 inline-flex"><ExternalLink size={13} /></a></Tip>
                          )}
                          {!p.note && !noteOpen['prep:' + p.resCode] && (
                            <IconBtn title="Add a note" onClick={() => setNoteOpen(m => ({ ...m, ['prep:' + p.resCode]: true }))}><StickyNote size={13} /></IconBtn>
                          )}
                          {(p.note || noteOpen['prep:' + p.resCode]) && <div className="w-full flex items-center gap-1.5 pl-1">
                            <StickyNote size={11} className={'shrink-0 ' + (p.note ? 'text-amber-600' : 'text-neutral-300')} />
                            <input
                              value={eNotes['-|prep:' + p.resCode] !== undefined ? eNotes['-|prep:' + p.resCode] : p.note}
                              onChange={e => setENotes(prev => ({ ...prev, ['-|prep:' + p.resCode]: e.target.value }))}
                              onBlur={() => saveEntityNote('-', 'prep:' + p.resCode, p.note, v => setData(d => d ? { ...d, prep: d.prep.map(x => x.resCode === p.resCode ? { ...x, note: v } : x) } : d))}
                              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                              placeholder="Note…" autoFocus={!p.note}
                              className="flex-1 max-w-xl text-[11px] border border-line rounded-lg px-2 py-1 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200 focus:border-amber-200"
                            />
                          </div>}
                        </div>
                      )
                    })}
                    {list.length === 0 && (
                      <div className="px-4 py-5 text-center text-[13px] text-muted">
                        {data.prep.length === 0 ? 'No Expedia-family reservations touch ' + data.label + '.' : 'Nothing matches this filter.'}
                      </div>
                    )}
                  </div>
                </div>

                {/* ── AIRBNB RESOLUTIONS — every Resolution Center case for the month,
                    reconciled against what actually landed on the statements ── */}
                {(() => {
                  const rc = data.resolutions.claims
                  const orphans = data.resolutions.lines.filter(l => !l.hasClaim)
                  const pending = rc.filter(c => !c.paidOn && !c.decidedOn)
                  const decided = rc.filter(c => c.decidedOn && !c.paidOn)
                  const paid = rc.filter(c => !!c.paidOn)
                  const collected = paid.reduce((a, c) => a + (c.amountPaid || 0), 0)
                  const missing = rc.filter(c => (c.paidOn || c.decidedOn) && !c.onStatement && c.outcome !== 'denied')
                  const toAllocate = rc.filter(c => (c.outcome === 'won' || c.outcome === 'partial') && !c.ownerAdjusted)
                  const toAllocateAmt = toAllocate.reduce((a, c) => a + (c.amountPaid || 0), 0)
                  const stageChip = (c: ResolutionClaim) => c.paidOn
                    ? <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">Paid {dateShort(c.paidOn)}</span>
                    : c.decidedOn
                      ? <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset bg-sky-50 text-sky-700 ring-sky-200">Decided {dateShort(c.decidedOn)}</span>
                      : <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset bg-amber-50 text-amber-700 ring-amber-200">Pending with Airbnb</span>
                  return (
                    <>
                      <div className="rounded-2xl border border-line bg-white shadow-soft px-4 py-3">
                        <div className="flex items-center gap-2"
                          title="Every damage claim the channel paid (any channel — from the claims board), plus Airbnb Resolution Center cases decided or pending this month (plus anything still pending while the month is being prepped), from the claims board, reconciled against the statements: a paid resolution that has not landed on the owner's statement is money the owner has not seen.">
                          <ShieldAlert size={15} className="text-muted" />
                          <div className="text-[13.5px] font-semibold text-ink">Paid claims &amp; resolutions — allocate to owner</div>
                          <a href="/claims" className="ml-auto text-xs font-medium text-brand-700 hover:underline">Open the claims board →</a>
                        </div>
                        <div className="flex flex-wrap gap-2 mt-2">
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset bg-white text-ink ring-line">{rc.length} resolution{rc.length === 1 ? '' : 's'}</span>
                          {pending.length > 0 && <span className="text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset bg-amber-50 text-amber-700 ring-amber-200">{pending.length} pending</span>}
                          {decided.length > 0 && <span className="text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset bg-sky-50 text-sky-700 ring-sky-200">{decided.length} decided</span>}
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">{paid.length} paid · {fmt0(collected)}</span>
                          {missing.length > 0 && <span className="text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset bg-rose-50 text-rose-700 ring-rose-200">{missing.length} not on a statement</span>}
                          {toAllocate.length > 0 && <span title="Paid by the channel, not yet ticked Allocated to owner — add it to the owner's statement (as the service it paid for, split by the management fee), then tick it" className="text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset bg-amber-50 text-amber-800 ring-amber-200">{toAllocate.length} to allocate · {fmt0(toAllocateAmt)}</span>}
                        </div>
                      </div>

                      {(rc.length > 0 || orphans.length > 0) && (
                        <div className="rounded-2xl border border-line bg-white shadow-soft overflow-hidden">
                          <div className="divide-y divide-line">
                            {rc.map(c => (
                              <div key={c.id} className={'flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 border-l-2 ' + ((c.paidOn || c.decidedOn) && !c.onStatement ? 'border-l-rose-400' : c.onStatement ? 'border-l-emerald-300' : 'border-l-amber-300')}>
                                <div className="min-w-[200px] flex-1">
                                  <div className="text-sm font-medium text-ink truncate">
                                    {c.guest || '(guest unknown)'} {c.resCode && <span className="text-muted font-normal">· {c.resCode}</span>}
                                    {c.channel && <span className="text-muted font-normal"> · {c.channel}</span>}
                                  </div>
                                  <div className="text-[11px] text-muted truncate">
                                    {[c.property, c.unit].filter(Boolean).join(' ')}{c.summary ? ' · ' + c.summary : ''}
                                  </div>
                                </div>
                                <div className="text-right w-32">
                                  <div className="text-sm font-semibold text-ink">{c.amountPaid != null ? fmt(c.amountPaid) : c.amountSought != null ? fmt(c.amountSought) : '—'}</div>
                                  <div className="text-[11px] text-muted">{c.amountPaid != null ? 'paid' : 'sought'}{c.amountPaid != null && c.amountSought != null && c.amountSought !== c.amountPaid ? ' of ' + fmt0(c.amountSought) : ''}</div>
                                </div>
                                {stageChip(c)}
                                {c.outcome && <span className={'text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset ' + (c.outcome === 'denied' ? 'bg-rose-50 text-rose-700 ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-emerald-200')}>{c.outcome === 'won' ? 'Full' : c.outcome === 'partial' ? 'Partial' : c.outcome === 'denied' ? 'Denied · not paid' : c.outcome}</span>}
                                {(c.outcome === 'won' || c.outcome === 'partial') && (share
                                  ? <span className={'text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset ' + (c.ownerAdjusted ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200')}>{c.ownerAdjusted ? 'Allocated to owner' : 'Not allocated yet'}</span>
                                  : <button onClick={() => allocateClaim(c.id, !c.ownerAdjusted)} disabled={allocBusy === c.id}
                                      title={c.ownerAdjusted ? 'Allocated to the owner — click to undo (also clears "Owner adjusted" on the claims board)' : 'Tick once the money is on the owner\'s statement — same box as "Owner adjusted" on the claims board'}
                                      className={'text-[11px] font-semibold px-2 py-0.5 rounded-md border inline-flex items-center gap-1 disabled:opacity-50 ' + (c.ownerAdjusted ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-amber-300 bg-white text-amber-800 hover:bg-amber-50')}>
                                      {c.ownerAdjusted ? '✓ Allocated to owner' : 'Allocate to owner'}
                                    </button>)}
                                {(c.paidOn || c.decidedOn) && c.outcome !== 'denied' && (
                                  c.onStatement
                                    ? <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">On statement{c.stmtAmount != null ? ' ' + fmt(c.stmtAmount) : ''}</span>
                                    : <Tag tone="rose" title="No resolution line found on this month's statements for this reservation — add it in Guesty so the owner sees the money">Not on a statement</Tag>
                                )}
                                {c.reservationId && (
                                  <Tip label="Open in Guesty"><a href={gyUrl(c.reservationId)} target="_blank" rel="noopener noreferrer" aria-label="Open in Guesty"
                                    className="p-1 rounded-md hover:bg-app text-muted hover:text-brand-700 inline-flex"><ExternalLink size={13} /></a></Tip>
                                )}
                                {!c.note && !noteOpen['resl:' + c.id] && (
                                  <IconBtn title="Add a note" onClick={() => setNoteOpen(m => ({ ...m, ['resl:' + c.id]: true }))}><StickyNote size={13} /></IconBtn>
                                )}
                                {(c.note || noteOpen['resl:' + c.id]) && <div className="w-full flex items-center gap-1.5 pl-1">
                                  <StickyNote size={11} className={'shrink-0 ' + (c.note ? 'text-amber-600' : 'text-neutral-300')} />
                                  <input
                                    value={eNotes['-|resl:' + c.id] !== undefined ? eNotes['-|resl:' + c.id] : c.note}
                                    onChange={e => setENotes(prev => ({ ...prev, ['-|resl:' + c.id]: e.target.value }))}
                                    onBlur={() => saveEntityNote('-', 'resl:' + c.id, c.note, v => setData(d => d ? { ...d, resolutions: { ...d.resolutions, claims: d.resolutions.claims.map(x => x.id === c.id ? { ...x, note: v } : x) } } : d))}
                                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                                    placeholder="Note…" autoFocus={!c.note}
                                    className="flex-1 max-w-xl text-[11px] border border-line rounded-lg px-2 py-1 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200 focus:border-amber-200"
                                  />
                                </div>}
                              </div>
                            ))}
                            {orphans.map((l, i) => (
                              <div key={'o' + i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 border-l-2 border-l-neutral-200 bg-app/30">
                                <div className="min-w-[200px] flex-1">
                                  <div className="text-sm text-ink truncate">{l.label}</div>
                                  <div className="text-[11px] text-muted truncate">{l.ownerName}{l.resCode ? ' · ' + l.resCode : ''} · {dateShort(l.date)}</div>
                                </div>
                                <div className={'text-sm font-semibold ' + (l.amount < 0 ? 'text-rose-700' : 'text-ink')}>{fmt(l.amount)}</div>
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full ring-1 ring-inset bg-neutral-100 text-neutral-600 ring-neutral-200" title="A resolution-looking line on a statement with no matching record on the claims board">on statement · no claim record</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {rc.length === 0 && orphans.length === 0 && (
                        <LeanEmpty>No paid claims or Airbnb resolutions for {data.label}.</LeanEmpty>
                      )}
                    </>
                  )
                })()}
              </>
            )
          })()}

          {/* ═══ WORKLIST ═══ */}
          {view === 'work' && (
            <>
              {/* filters — the scope first (Needs review by default), then one tag inside it. */}
              <div className="lh-actions flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-full ring-1 ring-inset ring-line bg-white p-0.5">
                  {([['review', 'Needs review', 'Open rows a person still has to approve, update or fix'], ['done', 'Approved', 'Pre-approved by Lighthouse (nothing found) and approved by a team member — open this to audit'], ['all', 'Everything', 'Every row on the statements']] as [Scope, string, string][]).map(([S, label, title]) => (
                    <button key={S} onClick={() => { setScope(S); setLens('') }} title={title}
                      className={'text-xs font-semibold px-3 py-1 rounded-full transition ' + (scope === S ? (S === 'review' ? 'bg-amber-100 text-amber-800' : S === 'done' ? 'bg-emerald-100 text-emerald-800' : 'bg-ink text-white') : 'text-muted hover:text-ink')}>
                      {label} {facet.scope[S] || 0}
                    </button>
                  ))}
                </div>
                {true ? (
                  <button onClick={() => setLens(lens === 'action' ? '' : 'action')} title="Rows a reviewer marked as needing a fix in Guesty"
                    className={'text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset transition ' + STATUS_CLS.action + (lens === 'action' ? ' outline outline-2 outline-offset-1 outline-brand-300' : '')}>
                    Action needed {facet.lens.action || 0}
                  </button>
                ) : null}
                <button onClick={() => setLens(lens === 'fresh' ? '' : 'fresh')} title="Rows with line items posted in the last 7 days — what changed since last week"
                  className={'text-xs font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset bg-teal-50 text-teal-700 ring-teal-200 transition' + (lens === 'fresh' ? ' outline outline-2 outline-offset-1 outline-brand-300' : '')}>
                  <RefreshCw size={11} className="inline -mt-0.5 mr-1" />Posted this week {facet.lens.fresh || 0}
                </button>
              </div>
              {/* flag types and booking kinds — counted inside the scope above. In Needs review they
                  are only the rows still waiting; open Approved to audit by the same tags. */}
              <div className="lh-actions flex flex-wrap items-center gap-2">
                {/* EVERY FILTER, ALWAYS (Jon, 2026-11-06: "Bethany needs to see all filters") — a chip with 0 in this scope is dimmed, never hidden. */}
                {(Object.keys(FLAG_LABEL) as FlagType[]).map(f => (
                  <button key={f} onClick={() => setLens(lens === 'flag:' + f ? '' : ('flag:' + f) as Lens)}
                    className={'text-xs font-medium px-2.5 py-1 rounded-full ring-1 ring-inset bg-white text-muted ring-line hover:text-ink transition' + (lens === 'flag:' + f ? ' outline outline-2 outline-offset-1 outline-brand-300' : '') + (!facet.lens['flag:' + f] ? ' opacity-40' : '')}>
                    {FLAG_LABEL[f]} {facet.lens['flag:' + f] || 0}
                  </button>
                ))}
                <span className="w-px h-5 bg-line mx-1" />
                {TAG_CHIPS
                  .map(([k, label]) => (
                    <button key={k} onClick={() => setLens(lens === 'tag:' + k ? '' : ('tag:' + k) as Lens)}
                      title={k === 'cancel_fee' ? 'Canceled bookings that still left money on the statement this month — the cancellation fee — plus any line item named as one' : k === 'canceled' ? 'Every canceled booking with line items this month, fee or not' : undefined}
                      className={'text-xs font-medium px-2.5 py-1 rounded-full ring-1 ring-inset transition '
                        + (k === 'owner' || k === 'owner_guest' || k === 'ff' ? 'bg-violet-50 text-violet-700 ring-violet-200' : k === 'inquiry' ? 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200' : k === 'cancel_fee' ? 'bg-amber-50 text-amber-700 ring-amber-200' : 'bg-neutral-100 text-neutral-600 ring-neutral-300')
                        + (lens === 'tag:' + k ? ' outline outline-2 outline-offset-1 outline-brand-300' : '') + (!facet.lens['tag:' + k] ? ' opacity-40' : '')}>
                      {label} {facet.lens['tag:' + k] || 0}
                    </button>
                  ))}
              </div>

              {/* channel + owner + search, one line */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="lh-actions sm:contents flex items-center gap-2">
                <select value={fSource} onChange={e => setFSource(e.target.value)} aria-label="Channel"
                  className="text-[12px] border border-line rounded-lg px-2 py-1 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200 max-w-[170px]">
                  <option value="">All channels</option>
                  {Object.keys(tagCounts.src).sort().map(s => <option key={s} value={s}>{s} ({facet.src[s] || 0})</option>)}
                </select>
                <select value={fOwner} onChange={e => setFOwner(e.target.value)} aria-label="Owner"
                  className="text-[12px] border border-line rounded-lg px-2 py-1 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200 max-w-[220px]">
                  <option value="">All owners</option>
                  {data.owners.slice().sort((a, b) => Number(!!facet.owner[b.ownerId]) - Number(!!facet.owner[a.ownerId]) || a.ownerName.localeCompare(b.ownerName)).map(o => <option key={o.ownerId} value={o.ownerId}>{o.ownerName} ({facet.owner[o.ownerId] || 0})</option>)}
                </select>
                </div>
                <div className="relative w-full sm:w-auto">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                  <input value={q} onChange={e => setQ(e.target.value)} placeholder="Guest, unit, code…"
                    className="text-[12px] border border-line rounded-lg pl-7 pr-2.5 py-1 w-full sm:w-48 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200" />
                </div>
                {(lens || fSource || fOwner || q || scope !== 'review') && (
                  <button onClick={() => { setScope('review'); setLens(''); setFSource(''); setFOwner(''); setQ('') }}
                    className="text-[11px] font-medium text-muted hover:text-ink underline">Clear all</button>
                )}
                {(lens || fSource || fOwner || q || scope !== 'all') && (
                  <span className="text-[11.5px] text-muted tabular-nums" title="What the filters return — every row is shown, in every owner, with the sections open">
                    {filtered.length} row{filtered.length === 1 ? '' : 's'} · {Object.keys(byOwner).length} owner{Object.keys(byOwner).length === 1 ? '' : 's'} · net {fmt(filtered.reduce((a, it) => a + it.net, 0))}
                  </span>
                )}
              </div>

              {/* owner sections — collapsed to totals by default; expanding shows the flagged
                  and open rows first, with the full statement one click further */}
              {worklistOwners(data.owners.filter(o => byOwner[o.ownerId] && byOwner[o.ownerId].length)).map(o => {
                const items = byOwner[o.ownerId]
                // Needs review opens straight onto its rows; Approved and Everything stay folded to the
                // owner totals until a tag, owner or search narrows them (1,250 open rows is not a view).
                const filterActive = !!(q.trim() || lens || fOwner || fSource || scope === 'review')
                const isOpen = expandedOwners[o.ownerId] !== undefined ? expandedOwners[o.ownerId] : filterActive
                const s = stats[o.ownerId] || { notes: 0, comments: 0 }
                const attention = items.filter(it => it.status !== 'done' || it.flags.some(f => f.severity !== 'info') || it.note || it.comments.length > 0)
                const showAll = !!showAllRows[o.ownerId] || filterActive
                const visible = showAll ? items : attention
                // Bucket the visible rows so approving one visibly moves it down into
                // "Approved & closed" and out of the pile that still needs working.
                const buckets = SECTIONS.map(sec => ({ ...sec, rows: visible.filter(it => it.status === sec.key) }))
                  .filter(b => b.rows.length > 0)
                return (
                  <div key={o.ownerId} className="rounded-2xl border border-line bg-white shadow-soft overflow-hidden">
                    <button onClick={() => setExpandedOwners(prev => ({ ...prev, [o.ownerId]: !isOpen }))}
                      className="w-full flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 text-left hover:bg-app/60">
                      {isOpen ? <ChevronDown size={15} className="text-muted shrink-0" /> : <ChevronRight size={15} className="text-muted shrink-0" />}
                      <span className="font-semibold text-ink text-[13.5px]">{o.ownerName}</span>
                      {!o.hasStatement && <Tag tone="amber" title="No statement generated for this owner">No stmt</Tag>}
                      {o.hasStatement && (() => { const b = tieBadge(o); return (
                        <span title={b.help} className={'text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ' + b.cls}>{b.text}</span>
                      ) })()}
                      {o.high > 0 && <span className={'text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ' + FLAG_CLS.high}>{o.high} high</span>}
                      {o.reviewFlags > 0 && <span className={'text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ' + FLAG_CLS.review}>{o.reviewFlags} flagged</span>}
                      {o.signOff && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">
                          <ShieldCheck size={11} /> Signed off · {shortWho(o.signOff.by)}
                        </span>
                      )}
                      {s.notes > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-800 bg-amber-50 ring-1 ring-inset ring-amber-200 px-1.5 py-0.5 rounded-full">
                          <StickyNote size={10} /> {s.notes}
                        </span>
                      )}
                      {s.comments > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-brand-700 bg-brand-50 ring-1 ring-inset ring-brand-200 px-1.5 py-0.5 rounded-full">
                          <MessageSquare size={10} /> {s.comments}
                        </span>
                      )}
                      <span className="ml-auto text-[12px] text-muted tabular-nums" title={(o.dueToOwner != null ? 'Payout ' + fmt(o.dueToOwner) + ' · ' : '') + 'Net ' + fmt(o.net) + ' · ' + items.length + ' row' + (items.length === 1 ? '' : 's')}>
                        {o.dueToOwner != null ? fmt(o.dueToOwner) : 'Net ' + fmt(o.net)} · {o.open ? o.open + ' open' : 'nothing open'}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="border-t border-line">
                        {buckets.map(b => {
                          const secKey = o.ownerId + '::' + b.key
                          // A filter opens whatever it lands rows in — the Approved and No-issues sections are
                          // shut by default only when nothing was asked for.
                          const shown = openSections[secKey] !== undefined ? openSections[secKey] : (filterActive || !b.collapsed)
                          return (
                            <div key={b.key} className="border-b border-line last:border-b-0">
                              <button onClick={() => setOpenSections(prev => ({ ...prev, [secKey]: !shown }))}
                                className="w-full flex items-center gap-2 px-4 py-1.5 text-left bg-app/40 hover:bg-app/70">
                                {shown ? <ChevronDown size={13} className="text-muted shrink-0" /> : <ChevronRight size={13} className="text-muted shrink-0" />}
                                <span className={'text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset ' + STATUS_CLS[b.key]}>{b.title}</span>
                                <span className="text-[11px] font-semibold text-ink" title={b.blurb}>{b.rows.length}</span>
                              </button>
                              {shown && <div className="divide-y divide-line">{b.rows.map(it => renderItem(it))}</div>}
                            </div>
                          )
                        })}
                        {visible.length === 0 && (
                          <div className="px-4 py-3 text-xs text-muted">Nothing flagged on this statement.</div>
                        )}
                        {!filterActive && attention.length < items.length && (
                          <button onClick={() => setShowAllRows(prev => ({ ...prev, [o.ownerId]: !showAllRows[o.ownerId] }))}
                            className="w-full px-4 py-2 text-left text-[11px] font-medium text-brand-700 hover:bg-app/60">
                            {showAllRows[o.ownerId]
                              ? 'Show issues only (' + attention.length + ')'
                              : 'Show all ' + items.length + ' rows (' + (items.length - attention.length) + ' with nothing flagged)'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}

              {filtered.length === 0 && (
                itemsPending
                  ? <div className="rounded-2xl border border-line bg-white p-4"><div className="text-[13px] text-muted">Loading the rows for {data.label}…</div><div className="mt-3 h-16 rounded-xl bg-app animate-pulse" /></div>
                  : <LeanEmpty>Nothing matches these filters{data.items.length === 0 ? ' — no statement line items found for ' + data.label : ''}.</LeanEmpty>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
