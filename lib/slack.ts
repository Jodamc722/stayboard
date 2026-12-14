// Slack BOT client — the thing that can actually talk to people.
//
// WHY THIS EXISTS. `postSlack()` in lib/integrations.ts (removed 2026-11-09) posted a plain string to
// ONE incoming webhook. That was enough when Slack meant "shout into a channel when a sync dies". It cannot do
// any of what Jon asked for on 2026-08-19: post to the right building's channel, @-mention the
// cleaner who is on the job, DM a supervisor, or carry an approve button. All of those need a BOT
// TOKEN (xoxb-), which arrives from the OAuth install once the app requests bot scopes.
//
// SCOPES this file assumes: chat:write, chat:write.public (post to a public channel without being
// invited), users:read + users:read.email (build the directory so we can mention the right human),
// im:write (open a DM), channels:read + groups:read (list channels for the admin picker).
// PRIVATE channels still need the bot /invite'd — chat:write.public does not cover them.
//
// NEVER THROWS. Every function returns a status instead. An alert that fails must never take down
// the sync, the cron, or the page that was trying to alert. Same law the old webhook post followed.
import 'server-only'
import { getSetting, setSetting } from './app-settings'
import { getConnections } from './integrations'

const API = 'https://slack.com/api/'

export type SlackResult = { ok: boolean; error?: string; ts?: string; channel?: string }

/** A Slack human, trimmed to what we actually use. */
export type SlackUser = {
  id: string
  name: string          // real name, or display name if that is all there is
  email: string | null
  title: string | null
  bot: boolean
  deleted: boolean
  /** A Slack GUEST (is_restricted / is_ultra_restricted): never matched to a Lighthouse user by name. */
  guest?: boolean
}

/** A channel the bot could post to. */
export type SlackChannel = {
  id: string
  name: string
  isPrivate: boolean
  isMember: boolean     // the bot is in it — required for private channels
  /** Slack's workspace-wide channel (every member is in it; often #general under another name). */
  isGeneral?: boolean
  // WHAT THE CHANNEL IS FOR (2026-08-26). conversations.list returns purpose and topic and we
  // threw both away, so nothing in this app — or in Eve — could answer "what is #vr-oasis for".
  // The routing rules say where an alert GOES; only the people who made the channel ever wrote
  // down why it exists, and this is where they wrote it.
  purpose?: string
  topic?: string
}

export const DIRECTORY_KEY = 'slack_directory'
const DIRECTORY_TTL_MS = 6 * 60 * 60 * 1000   // 6h — people and channels move slowly

/**
 * The bot token. Prefers the OAuth install; falls back to an env var so a deployment can be wired
 * by hand without clicking through Slack. Empty string means "not connected" — every caller treats
 * that as a soft no-op rather than an error.
 */
let _lastGoodToken = ''
export async function botToken(): Promise<string> {
  // THREE TRIES, THEN THE LAST TOKEN THAT WORKED (2026-09-30). The token lives in app_settings, and
  // a cold instance has to read it before it can post anything. One database blip used to turn
  // into an empty string, which every caller treats as "Slack is not connected" — so a tagged
  // message got nothing back and left no trace. The read is retried, and a warm instance that
  // has posted before keeps posting through a blip with the token it already has.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const c = await getConnections()
      const t = (c.slack && (c.slack as any).botToken) || ''
      if (t) { _lastGoodToken = String(t); return _lastGoodToken }
      break   // read fine, nothing stored: not connected, no point retrying
    } catch { await new Promise(r => setTimeout(r, 250 * (attempt + 1))) }
  }
  return _lastGoodToken || process.env.SLACK_BOT_TOKEN || ''
}

export async function botConnected(): Promise<boolean> {
  return !!(await botToken())
}

/**
 * UPLOAD A FILE INTO A CHANNEL (2026-09-14, for the housekeeping day sheet).
 *
 * Slack retired files.upload; the path now is three calls, and all three have to succeed or the
 * file exists in the workspace attached to nothing:
 *
 *   1. files.getUploadURLExternal — GET, form-encoded, needs the exact byte length up front.
 *   2. PUT-ish POST of the bytes to the URL it hands back. This one is NOT a Slack API endpoint,
 *      takes no bearer token, and answers with plain text rather than JSON.
 *   3. files.completeUploadExternal — the step that actually puts it in the channel. Skip it and
 *      the upload silently becomes an orphan nobody can see.
 *
 * Needs the `files:write` scope. A bot that has never posted a file will fail step 1 with
 * `missing_scope`, which is passed back verbatim rather than flattened into "upload failed" —
 * that error names the fix, and a caller who hides it makes somebody debug Slack blind.
 */
export async function uploadFileToChannel(opts: {
  channel: string
  filename: string
  bytes: Buffer | Uint8Array
  title?: string
  comment?: string
  agent?: string
}): Promise<SlackResult & { fileId?: string }> {
  const token = await botToken()
  if (!token) return { ok: false, error: 'no_bot_token' }
  const body = Buffer.isBuffer(opts.bytes) ? opts.bytes : Buffer.from(opts.bytes)
  try {
    const getUrl = API + 'files.getUploadURLExternal?' + new URLSearchParams({
      filename: opts.filename, length: String(body.length),
    }).toString()
    const step1 = await fetch(getUrl, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' }).then(r => r.json())
    if (!step1 || !step1.ok || !step1.upload_url || !step1.file_id) {
      return { ok: false, error: String((step1 && step1.error) || 'upload_url_failed') }
    }

    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(body)]), opts.filename)
    const put = await fetch(String(step1.upload_url), { method: 'POST', body: form })
    if (!put.ok) return { ok: false, error: 'upload_put_' + put.status }

    const step3 = await slackApi('files.completeUploadExternal', {
      files: [{ id: step1.file_id, title: opts.title || opts.filename }],
      channel_id: opts.channel,
      initial_comment: (await import('./slack-label')).withLabel(opts.comment || '', opts.agent).trimEnd(),
    })
    if (!step3 || !step3.ok) return { ok: false, error: String((step3 && step3.error) || 'complete_failed') }
    return { ok: true, channel: opts.channel, fileId: String(step1.file_id) }
  } catch (e: any) {
    return { ok: false, error: String((e && e.message) || 'upload_failed') }
  }
}

/** Raw Slack Web API call. Returns the parsed body; `ok:false` on any transport or API error. */
export async function slackApi(method: string, body: Record<string, any>): Promise<any> {
  const token = await botToken()
  if (!token) return { ok: false, error: 'no_bot_token' }
  try {
    const r = await fetch(API + method, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(body),
      cache: 'no-store',
    })
    const j = await r.json()
    return j && typeof j === 'object' ? j : { ok: false, error: 'bad_response' }
  } catch (e: any) {
    return { ok: false, error: String((e && e.message) || 'fetch_failed') }
  }
}

/**
 * GET-style Slack call. NOT just for the list endpoints: conversations.history and
 * conversations.replies do not accept a JSON body at all — POST them JSON and Slack ignores the
 * body and answers with an error that reads like "no such channel". Both the Slack watcher and
 * Eve's thread-reading in the events route went dark for an afternoon exactly that way (2026-09-10).
 * Reads go through here; only chat.postMessage-style writes go through slackApi.
 */
export async function slackGet(method: string, params: Record<string, string>): Promise<any> {
  const token = await botToken()
  if (!token) return { ok: false, error: 'no_bot_token' }
  const qs = new URLSearchParams(params).toString()
  try {
    const r = await fetch(API + method + (qs ? '?' + qs : ''), {
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store',
    })
    const j = await r.json()
    return j && typeof j === 'object' ? j : { ok: false, error: 'bad_response' }
  } catch (e: any) {
    return { ok: false, error: String((e && e.message) || 'fetch_failed') }
  }
}

// ── Posting ────────────────────────────────────────────────────────────────────────────────────

/**
 * Post to a channel id. `text` is always sent even when blocks are present — it is what shows in
 * the notification and in accessibility contexts, and Slack warns when it is missing.
 */
/**
 * SCRUBBED ON THE WAY OUT (2026-09-30 audit). Every redaction Eve had was inbound — tool results, memory
 * writes — and nothing looked at the text she actually posted. Two door codes reached #vr-eve that way,
 * re-posted from hub channels by On-watch. Jon's rule (2026-09-29): door codes are never in a team
 * channel. So every channel post and thread reply from the app passes lib/eve/redact scrubStoredText in
 * room mode before it leaves: a code-shaped run of digits next to a lock word is masked, everything else
 * is untouched. The one caller that legitimately carries a code — the door-code DM to a single person —
 * passes `raw: true`. Never throws: a scrub that fails posts the text as it was.
 */
// `agent` / `unlabeled`: the "Jon's AI assistant (…):" line (lib/slack-label.ts, Jon 2026-12-13).
export type PostOpts = { raw?: boolean; agent?: string; unlabeled?: boolean }
async function outbound(text: string, opts?: PostOpts): Promise<string> {
  if (!(opts && opts.unlabeled)) { const { withLabel } = await import('./slack-label'); text = withLabel(text, opts?.agent) }
  if (opts && opts.raw) return text
  // Room numbers survive the scrub (UNIT_KEEP_RE): "Botanica 2205" is a unit, never a door code.
  try { const { scrubStoredText, UNIT_KEEP_RE } = await import('./eve/redact'); return scrubStoredText(text, [], undefined, { room: true, keep: UNIT_KEEP_RE }) } catch { return text }
}

export async function postToChannel(channel: string, text: string, blocks?: any[], opts?: PostOpts): Promise<SlackResult> {
  if (!channel) return { ok: false, error: 'no_channel' }
  const payload: Record<string, any> = { channel, text: await outbound(text, opts), unfurl_links: false, unfurl_media: false }
  if (blocks && blocks.length) { const { labelBlocks } = await import('./slack-label'); payload.blocks = opts?.unlabeled ? blocks : labelBlocks(blocks, opts?.agent) }
  const j = await slackApi('chat.postMessage', payload)
  return { ok: !!j.ok, error: j.ok ? undefined : String(j.error || 'failed'), ts: j.ts, channel: j.channel }
}

/**
 * Reply in the thread under a message we just posted.
 *
 * Jon, 2026-08-19: "Should be in English for now and in the comments for the post it should be in
 * spanish too." The channel stays readable in one language; the translation lives one click down.
 */
export async function postThreadReply(channel: string, threadTs: string, text: string, opts?: PostOpts): Promise<SlackResult> {
  if (!channel || !threadTs) return { ok: false, error: 'no_thread' }
  const j = await slackApi('chat.postMessage', {
    channel, thread_ts: threadTs, text: await outbound(text, opts), unfurl_links: false, unfurl_media: false,
  })
  return { ok: !!j.ok, error: j.ok ? undefined : String(j.error || 'failed'), ts: j.ts, channel: j.channel }
}

/** Edit one of the bot's own messages in place (chat.update), labelled and scrubbed like a new post. */
export async function updateMessage(channel: string, ts: string, text: string, opts?: PostOpts): Promise<SlackResult> {
  if (!channel || !ts) return { ok: false, error: 'no_message' }
  const j = await slackApi('chat.update', { channel, ts, text: await outbound(text, opts) })
  return { ok: !!j.ok, error: j.ok ? undefined : String(j.error || 'failed'), ts: j.ts, channel: j.channel }
}

/** Delete one of the bot's own messages (chat.delete; a bot token can only delete its own). */
export async function deleteMessage(channel: string, ts: string): Promise<SlackResult> {
  if (!channel || !ts) return { ok: false, error: 'no_message' }
  const j = await slackApi('chat.delete', { channel, ts })
  return { ok: !!j.ok, error: j.ok ? undefined : String(j.error || 'failed'), ts: j.ts, channel: j.channel }
}

/** One message by ts, top-level or in a thread (threadTs). Null when Slack doesn't return it. */
export async function readMessage(channel: string, ts: string, threadTs?: string | null): Promise<any | null> {
  const h = await slackGet('conversations.history', { channel, latest: ts, oldest: ts, inclusive: 'true', limit: '1' })
  if (h?.ok && Array.isArray(h.messages) && h.messages[0]?.ts === ts) return h.messages[0]
  const r = await slackGet('conversations.replies', { channel, ts: threadTs || ts, limit: '200' })
  if (r?.ok && Array.isArray(r.messages)) return r.messages.find((m: any) => m?.ts === ts) || null
  return null
}

/** Open (or reuse) the DM with one person and post into it. */
export async function dmUser(userId: string, text: string, blocks?: any[], opts?: Omit<PostOpts, 'raw'>): Promise<SlackResult> {
  if (!userId) return { ok: false, error: 'no_user' }
  const open = await slackApi('conversations.open', { users: userId })
  const ch = open && open.channel && open.channel.id ? String(open.channel.id) : ''
  if (!ch) return { ok: false, error: String((open && open.error) || 'cannot_open_dm') }
  // A DM is one person, not a room: what was released to them is theirs to read (door codes go this way).
  return postToChannel(ch, text, blocks, { ...(opts || {}), raw: true })
}

/** `<@U123>` — the only form Slack turns into a real, notifying mention. */
export function mention(userId: string | null | undefined): string {
  const id = String(userId || '').trim()
  return id ? '<@' + id + '>' : ''
}

// ── Directory (people + channels), cached ──────────────────────────────────────────────────────

export type Directory = { users: SlackUser[]; channels: SlackChannel[]; fetchedAt: string }

const EMPTY_DIRECTORY: Directory = { users: [], channels: [], fetchedAt: '' }

function mapUser(m: any): SlackUser {
  const p = (m && m.profile) || {}
  return {
    id: String(m.id || ''),
    name: String(p.real_name || m.real_name || p.display_name || m.name || '').trim(),
    email: p.email ? String(p.email) : null,
    title: p.title ? String(p.title) : null,
    bot: !!(m.is_bot || m.id === 'USLACKBOT'),
    deleted: !!m.deleted,
    // Multi- and single-channel guests — outside people, usually vendors (lib/slack-identity-rules.ts).
    guest: !!(m.is_restricted || m.is_ultra_restricted),
  }
}

/** Every human in the workspace. Paginates; bots and deactivated accounts are dropped. */
export async function fetchUsers(): Promise<SlackUser[]> {
  const out: SlackUser[] = []
  let cursor = ''
  for (let page = 0; page < 20; page++) {
    const params: Record<string, string> = { limit: '200' }
    if (cursor) params.cursor = cursor
    const j = await slackGet('users.list', params)
    if (!j.ok || !Array.isArray(j.members)) break
    for (const m of j.members) {
      const u = mapUser(m)
      if (!u.id || u.bot || u.deleted || !u.name) continue
      out.push(u)
    }
    cursor = (j.response_metadata && j.response_metadata.next_cursor) || ''
    if (!cursor) break
  }
  return out
}

/** Every channel the bot could target. Private ones are only usable when `isMember`. */
export async function fetchChannels(): Promise<SlackChannel[]> {
  const out: SlackChannel[] = []
  let cursor = ''
  for (let page = 0; page < 20; page++) {
    const params: Record<string, string> = {
      limit: '200',
      exclude_archived: 'true',
      types: 'public_channel,private_channel',
    }
    if (cursor) params.cursor = cursor
    const j = await slackGet('conversations.list', params)
    if (!j.ok || !Array.isArray(j.channels)) break
    for (const c of j.channels) {
      if (!c || !c.id) continue
      out.push({
        id: String(c.id),
        name: String(c.name || ''),
        isPrivate: !!c.is_private,
        isMember: !!c.is_member,
        isGeneral: !!c.is_general,
        purpose: String(c.purpose?.value || '').slice(0, 300) || undefined,
        topic: String(c.topic?.value || '').slice(0, 300) || undefined,
      })
    }
    cursor = (j.response_metadata && j.response_metadata.next_cursor) || ''
    if (!cursor) break
  }
  out.sort((a, b) => a.name.localeCompare(b.name))
  return out
}

/**
 * The cached directory. Slack rate-limits users.list hard (tier 2), and the admin screen and every
 * alert both want it, so it lives in app_settings for 6 hours. `force` refetches.
 */
/**
 * Slack user id -> the email on their Slack profile, from the cached workspace roster.
 *
 * This is how a request that arrives from Slack becomes a request from a PERSON: the slash command
 * carries only a user id, and door codes are decided per person. Returns null when the roster is
 * cold, the bot is not connected, or the profile has no email — and every caller treats null as
 * "unknown person", which resolves to no access. Never guess from the display name: `user_name` is
 * a nickname anyone can change, and two people can share one.
 */
/**
 * WHOSE SLACK ACCOUNT IS THIS, IN LIGHTHOUSE TERMS.
 *
 * The obvious answer — the email on their Slack profile — is right until it isn't, and it isn't for
 * anyone whose Slack was set up under a different domain from the one they log into Lighthouse
 * with. Jon's Slack profile says jon@staysoflo.com; Lighthouse knows him by another address. Left
 * alone that reads to the user as "your account isn't active", which is both wrong and unfixable
 * from their side.
 *
 * So an OVERRIDE MAP comes first: `app_settings.slack_user_map`, keyed by Slack user id ("U04G9…")
 * or by the Slack profile email, valued with the Lighthouse email. It lives in app_settings rather
 * than a table because it is a handful of rows that change when somebody joins, and because a
 * feature that needs a hand-run migration is a feature that ships dark.
 */
export const SLACK_USER_MAP_KEY = 'slack_user_map'

export async function slackUserMap(): Promise<Record<string, string>> {
  try {
    const raw = await getSetting<Record<string, string>>(SLACK_USER_MAP_KEY, {})
    if (!raw || typeof raw !== 'object') return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) {
      const key = String(k || '').trim().toLowerCase()
      const val = String(v || '').trim().toLowerCase()
      if (key && val) out[key] = val
    }
    return out
  } catch { return {} }
}

/** The email on their Slack profile, before any mapping. Useful for telling somebody WHY they were not recognised. */
export async function slackProfileEmail(slackUserId: string): Promise<string | null> {
  const id = String(slackUserId || '').trim()
  if (!id) return null
  try {
    const dir = await getDirectory()
    const hit = (dir.users || []).find((u: any) => u && u.id === id && !u.deleted && !u.bot)
    const email = String((hit as any)?.email || '').trim().toLowerCase()
    return email || null
  } catch { return null }
}

export async function emailForSlackUser(slackUserId: string): Promise<string | null> {
  const id = String(slackUserId || '').trim().toLowerCase()
  if (!id) return null
  const map = await slackUserMap()
  if (map[id]) return map[id]                    // mapped by Slack user id
  const email = await slackProfileEmail(id)
  if (!email) return null
  if (map[email]) return map[email]              // mapped by Slack profile email
  return email
}

export async function getDirectory(force?: boolean): Promise<Directory> {
  if (!force) {
    const cached = await getSetting<Directory>(DIRECTORY_KEY, EMPTY_DIRECTORY)
    const at = cached && cached.fetchedAt ? Date.parse(cached.fetchedAt) : 0
    if (at && Date.now() - at < DIRECTORY_TTL_MS && Array.isArray(cached.users) && cached.users.length) {
      return cached
    }
  }
  if (!(await botConnected())) return EMPTY_DIRECTORY
  const users = await fetchUsers()
  const channels = await fetchChannels()
  // A failed fetch must not wipe a good cache — only write when we actually got people back.
  if (!users.length && !channels.length) {
    return await getSetting<Directory>(DIRECTORY_KEY, EMPTY_DIRECTORY)
  }
  const dir: Directory = { users, channels, fetchedAt: new Date().toISOString() }
  try { await setSetting(DIRECTORY_KEY, dir, 'slack-directory') } catch { /* cache is best-effort */ }
  return dir
}

/** Who the bot is posting as — used by the admin screen to prove the install worked. */
/**
 * WHAT PEOPLE ACTUALLY TYPE TO REACH HER.
 *
 * Jon, 2026-09-10: "in slack we should be able to @eve not have to be lighthouse." The app is
 * called Lighthouse and the bot is now called Eve, and every "invite the bot" hint in this codebase
 * used to spell the app name — so the one instruction we give people was the one string guaranteed
 * to go stale the moment the bot was renamed. Ask Slack instead of hardcoding it: auth.test returns
 * the bot's current username, which IS the @-handle. Cached for ten minutes because it changes
 * roughly never, and falls back to the name we expect rather than to nothing, because a hint that
 * says "/invite @" helps no one.
 */
let _handle = ''
let _handleAt = 0
export async function botHandle(): Promise<string> {
  if (_handle && Date.now() - _handleAt < 600_000) return _handle
  try {
    const me = await whoAmI()
    if (me.ok && me.user) { _handle = me.user; _handleAt = Date.now(); return _handle }
  } catch { /* fall through */ }
  return _handle || 'Eve'
}

/** "/invite @Eve" — the whole hint, so no call site has to remember the @ or the slash. */
export async function inviteHint(): Promise<string> {
  return `/invite @${await botHandle()}`
}

export async function whoAmI(): Promise<{ ok: boolean; team?: string; user?: string; userId?: string; error?: string }> {
  const j = await slackApi('auth.test', {})
  if (!j.ok) return { ok: false, error: String(j.error || 'failed') }
  return { ok: true, team: String(j.team || ''), user: String(j.user || ''), userId: String(j.user_id || '') }
}
