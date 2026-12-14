// REVIEW ACTIONS GENERATOR, shared by the board's Rebuild button (POST /api/reviews/actions) and the daily run in
// /api/cron/sync-reviews (Remi 2026-12-14: the board was only ever rebuilt by hand, last on Aug 4).
// THE THRESHOLD, and why it is not just "two mentions": see app/api/reviews/actions/route.ts.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { buildingOf } from '@/lib/segments'
import { THEMES, THEME_BY_KEY, sentenceAbout, looksNegative } from '@/lib/review-themes'
import { pageRows } from '@/lib/db-page'

// 21 DAYS BY ARRIVAL (Remi 2026-12-14; was 10 days by created_at). A six-month sweep produced a 400-row backlog
// nobody could work, so the board stays the live edge of guest feedback. But the window counts from the day the
// review REACHED us (received_at): Airbnb releases reviews 11-14 days after they are written, so a 10-day
// created_at window never saw most of them. Older complaints still shape the field intel via the theme history.
export const LOOKBACK = 21
const LOW_STAR = 3          // at or below this, one mention is enough
const HAPPY = 4.6           // above this the guest was delighted; their words are not a work order
const SINGLE_FRESH = 90     // a ONE-OFF complaint goes stale; a repeated one does not
const URGENT_PAIR = 60      // two mentions this recently is a live pattern
const URGENT_BAD = 30       // a very bad review this recently still needs answering

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function ymd(d: Date) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }
function addDays(s: string, n: number) { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d) }
function daysBetween(a: string, b: string) {
  return Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000)
}

export type GenerateResult =
  | { ok: true; created: number; updated: number; reopened: number; pruned: number; scanned: number; days: number }
  | { ok: false; status: number; error: string }

export async function generateReviewActions(daysIn?: number): Promise<GenerateResult> {
  const days = Math.min(Math.max(Number(daysIn) || LOOKBACK, 1), 730)
  const today = ymd(new Date())
  const from = addDays(today, -days)
  const db = supabaseAdmin()

  // PostgREST caps every request at 1000 rows regardless of .limit(), so this is paged.
  const reviews: any[] = []
  for (let i = 0; i < 8; i++) {
    const { data, error } = await db.from('guesty_reviews')
      .select('id,listing_id,rating,content,channel,created_at')
      .gte('received_at', from + 'T00:00:00Z')
      .order('received_at', { ascending: false }).order('id')
      .range(i * 1000, i * 1000 + 999)
    if (error) return { ok: false, status: 500, error: error.message }
    const rows = (data || []) as any[]
    reviews.push(...rows)
    if (rows.length < 1000) break
  }

  // Paged: a single read stops at 1,000 listings, and a unit past the cut has its complaints dropped
  // below ("a review whose listing is gone is not actionable").
  const { rows: lRows } = await pageRows<any>((a, b) => db.from('guesty_listings').select('id,nickname,title,building').order('id').range(a, b), 6)
  const lmap: Record<string, { name: string; building: string }> = {}
  for (const l of ((lRows || []) as any[])) {
    const name = l.nickname || l.title || 'Unit'
    lmap[str(l.id)] = { name, building: buildingOf(str(l.building), name) || 'Other' }
  }

  // Bucket every themed mention by unit.
  type Hit = { quote: string; at: string; rating: number; channel: string; reviewId: string }
  const bag: Record<string, Record<string, Hit[]>> = {}
  for (const r of reviews) {
    const text = str(r.content).trim()
    if (!text) continue
    const lid = str(r.listing_id)
    if (!lid) continue
    const rating = Number(r.rating)
    // A delighted guest does not generate work. This single gate is what stops "check-in was
    // seamless" on a 5-star review from becoming an inspection job.
    if (Number.isFinite(rating) && rating > HAPPY) continue
    for (const t of THEMES) {
      if (!t.re.test(text)) continue
      const quote = sentenceAbout(text, t.re)
      if (!looksNegative(quote, rating)) continue      // matched the word, but it was praise
      const perUnit = bag[lid] = bag[lid] || {}
      const arr = perUnit[t.key] = perUnit[t.key] || []
      arr.push({
        quote,
        at: str(r.created_at).slice(0, 10),
        rating: Number.isFinite(rating) ? rating : 0,
        channel: str(r.channel),
        reviewId: str(r.id),
      })
    }
  }

  // Existing rows, so we update instead of duplicating.
  // Probe first (so a missing table still gets its own message), then read every row, paged — past
  // 1,000 rows an unseen existing row was re-inserted and hit the (unit, theme) unique index.
  const { error: exErr } = await db.from('review_actions').select('id').limit(1)
  const exRead = exErr ? { rows: [] as any[], truncated: false } : await pageRows<any>((a, b) => db.from('review_actions').select('*').order('id').range(a, b), 20)
  if (!exErr && exRead.truncated) return { ok: false, status: 500, error: 'Could not read every existing action — nothing was changed. Try Rebuild again.' }
  const existingRows = exRead.rows
  if (exErr) {
    if (/relation .* does not exist|schema cache/i.test(str(exErr.message))) {
      return { ok: false, status: 503, error: 'The review_actions table is not in the database yet — run supabase/migrations/022_review_actions.sql.' }
    }
    return { ok: false, status: 500, error: exErr.message }
  }
  const existing: Record<string, any> = {}
  for (const r of ((existingRows || []) as any[])) existing[str(r.listing_id) + '|' + str(r.theme_key)] = r

  const inserts: any[] = []
  const updates: { id: string; patch: any }[] = []
  const keep = new Set<string>()      // every (unit, theme) that still justifies a job
  let reopened = 0

  for (const lid of Object.keys(bag)) {
    const li = lmap[lid]
    if (!li) continue                       // a review whose listing is gone is not actionable
    for (const key of Object.keys(bag[lid])) {
      const theme = THEME_BY_KEY[key]
      if (!theme) continue
      const hits = bag[lid][key].sort((a, b) => (a.at < b.at ? 1 : -1))
      const worst = hits.reduce((w, h) => (h.rating > 0 && (w == null || h.rating < w) ? h.rating : w), null as number | null)
      const bad = worst != null && worst <= LOW_STAR
      // Two mentions, or one inside a genuinely bad review.
      if (hits.length < 2 && !bad) continue

      const dates = hits.map(h => h.at).filter(Boolean).sort()
      const firstSeen = dates[0] || null
      const lastSeen = dates[dates.length - 1] || null
      const ageDays = lastSeen ? daysBetween(lastSeen, today) : 9999

      // A SINGLE complaint goes stale. One guest disliked the kitchen five months ago and the unit
      // has been cleaned forty times since — that is history, not a job. A REPEATED complaint stays
      // on the board for the whole window, because repetition is the evidence that it is structural.
      if (hits.length < 2 && ageDays > SINGLE_FRESH) continue
      keep.add(lid + '|' + key)

      // Urgency is RECURRENCE and RECENCY, not just a low star. In a portfolio where two-star
      // reviews are common, "worst <= 2" flagged 400 of 401 rows — a badge on everything is a badge
      // on nothing. What actually deserves jumping the queue is a pattern that is still live.
      const urgent = hits.length >= 3
        || (hits.length >= 2 && ageDays <= URGENT_PAIR)
        || (worst != null && worst <= 2 && ageDays <= URGENT_BAD)
      const evidence = hits.slice(0, 3).map(h => ({ quote: h.quote, at: h.at, rating: h.rating, channel: h.channel, reviewId: h.reviewId }))
      const row = {
        listing_id: lid,
        unit: li.name,
        building: li.building,
        theme_key: key,
        kind: theme.owner,
        title: theme.label.charAt(0).toUpperCase() + theme.label.slice(1) + ' — ' + li.name,
        action: theme.action,
        severity: urgent ? 'urgent' : 'normal',
        mentions: hits.length,
        worst_rating: worst,
        evidence,
        first_seen: firstSeen,
        last_seen: lastSeen,
        updated_at: new Date().toISOString(),
      }

      const prev = existing[lid + '|' + key]
      if (!prev) { inserts.push(row); continue }

      // THE REOPEN RULE: a complaint dated after the fix means the fix did not hold.
      const completedOn = prev.completed_at ? str(prev.completed_at).slice(0, 10) : null
      const cameBack = (prev.status === 'done' || prev.status === 'dismissed')
        && !!completedOn && !!lastSeen && lastSeen > completedOn
      const patch: any = { ...row }
      if (cameBack) {
        patch.status = 'open'
        patch.reopened_count = Number(prev.reopened_count || 0) + 1
        patch.completed_at = null
        patch.completed_by = null
        patch.severity = 'urgent'      // a fix that did not hold always jumps the queue
        reopened++
      } else {
        // Don't yank a finished row back onto the board just because we recounted old reviews.
        delete patch.severity
        patch.status = prev.status
      }
      updates.push({ id: str(prev.id), patch })
    }
  }

  let created = 0
  if (inserts.length) {
    const { error } = await db.from('review_actions').insert(inserts)
    if (error) return { ok: false, status: 500, error: error.message }
    created = inserts.length
  }
  // Twenty at a time instead of one after another — each update is its own row.
  for (let i = 0; i < updates.length; i += 20) {
    await Promise.all(updates.slice(i, i + 20).map(u => db.from('review_actions').update(u.patch).eq('id', u.id)))
  }

  // PRUNE, BUT ONLY INSIDE THE WINDOW WE ACTUALLY SCANNED.
  //
  // This run only looked at the last `days` of reviews, so it can only speak for that period. A row
  // whose evidence predates the window is not "unjustified" — it is simply outside this scan's
  // authority, and deleting it would quietly bin open work every time the board refreshed. So a row
  // is retired only when its own evidence sits inside the window and no longer qualifies.
  // Untouched OPEN rows only: anything started, finished, dismissed or annotated is someone's record.
  let pruned = 0
  const stale = ((existingRows || []) as any[]).filter(r =>
    str(r.status) === 'open' && !str(r.note).trim()
    && str(r.last_seen) >= from
    && !keep.has(str(r.listing_id) + '|' + str(r.theme_key)))
  for (let i = 0; i < stale.length; i += 100) {
    const ids = stale.slice(i, i + 100).map(r => str(r.id))
    const { error } = await db.from('review_actions').delete().in('id', ids)
    if (!error) pruned += ids.length
  }

  return { ok: true, created, updated: updates.length, reopened, pruned, scanned: reviews.length, days }
}
