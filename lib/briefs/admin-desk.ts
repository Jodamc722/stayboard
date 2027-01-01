// ADMIN MORNING (Jon, 2026-11-19: "Let's also have an admin brief, this needs to be sent to Bernadette,
// Suleman and Karla each day. This should show top issues, channels not connected, listing optimizations,
// bad reviews we should attempt to remove based on smart understanding, meaning is it fightable, prep work
// for statements"). REBUILT 2026-12-31 as a to-do list in the Stay look: this file gathers the facts, and
// lib/briefs/admin-brief-rules.ts (pure, tested) decides what is work today and draws the email.
//   channels / fees / optimizations   lib/admin-desk (the same rows /admin draws)
//   reviews                           guesty_reviews + review_drafts; removal requests judged below
//   claims                            the claims board: deadlines, and money nobody confirmed
//   statements                        lib/owner-audit (stays with no fees on the folio)
// app_settings 'admin_brief': { who: { listings, reviews, claims, statements }, skipListings: [listingId] }.
// A listing in skipListings is left out of every line (someone is handling it outside this email).
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { buildAdminDesk } from '@/lib/admin-desk'
import { noCleaningFee, optimizeState, isTestListing, daysSince, NOT_FOR_SALE, type AdminRow } from '@/lib/admin-desk-shared'
import { removalGrounds, type RemovalGround } from '@/lib/review-playbook'
import { isLowReview } from '@/lib/review-scale'
import { isVendorManaged, unitLabel } from '@/lib/segments'
import { getSetting } from '@/lib/app-settings'
import { pageRows } from '@/lib/db-page'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from './field-recap'
import { buildScorecards, briefTiles, type Scorecards } from '@/lib/scorecards'
import { buildAdminEmail, maskFacts, needsHold, prepMonth, plainUnit, addDays, WHO, type AdminFacts, type OffUnit, type LowReply, type HoldReply, type ClaimDue, type Who } from './admin-brief-rules'

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app'
const str = (v: any) => (v == null ? '' : String(v)).trim()
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').trim().split(/\s+/).length
const etDay = (iso: any) => { const d = new Date(str(iso)); return isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }
const nameOf = (name: string, building?: string | null) => plainUnit(unitLabel(name, building))

type Fightable = { id: string; listingId: string; unit: string; guest: string; rating: any; channel: string; date: string; strong: boolean; ground: string; quote: string; evidence: string; by: 'model' | 'keywords' }
const chanName = (c: string) => /airbnb/i.test(c) ? 'Airbnb' : /booking/i.test(c) ? 'Booking.com' : /vrbo|homeaway/i.test(c) ? 'Vrbo' : /expedia/i.test(c) ? 'Expedia' : /google/i.test(c) ? 'Google' : (c || 'Direct')

// IS IT FIGHTABLE (Jon, 2026-11-19: "bad reviews we should attempt to remove based on smart understanding,
// meaning is it fightable"). Keyword matching alone called a flooded entrance "off topic" and a slow reply
// "retaliation". So the morning's low reviews are read once by the model against what each channel will
// actually remove, and the keyword grounds are only the fallback when the model is unavailable. The
// verdict is kept for the day so a preview, a test and the 7:01 send agree and pay once.
const REMOVAL_SYSTEM = `You review low guest reviews for a short-term rental manager and decide whether each one could realistically be REMOVED by the booking channel. Be strict: channels remove very few reviews.

What a channel removes:
- Airbnb (Reviews Policy): the review is not about the stay (irrelevant, about Airbnb itself, weather, the city, something outside the host's control and unrelated to the listing); the guest never stayed or cancelled; retaliation or coercion (the guest demanded money or threatened a bad review, or the review answers a reported rule violation, damage claim or eviction); a competitor or conflict of interest; content that breaks the content policy (discrimination, threats, profanity aimed at a person, private information such as full names, phone numbers, addresses).
- Booking.com: only for inappropriate content (profanity, personal data, discrimination), a review that is not about the stay, a guest who did not stay (no-show, cancelled), or fraud. It does not remove a review for being unfair or wrong.
- Vrbo: only first-hand stays; removes content-guideline breaches (profanity, personal data, discrimination), reviews not about the property or stay, and reviews by guests who did not stay.

What is NOT removable: a harsh, unfair, exaggerated or factually disputed complaint about cleanliness, noise, smell, maintenance, access, communication, the building, parking or a refund that was simply declined. A problem at the property, even one caused by weather (a flooded entrance, a power cut), is about the stay.

For each review answer:
- "file": the text itself shows a policy breach. Worth filing today.
- "proof": a breach is plausible but only holds with evidence the manager would have to produce (a message thread, a claim, a no-arrival record).
- "no": a fair or merely harsh complaint. Reply and fix.

Reply with ONLY a JSON array, one object per review, in order: {"i": <number>, "verdict": "file"|"proof"|"no", "ground": "<the policy ground in under 12 words, or empty>", "quote": "<the exact words from the review that show it, under 30 words, or empty>", "evidence": "<what a person must attach, under 20 words, or empty>"}`

/** Low reviews of the last 30 days, each judged against its channel's removal rules. */
async function removalCandidates(): Promise<{ list: Fightable[]; lowTotal: number; by: 'model' | 'keywords' }> {
  const sb = supabaseAdmin()
  const since = new Date(Date.now() - 30 * 86400000).toISOString()
  const { data } = await sb.from('guesty_reviews')
    .select('id, listing_id, rating, content, channel, guest_name, created_at, dismissed, removed_at, excluded_from_score, priv:raw->rawReview->>private_feedback')
    .gte('created_at', since).order('created_at', { ascending: false }).limit(1000)
  const low = ((data || []) as any[]).filter(r => !r.dismissed && !r.removed_at && !r.excluded_from_score && isLowReview(r.rating, r.channel))
  const ids = Array.from(new Set(low.map(r => str(r.listing_id)).filter(Boolean)))
  const names: Record<string, string> = {}
  if (ids.length) {
    const { data: ls } = await sb.from('guesty_listings').select('id,nickname,title').in('id', ids.slice(0, 300))
    for (const l of ((ls || []) as any[])) names[str(l.id)] = str(l.nickname) || str(l.title)
  }
  const base = (r: any) => ({ id: str(r.id), listingId: str(r.listing_id), unit: names[str(r.listing_id)] || 'Unit', guest: str(r.guest_name) || 'Guest', rating: r.rating, channel: str(r.channel), date: str(r.created_at) })
  const sorted = (list: Fightable[]) => list.sort((a, b) => Number(b.strong) - Number(a.strong) || b.date.localeCompare(a.date))

  // The model's read, once a day.
  const withText = low.filter(r => str(r.content).length >= 20).slice(0, 45)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const sig = today + ':' + withText.map(r => str(r.id)).join(',')
  let verdicts: Record<string, { verdict: string; ground: string; quote: string; evidence: string }> | null = null
  try {
    const saved = await getSetting<any>('admin_brief_removal', null)
    if (saved && saved.sig === sig && saved.verdicts) verdicts = saved.verdicts
  } catch { /* judge again */ }
  if (!verdicts && withText.length && process.env.ANTHROPIC_API_KEY) {
    try {
      const { modelPairFor } = await import('@/lib/ai-models')
      const { anthropicMessages, textOf } = await import('@/lib/anthropic-call')
      const { model, fallback } = await modelPairFor('review-removal')
      const user = withText.map((r, i) => `#${i + 1} · ${chanName(str(r.channel))} · rating ${r.rating}\nPUBLIC: ${str(r.content).replace(/\s+/g, ' ').slice(0, 700)}${r.priv ? `\nPRIVATE TO HOST: ${str(r.priv).replace(/\s+/g, ' ').slice(0, 300)}` : ''}`).join('\n\n')
      const res = await anthropicMessages(process.env.ANTHROPIC_API_KEY as string, { model, max_tokens: 3500, system: REMOVAL_SYSTEM, messages: [{ role: 'user', content: user }] }, fallback, 'review-removal')
      const raw = res.ok ? str(textOf(res.data)) : ''
      const arr = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1))
      if (Array.isArray(arr) && arr.length) {
        verdicts = {}
        for (const v of arr) { const r = withText[Number(v?.i) - 1]; if (r) verdicts[str(r.id)] = { verdict: str(v.verdict), ground: str(v.ground), quote: str(v.quote), evidence: str(v.evidence) } }
        try { const { setSetting } = await import('@/lib/app-settings'); await setSetting('admin_brief_removal', { sig, at: new Date().toISOString(), verdicts }, 'admin-brief') } catch { /* judged, just not kept */ }
      }
    } catch { verdicts = null }
  }
  if (verdicts) {
    const list: Fightable[] = []
    for (const r of withText) {
      const v = verdicts[str(r.id)]
      if (!v || (v.verdict !== 'file' && v.verdict !== 'proof') || !v.ground) continue
      list.push({ ...base(r), strong: v.verdict === 'file', ground: v.ground, quote: v.quote, evidence: v.evidence, by: 'model' })
    }
    return { list: sorted(list), lowTotal: low.length, by: 'model' }
  }
  // Fallback: the keyword grounds the Reviews page shows.
  const list: Fightable[] = []
  for (const r of low) {
    const grounds: RemovalGround[] = removalGrounds({ rating: r.rating, content: r.content, channel: r.channel, guest: r.guest_name, created_at: r.created_at, privateFeedback: r.priv || null })
    if (!grounds.length) continue
    const g = grounds[0]
    list.push({ ...base(r), strong: g.strength === 'worth filing', ground: g.label, quote: g.matched, evidence: g.evidence, by: 'keywords' })
  }
  return { list: sorted(list), lowTotal: low.length, by: 'keywords' }
}

async function statementPrep(): Promise<{ month: string; label: string; statements: number; review: number; action: number; prepOpen: number; signedOff: number; open: any[] } | null> {
  const { getAuditMonths, getAudit } = await import('@/lib/owner-audit-cache')
  const { defaultAuditMonth, prevMonthUnsigned } = await import('@/lib/owner-audit')
  const months = await getAuditMonths()
  const et = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const [y, m] = et.slice(0, 7).split('-').map(Number)
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)
  const prevUnsigned = Number(et.slice(8, 10)) <= 10 ? await prevMonthUnsigned(prev).catch(() => false) : false
  const month = prepMonth(et, defaultAuditMonth(months, { prevUnsigned }), { month: prev, statements: months.find(x => x.m === prev)?.statements || 0, unsigned: prevUnsigned })
  if (!month) return null
  const d: any = await getAudit(month)
  const resolved = (p: any) => p.splitDone || (p.cleaningAmt != null && p.rmAmt != null) || !!p.saved
  const open = ((d.prep || []) as any[]).filter(p => !resolved(p)).sort((a, b) => str(a.checkIn).localeCompare(str(b.checkIn)))
  return { month, label: str(d.label) || month, statements: Number(d.totals?.statements) || 0, review: Number(d.totals?.review) || 0, action: Number(d.totals?.action) || 0, prepOpen: open.length, signedOff: Number(d.totals?.signedOff) || 0, open }
}

const MAJORS = ['airbnb2', 'bookingCom', 'homeaway2', 'expedia'] as const
const scoreOf = (rating: any, channel: string) => /booking/i.test(channel) ? `${Number(rating)}/10` : `${Number(rating)}-star`

/** Nights of the next 14 with a confirmed stay, per listing. */
async function bookedNext14(ids: string[], today: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  if (!ids.length) return out
  const end = addDays(today, 14), sb = supabaseAdmin(), nights: Record<string, Set<string>> = {}
  const { rows, truncated } = await pageRows<any>((a, b) => sb.from('guesty_reservations').select('id, listing_id, check_in, check_out')
    .in('listing_id', ids).in('status', ['confirmed', 'checked_in']).lt('check_in', end).gt('check_out', today).order('id').range(a, b))
  if (truncated) throw new Error('reservations: the read stopped early')
  for (const id of ids) nights[id] = new Set()
  for (const r of rows) {
    const ci = str(r.check_in).slice(0, 10), co = str(r.check_out).slice(0, 10)
    for (let d = ci > today ? ci : today; d < co && d < end; d = addDays(d, 1)) nights[str(r.listing_id)]?.add(d)
  }
  for (const id of ids) out[id] = nights[id].size
  return out
}

/** Reviews of the last 30 days nobody has answered: the low ones with their words, the rest counted. */
async function repliesOwed(rows: Map<string, AdminRow>): Promise<{ low: LowReply[]; hold: HoldReply[]; other: number }> {
  const sb = supabaseAdmin()
  const { data, error } = await sb.from('guesty_reviews').select('id, listing_id, rating, channel, content, created_at, dismissed, removed_at')
    .eq('has_reply', false).gte('created_at', new Date(Date.now() - 30 * 86400000).toISOString()).order('created_at', { ascending: true }).limit(500)
  if (error) throw new Error('reviews: ' + error.message)
  const all = ((data || []) as any[]).filter(r => !r.dismissed && !r.removed_at && r.rating != null && rows.has(str(r.listing_id)))
  const held = all.filter(r => needsHold(str(r.content))), owed = all.filter(r => !needsHold(str(r.content)))
  const low = owed.filter(r => isLowReview(Number(r.rating), r.channel))
  const drafts: Record<string, any> = {}
  if (low.length) {
    const { data: ds } = await sb.from('review_drafts').select('review_id, held_reason, posted_at').in('review_id', low.map(r => str(r.id)))
    for (const d of (ds || []) as any[]) drafts[str(d.review_id)] = d
  }
  return {
    other: owed.length - low.length,
    hold: held.map(r => { const row = rows.get(str(r.listing_id)) as AdminRow; return { id: str(r.id), unit: nameOf(row.name, row.building), channel: chanName(str(r.channel)), score: scoreOf(r.rating, str(r.channel)), date: etDay(r.created_at) } }),
    low: low.map(r => {
      const row = rows.get(str(r.listing_id)) as AdminRow, d = drafts[str(r.id)]
      return { id: str(r.id), unit: nameOf(row.name, row.building), channel: chanName(str(r.channel)), score: scoreOf(r.rating, str(r.channel)), date: etDay(r.created_at), quote: str(r.content), draft: !d ? 'none' as const : /jon/i.test(str(d.held_reason)) ? 'held' as const : 'ready' as const }
    }),
  }
}

async function claimsWork(skip: Set<string>): Promise<{ due: ClaimDue[]; unconfirmed: AdminFacts['claimsUnconfirmed'] }> {
  const { data, error } = await supabaseAdmin().from('claims')
    .select('id, stage, property, unit_no, listing_id, channel, summary, deadline_on, submitted_on, amount_paid, payment_verified, claim_items(receipt_url)')
    .is('deleted_at', null).in('stage', ['draft', 'review', 'ready', 'settle']).limit(1000)
  if (error) throw new Error('claims: ' + error.message)
  const all = ((data || []) as any[]).filter(c => !skip.has(str(c.listing_id)))
  const due = all.filter(c => c.stage !== 'settle' && str(c.deadline_on)).map(c => {
    const items = Array.isArray(c.claim_items) ? c.claim_items : []
    return { id: str(c.id), unit: nameOf([str(c.property), str(c.unit_no)].filter(Boolean).join(' ')).replace(/^the\s+/i, ''), channel: chanName(str(c.channel)), what: str(c.summary), deadline: str(c.deadline_on).slice(0, 10), receipt: items.length > 0 && items.every((i: any) => str(i.receipt_url)), approved: c.stage === 'ready' }
  }).sort((a, b) => a.deadline.localeCompare(b.deadline))
  const paid = all.filter(c => c.stage === 'settle' && Number(c.amount_paid) > 0 && c.payment_verified !== true)
  return { due, unconfirmed: { n: paid.length, total: paid.reduce((s, c) => s + Number(c.amount_paid), 0), oldest: paid.map(c => str(c.submitted_on).slice(0, 10)).filter(Boolean).sort()[0] || null } }
}

export async function buildAdminBrief(): Promise<{ subject: string; html: string; words: number; counts: Record<string, number> }> {
  const unread: string[] = []
  const safe = async <X,>(what: string, p: Promise<X>, empty: X): Promise<X> => { try { return await p } catch { unread.push(what); return empty } }
  // Read straight, not through getSetting (it falls back quietly): without this row a listing someone asked to
  // keep out of the email could be in it, so a failed read stops the send and the route reports it.
  const { data: cfgRows, error: cfgErr } = await supabaseAdmin().from('app_settings').select('value').eq('key', 'admin_brief').limit(1)
  if (cfgErr) throw new Error('admin_brief setting: ' + cfgErr.message)
  const cfgRaw: any = (cfgRows || [])[0]?.value
  const cfg = ((typeof cfgRaw === 'string' ? JSON.parse(cfgRaw) : cfgRaw) || {}) as { who?: Partial<Who>; skipListings?: string[] }
  const skip = new Set((Array.isArray(cfg.skipListings) ? cfg.skipListings : []).map(str))
  const desk = await buildAdminDesk()
  const today = etDay(new Date().toISOString())
  // Ours to sell: active, not the test unit, not Botanica (its guests live in Cloudbeds, and a vendor runs it).
  const live = (desk.rows as AdminRow[]).filter(r => r.active && !isTestListing(r.name) && !isVendorManaged(r.building, r.name) && !skip.has(r.id))
  const byId = new Map(live.map(r => [r.id, r] as const))
  const isSold = (r: AdminRow) => (r.perf?.bookings90 || 0) > 0 || MAJORS.some(k => !!r.channels[k]?.lastBookingAt)

  const offRows = live.filter(r => MAJORS.some(k => r.channels[k] && NOT_FOR_SALE.indexOf(r.channels[k].verdict) >= 0))
  const never = live.filter(r => isSold(r) && optimizeState(r, today) === 'never')
  const NO_PREP = null as Awaited<ReturnType<typeof statementPrep>>
  const [booked, replies, claims, prep, rem, filed, cards] = await Promise.all([
    safe('nights booked', bookedNext14(Array.from(new Set(offRows.concat(never).map(r => r.id))), today), null as Record<string, number> | null),
    safe('review replies', repliesOwed(byId), { low: [], hold: [], other: 0 } as { low: LowReply[]; hold: HoldReply[]; other: number }),
    safe('claims', claimsWork(skip), { due: [], unconfirmed: { n: 0, total: 0, oldest: null } } as Awaited<ReturnType<typeof claimsWork>>),
    safe('statement fees', statementPrep(), NO_PREP),
    safe('review removals', removalCandidates(), { list: [] as Fightable[], lowTotal: 0, by: 'keywords' as const } as Awaited<ReturnType<typeof removalCandidates>>),
    safe('removal requests already filed', (async () => {
      const { data, error } = await supabaseAdmin().from('review_cases').select('review_id').not('removal_filed_at', 'is', null).limit(1000)
      if (error) throw error
      return new Set(((data || []) as any[]).map(r => str(r.review_id)))
    })(), new Set<string>()),
    // A slow read drops yesterday's numbers and the rest still sends.
    Promise.race([buildScorecards().catch(() => null), new Promise<null>(r => setTimeout(() => r(null), 40_000))]) as Promise<Scorecards | null>,
  ])
  // A combined home closes when a half sells, so its own calendar says nothing (admin-desk-shared isCombined).
  const nights = (r: AdminRow): number | null => r.perf?.combined || !booked ? null : booked[r.id] ?? null
  const off: OffUnit[] = offRows.flatMap(r => MAJORS.filter(k => r.channels[k] && NOT_FOR_SALE.indexOf(r.channels[k].verdict) >= 0).map(k => ({
    id: r.id, unit: nameOf(r.name, r.building), channel: k, verdict: r.channels[k].verdict as OffUnit['verdict'],
    since: r.channels[k].since ? etDay(r.channels[k].since) || null : null, booked14: nights(r), combined: !!r.perf?.combined, sold: isSold(r),
  })))
  // Worth a line: a clear breach until it is filed; one that needs proof only while it is new, so the same
  // review is never the news ten mornings running (it was, through December).
  const disputes = rem.list.filter(d => byId.has(d.listingId) && !filed.has(d.id) && !replies.hold.some(h => h.id === d.id) && !needsHold(d.quote) && (d.strong || (rem.by === 'model' && (daysSince(d.date, today) ?? 99) <= 2)))
  const facts: AdminFacts = {
    today, site: APP_URL, off,
    noCleaningFee: live.filter(noCleaningFee).map(r => nameOf(r.name, r.building)),
    lowReplies: replies.low, holdReplies: replies.hold, otherReplies: replies.other,
    claims: claims.due, claimsUnconfirmed: claims.unconfirmed,
    noFeeStays: prep ? prep.open.filter((p: any) => p.noFees).map((p: any) => ({ unit: nameOf(str(p.unit)), guest: str(p.guest), checkIn: str(p.checkIn), checkOut: str(p.checkOut), channel: chanName(str(p.source)) })) : [],
    statementKey: prep?.month, statementMonth: prep ? prep.label.replace(/\s+\d{4}$/, '') : '',
    disputes: disputes.map(d => ({ id: d.id, unit: nameOf(d.unit), score: scoreOf(d.rating, d.channel), channel: chanName(d.channel), date: etDay(d.date), ground: d.ground, quote: d.quote, evidence: d.evidence })),
    refresh: {
      // A unit in today's list is already in hand; the emptiest calendars have the most to gain.
      next: never.filter(r => !offRows.includes(r)).map(r => ({ unit: nameOf(r.name, r.building), booked14: nights(r) })).sort((a, b) => (a.booked14 ?? 99) - (b.booked14 ?? 99) || a.unit.localeCompare(b.unit)).slice(0, 5),
      never: never.length, due: live.filter(r => ['low', 'stale'].indexOf(optimizeState(r, today)) >= 0).length,
    },
    done: cards ? briefTiles(cards.yesterday.teams.admin, ['optimized', 'answered', 'channels', 'claims', 'removals', 'guidebooks'], { optimized: 'Listings refreshed', answered: 'Reviews answered', channels: 'Channels connected', claims: 'Claims filed', removals: 'Removals requested', guidebooks: 'Guidebooks approved' }).filter(t => /^\d+$/.test(t.value)).map(t => ({ label: t.label, value: t.value })) : [],
    unread,
  }
  const e = buildAdminEmail(maskFacts(facts, s => noCodes(cleanText(s) || '')), { ...WHO, ...(cfg.who || {}) })
  return { subject: e.subject, html: e.html, words: words(e.html), counts: { todo: e.todo, fresh: e.fresh, off: off.length, lowReplies: replies.low.length, claims: claims.due.length, noFees: facts.noFeeStays.length, unread: unread.length } }
}
