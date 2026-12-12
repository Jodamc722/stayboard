// BOARD SOURCES — the server side (Jon, 2026-12-11). The rules and the reasons are in lib/boards-sources-rules.ts.
//
// Each source READS ONLY and runs inside the hourly board sweep (lib/boards sweepBoard), personal boards only:
//   slack  the Lighthouse bot's own history reads (conversations.history) of the channels it is in, ONE scan per sweep
//          shared by every board. No user token, no new Slack OAuth, no DMs (the bot has no im:history), nothing posted.
//   work   breezeway_tasks_sync, glitches and the approval queues, matched to the person through person_xref.
//   money  the Revenue App mirror (rev_unit_month, rev_budget_month, rev_pnl_line), only for the money list (MONEY_PEOPLE_KEY).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { accessForEmail, isSuperadmin } from './access'
import { atLeast } from './features'
import { getSetting, setSetting } from './app-settings'
import { getDirectory, slackGet } from './slack'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { budgetBlock } from './ai-budget'
import { maskCodeNearDigits } from './eve/redact'
import { cleanSummary } from './boards-rules'
import {
  DEFAULT_MONEY_PEOPLE, MONEY_PEOPLE_KEY, MONEY_PREFIX, SLACK_PREFIX, SOURCE_SUMMARY_PROMPT, SUGGEST_PROMPT, WORK_PREFIX,
  bwCard, bwIsMine, cleanMoneyPeople, cleanSuggestion, eveApprovalsCard, fallbackAreas, glitchCard, glitchIsMine, mayGetMoney, paceCards,
  profitCard, reconcile, refundCard, slackCards, slackIdFor, withMoneyRule,
  type BuildingPace, type HaveCard, type SlackHistMsg, type SourceCard, type SourceKey,
} from './boards-sources-rules'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: any) => str(v).trim().toLowerCase()
const nowIso = () => new Date().toISOString()
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

type BoardRef = { id: string; kind: string; owner_email: string; settings: { slackEmoji?: string; summaries?: boolean } }

// ── The money list ──────────────────────────────────────────────────────────────────────────────
/** Who gets money data on boards: the owner's allow-list (Eric, Bethany and Jon by default). */
export async function getMoneyPeople(): Promise<string[]> {
  return cleanMoneyPeople(await getSetting<any>(MONEY_PEOPLE_KEY, DEFAULT_MONEY_PEOPLE))
}
export async function setMoneyPeople(v: unknown, by: string): Promise<{ ok: boolean; error?: string }> {
  if (!Array.isArray(v)) return { ok: false, error: 'Send a list of emails.' }
  return setSetting(MONEY_PEOPLE_KEY, cleanMoneyPeople(v), by)
}
/** Is this person on the money list. The owner always is. */
export async function moneyAllowedFor(email: string, people?: string[]): Promise<boolean> {
  return mayGetMoney(people || await getMoneyPeople(), email, isSuperadmin(email))
}

// ── Writing cards for a source ──────────────────────────────────────────────────────────────────
/** Existing cards for these keys (finished ones too) plus the open cards under the prefix. */
async function haveFor(boardId: string, prefix: string, keys: string[]): Promise<HaveCard[]> {
  const db = supabaseAdmin()
  const cols = 'id,thread_id,done,title,notes,due_on'
  const out = new Map<string, HaveCard>()
  for (let i = 0; i < keys.length; i += 100) {
    const { data } = await db.from('board_cards').select(cols).eq('board_id', boardId).in('thread_id', keys.slice(i, i + 100))
    for (const r of (data || []) as any[]) out.set(r.id, r)
  }
  const { data: open } = await db.from('board_cards').select(cols).eq('board_id', boardId).eq('done', false).like('thread_id', prefix + '%').limit(500) // deliberate cap: one person's open source cards
  for (const r of (open || []) as any[]) out.set(r.id, r)
  return Array.from(out.values())
}
async function apply(boardId: string, prefix: string, want: SourceCard[], keepOpen: boolean): Promise<{ made: number; closed: number; madeIds: { id: string; card: SourceCard }[] }> {
  const db = supabaseAdmin()
  const have = await haveFor(boardId, prefix, want.map(w => w.key))
  const plan = reconcile(prefix, want, have)
  const res = { made: 0, closed: 0, madeIds: [] as { id: string; card: SourceCard }[] }
  for (const c of plan.add) {
    const row = { board_id: boardId, title: c.title.slice(0, 300), notes: c.notes, bucket: c.bucket, due_on: c.due_on, links: c.links, summary: c.summary, briefed_at: c.summary ? nowIso() : null, src: c.src.slice(0, 60), thread_id: c.key, created_by: 'source', sort: 0 }
    // One at a time: the unique (board, thread) index turns a race with a second run into a skipped row.
    const { data, error } = await db.from('board_cards').insert(row).select('id').single()
    if (!error && data) { res.made++; res.madeIds.push({ id: str((data as any).id), card: c }) }
  }
  for (const u of plan.update) await db.from('board_cards').update({ title: u.title.slice(0, 300), notes: u.notes, due_on: u.due_on, updated_at: nowIso() }).eq('id', u.id).eq('done', false)
  if (!keepOpen) {
    for (const id of plan.close) {
      const r = await db.from('board_cards').update({ done: true, done_at: nowIso(), done_by: 'source', updated_at: nowIso() }).eq('id', id).eq('done', false)
      if (!r.error) res.closed++
    }
  }
  return res
}

// ── Slack ───────────────────────────────────────────────────────────────────────────────────────
export type SlackScan = { ok: true; msgs: SlackHistMsg[]; names: Record<string, string>; users: { id: string; email: string | null; deleted?: boolean; bot?: boolean; guest?: boolean }[]; channels: number } | { ok: false; why: string }
const SCAN_HOURS = 6       // each hourly run looks back six hours, so a missed hour or a late reaction is still caught
const MAX_CHANNELS = 60

/** One read of recent history in every channel the bot is in. Shared by every board in a sweep. */
export async function scanSlack(): Promise<SlackScan> {
  let dir: any
  try { dir = await getDirectory() } catch { return { ok: false, why: 'Slack is not connected to Lighthouse.' } }
  const users = ((dir?.users || []) as any[]).map(u => ({ id: str(u.id), email: u.email || null, deleted: !!u.deleted, bot: !!u.bot, guest: !!u.guest }))
  const names: Record<string, string> = {}
  for (const u of (dir?.users || []) as any[]) if (u?.id) names[u.id] = str(u.name).split(' ')[0] || 'someone'
  const chans = ((dir?.channels || []) as any[]).filter(c => c?.id && c.isMember).slice(0, MAX_CHANNELS)
  if (!chans.length) return { ok: false, why: 'The Lighthouse bot is not in any Slack channel yet.' }
  const oldest = String(Math.floor((Date.now() - SCAN_HOURS * 3600_000) / 1000))
  const msgs: SlackHistMsg[] = []
  let read = 0
  for (const c of chans) {
    const j = await slackGet('conversations.history', { channel: str(c.id), oldest, limit: '200' })
    if (!j?.ok) { if (j?.error === 'missing_scope') return { ok: false, why: 'The Slack app needs its read scopes again: reconnect Slack from /command.' }; continue }
    read++
    for (const m of (j.messages || []) as any[]) {
      msgs.push({ channelId: str(c.id), channelName: str(c.name), ts: str(m.ts), user: m.user, text: str(m.text), subtype: m.subtype, reactions: Array.isArray(m.reactions) ? m.reactions.map((r: any) => ({ name: str(r.name), users: Array.isArray(r.users) ? r.users.map(str) : [] })) : [] })
    }
  }
  if (!read) return { ok: false, why: 'Slack did not answer for any channel.' }
  return { ok: true, msgs, names, users, channels: read }
}

/** The Claude line on new Slack cards: one sentence on what is asked and whose move it is. At most 5 a run. */
async function slackLines(made: { id: string; card: SourceCard }[], moneyOk: boolean): Promise<void> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key || !made.length) return
  const db = supabaseAdmin()
  for (const m of made.slice(0, 5)) {
    if (await budgetBlock('boards-summary')) return
    const content = maskCodeNearDigits('Card: ' + m.card.title + '\n\nMessage:\n' + (m.card.notes || m.card.title) + '\n\nFrom: ' + m.card.src)
    const { model, fallback } = await modelPairFor('boards-summary')
    const r = await anthropicMessages(key, { model, max_tokens: 120, system: withMoneyRule(SOURCE_SUMMARY_PROMPT, moneyOk), messages: [{ role: 'user', content }] }, fallback, 'boards-summary')
    if (!r.ok) continue
    const line = cleanSummary(maskCodeNearDigits(textOf(r.data)))
    if (line) await db.from('board_cards').update({ summary: line, briefed_at: nowIso(), updated_at: nowIso() }).eq('id', m.id)
  }
}

export async function syncSlack(b: BoardRef, scan: SlackScan, people?: string[]): Promise<{ made: number; status: string }> {
  if (!scan.ok) return { made: 0, status: scan.why }
  const sid = slackIdFor(b.owner_email, scan.users)
  if (!sid) return { made: 0, status: 'No Slack account with your Lighthouse email was found. Ask Jon to check your Slack profile email.' }
  const want = slackCards(scan.msgs, sid, str(b.settings.slackEmoji), scan.names, new Set())
  const r = await apply(b.id, SLACK_PREFIX, want, true)
  if (b.settings.summaries !== false) await slackLines(r.madeIds, await moneyAllowedFor(b.owner_email, people)).catch(() => {})
  return { made: r.made, status: 'ok' }
}

// ── Lighthouse work ─────────────────────────────────────────────────────────────────────────────
async function personOf(email: string): Promise<{ bwId: string | null; name: string | null }> {
  const db = supabaseAdmin()
  const { data } = await db.from('person_xref').select('breezeway_id,name').eq('email', low(email)).limit(2)
  const rows = (data || []) as any[]
  const bw = rows.find(r => r.breezeway_id)
  let name = str(rows[0]?.name) || null
  if (!name) {
    const { data: u } = await db.from('app_users').select('profile').eq('email', low(email)).maybeSingle()
    name = str((u as any)?.profile?.name || (u as any)?.profile?.full_name) || null
  }
  return { bwId: bw ? str(bw.breezeway_id) : null, name }
}

export async function syncWork(b: BoardRef): Promise<{ made: number; closed: number; status: string }> {
  const db = supabaseAdmin()
  const email = low(b.owner_email)
  const acc = isSuperadmin(email) ? null : await accessForEmail(email)
  const admin = isSuperadmin(email) || acc?.role === 'admin'
  const eveLevel = isSuperadmin(email) ? 'full' : str((acc?.levels as any)?.eve)
  const me = await personOf(email)
  const want: SourceCard[] = []
  const notes: string[] = []

  // Breezeway tasks assigned to them, a week back to a week ahead.
  if (me.bwId) {
    const today = todayET()
    const base = () => db.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,type_department,home_id,assignee_id,assignees,report_url')
      .gte('scheduled_date', addDays(today, -7)).lte('scheduled_date', addDays(today, 7)).not('status', 'in', '(finished,closed,deleted)')
    const [a, c] = await Promise.all([
      base().eq('assignee_id', Number(me.bwId)).limit(200),
      base().filter('assignees', 'cs', JSON.stringify([{ id: Number(me.bwId) }])).limit(200),
    ])
    const seen = new Set<string>()
    const tasks = ([...((a.data || []) as any[]), ...((c.data || []) as any[])]).filter(t => !seen.has(str(t.id)) && seen.add(str(t.id)) && bwIsMine(t, me.bwId!))
      .sort((x, y) => str(x.scheduled_date).localeCompare(str(y.scheduled_date))).slice(0, 30)
    const homes = Array.from(new Set(tasks.map(t => t.home_id).filter(Boolean)))
    const hn: Record<string, string> = {}
    if (homes.length) { const { data } = await db.from('breezeway_properties').select('home_id,name').in('home_id', homes); for (const h of (data || []) as any[]) hn[str(h.home_id)] = str(h.name) }
    for (const t of tasks) want.push(bwCard(t, hn[str(t.home_id)] || null))
  } else notes.push('no Breezeway match')

  // Glitches assigned to them (by Breezeway id or by name).
  const { data: gl } = await db.from('glitches').select('id,status,category,glitch_type,unit,due_date,priority,assignee,assignee_person_id').neq('status', 'closed').limit(500) // deliberate cap: open glitches are a few dozen
  for (const g of (gl || []) as any[]) if (glitchIsMine(g, me.bwId, me.name)) want.push(glitchCard(g))

  // Approvals waiting on them: refunds for admins; Eve's proposals for whoever runs Eve.
  if (admin) {
    const { data: rf } = await db.from('glitches').select('id,unit,category').eq('status', 'refund').eq('refund_needs_approval', true).is('refund_approved_at', null).limit(50)
    for (const g of (rf || []) as any[]) want.push(refundCard(g))
  }
  if (atLeast(eveLevel, 'edit')) {
    const { data: ea } = await db.from('eve_actions').select('kind,payload,expires_at').eq('status', 'proposed').in('kind', ['ask', 'draft']).limit(300)
    const now = Date.now()
    const n = ((ea || []) as any[]).filter(r => !(r.expires_at && Date.parse(r.expires_at) < now) && r?.payload?.type !== 'deferred' && !(r.kind === 'ask' && r?.payload?.type !== 'action')).length
    const c = eveApprovalsCard(n)
    if (c) want.push(c)
  }
  const r = await apply(b.id, WORK_PREFIX, want, false)
  return { made: r.made, closed: r.closed, status: notes.length && !want.length ? 'ok (' + notes.join(', ') + ')' : 'ok' }
}

/** Someone off the money list keeps no money card at all, open or finished: the figures leave their board. */
export async function purgeMoney(boardId: string): Promise<number> {
  const { data } = await supabaseAdmin().from('board_cards').delete().eq('board_id', boardId).like('thread_id', MONEY_PREFIX + '%').select('id')
  return ((data || []) as any[]).length
}

// ── Money (the Revenue App mirror) ──────────────────────────────────────────────────────────────
const monthName = (ym: string) => new Date(ym + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })

export async function syncMoney(b: BoardRef, people?: string[]): Promise<{ made: number; closed: number; status: string }> {
  const allowed = await moneyAllowedFor(b.owner_email, people)
  // Not on the money list (or taken off it): no new money cards, and the open ones close.
  if (!allowed) { await purgeMoney(b.id); return { made: 0, closed: 0, status: 'Money data is not turned on for you. Jon decides who gets it.' } }
  const db = supabaseAdmin()
  const month = todayET().slice(0, 7)
  const want: SourceCard[] = []
  const [um, bm] = await Promise.all([
    db.from('rev_unit_month').select('building,net_accom').eq('month', month).eq('kind', 'live').limit(1000), // deliberate cap: one row per unit (~290)
    db.from('rev_budget_month').select('scope,net_accom').eq('month', month).like('scope', 'building:%').limit(200),
  ])
  const booked: Record<string, number> = {}
  for (const r of (um.data || []) as any[]) if (r.building) booked[str(r.building)] = (booked[str(r.building)] || 0) + (Number(r.net_accom) || 0)
  const rows: BuildingPace[] = ((bm.data || []) as any[]).map(r => ({ building: str(r.scope).replace(/^building:/, ''), budget: Number(r.net_accom) || 0, booked: booked[str(r.scope).replace(/^building:/, '')] || 0 }))
  want.push(...paceCards(rows, month, monthName(month)))
  // The last closed month's net against its budget.
  const { data: last } = await db.from('rev_pnl_line').select('month').eq('kind', 'actual').order('month', { ascending: false }).limit(1)
  const lm = str((last as any)?.[0]?.month)
  if (lm) {
    const [act, bud] = await Promise.all([
      db.from('rev_pnl_line').select('account,unit,amount,kind').eq('month', lm).eq('kind', 'actual').limit(2000),
      db.from('rev_pnl_line').select('account,unit,amount,kind').eq('month', lm).eq('kind', 'budget').limit(2000),
    ])
    const c = profitCard(lm, monthName(lm), (act.data || []) as any[], (bud.data || []) as any[])
    if (c) want.push(c)
  }
  const r = await apply(b.id, MONEY_PREFIX, want, false)
  return { made: r.made, closed: r.closed, status: um.error || bm.error ? 'The Revenue App mirror could not be read.' : 'ok' }
}

// ── Claude suggests areas and sources from the person's role ────────────────────────────────────
export async function suggestSetup(email: string): Promise<{ areas: string[]; sources: SourceKey[]; why: string; by: 'claude' | 'role' }> {
  const e = low(email)
  const acc = isSuperadmin(e) ? null : await accessForEmail(e)
  const role = isSuperadmin(e) ? 'owner / GM' : str(acc?.accessRole || acc?.role || 'member')
  const { data: x } = await supabaseAdmin().from('person_xref').select('dept').eq('email', e).limit(1)
  const dept = str((x as any)?.[0]?.dept) || null
  const tabs = isSuperadmin(e) ? ['everything'] : Object.entries((acc?.levels || {}) as Record<string, string>).filter(([, v]) => v && v !== 'off').map(([k]) => k).slice(0, 60)
  const allowed: SourceKey[] = ['gmail', 'slack', 'work']
  if (await moneyAllowedFor(e)) allowed.push('money')
  const fallback = { areas: fallbackAreas(role, dept), sources: allowed, why: 'Picked from your role.', by: 'role' as const }
  const key = process.env.ANTHROPIC_API_KEY
  if (!key || await budgetBlock('boards-summary')) return fallback
  const { model, fallback: fb } = await modelPairFor('boards-summary')
  const content = 'Role: ' + role + '\nDepartment: ' + (dept || 'not set') + '\nTabs they can open: ' + tabs.join(', ') + '\nSources they may use: ' + allowed.join(', ')
  const r = await anthropicMessages(key, { model, max_tokens: 300, system: SUGGEST_PROMPT, messages: [{ role: 'user', content }] }, fb, 'boards-summary')
  if (!r.ok) return fallback
  const s = cleanSuggestion(textOf(r.data), allowed)
  return s ? { ...s, by: 'claude' } : fallback
}
