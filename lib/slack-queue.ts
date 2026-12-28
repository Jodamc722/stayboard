// THE OUTBOX — draft, approve, send. No alert in this app posts to Slack directly any more.
//
// Jon's rule, 2026-08-19: nothing staff-facing goes out until a human approves it, and it can be
// approved either from the Command Center or straight from a Slack DM. Anything nobody acts on
// inside the window expires instead of firing late.
//
// GROUPING. Callers pass a `groupKey` — 'late_cleans:17WEST:2026-08-19'. Re-drafting the same key
// UPDATES the pending row instead of adding another, so a cron that runs every 30 minutes while
// four cleans are still open produces exactly one message, with current numbers. A partial unique
// index in migration 044 makes the duplicate physically impossible even if two crons race.
//
// COOLDOWN. Once a group has actually been SENT, the same group stays quiet for `cooldownMin`.
// That is what stops the team being pinged about the same four cleans every half hour.
import 'server-only'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from './supabase-admin'
import { postToChannel, postThreadReply, dmUser, mention } from './slack'
import { getSlackRules, withinWindow, broadcastAllowed, type EventKey, type SlackRules } from './slack-rules'

export type OutboxStatus = 'pending' | 'approved' | 'sent' | 'skipped' | 'expired' | 'failed'

export type OutboxRow = {
  id: string
  event_key: string
  group_key: string
  building: string | null
  channel_id: string | null
  dm_user_ids: string[] | null
  body: string
  summary: string | null
  audience: string[] | null
  item_count: number
  status: OutboxStatus
  needs_approval: boolean
  token: string | null
  created_at: string
  expires_at: string | null
  decided_by: string | null
  decided_at: string | null
  sent_at: string | null
  error: string | null
}

export type DraftInput = {
  eventKey: EventKey
  groupKey: string
  building?: string | null
  channelId?: string | null
  dmUserIds?: string[]
  body: string
  /** Posted as a threaded reply under the main message — the Spanish half lives here. */
  threadBody?: string | null
  summary?: string
  audience?: string[]
  itemCount?: number
}

export type DraftResult =
  | { ok: true; action: 'queued' | 'updated' | 'sent'; id: string }
  | { ok: false; reason: string }

const TABLE = 'slack_outbox'

/**
 * The thread reply travels inside `body` behind a sentinel rather than in its own column, so this
 * works on the outbox table Jon has already migrated. Nothing a human writes contains this string.
 */
export const THREAD_SEP = '\n\u241Fthread\u241F\n'

export function splitThread(stored: string): { body: string; thread: string | null } {
  const raw = String(stored || '')
  const i = raw.indexOf(THREAD_SEP)
  if (i < 0) return { body: raw, thread: null }
  return { body: raw.slice(0, i), thread: raw.slice(i + THREAD_SEP.length) || null }
}

const nowIso = () => new Date().toISOString()
const minutesAgoIso = (min: number) => new Date(Date.now() - min * 60_000).toISOString()

/** ET minutes-of-day, matching how lib/ops-behind.ts thinks about the working day. */
export function nowMinutesET(): number {
  const s = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit' })
  const m = /(\d{1,2}):(\d{2})/.exec(s)
  if (!m) return 0
  return Number(m[1]) % 24 * 60 + Number(m[2])
}

/**
 * Draft a message. Depending on the rules this either lands in the queue awaiting approval, or
 * sends immediately (sync failures, the digest). Returns why it did nothing when it does nothing.
 */
export async function draft(input: DraftInput, rulesIn?: SlackRules): Promise<DraftResult> {
  const rules = rulesIn || (await getSlackRules())
  const rule = rules.events[input.eventKey]
  // ONE gate for every rule-driven alert, master mute included. See broadcastAllowed().
  if (!broadcastAllowed(rules, input.eventKey)) return { ok: false, reason: 'event disabled' }
  if (!rule) return { ok: false, reason: 'event disabled' }
  if (!withinWindow(rule, nowMinutesET())) return { ok: false, reason: 'outside the sending window' }

  const db = supabaseAdmin()
  const groupKey = String(input.groupKey || '').slice(0, 200)
  if (!groupKey) return { ok: false, reason: 'no group key' }

  // Already sent recently? Stay quiet. This is the real anti-spam gate.
  if (rule.cooldownMin > 0) {
    try {
      const { data } = await db.from(TABLE).select('id')
        .eq('group_key', groupKey).eq('status', 'sent')
        .gte('sent_at', minutesAgoIso(rule.cooldownMin)).limit(1)
      if (Array.isArray(data) && data.length) return { ok: false, reason: 'already sent recently' }
    } catch { /* fail-open: better a duplicate than silence */ }
  }

  // LONG-FORM GOES TO THE REPORTS DESK (Jon, 2026-10-12: "Slack should be a place for more day-to-day
  // operations"). The daily reports among the rule-driven alerts are filed on the Eve tab first;
  // whether the room gets the full text, one line with a link, or nothing is the routing table's call.
  let body = String(input.body || '')
  const REPORT_EVENTS: Record<string, { kind: any; title: string }> = {
    labor_report: { kind: 'labor_report', title: 'Labor report' }, notable_arrivals: { kind: 'notable_arrivals', title: 'Notable arrivals' },
    handover: { kind: 'handover', title: 'Shift handover' }, market_brief: { kind: 'market_brief', title: 'Market brief' }, digest: { kind: 'digest', title: 'Hub digest' },
  }
  const rep = REPORT_EVENTS[String(input.eventKey)]
  if (rep) {
    try {
      const { routeReport } = await import('./eve/reports')
      const r = await routeReport({ kind: rep.kind, title: rep.title, text: body, room: input.channelId || null, meta: { eventKey: input.eventKey, groupKey } })
      if (!r.post) return { ok: false, reason: `filed on the Reports desk (${r.route})` }
      body = r.text
    } catch {
      // ONE LINE OR NOTHING (Jon, 2026-11-05): the labor report and notable arrivals never fall back to
      // the full text; the other reports still do, as before.
      if (input.eventKey === 'labor_report' || input.eventKey === 'notable_arrivals') return { ok: false, reason: 'report could not be routed — not posted in full' }
    }
  }

  const row = {
    event_key: input.eventKey,
    group_key: groupKey,
    building: input.building || null,
    channel_id: input.channelId || null,
    dm_user_ids: input.dmUserIds && input.dmUserIds.length ? input.dmUserIds : [],
    body: body.slice(0, 3500) +
      (input.threadBody ? THREAD_SEP + String(input.threadBody).slice(0, 3500) : ''),
    summary: (input.summary || '').slice(0, 300) || null,
    audience: input.audience && input.audience.length ? input.audience : [],
    item_count: Math.max(1, Math.round(Number(input.itemCount) || 1)),
    needs_approval: !!rule.approval,
    updated_at: nowIso(),
  }

  if (!rule.approval) {
    // Straight out, but still recorded so the Command Center and the firehose see it.
    // ONE WAITING ROW PER GROUP (2026-11-09). A message held for the 8pm–7am window stays 'approved'
    // until morning; a cron that drafts the same group again overnight refreshes that row instead of
    // stacking another, so 7am brings one message with current numbers, not one per pass.
    let id = ''
    try {
      const { data } = await db.from(TABLE).select('id').eq('group_key', groupKey).eq('status', 'approved').order('created_at', { ascending: false }).limit(1)
      if (Array.isArray(data) && data[0]) { id = String((data[0] as any).id); await db.from(TABLE).update(row).eq('id', id) }
    } catch { id = '' }
    if (!id) {
      const ins = await db.from(TABLE).insert({ ...row, status: 'approved', expires_at: null }).select('id').single()
      id = ins.data && (ins.data as any).id ? String((ins.data as any).id) : ''
    }
    if (!id) return { ok: false, reason: 'could not record message' }
    const sent = await sendOne(id, rules)
    return { ok: true, action: sent.held ? 'queued' : 'sent', id }
  }

  // Re-draft an existing pending message for this group rather than stacking a second one.
  try {
    const { data } = await db.from(TABLE).select('id').eq('group_key', groupKey).eq('status', 'pending').limit(1)
    if (Array.isArray(data) && data[0]) {
      const id = String((data[0] as any).id)
      await db.from(TABLE).update({
        ...row,
        expires_at: await approvalExpiry(input.eventKey, rules),
      }).eq('id', id)
      return { ok: true, action: 'updated', id }
    }
  } catch { /* fall through to insert */ }

  const token = randomBytes(24).toString('hex')
  const ins = await db.from(TABLE).insert({
    ...row,
    status: 'pending',
    token,
    expires_at: await approvalExpiry(input.eventKey, rules),
  }).select('id').single()
  if (ins.error || !ins.data) return { ok: false, reason: ins.error ? ins.error.message : 'insert failed' }
  const id = String((ins.data as any).id)
  await notifyApprovers(id, rules).catch(() => {})
  return { ok: true, action: 'queued', id }
}

/**
 * THE APPROVER'S DM KEEPS THE SAME HOURS (2026-11-09). "Ready to send" went to the approver's phone
 * whenever a draft was written — the handover's window runs to 11pm. Between 8pm and 7am ET the DM is
 * now HELD, not dropped: the draft's id is kept in app_settings `slack_outbox_dm_held`, its approval
 * clock starts when the window opens (approvalExpiry) so it cannot expire unseen overnight, and the
 * half-hourly dispatch sends the DM on the first pass after 7am if the draft is still waiting. The
 * draft is in the Command Center the whole time. Not held: walk_in_risk and blocked_arrival
 * (NIGHT_EXEMPT) — a guest is at the door tonight.
 */
const DM_HELD_KEY = 'slack_outbox_dm_held'
async function postWindowOpen(): Promise<boolean> {
  try { const { inPostWindow } = await import('./eve/room-gate'); return inPostWindow() } catch { return true }
}
async function approvalExpiry(eventKey: string, rules: SlackRules): Promise<string> {
  const ms = rules.approvalExpiryMin * 60_000
  if (NIGHT_EXEMPT.indexOf(String(eventKey)) >= 0) return new Date(Date.now() + ms).toISOString()
  try {
    const { inPostWindow } = await import('./eve/room-gate')
    const t0 = Date.now()
    // The next 5-minute step inside the window (now, when it is open); at most 14 hours ahead.
    for (let i = 0; i <= 14 * 12; i++) { const t = t0 + i * 300_000; if (inPostWindow(new Date(t))) return new Date(t + ms).toISOString() }
  } catch { /* fall through */ }
  return new Date(Date.now() + ms).toISOString()
}

/** The DM Jon gets: what it would say, and one tap to let it go or drop it. */
async function notifyApprovers(id: string, rules: SlackRules, opts: { flush?: boolean } = {}): Promise<void> {
  const db = supabaseAdmin()
  const { data } = await db.from(TABLE).select('*').eq('id', id).single()
  const row = data as OutboxRow | null
  if (!row || !rules.approvers.length) return
  if (opts.flush && row.status !== 'pending') return   // decided or expired while it waited
  if (!opts.flush && NIGHT_EXEMPT.indexOf(String(row.event_key)) < 0 && !(await postWindowOpen())) {
    try {
      const { getSettingFresh, setSetting } = await import('./app-settings')
      const cur = await getSettingFresh<string[]>(DM_HELD_KEY, [])
      const ids = (Array.isArray(cur) ? cur : []).map(String).filter(x => x && x !== id).slice(-50)
      ids.push(id)
      await setSetting(DM_HELD_KEY, ids, 'slack-queue')
      return
    } catch { /* could not record the hold: send it now rather than lose it */ }
  }
  const base = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
  const yes = base + '/approve/slack/' + row.token + '?go=1'
  const no = base + '/approve/slack/' + row.token + '?go=0'
  const where = row.building ? row.building : 'Lighthouse'
  const preview = splitThread(row.body)
  const text = [
    '*Ready to send — ' + where + '*',
    '',
    preview.body + (preview.thread ? '\n\n_(a Spanish copy goes in the thread)_' : ''),
    '',
    '<' + yes + '|✅ Send it>   ·   <' + no + '|🚫 Skip>   ·   <' + base + '/command|Open Command Center>',
    '_Expires in ' + Math.round(rules.approvalExpiryMin / 60) + 'h if nobody acts._',
  ].join('\n')
  for (const approver of rules.approvers) await dmUser(approver, text)
}

/** Approve or skip. The decider is stamped here, server-side, never taken from a client. */
export async function decide(id: string, approve: boolean, actor: string): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from(TABLE)
    .update({
      status: approve ? 'approved' : 'skipped',
      decided_by: String(actor || '').slice(0, 120),
      decided_at: nowIso(),
      updated_at: nowIso(),
      token: null,                     // one-time: the link cannot be replayed
    })
    .eq('id', id).eq('status', 'pending')
    .select('id').maybeSingle()
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'That one was already handled or has expired.' }
  if (approve) await sendOne(id)
  return { ok: true }
}

/** Approve straight from the Slack DM link. The token IS the authorisation, and it burns on use. */
export async function decideByToken(token: string, approve: boolean): Promise<{ ok: boolean; error?: string; row?: OutboxRow }> {
  const t = String(token || '').trim()
  if (!t || t.length < 20) return { ok: false, error: 'That link is not valid.' }
  const db = supabaseAdmin()
  const { data } = await db.from(TABLE).select('*').eq('token', t).eq('status', 'pending').maybeSingle()
  const row = data as OutboxRow | null
  if (!row) return { ok: false, error: 'That one was already handled, or it expired.' }
  const res = await decide(row.id, approve, 'slack-link')
  if (!res.ok) return { ok: false, error: res.error }
  return { ok: true, row }
}

export const FIREHOSE_KEY = 'slack_firehose'
async function firehoseCopyOn(): Promise<boolean> {
  try { const { getSetting } = await import('./app-settings'); const v = await getSetting<any>(FIREHOSE_KEY, null); return !!(v && v.copy === true) } catch { return false }
}

/**
 * THE NIGHT WINDOW, FOR THE OUTBOX TOO (2026-11-09). Jon, 2026-11-05: "nothing posts between 8pm and
 * 7am ET" — and the outbox never asked: the handover could go at 11pm, a sync failure at 3am, a
 * listing-health message at 00:21. A message whose turn comes outside the window now WAITS: the row
 * stays 'approved' and the half-hourly dispatch sends it on the first pass after 7am. Two events are
 * not held, because a guest is at the door tonight: walk_in_risk and blocked_arrival. Nothing else
 * about the rules changes — no room cap and no said-registry check is applied to a rules message; a
 * message that does go out is only RECORDED in the registry, so the room's daily count for Eve's own
 * posts includes it.
 */
const NIGHT_EXEMPT: string[] = ['walk_in_risk', 'blocked_arrival']

/** Actually post. Channel first, then any DMs, then (only when switched on) a copy to the firehose. */
export async function sendOne(id: string, rulesIn?: SlackRules): Promise<{ ok: boolean; error?: string; held?: boolean }> {
  const rules = rulesIn || (await getSlackRules())
  const db = supabaseAdmin()
  const { data } = await db.from(TABLE).select('*').eq('id', id).single()
  const row = data as OutboxRow | null
  if (!row) return { ok: false, error: 'not found' }
  if (row.status !== 'approved') return { ok: false, error: 'not approved' }

  // CHECK THE GATE AGAIN, AT THE MOMENT OF SENDING (2026-08-27).
  //
  // draft() checks whether an alert is allowed when the message is WRITTEN. That is not the same
  // question as whether it is allowed when it is SENT — a row approved this morning, or queued
  // before somebody turned an alert off, would otherwise go out anyway and make a mute look like
  // it had failed. Turning an alert off has to stop the ones already in the queue too, or it is
  // not really off.
  if (!broadcastAllowed(rules, row.event_key as EventKey)) {
    await db.from(TABLE).update({ status: 'skipped', updated_at: nowIso() }).eq('id', id)
    return { ok: false, error: 'muted since this was queued' }
  }

  if (NIGHT_EXEMPT.indexOf(String(row.event_key)) < 0) {
    try {
      const { inPostWindow } = await import('./eve/room-gate')
      if (!inPostWindow()) return { ok: false, held: true, error: 'held until 7am ET' }
    } catch { /* a window that cannot be read never blocks a send */ }
  }

  // WRITTEN EARLIER, STILL TRUE? (Jon 12-27: "sometimes you post things in Slack that are already completed".) A post about
  // cleans or arrivals that sat in the queue describes a day that has moved on. It is dropped, not sent late: the cron
  // that wrote it looks again every half hour and says whatever is still open by then.
  try {
    const { tooOldToSend } = await import('./eve/still-open-rules')
    if (tooOldToSend(String(row.event_key), String((row as any).updated_at || row.created_at), Date.now(), row.decided_at)) {
      await db.from(TABLE).update({ status: 'expired', error: 'written too long ago to still be sure of', updated_at: nowIso() }).eq('id', id)
      return { ok: false, error: 'out of date: the next pass looks again' }
    }
  } catch { /* a check that cannot run never blocks a send */ }

  const problems: string[] = []
  let delivered = 0

  const parts = splitThread(row.body), threadBody = parts.thread
  // Nobody who has left is tagged (12-27: a manager was still on the daily lists a week after their last day).
  const { withoutGone } = await import('./eve/still-open')
  const mainBody = await withoutGone(parts.body).catch(() => parts.body)
  // Who asked for this post (Jon 2026-12-13): the label names that agent; the translation under it is the same post.
  const { EVENT_AGENT } = await import('./slack-label')
  const as = { agent: EVENT_AGENT[String(row.event_key)] }

  if (row.channel_id) {
    const r = await postToChannel(row.channel_id, mainBody, undefined, as)
    if (r.ok) {
      delivered++
      // Counted with Eve's own posts in this room (lib/eve/said.ts) — recorded only, never checked.
      try { const { markSaid } = await import('./eve/said'); await markSaid({ channel: row.channel_id, threadTs: null, text: mainBody, subject: row.group_key, by: 'cron:rules:' + row.event_key, ts: r.ts ? String(r.ts) : null }) } catch { /* best effort */ }
      // The reply is a nice-to-have: if it fails the main message still stands, so it is recorded
      // as a problem but never flips the row to 'failed'.
      if (threadBody && r.ts) {
        const t = await postThreadReply(row.channel_id, String(r.ts), threadBody, { unlabeled: true })
        if (!t.ok) problems.push('thread: ' + (t.error || 'failed'))
      }
    } else problems.push('channel: ' + (r.error || 'failed'))
  }
  for (const u of row.dm_user_ids || []) {
    const r = await dmUser(u, mainBody, undefined, as)
    if (r.ok) {
      delivered++
      if (threadBody && r.ts && r.channel) {
        const t = await postThreadReply(String(r.channel), String(r.ts), threadBody, { unlabeled: true })
        if (!t.ok) problems.push('thread dm ' + u + ': ' + (t.error || 'failed'))
      }
    } else problems.push('dm ' + u + ': ' + (r.error || 'failed'))
  }
  // Jon's copy of everything — but never twice into the same channel.
  // OFF BY DEFAULT (Jon, 2026-11-05: "more effective, more clear and useful"): the approver DM already
  // carries every message, so the second copy in the firehose channel was the same post again.
  // app_settings `slack_firehose` { copy: true } turns it back on.
  if (rules.firehose && rules.firehose !== row.channel_id && (await firehoseCopyOn())) {
    const tag = row.building ? '[' + row.building + '] ' : ''
    await postToChannel(rules.firehose, tag + mainBody, undefined, as)
  }

  const ok = delivered > 0
  await db.from(TABLE).update({
    status: ok ? 'sent' : 'failed',
    sent_at: ok ? nowIso() : null,
    error: problems.length ? problems.join('; ').slice(0, 500) : null,
    updated_at: nowIso(),
  }).eq('id', id)
  return { ok, error: problems.length ? problems.join('; ') : undefined }
}

/** Send everything approved but not yet delivered — the retry path when Slack was down. */
export async function dispatchApproved(limit = 25): Promise<{ sent: number; failed: number }> {
  const rules = await getSlackRules()
  // Approver DMs held overnight go out on the first pass the window is open (see notifyApprovers).
  try {
    if (await postWindowOpen()) {
      const { getSettingFresh, setSetting } = await import('./app-settings')
      const cur = await getSettingFresh<string[]>(DM_HELD_KEY, [])
      const ids = (Array.isArray(cur) ? cur : []).map(String).filter(Boolean)
      if (ids.length) {
        // Cleared first: a DM sent twice is worse than one that waits in the Command Center.
        await setSetting(DM_HELD_KEY, [], 'slack-queue')
        for (const id of ids) await notifyApprovers(id, rules, { flush: true }).catch(() => {})
      }
    }
  } catch { /* the drafts still wait in the Command Center */ }
  const db = supabaseAdmin()
  const { data } = await db.from(TABLE).select('id').eq('status', 'approved').order('created_at').limit(limit)
  let sent = 0
  let failed = 0
  for (const r of (data || []) as any[]) {
    const res = await sendOne(String(r.id), rules)
    if (res.ok) sent++
    else if (!res.held) failed++   // held for the night window: still approved, goes out after 7am
  }
  return { sent, failed }
}

/** Drop anything nobody acted on in time. A stale nudge is worse than no nudge. */
export async function expireStale(): Promise<number> {
  const db = supabaseAdmin()
  const { data } = await db.from(TABLE)
    .update({ status: 'expired', updated_at: nowIso(), token: null })
    .eq('status', 'pending').lt('expires_at', nowIso())
    .select('id')
  return Array.isArray(data) ? data.length : 0
}

/** What the Command Center card shows. */
export async function pendingItems(limit = 20): Promise<OutboxRow[]> {
  const db = supabaseAdmin()
  const { data } = await db.from(TABLE).select('*')
    .eq('status', 'pending').order('created_at', { ascending: false }).limit(limit)
  return (data || []) as OutboxRow[]
}

/** Recent history, so the admin screen can show what actually went out. */
export async function recentItems(limit = 30): Promise<OutboxRow[]> {
  const db = supabaseAdmin()
  const { data } = await db.from(TABLE).select('*')
    .neq('status', 'pending').order('created_at', { ascending: false }).limit(limit)
  return (data || []) as OutboxRow[]
}

/** Render the tag line every grouped message ends with. */
export function ccLine(audience: string[]): string {
  const tags = audience.map(mention).filter(Boolean)
  return tags.length ? tags.join(' ') : ''
}
