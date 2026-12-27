import 'server-only'
// APPROVE ANY EVE ASK — AND ANY SPEND — FROM SLACK (Jon, 2026-10-01: "I should be able to approve any
// Eve ask via Slack, even more spends").
//
// Two kinds of ask land in the approvals room (#vr-eve) as a post whose THREAD is the answer slot:
//   • an agent-mode PROPOSAL ("Eve wants to: …") — eve_actions, status 'proposed'; the post's ts is
//     kept on the row (payload.slack_ts / slack_channel) so a reply finds it.
//   • a SPEND waiting on approval (field_requests.approval_required, approval_status 'pending'), posted
//     when the request is filed; its post is remembered in app_settings (slack_spend_posts), pruned
//     after 14 days, because the table has no column for it and a migration is not worth one map.
//
// A reply in that thread from an APPROVER (Settings → Eve → Agent mode, or the owner) that reads as a
// yes executes the proposal / approves the spend; a no drops / rejects it. Anybody else gets told who
// can. The decision is recorded exactly as the Lighthouse buttons record it (same executors, same
// columns), and the outcome is posted back into the thread so the room sees it was decided.
//
// Nothing about the security model moves into Slack: the Slack user is resolved to their email through
// the workspace directory (lib/slack emailForSlackUser) and checked against the approver list every
// time; the ts match only finds the ask, it never authorises anything.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSetting, setSetting } from '@/lib/app-settings'
import { postThreadReply, emailForSlackUser } from '@/lib/slack'
import { isSuperadmin } from '@/lib/access'
import { bustDay } from '@/lib/bust'
import { getAgentSettings, executeProposal, rejectProposal, tierOf, mayApprove, personRuleOf } from './agent-mode'
import { getApprovalsChannel } from './approvals'
import { EVE_CHANNELS } from '@/lib/slack-rules'
import { approvalsText, deskText, sayAsk } from './teammate-voice'

const SPEND_POSTS_KEY = 'slack_spend_posts'
type SpendPost = { id: string; channel: string; at: string; title?: string }

export const YES = /^\s*(y|ya|yes|yep|yeah|yup|ok|okay|sure|go|go ahead|do it|please do|approved?|approve it|send( it)?|✅|👍)\b/i
export const NO = /^\s*(n|no|nope|nah|reject(ed)?|deny|denied|decline[d]?|drop( it)?|don'?t|do not|stop|❌|👎)\b/i

const money = (n: number) => '$' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })

async function isApprover(email: string | null): Promise<boolean> {
  const e = String(email || '').toLowerCase().trim()
  if (!e) return false
  if (isSuperadmin(e)) return true
  try { const s = await getAgentSettings(); return s.approvers.map(x => String(x).toLowerCase()).indexOf(e) >= 0 } catch { return false }
}

/**
 * WHO MAY ANSWER (Eve audit 2026-10-10). An approver answers anything. A DESK ask — a task, a guest
 * draft or send, no money (agent-mode tierOf) — takes a yes from any team member whose Slack account
 * resolves to a Lighthouse login, while Settings → Eve → Agent mode → deskApprovals is on.
 */
async function canDecide(email: string | null, rows: any[]): Promise<{ ok: boolean; why: string }> {
  const e = String(email || '').toLowerCase().trim()
  if (!e) return { ok: false, why: 'I could not match your Slack account to a Lighthouse login' }
  if (isSuperadmin(e)) return { ok: true, why: 'approver' }
  let s: any = null
  try { s = await getAgentSettings() } catch { s = null }
  if (!s) return { ok: false, why: 'I could not read who may approve — try again in a minute' }
  // ONE RULE FOR EVERY YES (2026-12-12): ./agent-rules mayApprove, row by row — the approver list, the
  // desk tier (a guest_draft row is judged as the guest_reply_send it is: money
  // attached, or a reason that reads as a refund, cancellation, discount or credit, is the approvers'),
  // and now the person's own Team limits. Someone with no Team limits gets exactly the old answer.
  if (!rows.length) return s.approvers.map((x: string) => String(x).toLowerCase()).includes(e) && !personRuleOf(s, e) ? { ok: true, why: 'approver' } : { ok: false, why: 'Only an approver can decide this (Settings → Eve → Agent mode)' }
  const verdicts = rows.map(r => {
    const action = r && r.kind === 'guest_draft' ? 'guest_reply_send' : String(r?.payload?.action || '')
    const payload = r && r.kind === 'guest_draft' ? { usd: r.payload?.usd, summary: String(r.payload?.summary || r.why || '') } : r?.payload
    return mayApprove(s, action, payload, e, false)
  })
  if (rows.length && verdicts.every(v => v === 'approver')) return { ok: true, why: 'approver' }
  if (rows.length && verdicts.every(v => !!v)) return { ok: true, why: 'desk' }
  if (personRuleOf(s, e)) return { ok: false, why: 'Your approvals are limited (Settings → Eve → Agent mode → Team limits) — an approver has to decide this one' }
  if (!s.deskApprovals && !s.approvers.map((x: string) => String(x).toLowerCase()).includes(e)) return { ok: false, why: 'Only an approver can decide this (Settings → Eve → Agent mode)' }
  return { ok: false, why: 'Only an approver can decide this one — it is money, a cancellation or outside the desk' }
}


// ── posting ─────────────────────────────────────────────────────────────────────────────────────

// (postProposalToSlack — one post per proposal — was removed 2026-11-09: nothing had called it since the
// digest below replaced it on 2026-10-07. A proposal reaches Slack only through flushApprovalDigest.)

/**
 * THE APPROVALS DIGEST (Eve audit 2026-10-07). Proposals are queued (payload.slack_pending) by
 * agent-mode notifyProposal and go out here: ONE post, numbered, answered in its thread with
 * "1 yes", "2 no", "1 3 yes", "all yes" (or a bare yes/no when there is only one). Each row keeps the
 * post's ts and its number, so the reply finds it exactly as before. Upkeep proposals are not listed —
 * only counted, with the link to where they wait. Called from the hourly slack-watch cron. Returns how
 * many it listed.
 *
 * TWICE A DAY, THROUGH THE GATE (Jon, 2026-11-05: "more effective, more clear and useful"). It used to
 * flush every hour and could make three posts a pass. Now:
 *   · it flushes at most at the slots in app_settings `eve_approvals_digest` (default 9am and 3pm ET),
 *     and only between 8am and 7pm ET — a slot missed by a pass is caught by the next hourly pass;
 *   · ONE post per room per flush: the desk's asks and the drafts ready to send are one numbered list
 *     in #vr-customercareteam (they were two posts); owner asks stay in the approvals room, because
 *     money and door codes never go to the desk room;
 *   · every post passes lib/eve/room-gate (the 8pm–7am window, quiet hours, the said-registry and the
 *     unchanged per-room cap). A held list waits for the next slot; nothing is stamped as sent.
 *   · THE REGISTRY COMPARES THE ITEMS, NOT THE HEADER (2026-11-09). The desk list's header alone filled
 *     the registry's 14-word fingerprint, so every list after the first was held for a week as "already
 *     said" and its asks aged out unseen. Each post now passes its item lines as `sayText`.
 * `force` (a person pressing run) skips the slot check, never the gate.
 */
/**
 * The waiting asks and drafts that no longer need anybody, by id. `write` closes the settled ones with the reason (a
 * preview only reads). One that couldn't be checked is in the set too, but stays open for the next slot.
 */
async function settledAsks(rows: any[], write: boolean): Promise<Set<string>> {
  const out = new Set<string>()
  if (!rows.length) return out
  const { checkAsk, checkGuest } = await import('./still-open')
  const one = async (r: any) => {
    let go = 'post', why = ''
    try {
      if (r.kind === 'guest_draft') {
        const g = await checkGuest(String(r.payload?.conversationId), String(r.created_at))
        if (g.state !== 'open') { go = 'drop'; why = g.state === 'settled' ? 'the guest said it is sorted' : 'someone already answered the guest' }
      } else { const v = await checkAsk(r.payload, String(r.created_at)); go = v.go; why = v.why }
    } catch { go = 'unread' }
    if (go === 'post') return
    out.add(String(r.id))
    if (go === 'drop' && write) { try { await supabaseAdmin().from('eve_actions').update({ status: 'expired', decided_by: 'checked live', decided_at: new Date().toISOString(), payload: { ...r.payload, slack_pending: false, settled: why } }).eq('id', r.id).eq('status', 'proposed') } catch { /* it is left off this list either way */ } }
  }
  // Six at a time: each is a live read, and the run has other work after this.
  const todo = rows.slice(0, 40)
  for (let k = 0; k < todo.length; k += 6) await Promise.all(todo.slice(k, k + 6).map(one))
  return out
}

export const DIGEST_MAX = 10
export const DIGEST_KEY = 'eve_approvals_digest'
const DIGEST_STATE_KEY = 'eve_approvals_digest_state'
export type DigestCfg = { slotsET: number[]; startET: number; endET: number }
export const DIGEST_DEFAULTS: DigestCfg = { slotsET: [9, 15], startET: 8, endET: 19 }
export async function getDigestCfg(): Promise<DigestCfg> {
  const v = await getSetting<any>(DIGEST_KEY, null)
  const d = DIGEST_DEFAULTS
  if (!v || typeof v !== 'object') return d
  const hr = (x: any, dd: number) => (Number.isFinite(Number(x)) && Number(x) >= 0 && Number(x) <= 23 ? Number(x) : dd)
  const slots = Array.isArray(v.slotsET) ? v.slotsET.map(Number).filter((n: number) => Number.isFinite(n) && n >= 0 && n <= 23) : d.slotsET
  return { slotsET: slots.length ? slots.sort((a: number, b: number) => a - b) : d.slotsET, startET: hr(v.startET, d.startET), endET: hr(v.endET, d.endET) }
}

export async function flushApprovalDigest(opts: { preview?: boolean; force?: boolean } = {}): Promise<{ posted: number; waiting: number; upkeep: number; text?: string; error?: string; desk?: number; drafts?: number; skipped?: string; held?: string[] }> {
  // THE SLOT (Jon, 2026-11-05): 8am–7pm ET only, at most at each configured slot once a day.
  const { etHour, etDate, gatedPost } = await import('./room-gate')
  const cfg = await getDigestCfg()
  const h = etHour(), today = etDate()
  let slotKey = ''
  if (!opts.preview) {
    if (h < cfg.startET || h >= cfg.endET) return { posted: 0, waiting: 0, upkeep: 0, skipped: `outside ${cfg.startET}:00–${cfg.endET}:00 ET` }
    const slot = cfg.slotsET.filter(s => s <= h).pop()
    if (slot === undefined && !opts.force) return { posted: 0, waiting: 0, upkeep: 0, skipped: 'before the first slot' }
    slotKey = `${today}@${slot ?? h}`
    const st = (await getSetting<any>(DIGEST_STATE_KEY, null)) || {}
    if (!opts.force && st.last === slotKey) return { posted: 0, waiting: 0, upkeep: 0, skipped: `slot ${slotKey} already flushed` }
  }
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 3 * 86400_000).toISOString()
  const { data } = await db.from('eve_actions').select('id,kind,payload,status,created_at').in('kind', ['ask', 'guest_draft']).eq('status', 'proposed').gte('created_at', since).order('created_at', { ascending: true }).limit(300)
  let all = ((data as any[]) || [])
  // CHECKED AGAIN BEFORE ANYONE IS ASKED (Jon 12-27). These were proposed up to a day ago and wait for a slot, so of ten
  // checked in December, seven asked for something already done: the clean had a name, the task was closed, we had
  // answered the guest. Each one is read live now. What is settled is closed with the reason and never listed; what
  // can't be read waits for the next slot.
  const stale = await settledAsks(all.filter(r => r.payload?.slack_pending === true && !r.payload?.slack_ts), !opts.preview)
  all = all.filter(r => !stale.has(String(r.id)))
  const rows = all.filter(r => r.kind === 'ask' && r.payload?.type === 'action')
  // Panel-only watches never reach Slack, including any queued before they were made panel-only.
  const { PANEL_ONLY_WATCHES } = await import('./agent-mode')
  const pending = rows.filter(r => r.payload?.slack_pending === true && !r.payload?.slack_ts && !PANEL_ONLY_WATCHES.has(String(r.payload?.watchKey || '')))
  const upkeep = rows.filter(r => r.payload?.slack_skip === 'upkeep').length
  // DRAFTS READY (Eve audit 2026-10-10): a reply Eve already wrote for a guest past the reply-by time,
  // waiting for a person to send it. It used to wait silently on /messages; the desk never knew.
  const drafts = all.filter(r => r.kind === 'guest_draft' && r.payload?.slack_pending === true && !r.payload?.slack_ts && r.payload?.conversationId)
  // THE DESK'S OWN WORK GOES TO THE DESK (Eve audit 2026-10-10). Tasks, guest drafts and sends — no
  // money — are listed in #vr-customercareteam, where the people who can say yes are; everything else
  // goes to the approvals channel for the approver list, as before.
  const deskRows = pending.filter(r => tierOf(String(r.payload?.action || ''), r.payload) === 'desk')
  const ownerRows = pending.filter(r => !deskRows.includes(r))
  const markSlot = async () => { if (slotKey) { try { await setSetting(DIGEST_STATE_KEY, { last: slotKey, at: new Date().toISOString() }, 'slack-approvals') } catch { /* next pass may try again */ } } }
  if (!pending.length && !drafts.length) { if (!opts.preview) await markSlot(); return { posted: 0, waiting: 0, upkeep, desk: 0, drafts: 0 } }
  const base = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
  const line = (r: any, i: number) => {
    const pl = r.payload || {}
    const why = String(pl.why || '').replace(/\s+/g, ' ').slice(0, 140)
    const usd = Number(pl.usd) || 0
    return `*${i + 1}.* ${sayAsk(String(pl.summary || '')).slice(0, 220)}${usd ? ` · ${money(usd)}` : ''}${why ? `\n      _${why}_` : ''}`
  }
  const previews: string[] = []
  const held: string[] = []
  let posted = 0, error: string | undefined
  const stamp = async (list: any[], chId: string, ts: string, offset = 0) => {
    for (let i = 0; i < list.length; i++) {
      const pl = list[i].payload || {}
      try { await db.from('eve_actions').update({ payload: { ...pl, slack_pending: false, slack_channel: chId, slack_ts: ts, slack_index: offset + i + 1, slack_sent_at: new Date().toISOString() } }).eq('id', list[i].id) } catch { /* the reply will miss this one; it still waits in Lighthouse */ }
    }
  }

  // 1. Owner-tier asks → the approvals channel.
  if (ownerRows.length) {
    const ch = await getApprovalsChannel()
    if (!ch) error = 'no Slack approvals channel'
    else {
      const list = ownerRows.slice(0, DIGEST_MAX)
      const text = approvalsText({ lines: list.map(line), more: ownerRows.length - list.length, upkeep, upkeepUrl: `${base}/upkeep` })
      if (opts.preview) previews.push(text)
      else {
        const r = await gatedPost({ channel: ch.id, text, sayText: list.map(x => `${x.id} ${String(x.payload?.summary || '')}`).join(' '), by: 'cron:approvals-digest', summary: `approvals digest in the approvals room (${list.length})` })
        if (r.held) held.push(`approvals room: ${r.held}`)
        else if (!r.ok || !r.ts) error = r.error || 'refused'
        else { await stamp(list, ch.id, String(r.ts)); posted += list.length }
      }
    }
  }
  // 2. The desk's asks AND the drafts ready to send → ONE numbered list in the customer care room,
  // answerable by the team: "1 yes" does an ask, "3 send" sends a draft as the person who said so.
  if (deskRows.length || drafts.length) {
    const asks = deskRows.slice(0, DIGEST_MAX)
    const dList = drafts.slice(0, DIGEST_MAX)
    const dline = (r: any, i: number) => {
      const pl = r.payload || {}
      const who = `${String(pl.guest || 'the guest')}${pl.unit ? ` (${String(pl.unit)})` : ''}`
      const why = String(r.why || '').replace(/\s+/g, ' ').slice(0, 100)
      return `*${i + 1}.* ${who}${why ? ` — _${why}_` : ''}\n      “${String(pl.draft || '').replace(/\s+/g, ' ').slice(0, 320)}${String(pl.draft || '').length > 320 ? '…' : ''}”\n      <${base}/messages/${encodeURIComponent(String(pl.conversationId))}|open the thread to edit>`
    }
    const total = asks.length + dList.length
    const text = deskText({ asks: asks.map(line), drafts: dList.map((r, i) => dline(r, asks.length + i)), more: deskRows.length - asks.length + drafts.length - dList.length })
    if (opts.preview) previews.push(text)
    else {
      const r = await gatedPost({ channel: EVE_CHANNELS.ccsJon, text, sayText: [...asks, ...dList].map(x => `${x.id} ${String(x.payload?.summary || x.payload?.guest || '')}`).join(' '), by: 'cron:approvals-digest', summary: `desk list in #vr-customercareteam (${asks.length} asks, ${dList.length} drafts)` })
      if (r.held) held.push(`customer care room: ${r.held}`)
      else if (!r.ok || !r.ts) error = error || r.error || 'refused'
      else { await stamp(asks, EVE_CHANNELS.ccsJon, String(r.ts)); await stamp(dList, EVE_CHANNELS.ccsJon, String(r.ts), asks.length); posted += total }
    }
  }
  if (opts.preview) return { posted: 0, waiting: pending.length, upkeep, text: previews.join('\n\n— — —\n\n'), desk: deskRows.length, drafts: drafts.length }
  // The slot is spent once it was tried: a held list waits for the next slot, not the next hour.
  await markSlot()
  return { posted, waiting: Math.max(0, pending.length + drafts.length - posted), upkeep, error, desk: deskRows.length, drafts: drafts.length, held: held.length ? held : undefined }
}

/** Which numbers a reply decides, and how. "1 yes 2 no", "1,3 yes", "yes 2", "all yes". */
export function parseDigestReply(text: string, n: number): { idx: number; yes: boolean }[] {
  const t = String(text || '').toLowerCase().replace(/<@[a-z0-9]+>/g, ' ')
  const out: Record<number, boolean> = {}
  const verdict = (w: string) => (YES.test(w) ? true : NO.test(w) ? false : null)
  const nums = (s: string): number[] => /all|every|both/.test(s) ? Array.from({ length: n }, (_, i) => i + 1) : (s.match(/\d+/g) || []).map(Number).filter(x => x >= 1 && x <= n)
  const W = '(yes|y|yep|yeah|ok|okay|approve[d]?|go|do it|send(?: it)?|no|n|nope|nah|reject(?:ed)?|drop|skip|deny)'
  const L = '((?:all|every|both)|\\d+(?:\\s*(?:,|&|and|\\s)\\s*\\d+)*)'
  // "1 3 yes", "all yes", "2: no"
  for (const m of Array.from(t.matchAll(new RegExp(L + '\\s*[:.\\-–—=]?\\s*' + W + '\\b', 'g')))) { const v = verdict(m[2]); if (v != null) for (const i of nums(m[1])) out[i] = v }
  // "yes 1 3", "no to 2"
  for (const m of Array.from(t.matchAll(new RegExp('\\b' + W + '\\s*(?:to|for|on)?\\s*' + L, 'g')))) { const v = verdict(m[1]); if (v != null) for (const i of nums(m[2])) if (!(i in out)) out[i] = v }
  if (!Object.keys(out).length && n === 1) { const v = verdict(t.trim()); if (v != null) out[1] = v }
  return Object.keys(out).map(k => ({ idx: Number(k), yes: out[Number(k)] }))
}

/**
 * A spend waiting on approval, into the approvals room. Called when the request is filed.
 *
 * THROUGH THE GATE (2026-11-09). This was a direct post at whatever hour the request was filed. It now
 * passes lib/eve/room-gate (the 8pm–7am window, quiet hours, the said-registry; no room cap — a person
 * filed it). A spend held by the gate is remembered (app_settings `slack_spend_held`) and posted by
 * flushHeldSpends on the next hourly pass inside the window, if it is still pending. The Lighthouse
 * buttons work the whole time.
 */
type SpendReq = { id: string | number; title?: string | null; amount_usd?: number | null; unit?: string | null; building?: string | null; vendor?: string | null; created_by_email?: string | null; description?: string | null; type?: string | null }
const SPEND_HELD_KEY = 'slack_spend_held'
type HeldSpend = { req: SpendReq; at: string }
export async function postSpendToSlack(req: SpendReq, opts: { retry?: boolean } = {}): Promise<{ ok: boolean; error?: string; held?: string }> {
  const ch = await getApprovalsChannel()
  if (!ch) return { ok: false, error: 'no Slack approvals channel' }
  const where = [req.building, req.unit].filter(Boolean).join(' · ')
  const who = String(req.created_by_email || '').split('@')[0]
  const amt = Number(req.amount_usd) > 0 ? money(Number(req.amount_usd)) : 'amount not set'
  const text = `💵 *Spend to approve — ${amt}:* ${String(req.title || req.type || 'request').slice(0, 200)}${where ? `\n_Where:_ ${where}` : ''}${req.vendor ? `\n_Vendor:_ ${req.vendor}` : ''}${who ? `\n_Asked by:_ ${who}` : ''}${req.description ? `\n_Note:_ ${String(req.description).slice(0, 240)}` : ''}\n\nReply *yes* in this thread to approve · *no* to reject.`
  const { gatedPost } = await import('./room-gate')
  const r = await gatedPost({ channel: ch.id, text, sayText: `spend ${String(req.id)} ${String(req.title || req.type || '')}`, subject: 'spend:' + String(req.id), by: 'spend-approval', summary: `spend to approve (${amt}): ${String(req.title || req.type || 'request').slice(0, 120)}` })
  if (r.held) {
    if (!opts.retry) {
      try {
        const cur = (await getSetting<Record<string, HeldSpend>>(SPEND_HELD_KEY, {})) || {}
        cur[String(req.id)] = { req, at: new Date().toISOString() }
        await setSetting(SPEND_HELD_KEY, cur, 'slack-approvals')
      } catch { /* it still waits in Lighthouse */ }
    }
    return { ok: false, held: r.held, error: 'held — ' + r.held }
  }
  if (!r.ok || !r.ts) return { ok: false, error: r.error || 'refused' }
  try {
    const cur = (await getSetting<Record<string, SpendPost>>(SPEND_POSTS_KEY, {})) || {}
    const keep: Record<string, SpendPost> = {}
    const cutoff = Date.now() - 14 * 86400000
    for (const k of Object.keys(cur)) if (Date.parse(cur[k]?.at || '') > cutoff) keep[k] = cur[k]
    keep[String(r.ts)] = { id: String(req.id), channel: ch.id, at: new Date().toISOString(), title: String(req.title || '').slice(0, 120) }
    await setSetting(SPEND_POSTS_KEY, keep, 'slack-approvals')
  } catch { /* the post is up; without the map a reply cannot find it — the Lighthouse buttons still work */ }
  return { ok: true }
}

/**
 * Post the spends the gate held, once the window is open. Called from the hourly slack-watch cron.
 * A spend decided in Lighthouse meanwhile, or held for more than three days, is dropped from the list.
 */
export async function flushHeldSpends(): Promise<{ posted: number; waiting: number; dropped: number }> {
  const out = { posted: 0, waiting: 0, dropped: 0 }
  const { inPostWindow } = await import('./room-gate')
  let held: Record<string, HeldSpend> = {}
  try { held = (await getSetting<Record<string, HeldSpend>>(SPEND_HELD_KEY, {})) || {} } catch { return out }
  const ids = Object.keys(held)
  if (!ids.length) return out
  if (!inPostWindow()) { out.waiting = ids.length; return out }
  const db = supabaseAdmin()
  const done: string[] = []
  for (const id of ids) {
    const h = held[id]
    if (!h || !h.req || Date.parse(String(h.at || '')) < Date.now() - 3 * 86400_000) { done.push(id); out.dropped++; continue }
    try {
      const { data } = await db.from('field_requests').select('id,approval_status').eq('id', h.req.id).maybeSingle()
      const st = String((data as any)?.approval_status || '')
      if (!data || (st && st !== 'pending')) { done.push(id); out.dropped++; continue }
    } catch { out.waiting++; continue }
    const r = await postSpendToSlack(h.req, { retry: true })
    if (r.ok) { done.push(id); out.posted++ } else out.waiting++
  }
  if (done.length) {
    try {
      // Re-read before writing: a spend filed while this ran must not be lost.
      const cur = (await getSetting<Record<string, HeldSpend>>(SPEND_HELD_KEY, {})) || {}
      for (const id of done) delete cur[id]
      await setSetting(SPEND_HELD_KEY, cur, 'slack-approvals')
    } catch { /* the next pass tries again; the said-registry stops a second post */ }
  }
  return out
}

// ── replies ─────────────────────────────────────────────────────────────────────────────────────

/**
 * A thread reply that may be an answer to an ask. Returns true when it was one (handled, answered in
 * the thread), false when the thread is not an ask — the caller carries on as before.
 */
export async function handleApprovalReply(ev: { channel?: string; thread_ts?: string; ts?: string; user?: string; text?: string }): Promise<boolean> {
  const channel = String(ev.channel || ''), root = String(ev.thread_ts || '')
  if (!channel || !root || root === String(ev.ts || '') || !ev.user) return false
  const text = String(ev.text || '').replace(/<@[A-Z0-9]+>/g, '').trim()   // '@Eve yes' is a yes
  const yes = YES.test(text), no = !yes && NO.test(text)

  // Which ask is this thread? A proposal first (its row carries the ts), then a spend (the map).
  let proposal: any = null
  let digest: any[] = []
  try {
    const { data } = await supabaseAdmin().from('eve_actions').select('id,kind,status,payload,why').eq('payload->>slack_ts', root).limit(DIGEST_MAX + 5)
    const found = (data || []) as any[]
    if (found.length > 1 || (found[0] && found[0].payload?.slack_index)) digest = found.sort((a, b) => Number(a.payload?.slack_index || 0) - Number(b.payload?.slack_index || 0))
    else proposal = found[0] || null
  } catch { proposal = null }
  if (digest.length && digest.every(r => r.kind === 'guest_draft')) return await decideDraftDigest(channel, root, String(ev.user), text, digest)
  // ONE DESK LIST (Jon, 2026-11-05): asks and drafts share a numbered list now — each number goes to its own path.
  if (digest.length && digest.some(r => r.kind === 'guest_draft')) return await decideMixedDigest(channel, root, String(ev.user), text, digest)
  if (digest.length) return await decideDigest(channel, root, String(ev.user), text, digest)
  if (proposal && proposal.kind === 'guest_draft') return await decideDraftDigest(channel, root, String(ev.user), text, [proposal])
  let spend: SpendPost | null = null
  if (!proposal) {
    try { const m = (await getSetting<Record<string, SpendPost>>(SPEND_POSTS_KEY, {})) || {}; spend = m[root] || null } catch { spend = null }
  }
  if (!proposal && !spend) return await decideInConversation(channel, root, String(ev.user), text)

  const reply = (t: string) => postThreadReply(channel, root, t).catch(() => null)
  if (!yes && !no) { await reply(`Reply *yes* to approve or *no* to drop it.`); return true }

  const email = await emailForSlackUser(String(ev.user)).catch(() => null)
  const may = proposal ? await canDecide(email, [proposal]) : { ok: await isApprover(email), why: 'Only an approver can decide a spend (Settings → Eve → Agent mode)' + (email ? '' : ' — and I could not match your Slack account to a Lighthouse login') }
  if (!may.ok) { await reply(may.why + '.'); return true }
  const by = String(email)

  if (proposal) {
    if (proposal.status !== 'proposed') { await reply(`Already ${proposal.status}.`); return true }
    if (no) { await rejectProposal(String(proposal.id), by, text); await reply(`Dropped — I won't do that. (${by.split('@')[0]})`); return true }
    const res = await executeProposal(String(proposal.id), by)
    await reply(res.ok ? `Done — ${res.done}. It's on my log.${res.undo ? ' Reply *undo* in Lighthouse within 24h to put it back.' : ''} (${by.split('@')[0]})` : `I couldn't: ${res.error}`)
    return true
  }

  // A spend: the same columns the Decide buttons write (app/api/requests/update, action 'decide').
  try {
    const db = supabaseAdmin()
    const { data: cur } = await db.from('field_requests').select('id,approval_status,title,amount_usd').eq('id', spend!.id).maybeSingle()
    if (!cur) { await reply(`That request is gone.`); return true }
    if ((cur as any).approval_status && (cur as any).approval_status !== 'pending') { await reply(`Already ${(cur as any).approval_status}.`); return true }
    const approved = yes
    const { error } = await db.from('field_requests').update({
      approval_status: approved ? 'approved' : 'rejected',
      status: approved ? 'open' : 'rejected',
      approver_email: by, approved_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq('id', spend!.id)
    if (error) throw error
    bustDay()
    const amt = Number((cur as any).amount_usd) > 0 ? ' ' + money(Number((cur as any).amount_usd)) : ''
    await reply(approved ? `✅ Approved${amt} — ${String((cur as any).title || '').slice(0, 120)}. (${by.split('@')[0]})` : `❌ Rejected — ${String((cur as any).title || '').slice(0, 120)}. (${by.split('@')[0]})`)
  } catch (e: any) { await reply(`I couldn't record that: ${String(e?.message || e).slice(0, 120)}`) }
  return true
}

/**
 * A YES IN THE THREAD WHERE SHE ASKED (Jon, Dec 7: "yes" under Eve's Elser 4708 deep-clean proposal did not
 * count — the approval only read replies under the #vr-eve post). A proposal made from a Slack conversation
 * carries that conversation (payload.origin_channel / origin_thread, lib/eve/agent-mode proposalMeta), so a
 * short yes or no in the SAME thread decides it, by the same rules as a reply under the approvals post:
 * the person must be allowed to decide (canDecide), and the same executor runs. Only a short answer counts
 * ("yes", "1 yes", "all no"); anything longer or with a question mark is a message for Eve and goes to her.
 * Two or more open proposals and a bare "yes": she lists them and asks which, rather than guess.
 */
async function decideInConversation(channel: string, root: string, user: string, text: string): Promise<boolean> {
  const t = String(text || '').trim()
  if (!t || t.length > 60 || t.indexOf('?') >= 0) return false
  let rows: any[] = []
  try {
    const since = new Date(Date.now() - 48 * 3600 * 1000).toISOString()
    const { data } = await supabaseAdmin().from('eve_actions').select('id,kind,status,payload,why,created_at').eq('status', 'proposed')
      .eq('payload->>origin_channel', channel).eq('payload->>origin_thread', root).neq('kind', 'guest_draft').gte('created_at', since).order('created_at', { ascending: true }).limit(DIGEST_MAX)
    rows = (data || []) as any[]
  } catch { rows = [] }
  if (!rows.length) return false
  const reply = (m: string) => postThreadReply(channel, root, m).catch(() => null)
  const picks = parseDigestReply(t, rows.length)
  if (!picks.length) {
    if (!YES.test(t) && !NO.test(t)) return false
    const list = rows.map((r, i) => `${i + 1}. ${String(r.payload?.summary || r.why || r.kind).slice(0, 140)}`).join('\n')
    await reply(`Which one? ${rows.length} are waiting in this thread:\n${list}\nReply like \`1 yes\`, \`2 no\` or \`all yes\`.`)
    return true
  }
  const email = await emailForSlackUser(user).catch(() => null)
  const chosen = picks.map(pk => rows[pk.idx - 1]).filter(Boolean)
  const may = await canDecide(email, chosen)
  if (!may.ok) { await reply(may.why + '.'); return true }
  const by = String(email)
  const lines: string[] = []
  for (const pk of picks.sort((a, b) => a.idx - b.idx)) {
    const row = rows[pk.idx - 1]
    if (!row) continue
    const label = rows.length > 1 ? `${pk.idx}. ` : ''
    if (!pk.yes) { await rejectProposal(String(row.id), by, t); lines.push(`${label}Dropped. I won't do that.`); continue }
    const res = await executeProposal(String(row.id), by)
    lines.push(res.ok ? `${label}Done: ${String(res.done || '').slice(0, 160)}` : `${label}I couldn't: ${String(res.error || '').slice(0, 160)}`)
  }
  await reply(`${lines.join('\n')}\n(${by.split('@')[0]})`)
  return true
}

/** A reply under an approvals digest: decide each number it names. */
async function decideDigest(channel: string, root: string, user: string, text: string, rows: any[]): Promise<boolean> {
  const reply = (t: string) => postThreadReply(channel, root, t).catch(() => null)
  const n = rows.length
  const picks = parseDigestReply(text, n)
  if (!picks.length) {
    // Not an answer (a question, a comment): say how to answer once, briefly.
    await reply(n === 1 ? 'Reply *yes* or *no*.' : 'Reply with the numbers, like `1 yes`, `2 no` or `all yes`.')
    return true
  }
  const email = await emailForSlackUser(user).catch(() => null)
  const chosen = picks.map(pk => rows.find(r => Number(r.payload?.slack_index) === pk.idx) || rows[pk.idx - 1]).filter(Boolean)
  const may = await canDecide(email, chosen.length ? chosen : rows)
  if (!may.ok) { await reply(may.why + '.'); return true }
  const by = String(email)
  const lines: string[] = []
  for (const pk of picks.sort((a, b) => a.idx - b.idx)) {
    const row = rows.find(r => Number(r.payload?.slack_index) === pk.idx) || rows[pk.idx - 1]
    if (!row) continue
    if (row.status !== 'proposed') { lines.push(`${pk.idx}. already ${row.status}`); continue }
    if (!pk.yes) { await rejectProposal(String(row.id), by, text); lines.push(`${pk.idx}. dropped`); continue }
    const res = await executeProposal(String(row.id), by)
    lines.push(res.ok ? `${pk.idx}. done — ${String(res.done || '').slice(0, 120)}` : `${pk.idx}. couldn't: ${String(res.error || '').slice(0, 120)}`)
  }
  await reply(`${lines.join('\n')}\n(${by.split('@')[0]})`)
  return true
}

/**
 * A reply under the drafts list: "1 send" sends draft 1 to the guest AS THE PERSON WHO SAID SO — the
 * same path as the Send button on /inbox (guest_reply_send, human:true), so the thread shows their
 * name and the response clock counts them. "2 no" discards. Any team member with a Lighthouse login.
 */
async function decideDraftDigest(channel: string, root: string, user: string, text: string, rows: any[]): Promise<boolean> {
  const reply = (t: string) => postThreadReply(channel, root, t).catch(() => null)
  // Numbers can run past the row count (Jon, 2026-11-05): the daily "Fixed" post adds items in its thread, numbered on.
  const n = Math.max(rows.length, ...rows.map(r => Number(r.payload?.slack_index) || 0))
  const picks = parseDigestReply(text, n)
  if (!picks.length) { await reply(n === 1 ? 'Reply *send* to send it to the guest, or *no* to drop the draft.' : 'Reply with the numbers, like `1 send`, `2 no` or `all send`.'); return true }
  const email = await emailForSlackUser(user).catch(() => null)
  // Judged on the drafts this reply names (as the mixed list does), so one approver-only draft on the
  // list does not stop the desk sending the others.
  const chosen = picks.map(pk => rows.find(r => Number(r.payload?.slack_index) === pk.idx)).filter(Boolean)
  const may = await canDecide(email, chosen.length ? chosen : rows)
  if (!may.ok) { await reply(may.why + '.'); return true }
  const by = String(email)
  const lines = await sendDraftPicks(rows, picks, by)
  await reply(`${lines.join('\n')}\n(${by.split('@')[0]})`)
  return true
}

/**
 * A reply under the ONE DESK LIST (Jon, 2026-11-05): numbered asks and drafts together. An ask's number
 * runs the ask path; a draft's number runs the send path — and a draft goes to a guest only when the
 * reply says "send", so "all yes" never messages a guest by accident.
 */
async function decideMixedDigest(channel: string, root: string, user: string, text: string, rows: any[]): Promise<boolean> {
  const reply = (t: string) => postThreadReply(channel, root, t).catch(() => null)
  const n = Math.max(rows.length, ...rows.map(r => Number(r.payload?.slack_index) || 0))
  const picks = parseDigestReply(text, n)
  if (!picks.length) { await reply('Reply with the numbers, like `1 yes`, `2 no` or `3 send`.'); return true }
  const rowAt = (i: number) => rows.find(r => Number(r.payload?.slack_index) === i) || null
  const email = await emailForSlackUser(user).catch(() => null)
  const chosen = picks.map(pk => rowAt(pk.idx)).filter(Boolean)
  const may = await canDecide(email, chosen.length ? chosen : rows)
  if (!may.ok) { await reply(may.why + '.'); return true }
  const by = String(email)
  const saysSend = /\bsend\b/i.test(text)
  const lines: string[] = []
  for (const pk of picks.sort((a, b) => a.idx - b.idx)) {
    const row = rowAt(pk.idx)
    if (!row) continue
    if (row.kind === 'guest_draft') {
      if (pk.yes && !saysSend) { lines.push(`${pk.idx}. a draft to a guest — reply \`${pk.idx} send\` to send it`); continue }
      lines.push(...(await sendDraftPicks([row], [{ idx: pk.idx, yes: pk.yes }], by)))
    } else {
      if (row.status !== 'proposed') { lines.push(`${pk.idx}. already ${row.status}`); continue }
      if (!pk.yes) { await rejectProposal(String(row.id), by, text); lines.push(`${pk.idx}. dropped`); continue }
      const res = await executeProposal(String(row.id), by)
      lines.push(res.ok ? `${pk.idx}. done — ${String(res.done || '').slice(0, 120)}` : `${pk.idx}. couldn't: ${String(res.error || '').slice(0, 120)}`)
    }
  }
  await reply(`${lines.join('\n')}\n(${by.split('@')[0]})`)
  return true
}

/** Send (or drop) the picked drafts as `by`. Returns one line per pick. */
async function sendDraftPicks(rows: any[], picks: { idx: number; yes: boolean }[], by: string): Promise<string[]> {
  const db = supabaseAdmin()
  const nowISO = new Date().toISOString()
  const lines: string[] = []
  // By its number only; the position fallback is for rows posted before numbers were kept — a number
  // that names a line with no draft must never send a different guest's draft.
  const numbered = rows.some(r => Number(r.payload?.slack_index) > 0)
  // THE MASTER SWITCH APPLIES HERE TOO (2026-11-10). A "send" in this thread ran the guest_reply_send
  // executor directly: it was checked for WHO (canDecide, in the callers) but never for whether agent
  // mode is on — executeProposal refuses when it is OFF, this path did not, so a list posted before the
  // switch was turned off could still message guests from Slack. Read fresh (the kill switch is never
  // cached); no row or no read is OFF. A drop ("2 no") needs no switch, as rejectProposal needs none.
  // The draft itself is left 'proposed', so the Send button on /inbox — a person, in the app — still works.
  let agentOn = false
  try { agentOn = (await getAgentSettings()).enabled === true } catch { agentOn = false }
  for (const pk of picks.sort((a, b) => a.idx - b.idx)) {
    const row = rows.find(r => Number(r.payload?.slack_index) === pk.idx) || (numbered ? null : rows[pk.idx - 1])
    if (!row) { lines.push(`${pk.idx}. no draft on that line`); continue }
    const pl = row.payload || {}
    if (pk.yes && !agentOn) { lines.push(`${pk.idx}. not sent — agent mode is OFF, so nothing goes to a guest from Slack. Send it from Lighthouse (/inbox) or switch agent mode on.`); continue }
    // Claim it first — the Lighthouse Send button and this reply must never both send.
    const { data: claim } = await db.from('eve_actions').update({ status: pk.yes ? 'approved' : 'rejected', decided_by: by, decided_at: nowISO }).eq('id', row.id).eq('status', 'proposed').select('id')
    if (!((claim as any[]) || []).length) { lines.push(`${pk.idx}. already handled in Lighthouse`); continue }
    if (!pk.yes) {
      await db.from('eve_actions').update({ status: 'rejected', result: { note: 'dropped from Slack by ' + by } }).eq('id', row.id)
      lines.push(`${pk.idx}. dropped`); continue
    }
    try {
      const { runExecutor } = await import('./executors')
      const r = await runExecutor('guest_reply_send', { conversationId: String(pl.conversationId), body: String(pl.draft || '') }, { by: 'chat', actor: by, human: true })
      await db.from('eve_actions').update({ status: r.ok ? 'executed' : 'failed', executed_at: r.ok ? nowISO : null, result: { by, ok: r.ok, done: r.ok ? r.summary : null, error: r.ok ? null : r.error, via: 'slack' } }).eq('id', row.id)
      const { recordAgentAction } = await import('./agent-mode')
      await recordAgentAction('guest_reply_send', { rung: 2, allowed: r.ok, mode: 'act', reason: r.ok ? `sent by ${by} from Slack` : `send by ${by} failed: ${r.error}`, summary: r.summary, ref: r.ref || null, by: 'chat', actor: by, countAs: 'none' })
      // The note said "it's sorted" for a glitch: the glitch goes to the manager to close.
      let closing = ''
      if (r.ok) { try { const { glitchIdOfDraft, requestGlitchCompletion } = await import('@/lib/glitch-complete'); const gid = glitchIdOfDraft(pl); if (gid) { const c = await requestGlitchCompletion(gid, by, `guest told via Eve's note, sent from Slack by ${by.split('@')[0]}`); if (c.ok && c.status === 'manager_review') closing = ' · glitch sent to the manager to close' } } catch { /* the send stands */ } }
      lines.push(r.ok ? `${pk.idx}. sent to ${String(pl.guest || 'the guest')}${closing}` : `${pk.idx}. couldn't send: ${String(r.error || r.summary || '').slice(0, 120)}`)
    } catch (e: any) {
      await db.from('eve_actions').update({ status: 'failed', result: { by, ok: false, error: String(e?.message || e).slice(0, 200) } }).eq('id', row.id)
      lines.push(`${pk.idx}. couldn't send: ${String(e?.message || e).slice(0, 120)}`)
    }
  }
  return lines
}
