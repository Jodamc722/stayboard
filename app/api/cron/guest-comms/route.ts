// Guest communications sync — its own route, its own budget, its own schedule.
//
// WHY THIS EXISTS AS A SEPARATE CRON. Guest messages used to be the last step of /api/sync/guesty,
// which runs on a 60-second function. By the time listings, reservations, conversations and reviews
// had run there was no budget left, so the message step was killed mid-loop on every single pass.
// It failed silently — killed, not thrown — so nothing was stamped and no error was recorded. The
// feed had been 2.5 days stale before anyone looked, while Eve was answering guest questions off it.
//
// A customer-service brain is worth exactly as much as the freshness of the messages under it, so
// this gets a 300s budget and a 30-minute cadence of its own (:10 and :40), and it reports partial
// runs honestly.
import { NextRequest, NextResponse } from 'next/server'
import { syncConversations, syncRecentMessages } from '@/lib/guesty'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { eveGate } from '../../agent/route'
import { refreshResponseStats } from '@/lib/response-times'
import { recordRun } from '@/lib/automation-runs'
import { requireCron, tooSoon } from '@/lib/cron-auth'
import { bumpInbox } from '@/lib/inbox-stamp'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(req: NextRequest) { return run(req) }
export async function GET(req: NextRequest) { return run(req) }

async function run(req: NextRequest) {
  // AUTH: the scheduler's bearer, or an Eve admin running it on demand (lib/cron-auth requireCron).
  const gate = await requireCron(req, { fallback: eveGate })
  if (!gate.ok) return gate.res
  const viaCron = gate.viaSecret
  const human = !!gate.access
  if (!viaCron && !human) {
    // Local dev without a secret: the scheduled cadence and no more.
    const skip = await tooSoon('guest-comms', 10)
    if (skip) return NextResponse.json({ ok: true, ...skip })
  }

  const sp = new URL(req.url).searchParams
  const max = Math.min(Math.max(Number(sp.get('max')) || 200, 1), 600)
  const started = Date.now()
  const out: any = { ranBy: viaCron ? 'cron' : 'admin' }

  // Conversations first — the message pass reads from this table, so a stale inbox list means we
  // would not even know which threads had moved.
  try {
    out.conversations = await syncConversations()
  } catch (e: any) {
    out.conversationsError = String(e?.message || e).slice(0, 250)
  }

  // Leave headroom under the 300s ceiling so a slow batch returns a real answer instead of a kill.
  try {
    out.messages = await syncRecentMessages(max, { budgetMs: 210_000 })
  } catch (e: any) {
    out.messagesError = String(e?.message || e).slice(0, 250)
  }

  // RESPONSE TIMES (2026-08-26). Recomputed here, against the messages that were just pulled, so
  // "how fast did we answer" is never fresher or staler than the inbox it is made of. Anything that
  // moved in the last two days is re-derived; the rest is already settled and does not change.
  try {
    // 48h on the schedule keeps the recurring pass cheap. `?hours=2160&convos=2000` is the
    // backfill lever — worth running once after any change to how a reply is counted, otherwise
    // "how fast were we last month" stays unanswerable until a month has gone by.
    out.responseTimes = await refreshResponseStats({
      sinceHours: Math.min(Math.max(Number(sp.get('hours')) || 48, 1), 24 * 120),
      limit: Math.min(Math.max(Number(sp.get('convos')) || 400, 1), 2000),
    })
  } catch (e: any) {
    out.responseTimesError = String(e?.message || e).slice(0, 200)
  }

  // STALE EVE DRAFTS EXPIRE AFTER A DAY (inbox plan, Phase 0, 2026-12-09). A guest_draft still "proposed" 24 hours on
  // answers a moment that has passed: 234 of them, back to Oct 10, sat in Decide. They are marked expired (kept,
  // never deleted), the same way a newer draft on the same thread retires an older one.
  try {
    const { data: gone } = await supabaseAdmin().from('eve_actions')
      .update({ status: 'expired', decided_by: 'eve', decided_at: new Date().toISOString(), result: { note: 'expired: a draft still waiting after 24 hours' } })
      .eq('kind', 'guest_draft').eq('status', 'proposed').lt('created_at', new Date(Date.now() - 24 * 3600e3).toISOString()).select('id')
    out.draftsExpired = (gone || []).length
  } catch (e: any) { out.draftsExpiredError = String(e?.message || e).slice(0, 200) }

  // The inbox's version stamp moves: the open pages re-read on their next 10-second check.
  await bumpInbox('guest-comms')

  // Report the resulting freshness so this route is self-diagnosing — the whole failure mode last
  // time was that nobody could see the feed rotting.
  try {
    const db = supabaseAdmin()
    const { data } = await db.from('guesty_sync_status').select('entity,last_sync_at,last_error,items_synced')
      .in('entity', ['messages', 'conversations'])
    out.feeds = (data || []).map((f: any) => ({
      entity: f.entity,
      ageMinutes: f.last_sync_at ? Math.round((Date.now() - new Date(f.last_sync_at).getTime()) / 60000) : null,
      lastError: f.last_error, items: f.items_synced,
    }))
  } catch { /* diagnostics only */ }

  out.ms = Date.now() - started
  recordRun({
    name: 'guest-comms', ok: !out.conversationsError && !out.messagesError,
    itemCount: Number(out?.messages?.upserted ?? out?.messages?.messages ?? 0) || undefined,
    detail: { conversations: out.conversations, messages: out.messages, responseTimes: out.responseTimes },
    error: out.conversationsError || out.messagesError || null,
    ms: Date.now() - started,
  })

  // HONEST OK (2026-09-28): a conversations or messages failure was answered ok:true beside the
  // error; the receipt above already said otherwise.
  return NextResponse.json({ ...out, ok: !out.conversationsError && !out.messagesError })
}
