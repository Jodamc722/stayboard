// @Translate in Slack — its own bot, its own tag, one job.
//
// Jon, 2026-12-18: "Eve keeps responding as if it's something else. When we tag Eve at the end, it only
// translates." … "we need to figure out a different @tag that actually is a tag that will translate it.
// Period. I don't think it should be @Eve."
//
// So translating left Eve. @Translate is a second Slack app with its own bot user, so it shows up in
// Slack's autocomplete as a real tag. It never answers, never looks anything up and never talks to Eve:
//
//   "Ya terminé el 401 @Translate"   -> the message, in English, in its thread.
//   "@Translate 401 is done"         -> the same: wherever the tag sits, the message is translated.
//   "@Translate" alone in a thread   -> the message just above it is translated.
//
// Spanish becomes English, English becomes Spanish (lib/eve/slack-triage.ts translateChecked: one Haiku
// call, direction checked, an apology line rather than silence if it fails twice). People tagged in the
// message stay tagged in the translation (lib/eve/slack-mentions.ts).
//
// SETUP, one time (see docs/slack-translate-setup.md):
//   1. api.slack.com/apps -> Create New App -> "Translate". Bot scopes: app_mentions:read, chat:write,
//      channels:history, groups:history. Install it to the workspace.
//   2. Event Subscriptions -> Request URL: https://lighthouse-stay.vercel.app/api/slack/translate
//      Subscribe to bot events: app_mention.
//   3. Vercel env: SLACK_TRANSLATE_BOT_TOKEN (the xoxb- token) and SLACK_TRANSLATE_SIGNING_SECRET. Redeploy.
//   4. /invite @Translate in every channel the team writes in.
//
// Same three rules as the @Eve webhook: answer Slack inside 3 seconds and work after (waitUntil); verify the
// v0 signature (this URL can be found); never respond to a bot, itself included.
import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { waitUntil } from '@vercel/functions'
import { translateChecked, worthTranslating } from '@/lib/eve/slack-triage'
import { protectMentions } from '@/lib/eve/slack-mentions'
import { recordRun } from '@/lib/automation-runs'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const API = 'https://slack.com/api/'
const ok = () => NextResponse.json({ ok: true })
const token = () => process.env.SLACK_TRANSLATE_BOT_TOKEN || ''

function verify(raw: string, ts: string, sig: string): boolean {
  const secret = process.env.SLACK_TRANSLATE_SIGNING_SECRET || ''
  if (!secret || !ts || !sig) return false
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false
  const mine = 'v0=' + createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')
  const a = Buffer.from(mine), b = Buffer.from(sig)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function call(method: string, body: Record<string, any>): Promise<any> {
  const t = token()
  if (!t) return { ok: false, error: 'no_bot_token' }
  try {
    const r = await fetch(API + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: 'Bearer ' + t },
      body: JSON.stringify(body), cache: 'no-store',
    })
    return await r.json()
  } catch (e: any) { return { ok: false, error: String(e?.message || 'fetch_failed') } }
}
async function get(method: string, params: Record<string, string>): Promise<any> {
  const t = token()
  if (!t) return { ok: false, error: 'no_bot_token' }
  try {
    const r = await fetch(API + method + '?' + new URLSearchParams(params).toString(), { headers: { Authorization: 'Bearer ' + t }, cache: 'no-store' })
    return await r.json()
  } catch (e: any) { return { ok: false, error: String(e?.message || 'fetch_failed') } }
}

let _self = ''
async function selfId(): Promise<string> {
  if (_self) return _self
  const r = await call('auth.test', {})
  _self = String((r && r.user_id) || '')
  return _self
}

function hash32(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h % 2147483647
}
/** One event, one translation: Slack retries a delivery it thinks failed. Same replay table as @Eve, its own keys. */
async function firstTime(eventId: string): Promise<boolean> {
  if (!eventId) return true
  try {
    const { error } = await supabaseAdmin().from('telegram_updates').insert({ update_id: hash32('translate:' + eventId), chat_id: 'slack-tr:' + eventId.slice(0, 40) })
    return !error
  } catch { return true }   // a guard that cannot run must not silence it
}

/** The last message before `ev` in its thread that is not this bot's — what a bare "@Translate" points at. */
async function messageAbove(channel: string, ev: any, me: string): Promise<string | null> {
  const t = await get('conversations.replies', { channel, ts: String(ev.thread_ts), limit: '100' })
  const msgs: any[] = (t && t.ok && t.messages) || []
  const before = msgs.filter(m => m && m.type === 'message' && String(m.user || '') !== me && Number(m.ts) < Number(ev.ts) && m.text)
  const m = before[before.length - 1]
  return m ? String(m.text) : null
}

export async function POST(req: NextRequest) {
  const raw = await req.text()
  const ts = req.headers.get('x-slack-request-timestamp') || ''
  const sig = req.headers.get('x-slack-signature') || ''
  if (!process.env.SLACK_TRANSLATE_SIGNING_SECRET) {
    return NextResponse.json({ error: 'SLACK_TRANSLATE_SIGNING_SECRET is not set', detail: 'Set it in Vercel (the Translate Slack app → Basic Information → Signing Secret) and redeploy.' }, { status: 503 })
  }
  if (!verify(raw, ts, sig)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  let body: any = null
  try { body = JSON.parse(raw) } catch { return ok() }
  if (body?.type === 'url_verification') return NextResponse.json({ challenge: String(body.challenge || '') })
  const ev = body?.event
  if (!ev || ev.type !== 'app_mention' || ev.bot_id || ev.subtype === 'bot_message') return ok()
  waitUntil(handle(body, ev).catch(e => console.error('[slack-translate] unhandled', String(e?.message || e).slice(0, 300))))
  return ok()
}

async function handle(body: any, ev: any): Promise<void> {
  const channel = String(ev.channel || '')
  const threadTs = String(ev.thread_ts || ev.ts || '')
  if (!channel || !threadTs || !ev.user) return
  const me = await selfId()
  if (me && String(ev.user) === me) return
  if (!(await firstTime(String(body.event_id || ev.ts)))) return
  const t0 = Date.now()
  let source = String(ev.text || '')
  let how = 'tag'
  // "@Translate" on its own, under somebody's message: translate the message just above.
  if (!worthTranslating(protectMentions(source, me).text) && ev.thread_ts && String(ev.thread_ts) !== String(ev.ts)) {
    const above = await messageAbove(channel, ev, me)
    if (above) { source = above; how = 'message above' }
  }
  const kept = protectMentions(source, me)
  const out = await translateChecked(kept.text)
  let posted: { ok: boolean; error?: string } = { ok: true }
  if (out) {
    const r = await call('chat.postMessage', { channel, thread_ts: threadTs, text: kept.restore(out.text), unfurl_links: false, unfurl_media: false })
    posted = r && r.ok ? { ok: true } : { ok: false, error: String((r && r.error) || 'unknown') }
  }
  // DOOR-CODE NUDGE, thread half (Jon 2026-12-23; moved here from the @Eve webhook with the translating): a code
  // request translated in an ops room gets one more line, posted by Eve, who owns the door-code rules.
  try {
    const { inNudgeRoom, isCodeRequest, THREAD_LINE } = await import('@/lib/eve/code-nudge-rules')
    if (posted.ok && out && isCodeRequest(source)) {
      const { nudgeOn, nudgeRooms } = await import('@/lib/eve/code-nudge')
      if (await nudgeOn() && inNudgeRoom(channel, await nudgeRooms())) {
        const { slackApi } = await import('@/lib/slack')
        const n = await slackApi('chat.postMessage', { channel, thread_ts: threadTs, text: THREAD_LINE, unfurl_links: false, unfurl_media: false })
        await recordRun({ name: 'code-nudge', ok: !!(n && n.ok), itemCount: n && n.ok ? 1 : 0, detail: { rule: 'thread', channel, ts: String(ev.ts || ''), user: String(ev.user || ''), via: '@Translate' }, error: n && n.ok ? null : 'Slack post failed: ' + String((n && n.error) || 'unknown') })
      }
    }
  } catch (e: any) { console.error('[slack-translate] code nudge', String(e?.message || e).slice(0, 200)) }
  // THE RECEIPT, the same 'slack-translate' row the Health page already reads. Never the message text.
  await recordRun({
    name: 'slack-translate', ok: posted.ok && !(out && out.fallback), itemCount: out && posted.ok ? 1 : 0, ms: Date.now() - t0,
    detail: { channel, ts: String(ev.ts || ''), chars: kept.text.length, how, bot: '@Translate', outcome: !out ? 'nothing to translate' : out.fallback ? 'fallback line' : 'translated' },
    error: !posted.ok ? 'Slack post failed: ' + posted.error : out && out.fallback ? 'translation failed twice — posted the fallback line' : null,
  })
}
