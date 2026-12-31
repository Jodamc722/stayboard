// AUTO-POSTING REVIEW REPLIES (Jon via Hospitality, 2026-12-10). Runs from the review sync, right after the
// drafts are written (lib/review-autodraft). The rules are in lib/review-autopost-rules.ts; this file reads
// the waiting drafts, posts the ones that pass through the same path a person's click uses
// (lib/review-reply postReviewReply), and marks the ones that stay drafts (held_reason) for /reviews.
// No Slack note about held drafts (Jon 2026-12-10 via Hospitality: "Dont need this at all").
//
// SHIPS OFF. app_settings review_autopost = { on:false, minStars:3, holdMinutes:60, dailyCap:15 }. Only Jon
// turns it on (/api/reviews/autopost is owner-only for on/off). Anyone with edit on Reviews can pause it.
// While it is off or paused nothing is posted; drafts for reviews rated below minStars are still marked held on /reviews.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { lintReply, styleFlags } from './review-playbook'
import { postReviewReply } from './review-reply'
import { codeNearDigits, looksLikeDoorCode } from './eve/redact'
import { AUTOPOST_KEY, AUTOPOST_LOG_KEY, autopostVerdict, isForJon, retryable, unknownOutcome, blockedByEarlierPost, POST_FAILED, POST_UNKNOWN, LEGAL_HOLD, LEGAL_HOLDS_KEY, cleanLegalHolds, legalVerdict, cleanSettings, pushLog, startOfDayET, type AutopostLogEntry, type AutopostSettings } from './review-autopost-rules'

const str = (v: any) => (v == null ? '' : String(v))
// PER RUN (Remi 2026-12-13): the run is once a day now (16:46 UTC, Jon 12-12 "once a day"), so a per-run cap below the
// daily cap left eligible drafts behind every day (5 posted, 4 left on Dec 13). The run posts up to the daily cap; the
// time budget and the 429 stop still end it early, and the next day picks up the rest.


export async function readAutopost(): Promise<AutopostSettings> {
  return cleanSettings(await getSettingFresh<any>(AUTOPOST_KEY, {}).catch(() => ({})))
}
export async function readAutopostLog(): Promise<AutopostLogEntry[]> {
  const v = await getSettingFresh<any>(AUTOPOST_LOG_KEY, []).catch(() => [])
  return Array.isArray(v) ? v : []
}
export async function postedTodayCount(now = Date.now()): Promise<number> {
  const { count } = await supabaseAdmin().from('review_drafts').select('review_id', { count: 'exact', head: true })
    .eq('source', 'autopost').gte('posted_at', startOfDayET(now))
  return count || 0
}

// ONE RUN AT A TIME (Vic 12-11): the review sync and the hourly cron both call autopostReviews. A short lease in
// app_settings, taken with a conditional write, keeps two runs from posting the same draft.
const LOCK_KEY = 'review_autopost_lock'
async function takeLock(ms: number): Promise<string | null> {
  const db = supabaseAdmin()
  const nowIso = new Date().toISOString(), until = new Date(Date.now() + ms).toISOString()
  const ins = await db.from('app_settings').upsert({ key: LOCK_KEY, value: until, updated_by: 'review-autopost' }, { onConflict: 'key', ignoreDuplicates: true }).select('key')
  if (!ins.error && (ins.data as any[] | null)?.length) return until
  const { data } = await db.from('app_settings').update({ value: until, updated_at: nowIso, updated_by: 'review-autopost' }).eq('key', LOCK_KEY).lt('value', nowIso).select('key')
  return (data as any[] | null)?.length ? until : null
}
async function dropLock(until: string) {
  await supabaseAdmin().from('app_settings').update({ value: new Date(0).toISOString() }).eq('key', LOCK_KEY).eq('value', until)
}

export async function autopostReviews(opts: { origin: string; budgetMs?: number }): Promise<{ ok: boolean; posted: number; held: number; waiting: number; off?: boolean; stoppedBy?: string }> {
  const lock = await takeLock((opts.budgetMs ?? 60_000) + 90_000)
  if (!lock) return { ok: true, posted: 0, held: 0, waiting: 0, stoppedBy: 'another autopost run is going' }
  try { return await autopostLocked(opts) } finally { await dropLock(lock).catch(() => null) }
}

async function autopostLocked(opts: { origin: string; budgetMs?: number }): Promise<{ ok: boolean; posted: number; held: number; waiting: number; off?: boolean; stoppedBy?: string }> {
  const s = await readAutopost()
  // Off or paused: nothing posts. Low ratings are still marked held (with the reason) so Jon sees them on /reviews;
  // the other drafts just wait there. No Slack note either way.
  const notifyOnly = !s.on || !!s.paused
  const db = supabaseAdmin()
  const started = Date.now(), budget = opts.budgetMs ?? 60_000
  const since = new Date(Date.now() - 30 * 86400000).toISOString()
  const { data: drafts, error } = await db.from('review_drafts').select('review_id,draft,source,created_at,posted_at,held_reason,held_noted_at')
    .is('posted_at', null).gte('created_at', since).order('created_at', { ascending: true }).limit(200)
  if (error) return { ok: false, posted: 0, held: 0, waiting: 0, stoppedBy: error.message }
  const rows = (drafts || []) as any[]
  if (!rows.length) return { ok: true, posted: 0, held: 0, waiting: 0 }
  // Legal holds: read fresh every run. Unreadable = post nothing this run.
  let holdCodes: string[]
  try {
    const { data: hs, error: he } = await db.from('app_settings').select('value').eq('key', LEGAL_HOLDS_KEY).maybeSingle()
    if (he) throw he
    holdCodes = cleanLegalHolds((hs as any)?.value)
  } catch { return { ok: false, posted: 0, held: 0, waiting: rows.length, stoppedBy: 'legal hold list could not be read' } }

  const reviews = new Map<string, any>()
  for (let i = 0; i < rows.length; i += 100) {
    const { data } = await db.from('guesty_reviews').select('id,listing_id,rating,content,channel,guest_name,has_reply,dismissed,removed_at,priv:raw->rawReview->>private_feedback,res_id:raw->>reservationId')
      .in('id', rows.slice(i, i + 100).map(r => str(r.review_id)))
    for (const r of (data || []) as any[]) reviews.set(str(r.id), r)
  }
  // Stay codes for the legal-hold check. A failed lookup with holds set = post nothing this run.
  const codeOf = new Map<string, string>()
  if (holdCodes.length) {
    const resIds = Array.from(new Set(Array.from(reviews.values()).map(r => str(r.res_id)).filter(Boolean)))
    for (let i = 0; i < resIds.length; i += 100) {
      const { data, error: re } = await db.from('guesty_reservations').select('id,confirmation_code').in('id', resIds.slice(i, i + 100))
      if (re) return { ok: false, posted: 0, held: 0, waiting: rows.length, stoppedBy: 'stay lookup for legal holds failed' }
      for (const x of (data || []) as any[]) codeOf.set(str(x.id), str(x.confirmation_code))
    }
  }
  const names = new Map<string, string>()
  try {
    const ids = Array.from(new Set(Array.from(reviews.values()).map(r => str(r.listing_id)).filter(Boolean)))
    if (ids.length) { const { data } = await db.from('guesty_listings').select('id,nickname,title').in('id', ids); for (const l of (data || []) as any[]) names.set(str(l.id), str(l.nickname || l.title)) }
  } catch { /* the unit-name lint is advice only */ }

  let postedToday = await postedTodayCount()
  let posted = 0, held = 0, waiting = 0, stoppedBy: string | undefined
  const log: AutopostLogEntry[] = []
  const now = () => new Date().toISOString()

  for (const d of rows) {
    if (Date.now() - started > budget) { stoppedBy = 'time'; break }
    const id = str(d.review_id)
    const r = reviews.get(id)
    if (!r || r.has_reply || r.dismissed || r.removed_at) continue        // answered or closed elsewhere
    const lv = legalVerdict(codeOf.get(str(r.res_id)), holdCodes)
    if (lv === 'unknown') { held++; continue }                            // holds set but this stay can't be matched: skip this run
    if (lv === 'held') {
      held++
      if (!str(d.held_reason).startsWith(LEGAL_HOLD)) {
        await db.from('review_drafts').update({ held_reason: LEGAL_HOLD + 'no automatic reply', held_noted_at: now() }).eq('review_id', id)
        log.push({ at: now(), reviewId: id, action: 'held', reason: 'legal hold', stars: r.rating == null ? null : Number(r.rating), channel: str(r.channel) })
      }
      continue
    }
    if (blockedByEarlierPost(d.held_reason)) { held++; continue }         // an earlier post failed or may be live, or a legal hold: a person decides
    const draft = str(d.draft).trim()
    const meta = { rating: r.rating, channel: r.channel, listing_name: names.get(str(r.listing_id)) || '' }
    if (notifyOnly && !isForJon(r.rating, s)) continue
    const v = autopostVerdict({ rating: r.rating, channel: r.channel, content: r.content, privateText: r.priv, draft, draftAt: str(d.created_at), lint: lintReply(draft, meta), style: styleFlags(draft), codeHit: codeNearDigits(draft) || looksLikeDoorCode(draft), guestName: str(r.guest_name) }, s, Date.now(), postedToday)
    const stars = r.rating == null ? null : Number(r.rating)
    if (v.act === 'wait') { waiting++; continue }
    if (v.act === 'hold') {
      held++
      if (!d.held_noted_at) {     // mark once per draft (shown on /reviews)
        await db.from('review_drafts').update({ held_reason: v.reason.slice(0, 300), held_noted_at: now() }).eq('review_id', id)
        log.push({ at: now(), reviewId: id, action: 'held', reason: v.reason.slice(0, 200), stars, channel: str(r.channel) })
      }
      continue
    }
    if (posted >= s.dailyCap) { waiting++; continue }
    // Read once more right before posting: a person may have answered it in the last minutes.
    const { data: fresh } = await db.from('guesty_reviews').select('has_reply,dismissed').eq('id', id).maybeSingle()
    if (!fresh || fresh.has_reply || fresh.dismissed) continue
    // Claim the draft before posting: if this run dies mid-post, it stays marked "unknown" for a person, never re-posted.
    const claimNote = POST_UNKNOWN + 'posting started ' + now()
    const claimQ = db.from('review_drafts').update({ held_reason: claimNote, held_noted_at: now() }).eq('review_id', id).is('posted_at', null)
    const { data: claimed } = await (d.held_reason == null ? claimQ.is('held_reason', null) : claimQ.eq('held_reason', d.held_reason)).select('review_id')
    if (!claimed || !(claimed as any[]).length) continue
    const out = await postReviewReply(id, draft)
    if (out.ok) {
      posted++; postedToday++
      await db.from('review_drafts').update({ source: 'autopost', posted_at: now(), held_reason: null }).eq('review_id', id)
      log.push({ at: now(), reviewId: id, action: 'posted', stars, channel: str(r.channel) })
    } else if ((out.body as any)?.closed) {
      await db.from('review_drafts').update({ held_reason: d.held_reason ?? null }).eq('review_id', id)
      log.push({ at: now(), reviewId: id, action: 'failed', reason: 'listing no longer active: review closed, nothing posted', stars, channel: str(r.channel) })
    } else if (retryable(out)) {
      // Rate limit or token refresh: Guesty did nothing. Release the claim, stop this run, the next run posts it.
      await db.from('review_drafts').update({ held_reason: null }).eq('review_id', id)
      stoppedBy = 'retry next run: ' + str(out.error).slice(0, 120)
      log.push({ at: now(), reviewId: id, action: 'failed', reason: stoppedBy, stars, channel: str(r.channel) })
      break
    } else if (unknownOutcome(out)) {
      // Timeout or Guesty 5xx after sending: the reply may be live. Never retried on its own; a person checks.
      const why = POST_UNKNOWN + 'check the channel before posting again (' + str(out.error).slice(0, 140) + ')'
      await db.from('review_drafts').update({ held_reason: why, held_noted_at: now() }).eq('review_id', id)
      held++
      stoppedBy = why
      log.push({ at: now(), reviewId: id, action: 'failed', reason: why, stars, channel: str(r.channel) })
      break                                                                 // Guesty is struggling: stop for this run
    } else {
      // Guesty refused it for a reason a retry won't fix. Hold it for Jon.
      const why = POST_FAILED + str(out.error).slice(0, 160)
      await db.from('review_drafts').update({ held_reason: why, held_noted_at: now() }).eq('review_id', id)
      held++
      log.push({ at: now(), reviewId: id, action: 'failed', reason: why, stars, channel: str(r.channel) })
    }
  }

  if (log.length) await setSetting(AUTOPOST_LOG_KEY, pushLog(await readAutopostLog(), log), 'review-autopost').catch(() => null)
  return { ok: true, posted, held, waiting, ...(notifyOnly ? { off: true } : {}), ...(stoppedBy ? { stoppedBy } : {}) }
}
