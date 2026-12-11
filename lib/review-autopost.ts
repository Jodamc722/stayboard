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
import { AUTOPOST_KEY, AUTOPOST_LOG_KEY, autopostVerdict, isForJon, retryable, cleanSettings, pushLog, startOfDayET, type AutopostLogEntry, type AutopostSettings } from './review-autopost-rules'

const str = (v: any) => (v == null ? '' : String(v))
const MAX_POSTS_PER_RUN = 5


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

export async function autopostReviews(opts: { origin: string; budgetMs?: number }): Promise<{ ok: boolean; posted: number; held: number; waiting: number; off?: boolean; stoppedBy?: string }> {
  const s = await readAutopost()
  // Off or paused: nothing posts. Low ratings are still marked held (with the reason) so Jon sees them on /reviews;
  // the other drafts just wait there. No Slack note either way.
  const notifyOnly = !s.on || !!s.paused
  const db = supabaseAdmin()
  const started = Date.now(), budget = opts.budgetMs ?? 60_000
  const since = new Date(Date.now() - 30 * 86400000).toISOString()
  const { data: drafts, error } = await db.from('review_drafts').select('review_id,draft,source,created_at,posted_at,held_noted_at')
    .is('posted_at', null).gte('created_at', since).order('created_at', { ascending: true }).limit(200)
  if (error) return { ok: false, posted: 0, held: 0, waiting: 0, stoppedBy: error.message }
  const rows = (drafts || []) as any[]
  if (!rows.length) return { ok: true, posted: 0, held: 0, waiting: 0 }

  const reviews = new Map<string, any>()
  for (let i = 0; i < rows.length; i += 100) {
    const { data } = await db.from('guesty_reviews').select('id,listing_id,rating,content,channel,guest_name,has_reply,dismissed,removed_at,priv:raw->rawReview->>private_feedback')
      .in('id', rows.slice(i, i + 100).map(r => str(r.review_id)))
    for (const r of (data || []) as any[]) reviews.set(str(r.id), r)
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
    if (posted >= MAX_POSTS_PER_RUN) { waiting++; continue }
    // Read once more right before posting: a person may have answered it in the last minutes.
    const { data: fresh } = await db.from('guesty_reviews').select('has_reply,dismissed').eq('id', id).maybeSingle()
    if (!fresh || fresh.has_reply || fresh.dismissed) continue
    const out = await postReviewReply(id, draft)
    if (out.ok) {
      posted++; postedToday++
      await db.from('review_drafts').update({ source: 'autopost', posted_at: now(), held_reason: null }).eq('review_id', id)
      log.push({ at: now(), reviewId: id, action: 'posted', stars, channel: str(r.channel) })
    } else if ((out.body as any)?.closed) {
      log.push({ at: now(), reviewId: id, action: 'failed', reason: 'listing no longer active: review closed, nothing posted', stars, channel: str(r.channel) })
    } else if (retryable(out)) {
      // Busy or down (Guesty 429 / 5xx, a timeout, a token refresh): not a reason to hold it for Jon. Leave the
      // draft as it is, stop this run so the rest are not hammered, and let the next run post it.
      stoppedBy = 'retry next run: ' + str(out.error).slice(0, 120)
      log.push({ at: now(), reviewId: id, action: 'failed', reason: stoppedBy, stars, channel: str(r.channel) })
      break
    } else {
      // Guesty refused it for a reason a retry won't fix. Hold it for Jon.
      const why = 'post failed: ' + str(out.error).slice(0, 160)
      await db.from('review_drafts').update({ held_reason: why, held_noted_at: now() }).eq('review_id', id)
      held++
      log.push({ at: now(), reviewId: id, action: 'failed', reason: why, stars, channel: str(r.channel) })
    }
  }

  if (log.length) await setSetting(AUTOPOST_LOG_KEY, pushLog(await readAutopostLog(), log), 'review-autopost').catch(() => null)
  return { ok: true, posted, held, waiting, ...(notifyOnly ? { off: true } : {}), ...(stoppedBy ? { stoppedBy } : {}) }
}
