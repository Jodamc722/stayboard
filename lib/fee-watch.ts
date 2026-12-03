// THE BOOKING AUDIT (Jon, 2026-12-02): every booking made in the last 30 days, checked for a low
// cleaning fee, no tax, a low rate, a large promotion and a missing Revenue Fee. Flagged on the
// Listing desk, said in the leadership room with the leadership team tagged, and sent as a brief by
// email each morning. The rules, the math and the words are lib/fee-watch-rules.ts.
//
// Runs every two hours (app/api/cron/fee-watch) off the reservation mirror, which is five minutes
// behind Guesty, so a wrong fee on a channel is seen the same day and not twelve days later. Slack
// goes through the outbox as the event `booking_audit`, with its own switch in Users → Slack alerts.
// Jon asked for it by name, so it speaks through the master mute like the listing watch. The email
// goes from Jon's mailbox like the morning plans, to the people in the `fee_watch_email` setting.
// No model is called and Guesty is not called: this costs nothing to run.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { rollupBuilding } from './optimize-score'
import { pageRows } from './db-page'
import { getSettingFresh, setSetting } from './app-settings'
import { getSlackRules } from './slack-rules'
import { draft, ccLine } from './slack-queue'
import { sendGmail } from './gmail-send'
import { recordRun } from './automation-runs'
import { saveMemory, personSource, canonBuilding } from './eve/memory'
import { FEE_EXEMPT_KEY } from './admin-desk'
import { cleaningFeeOf } from './admin-desk-shared'
import { EXPEDIA_KEY, cleanState as expediaState } from './expedia-watch-rules'
import { pushedNet, FEE_WATCH_KEY, FEE_EMAIL_KEY, FEE_LEARN_KEY, cleanLearned, verdictLesson, type Verdict, cleanState, cleanEmail, serviceOf, invoiceOf, study, decide, emailDue, nextState, watchMessage, briefSubject, briefHtml, historyStart, addDays, type FBooking, type FStudy } from './fee-watch-rules'

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
const SENDER = 'jon@stay-hospitality.com'
const etDay = (d: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const etHour = (d: Date = new Date()) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(d)) % 24
const str = (v: any) => (v == null ? '' : String(v)).trim()
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

async function bookings(today: string): Promise<FBooking[]> {
  const sb = supabaseAdmin()
  // The last 90 days: 30 are audited, the rest say what each listing usually books at. A day early,
  // so a booking made late on the first evening (Eastern) is not lost to the UTC date.
  const fromIso = new Date(addDays(historyStart(today), -1) + 'T00:00:00Z').toISOString()
  const [res, lst, exempt, xraw] = await Promise.all([
    // Confirmed only: a canceled booking charged nobody, and Guesty's "closed" Airbnb rows are $0 shells.
    pageRows<any>((a, b) => sb.from('guesty_reservations').select('id, listing_id, source, nights, created_at, check_in, confirmation_code, fee:raw->money->fareCleaning, adj:raw->money->fareAccommodationAdjusted, gross:raw->money->fareAccommodation, tax:raw->money->totalTaxes, hsf:raw->money->hostServiceFee, items:raw->money->invoiceItems')
      .gte('created_at', fromIso).eq('status', 'confirmed').order('id').range(a, b)),
    pageRows<any>((a, b) => sb.from('guesty_listings').select('id, title, nickname, building, rawPrices:raw->prices, rawFinFee:raw->financials->cleaningFee, city:raw->address->>city').order('id').range(a, b)),
    getSettingFresh<Record<string, any>>(FEE_EXEMPT_KEY, {}).catch(() => ({} as Record<string, any>)),
    // The promotion Expedia names in each booking's notes, as the Expedia watch last read it.
    getSettingFresh<unknown>(EXPEDIA_KEY, null).catch(() => null),
  ])
  const notePromo = expediaState(xraw).cache
  const L = new Map<string, { name: string; building: string; fee: number | null; city: string }>()
  for (const l of lst.rows) { const name = str(l.nickname) || str(l.title); L.set(str(l.id), { name, building: rollupBuilding(l.building, name), fee: cleaningFeeOf(l.rawPrices, l.rawFinFee), city: str(l.city) }) }
  const out: FBooking[] = []
  for (const r of res.rows) {
    const id = str(r.id), listingId = str(r.listing_id), l = L.get(listingId)
    if (!l || !r.created_at) continue
    const inv = invoiceOf(r.items), hasItems = Array.isArray(r.items) && r.items.length > 0
    const b: FBooking = { id, code: str(r.confirmation_code), listingId, name: l.name, building: l.building || 'Unassigned', source: str(r.source), day: etDay(new Date(r.created_at)), checkIn: str(r.check_in).slice(0, 10), nights: num(r.nights), charged: num(r.fee), service: serviceOf(r.items), listingFee: l.fee }
    if ((exempt || {})[listingId]) b.exempt = true
    if (l.city) b.city = l.city
    if (r.adj != null || r.gross != null) { b.fare = r.adj != null ? num(r.adj) : num(r.gross); b.fareGross = r.gross != null ? num(r.gross) : b.fare }
    if (r.tax != null) b.tax = num(r.tax)
    // Pushed vs netted (Jon: "we are trying to net about the amount we push"): the Guesty rate before the
    // channel markup, less our own length-of-stay discount, plus cleaning; against the marked-up rate
    // after every discount, plus cleaning, less the channel's fee.
    if (r.adj != null && r.gross != null && r.hsf != null && hasItems) { const pn = pushedNet({ gross: num(r.gross), adjusted: num(r.adj), los: inv.los, cleaning: num(r.fee) + (b.service || 0), feeMarkup: inv.feeMarkup, listingFee: l.fee, channelFee: num(r.hsf) }); b.pushed = pn.pushed; b.net = pn.net }
    if (hasItems) { b.promo = inv.promo; b.promoName = inv.promoName; b.revFee = inv.revFee }
    if (notePromo[id]) b.notePromo = notePromo[id]
    out.push(b)
  }
  return out
}

export type FeeRun = { ok: boolean; posted: boolean; why: string; email?: string; study?: FStudy; preview?: string; brief?: { subject: string; to: string[]; html: string }; error?: string }

/** One pass. `dry` posts nothing, sends nothing and changes nothing: it returns the picture, the Slack message and the email as they would read now. */
export async function runFeeWatch(opts: { dry?: boolean; by?: string } = {}): Promise<FeeRun> {
  const started = Date.now(), by = opts.by || 'fee-watch'
  try {
    const now = new Date(), today = etDay(now), nowIso = now.toISOString()
    const [all, rules, raw, eraw, lraw] = await Promise.all([bookings(today), getSlackRules(), getSettingFresh<unknown>(FEE_WATCH_KEY, null), getSettingFresh<unknown>(FEE_EMAIL_KEY, null), getSettingFresh<unknown>(FEE_LEARN_KEY, null)])
    const state = cleanState(raw), mail = cleanEmail(eraw)
    const s = study(all, today, cleanLearned(lraw))
    const d = decide(s, state, today)
    const channelId = rules.leadershipChannel || rules.opsChannel || rules.defaultChannel || rules.firehose
    const audience = rules.leadership.length ? rules.leadership : rules.core
    const { body, summary } = watchMessage(s, d.fresh, APP_URL, ccLine(audience))
    // "New" in the email is whatever was booked since the last brief; the first one lists the last two days.
    const since = state.emailDay ? state.emailDay : addDays(today, -1)
    const brief = { subject: briefSubject(s), to: mail.to, html: briefHtml(s, APP_URL, since) }
    if (opts.dry) return { ok: true, posted: false, why: d.post ? 'would post: ' + d.why : d.why, email: emailDue(state, mail, today, etHour(now)) ? 'would send to ' + mail.to.length : 'not due', study: s, preview: s.flags.length ? body : '', brief }
    let posted = false, why = d.why
    if (d.post) {
      if (!channelId) why = 'no leadership channel set'
      else {
        const res = await draft({
          eventKey: 'booking_audit',
          // New flags get their own message; the Monday recap is one per day.
          groupKey: 'audit:' + today + ':' + (d.fresh.length ? 'new:' + d.fresh.slice().sort().join(',').slice(0, 120) : 'weekly'),
          channelId, body, summary, audience, itemCount: s.flags.length,
        }, rules)
        posted = !!(res as any).ok
        if (!posted) why = String((res as any).reason || 'not sent')
      }
    }
    let emailed = false, email = 'not due'
    if (emailDue(state, mail, today, etHour(now))) {
      const r = await sendGmail({ fromEmail: SENDER, to: mail.to, subject: brief.subject, html: brief.html, source: 'booking-audit' }).catch((e: any) => ({ ok: false, error: String(e?.message || e) }))
      emailed = r.ok
      email = r.ok ? 'sent to ' + mail.to.length : 'failed: ' + str(r.error).slice(0, 120)
    } else if (!mail.auto) email = 'off'
    const next = nextState(s, state, today, nowIso, posted, emailed)
    if (email.startsWith('failed')) next.lastError = email
    await setSetting(FEE_WATCH_KEY, next, by)
    // AWAITED (2026-12-03). Fire-and-forget lost the receipt on three of the first five runs: the
    // function returned and was frozen before the insert left. A run nobody can see is a run nobody trusts.
    await recordRun({ name: 'fee-watch', ok: !email.startsWith('failed'), itemCount: s.flags.length, detail: { looked: s.looked, issues: s.flags.length, bookings: s.bookings, counts: s.counts, short: s.short, fresh: d.fresh.length, groups: s.groups.slice(0, 8).map(g => g.kind + ' ' + g.building + ' ' + g.channel + ' ' + g.n), posted, why, email }, error: email.startsWith('failed') ? email : null, ms: Date.now() - started })
    return { ok: true, posted, why, email, study: s }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    if (!opts.dry) await recordRun({ name: 'fee-watch', ok: false, itemCount: 0, detail: null, error, ms: Date.now() - started })
    return { ok: false, posted: false, why: '', error }
  }
}

/** What the Listing desk shows: the last picture the audit drew, and when. */
export async function feeDeskView(): Promise<{ study: FStudy; at: string | null } | null> {
  try {
    const rawSt = await getSettingFresh<any>(FEE_WATCH_KEY, null)
    const st = cleanState(rawSt)
    // When the picture was last drawn, by the cron or by this page.
    const drawn = [st.lastRun, rawSt && typeof rawSt === 'object' ? rawSt.drawnAt : null].map(v => Date.parse(String(v || ''))).filter(Number.isFinite).sort((a, b) => b - a)[0] || 0
    // NEVER AN EMPTY DESK WHILE THE CRON HAS NOT COME ROUND (2026-12-02: the audit went live at 10pm,
    // its first run was due at 11:23pm, and until then the desk showed nothing at all, as if nothing
    // had been built). With no picture yet, or one over three hours old, it is drawn now from the
    // bookings and kept. What was said in Slack and the email day do not move: only the cron speaks.
    const stale = !st.last || Date.now() - drawn > 3 * 3600_000
    if (stale) {
      const today = etDay(), nowIso = new Date().toISOString()
      const [all, lraw] = await Promise.all([bookings(today), getSettingFresh<unknown>(FEE_LEARN_KEY, null)])
      const s = study(all, today, cleanLearned(lraw))
      await setSetting(FEE_WATCH_KEY, { ...st, last: s, lastRun: st.lastRun || null, drawnAt: nowIso }, 'admin-desk').catch(() => null)
      return { study: s, at: nowIso }
    }
    return { study: st.last as FStudy, at: drawn ? new Date(drawn).toISOString() : st.lastRun }
  } catch { return null }
}

/**
 * A person's word on one line of the audit (kind|building|channel): Real, Expected or False alarm with
 * a sentence why, or that it was fixed today. Saved in the `fee_watch_learned` setting, taught to Eve
 * as a rule (a verdict only), and the desk's picture is redrawn at once. Posts nothing to Slack.
 */
export async function learnFromDesk(input: { key: string; verdict?: Verdict | null; note?: string; fixed?: boolean | null }, by: string): Promise<{ ok: boolean; error?: string; taught?: boolean }> {
  const key = str(input.key)
  if (key.split('|').length !== 3) return { ok: false, error: 'Unknown line.' }
  const cur = cleanLearned(await getSettingFresh<unknown>(FEE_LEARN_KEY, null))
  const row = { ...(cur[key] || { key }) }
  const note = str(input.note).slice(0, 400), nowIso = new Date().toISOString()
  let lesson = ''
  if (input.verdict === null) { delete row.verdict; delete row.note; delete row.by; delete row.at }
  else if (input.verdict) { row.verdict = input.verdict; row.note = note; row.by = by; row.at = nowIso; lesson = verdictLesson(key, input.verdict, note) }
  if (input.fixed === false) { delete row.fixedAt; delete row.fixedBy; delete row.fixNote }
  else if (input.fixed) { row.fixedAt = etDay(); row.fixedBy = by; row.fixNote = note }
  const next = { ...cur }
  if (row.verdict || row.fixedAt) next[key] = row; else delete next[key]
  const saved = await setSetting(FEE_LEARN_KEY, next, by)
  if (!saved.ok) return { ok: false, error: saved.error || 'That did not save.' }
  let taught = false
  if (lesson) {
    const who = personSource(by, 8)
    const building = key.split('|')[1]
    const m = await saveMemory({ kind: 'rule', text: lesson, scope: canonBuilding(building) ? building : 'global', weight: who.weight, source: who.source, created_by: by, evidence: { from: 'booking-audit', line: key, verdict: input.verdict } }).catch(() => ({ ok: false }))
    taught = !!m.ok
  }
  // Redraw the desk's picture with the new word in it. The seen list and the days do not move.
  try {
    const today = etDay(), st = cleanState(await getSettingFresh<unknown>(FEE_WATCH_KEY, null))
    st.last = study(await bookings(today), today, next)
    await setSetting(FEE_WATCH_KEY, st, by)
  } catch {}
  return { ok: true, taught }
}
