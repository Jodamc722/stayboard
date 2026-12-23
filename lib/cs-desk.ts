// THE CUSTOMER SERVICE COORDINATOR AND MANAGER (Jon, 2026-12-23). The rules and the reasons are lib/cs-desk-rules.ts.
//
// PRACTICE ONLY. This file reads: the glitch board, the Slack loops Eve already keeps, the Slack threads, Breezeway's
// mirror and the guest messages. It writes only cs_desk_log and cs_desk_findings. Nothing is posted, assigned or closed.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh } from './app-settings'
import { getStaff } from './staffing'
import { marketOf, buildingOf, deskUnit } from './segments'
import { stateOfTask, isTaskGone } from './task-categories'
import { slackGet, getDirectory } from './slack'
import { CCS_SLACK_GROUP_ID } from './slack-rules'
import { scrubStoredText } from './eve/redact'
import { noCodes } from './briefs/field-recap'
import { isTeamReply } from './eve/draft-grade-rules'
import { plainText } from './message-text'
import { etDay } from './inbox-queue'
import { startOfDayET } from './review-autopost-rules'
import { isJustThanks, maskWifi } from './guest-agent-rules'
import {
  COORDINATOR_SYSTEM, DESK_KEY, checkGlitch, cleanDecision, cleanDeskSettings, handOverReason, maskCodes, guestYes, momentOf, openMoves, outcomeOf,
  proofOf, pteOf, quietReason, waitedMinutes, withPte, wordProblems,
  type Act, type Case, type CaseTask, type DeskSettings, type Decision, type Finding, type Line,
} from './cs-desk-rules'

const LOG = 'cs_desk_log', FOUND = 'cs_desk_findings'
const HOUR = 3600_000, DAY = 24 * HOUR
/** A guest often says "you can come in" in the same message that reports the problem, before anyone logs it. */
const PTE_BEFORE = 6 * HOUR
const str = (v: any) => (v == null ? '' : String(v))
const flat = (v: any) => str(v).replace(/\s+/g, ' ').trim()
const keep = (v: any, n: number) => scrubStoredText(noCodes(maskWifi(flat(v)))).slice(0, n)
const iso = (v: any) => { const t = Date.parse(str(v)); return Number.isFinite(t) ? new Date(t).toISOString() : null }
const tsIso = (ts: any) => new Date(Number(ts) * 1000).toISOString()
const must = <T,>(r: { data: T | null; error: any }, what: string): T => { if (r.error) throw new Error(what + ': ' + str(r.error.message)); return (r.data || []) as T }
const chunk = <T,>(a: T[], n: number): T[][] => { const out: T[][] = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out }

export async function deskSettings(): Promise<DeskSettings> { return cleanDeskSettings(await getSettingFresh<any>(DESK_KEY, null)) }

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────────
type Raw = { c: Case; building: string; category: string; channel: string | null; ts: string | null; closedAt: string | null; reservationId: string | null; listingId: string | null }

const GLITCH_COLS = 'id,status,category,listing_id,unit,reservation_id,check_in,check_out,overview,details,assignee,priority,breezeway_task_id,created_at,closed_at,refund_recommended,refund_approved,refund_needs_approval,recovery_cost'

async function tasksById(ids: string[]): Promise<Map<string, CaseTask>> {
  const out = new Map<string, CaseTask>()
  for (const part of chunk(Array.from(new Set(ids.filter(Boolean))), 100)) {
    const rows = must(await supabaseAdmin().from('breezeway_tasks_sync').select('id,status,assignee_name,assignees,started_at,finished_at').in('id', part), 'tasks') as any[]
    for (const t of rows) {
      const people = (Array.isArray(t.assignees) ? t.assignees.map((a: any) => flat(a?.name || a)) : []).filter(Boolean)
      out.set(str(t.id), { id: str(t.id), state: isTaskGone(t.status) ? 'gone' : stateOfTask(t), people: people.length ? people : t.assignee_name ? [flat(t.assignee_name)] : [], finishedAt: iso(t.finished_at) })
    }
  }
  return out
}

/** Each booking's messages after `since`, oldest first: what the guest wrote and what the team wrote by hand. */
async function chats(rows: { id: string; reservationId: string | null; listingId: string | null; unit: string | null; since: string }[]): Promise<Map<string, Line[]>> {
  const db = supabaseAdmin(), out = new Map<string, Line[]>()
  for (const part of chunk(rows.filter(r => r.reservationId), 25)) {
    const convs = must(await db.from('guesty_conversations').select('id,reservation_id').in('reservation_id', part.map(r => r.reservationId!)), 'conversations') as any[]
    if (!convs.length) continue
    const lids = Array.from(new Set(part.map(r => str(r.listingId)).filter(Boolean)))
    const wifi = new Map((lids.length ? must(await db.from('guesty_listings').select('id,wifiPassword:raw->>wifiPassword').in('id', lids), 'guesty_listings') as any[] : []).map(l => [str(l.id), str(l.wifiPassword)]))
    const since = part.map(r => r.since).sort()[0], msgs: any[] = []
    for (let at = 0; at < 5000; at += 1000) {
      const page = must(await db.from('guesty_messages').select('id,conversation_id,sender,sender_name,body,sent_at,module,is_automated,sent_by:raw->>sentBy').in('conversation_id', convs.map(c => str(c.id))).gte('sent_at', since).order('sent_at', { ascending: true }).order('id').range(at, at + 999), 'messages') as any[]
      msgs.push(...page); if (page.length < 1000) break
    }
    for (const r of part) {
      const ids = new Set(convs.filter(c => str(c.reservation_id) === r.reservationId).map(c => str(c.id)))
      out.set(r.id, maskCodes(msgs.filter(m => ids.has(str(m.conversation_id)) && iso(m.sent_at)! > r.since).map(m => {
        const team = isTeamReply(m) || (m.sender === 'guest' && m.sent_by === 'host')
        const guest = m.sender === 'guest' && (!m.sent_by || m.sent_by === 'guest')
        return { at: iso(m.sent_at)!, who: team ? 'team' : guest ? 'guest' : '', text: scrubStoredText(maskWifi(flat(plainText(str(m.body))), wifi.get(str(r.listingId)))).slice(0, 600) }
      }).filter(l => l.who && l.text), r.unit))
    }
  }
  return out
}
const lastTeam = (l: Line[] | undefined): string | null => { const t = (l || []).filter(x => x.who === 'team'); return t.length ? t[t.length - 1].at : null }

/** The open guest issues: every open glitch, and the open Slack loops about a guest, a unit or a question. */
async function openCases(now: number): Promise<Raw[]> {
  const db = supabaseAdmin(), today = etDay(now)
  const [gl, items] = await Promise.all([
    db.from('glitches').select(GLITCH_COLS).is('closed_at', null).neq('status', 'closed').gte('created_at', new Date(now - 21 * DAY).toISOString()).order('created_at', { ascending: false }).limit(200),
    db.from('eve_slack_items').select('id,channel,msg_ts,thread_ts,kind,summary,owner_name,unit,building,listing_id,urgent,first_seen,evidence').eq('status', 'open').gte('first_seen', new Date(now - 5 * DAY).toISOString()).order('last_seen', { ascending: false }).limit(200),
  ])
  const glitches = must(gl, 'glitches') as any[], loops = must(items, 'eve_slack_items') as any[]
  const tasks = await tasksById(glitches.map(g => str(g.breezeway_task_id)).concat(loops.map(l => str(l.evidence?.taskId))))
  const notes = new Map<string, string>()
  if (glitches.length) for (const c of must(await db.from('app_comments').select('entity_id,body').eq('entity_type', 'glitch').in('entity_id', glitches.map(g => str(g.id))).order('created_at', { ascending: true }).limit(500), 'comments') as any[]) notes.set(str(c.entity_id), (notes.get(str(c.entity_id)) || '') + '\n' + flat(c.body))
  // Who is in the home today, for the loops that carry no booking.
  const lids = Array.from(new Set(loops.concat(glitches).map(l => str(l.listing_id)).filter(Boolean)))
  const occupied = new Set<string>()
  // Who may be inside for permission to enter: checkout day counts, because nobody here can see that the guest has left.
  const inside = new Map<string, string[]>()
  for (const part of chunk(lids, 100)) for (const r of must(await db.from('guesty_reservations').select('id,listing_id,status').in('listing_id', part).lte('check_in', today).gte('check_out', today).limit(1000), 'reservations') as any[]) if (!/cancel|declin|inquir|expire/i.test(str(r.status))) inside.set(str(r.listing_id), (inside.get(str(r.listing_id)) || []).concat(str(r.id)))
  if (lids.length) for (const r of must(await db.from('guesty_reservations').select('listing_id,status').in('listing_id', lids).lte('check_in', today).gt('check_out', today).limit(500), 'reservations') as any[]) if (!/cancel|declin|inquir|expire/i.test(str(r.status))) occupied.add(str(r.listing_id))

  const out: Raw[] = []
  const taken = new Set<string>()
  for (const g of glitches) {
    // The Slack thread the issue was raised in, when there is one.
    const loop = loops.find(l => str(l.evidence?.glitchId) === str(g.id)) || (g.breezeway_task_id ? loops.find(l => str(l.evidence?.taskId) === str(g.breezeway_task_id)) : null)
    if (loop) taken.add(str(loop.id))
    const building = str(buildingOf(null, g.unit) || '')
    out.push({
      c: {
        key: 'glitch:' + str(g.id), kind: 'glitch', unit: str(g.unit) || null, about: [flat(g.overview), flat(g.details)].filter(Boolean).join('\n'), notes: notes.get(str(g.id)) || '',
        status: str(g.status), category: str(g.category), openedAt: iso(g.created_at)!, inHouse: !!g.check_in && !!g.check_out && str(g.check_in).slice(0, 10) <= today && today < str(g.check_out).slice(0, 10),
        urgent: /urgent|high/i.test(str(g.priority)), owner: str(g.assignee) || null, task: tasks.get(str(g.breezeway_task_id)) || null, guestTold: null, thread: [], mine: [],
        refund: Number(g.refund_recommended) > 0 || Number(g.refund_approved) > 0 || !!g.refund_needs_approval || Number(g.recovery_cost) > 0,
      },
      building, category: str(g.category), channel: loop ? str(loop.channel) : null, ts: loop ? str(loop.thread_ts || loop.msg_ts) : null, closedAt: null,
      reservationId: str(g.reservation_id) || null, listingId: str(g.listing_id) || null,
    })
  }
  for (const l of loops) {
    if (taken.has(str(l.id)) || l.kind === 'decision' || l.evidence?.weight === 'small') continue
    if (l.evidence?.expires && Date.parse(str(l.evidence.expires)) < now) continue
    out.push({
      c: {
        key: 'slack:' + str(l.id), kind: 'slack', unit: str(l.unit) || null, about: flat(l.evidence?.text || l.summary), status: null, category: null,
        openedAt: iso(l.first_seen)!, inHouse: occupied.has(str(l.listing_id)), urgent: !!l.urgent, slackKind: str(l.kind), owner: str(l.owner_name) || null,
        task: tasks.get(str(l.evidence?.taskId)) || null, guestTold: iso(l.evidence?.guestTold), thread: [], mine: [],
      },
      building: str(buildingOf(l.building, l.unit) || l.building || ''), category: '', channel: str(l.channel), ts: str(l.thread_ts || l.msg_ts), closedAt: null, reservationId: null, listingId: str(l.listing_id) || null,
    })
  }
  const chat = await chats(out.filter(x => x.c.kind === 'glitch').map(x => ({ id: x.c.key, reservationId: x.reservationId, listingId: x.listingId, unit: x.c.unit, since: x.c.openedAt })))
  for (const x of out) if (chat.has(x.c.key)) { x.c.guestChat = chat.get(x.c.key)!; x.c.guestTold = lastTeam(x.c.guestChat) }
  // Permission is read from the chat of the one booking that is in the home now. Two bookings on one day, or a home we
  // cannot place, leave no chat to read, so customer care has to get the yes.
  const one = (x: Raw) => { const r = inside.get(str(x.listingId)) || []; return r.length === 1 ? r[0] : null }
  const pte = await chats(out.map(x => ({ id: x.c.key, reservationId: one(x), listingId: x.listingId, unit: x.c.unit, since: new Date(Date.parse(x.c.openedAt) - PTE_BEFORE).toISOString() })))
  for (const x of out) { x.c.occupied = !x.listingId || inside.has(x.listingId); x.c.pteChat = pte.get(x.c.key) || [] }
  return out
}

let _names: Record<string, string> | null = null
async function names(): Promise<Record<string, string>> {
  if (!_names) { const d = await getDirectory(); _names = Object.fromEntries((d.users || []).map((u: any) => [str(u.id), str(u.name)])) }
  return _names
}
/** Customer care's Slack ids, from the @ccs group. Only their word confirms PTE. When Slack will not list the group, nobody
 *  counts and nothing is ever "confirmed"; the next read tries again. */
let _ccs: { ids: Set<string>; at: number } | null = null
async function careTeam(): Promise<Set<string>> {
  // Read again every 30 minutes, so somebody taken out of the group stops counting.
  if (_ccs && Date.now() - _ccs.at < 30 * 60_000) return _ccs.ids
  const r = await slackGet('usergroups.users.list', { usergroup: CCS_SLACK_GROUP_ID })
  if (!r?.ok || !Array.isArray(r.users) || !r.users.length) return new Set()
  _ccs = { ids: new Set<string>(r.users.map(str)), at: Date.now() }
  return _ccs.ids
}
/** The whole thread, oldest first. Null when Slack would not give it: with half the story the agent does not decide. */
async function readThread(channel: string, ts: string, unit?: string | null): Promise<Line[] | null> {
  const r = await slackGet('conversations.replies', { channel, ts, limit: '200' })
  if (!r?.ok || !Array.isArray(r.messages)) return null
  const n = await names(), care = await careTeam()
  // Codes go before names replace the tags: a customer care tag is itself a sign that a code was asked for.
  return maskCodes<any>(r.messages, unit).filter((m: any) => m?.type === 'message' && (!m.subtype || ['file_share', 'thread_broadcast', 'bot_message'].includes(m.subtype))).map((m: any): Line => {
    const assistant = !!m.bot_id
    const text = str(m.text).replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_x: string, id: string) => '@' + (n[id] || 'someone')).replace(/<!subteam\^[^>]*>/g, '@customer care').replace(/<[^|>]+\|([^>]*)>/g, '$1')
    return { at: tsIso(m.ts), who: assistant ? 'An assistant' : n[str(m.user)] || 'Someone', text: scrubStoredText(maskWifi(flat(text))).slice(0, 1500), ...(assistant ? { assistant: true } : {}), ...(!assistant && care.has(str(m.user)) ? { ccs: true } : {}) }
  }).filter((l: Line) => l.text)
}

/** Who the coordinator may name: active field people in this market, the ones who fixed guest issues in this building first. */
async function teamFor(building: string, unit: string | null): Promise<string[]> {
  const market = str(marketOf(building || null, null, unit))
  const staff = (await getStaff()).filter(s => s.active && s.field !== false && str(s.area).toLowerCase().includes(market.toLowerCase()) && market)
  const count = new Map<string, number>()
  if (building) {
    const db = supabaseAdmin()
    const ls = must(await db.from('guesty_listings').select('id').eq('building', building).limit(300), 'listings') as any[]
    for (const part of chunk(ls.map(l => str(l.id)), 100)) for (const t of must(await db.from('breezeway_tasks_sync').select('assignee_name').in('reference_property_id', part).ilike('name', '%guest reported%').gte('finished_at', new Date(Date.now() - 30 * DAY).toISOString()).limit(500), 'tasks') as any[]) { const k = flat(t.assignee_name); if (k) count.set(k, (count.get(k) || 0) + 1) }
  }
  const did = Array.from(count.entries()).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} (${n} guest issues here in 30 days)`)
  const rest = staff.map(s => flat(s.name)).filter(s => !Array.from(count.keys()).some(k => k.toLowerCase() === s.toLowerCase()))
  return did.concat(rest).slice(0, 14)
}

const clock = (at: string) => new Date(at).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
function caseText(c: Case, building: string, people: string[], moves: { acts: Act[]; why: string }, now: number): string {
  const t = c.task
  return [
    `NOW: ${clock(new Date(now).toISOString())} in Florida.`,
    `UNIT: ${deskUnit(c.unit, building) || c.unit || 'not named'}. ${c.inHouse ? 'A guest is in the home.' : 'No guest is in the home today, as far as the records show.'}`,
    `REPORTED ${clock(c.openedAt)}: ${scrubStoredText(noCodes(maskWifi(c.about))).slice(0, 1500)}`,
    c.notes ? `NOTES ON THE GLITCH: ${scrubStoredText(noCodes(maskWifi(c.notes))).slice(-1500)}` : '',
    c.kind === 'glitch' ? `GLITCH BOARD: open, in "${c.status}", owner ${c.owner || 'nobody'}.` : `This came up in Slack as a ${c.slackKind}. There is no glitch for it. Person it was put to: ${c.owner || 'nobody'}.`,
    `BREEZEWAY TASK: ${!t ? 'none' : t.state === 'gone' ? 'it was deleted' : `${t.state === 'done' ? 'finished ' + (t.finishedAt ? clock(t.finishedAt) : '') : t.state === 'running' ? 'in progress' : 'not started'}, ${t.people.length ? 'with ' + t.people.join(', ') : 'nobody on it'}`}.`,
    `THE GUEST: ${c.guestTold ? 'the team last wrote to them ' + clock(c.guestTold) : 'no message from the team to the guest since the report'}.`,
    c.guestChat?.length ? `THE GUEST'S OWN MESSAGES SINCE THE REPORT:\n${c.guestChat.slice(-10).map(l => `[${clock(l.at)}] ${l.who}: ${l.text}`).join('\n')}` : '',
    `PERMISSION TO ENTER: ${{ empty: 'nobody is in the home today', none: 'NONE. The guest has not said yes in the chat today', asked: 'asked in the chat, no answer yet', guest_yes: 'the guest said yes in the chat, customer service has not confirmed it here yet', confirmed: 'the guest said yes in the chat and customer service confirmed it' }[pteOf(c, now).state]}.`,
    `PEOPLE who work this building: ${people.join('; ') || 'not known, so do not assign'}.`,
    `\nTHE SLACK THREAD, oldest first:\n${c.thread.length ? c.thread.map(l => `[${clock(l.at)}] ${l.who}: ${l.text}`).join('\n').slice(-9000) : '(there is no thread yet; this would start one)'}`,
    `\nALLOWED: ${moves.acts.join(', ')}, or wait. Where it stands: ${moves.why}.`,
  ].filter(Boolean).join('\n')
}

export type DeskRun = { ok: boolean; skipped?: string; error?: string; open: number; quiet: number; decided: number; said: number; judged: number; findings: number; ms: number }

/** One pass of the coordinator. Model calls only for a case that changed and where a message is allowed. */
async function coordinate(out: DeskRun, s: DeskSettings, now: number, deadline: number): Promise<void> {
  const db = supabaseAdmin()
  const { count, error } = await db.from(LOG).select('id', { count: 'exact', head: true }).gte('created_at', startOfDayET(now))
  if (error) { out.skipped = 'cs_desk_log is not readable (migration 256): ' + str(error.message).slice(0, 120); return }
  let left = Math.min(8, Math.max(0, s.dailyCap - (count || 0)))
  const cases = await openCases(now)
  out.open = cases.length
  const mine = new Map<string, any[]>()
  for (const part of chunk(cases.map(x => x.c.key), 100)) for (const r of must(await db.from(LOG).select('case_key,moment,act,held,created_at').in('case_key', part).order('created_at', { ascending: true }).limit(1000), LOG) as any[]) mine.set(r.case_key, (mine.get(r.case_key) || []).concat(r))
  const { brainCall } = await import('./eve/brain')
  // Guests in the home first, then the urgent, then the oldest.
  cases.sort((a, b) => Number(b.c.inHouse) - Number(a.c.inHouse) || Number(b.c.urgent) - Number(a.c.urgent) || a.c.openedAt.localeCompare(b.c.openedAt))
  let failed = 0
  for (const x of cases) {
    if (Date.now() > deadline) { out.skipped = 'out of time, the rest on the next run'; break }
    const c = x.c, before = mine.get(c.key) || []
    // A line it held back was never said, so it does not count as speaking.
    c.mine = before.filter(r => !r.held).map(r => ({ at: r.created_at, act: r.act }))
    // Handed over once is handed over.
    if (before.some(r => r.act === 'hand_over' || r.act === 'close')) { out.quiet++; continue }
    if (x.channel && x.ts) {
      const t = await readThread(x.channel, x.ts, x.c.unit)
      if (!t) { out.quiet++; continue }
      c.thread = t
    }
    const moment = momentOf(c, now)
    if (before.some(r => r.moment === moment) || quietReason(c, now)) { out.quiet++; continue }
    const row: any = {
      case_key: c.key, moment, unit: c.unit ? c.unit.trim().slice(0, 120) : null, about: keep(c.about, 600) || '(no words)', slack_channel: x.channel, slack_thread: x.ts,
      link: c.kind === 'glitch' ? '/glitches?id=' + encodeURIComponent(c.key.slice(7)) : null,
      thread: c.thread.slice(-12).map(l => ({ ...l, text: l.text.slice(0, 500) })),
    }
    const hand = handOverReason(c)
    let d: Decision, held: string[] = []
    if (hand) d = { act: 'hand_over', to: null, en: '', es: '', why: hand }
    else {
      const moves = openMoves(c, now)
      if (!moves.acts.length) { out.quiet++; continue }
      if (moves.acts[0] === 'hand_over') d = { act: 'hand_over', to: null, en: '', es: '', why: moves.why }
      else {
        if (left <= 0) { out.skipped = 'enough for this run or today'; break }
        const people = await teamFor(x.building, c.unit)
        const raw = await brainCall(COORDINATOR_SYSTEM, caseText(c, x.building, people, moves, now), 900, 'cs-desk')
        // No answer is not a decision to stay quiet: leave the moment open for the next run.
        if (!raw) { if (++failed >= 2) { out.skipped = 'the model did not answer'; break } continue }
        failed = 0; left--
        d = cleanDecision(raw, moves.acts)
        const pte = pteOf(c, now)
        held = wordProblems(d, c, people, pte)
        d = withPte(d, pte)
      }
    }
    const { error: e } = await db.from(LOG).upsert({ ...row, act: d.act, to_name: d.to, words_en: scrubStoredText(flat(d.en)).slice(0, 700) || null, words_es: scrubStoredText(flat(d.es)).slice(0, 800) || null, why: keep(d.why, 240) || null, held: held.join('; ').slice(0, 400) || null }, { onConflict: 'case_key,moment', ignoreDuplicates: true })
    if (e) throw new Error('not written: ' + e.message)
    out.decided++
    if (d.act !== 'wait' && !held.length) out.said++
  }
}

/** Looks back at earlier rows: did the team speak up anyway, did the fix hold? No model. */
async function lookBack(now: number, deadline: number): Promise<number> {
  const db = supabaseAdmin()
  const rows = must(await db.from(LOG).select('id,case_key,act,created_at,slack_channel,slack_thread').is('outcome', null).is('held', null).not('act', 'in', '(wait,hand_over)').lt('created_at', new Date(now - 20 * 60_000).toISOString()).gte('created_at', new Date(now - 5 * DAY).toISOString()).order('created_at', { ascending: true }).limit(30), LOG) as any[]
  if (!rows.length) return 0
  const ids = rows.filter(r => str(r.case_key).startsWith('glitch:')).map(r => str(r.case_key).slice(7))
  const closed = new Map<string, string>()
  if (ids.length) for (const g of must(await db.from('glitches').select('id,closed_at').in('id', ids), 'glitches') as any[]) if (g.closed_at) closed.set('glitch:' + str(g.id), iso(g.closed_at)!)
  let n = 0
  for (const r of rows) {
    if (Date.now() > deadline) break
    const later = r.slack_channel && r.slack_thread ? await readThread(r.slack_channel, r.slack_thread) : []
    if (!later) continue
    const o = outcomeOf({ act: r.act, at: r.created_at }, later, closed.get(r.case_key) || null, now)
    if (o.outcome && !(await db.from(LOG).update({ outcome: o.outcome, outcome_why: keep(o.why, 240) }).eq('id', r.id)).error) n++
  }
  return n
}

// ── The manager ─────────────────────────────────────────────────────────────────────────────────────────────────────
async function findings(now: number): Promise<Finding[]> {
  const db = supabaseAdmin(), today = etDay(now), out: Finding[] = []
  // Glitches: open ones, and those closed in the last three days.
  const [open, shut] = await Promise.all([
    db.from('glitches').select(GLITCH_COLS).is('closed_at', null).neq('status', 'closed').gte('created_at', new Date(now - 30 * DAY).toISOString()).limit(500),
    db.from('glitches').select(GLITCH_COLS).gte('closed_at', new Date(now - 3 * DAY).toISOString()).limit(500),
  ])
  const gs = (must(open, 'glitches') as any[]).concat(must(shut, 'glitches') as any[])
  const tasks = await tasksById(gs.map(g => str(g.breezeway_task_id)))
  const chat = await chats(gs.map(g => ({ id: str(g.id), reservationId: str(g.reservation_id) || null, listingId: str(g.listing_id) || null, unit: str(g.unit) || null, since: iso(g.created_at)! })))
  const early = await chats(gs.filter(g => !g.closed_at).map(g => ({ id: str(g.id), reservationId: str(g.reservation_id) || null, listingId: str(g.listing_id) || null, unit: str(g.unit) || null, since: new Date(Date.parse(g.created_at) - PTE_BEFORE).toISOString() })))
  // "Fixed" said on the card or in the Slack thread Eve closed is proof too.
  const said = new Map<string, Line[]>()
  const ids = gs.map(g => str(g.id))
  for (const part of chunk(ids, 100)) for (const c of must(await db.from('app_comments').select('entity_id,author_email,body,created_at').eq('entity_type', 'glitch').in('entity_id', part).limit(1000), 'comments') as any[]) said.set(str(c.entity_id), (said.get(str(c.entity_id)) || []).concat({ at: iso(c.created_at)!, who: 'a teammate', text: flat(c.body) }))
  for (const l of must(await db.from('eve_slack_items').select('closed_reason,closed_at,evidence').eq('status', 'closed').gte('closed_at', new Date(now - 30 * DAY).toISOString()).not('evidence->>glitchId', 'is', null).limit(1000), 'eve_slack_items') as any[]) { const k = str(l.evidence?.glitchId); said.set(k, (said.get(k) || []).concat({ at: iso(l.closed_at)!, who: 'the Slack thread', text: flat(l.closed_reason) })) }
  for (const g of gs) {
    const task = tasks.get(str(g.breezeway_task_id)) || null, createdAt = iso(g.created_at)!
    const proof = proofOf({ unit: g.unit, task, openedAt: createdAt, guestChat: chat.get(str(g.id)), thread: (said.get(str(g.id)) || []).sort((a, b) => a.at.localeCompare(b.at)) }).ok
    out.push(...checkGlitch({
      id: str(g.id), unit: str(g.unit).trim(), status: str(g.status), category: str(g.category), about: keep(g.overview, 200), createdAt, closedAt: iso(g.closed_at), task, proof, guestTold: lastTeam(chat.get(str(g.id))),
      guestYes: early.has(str(g.id)) ? !!guestYes(early.get(str(g.id))!.filter(l => !task?.finishedAt || l.at <= task.finishedAt)).yes : undefined,
      inHouse: !!g.check_in && !!g.check_out && str(g.check_in).slice(0, 10) <= today && today < str(g.check_out).slice(0, 10),
    }, now))
  }
  // Guests with a stay whose last word nobody has answered.
  const convs = must(await db.from('guesty_conversations').select('id,reservation_id').gte('last_message_at', new Date(now - 2 * DAY).toISOString()).not('reservation_id', 'is', null).order('last_message_at', { ascending: false }).limit(1000), 'conversations') as any[]
  for (const part of chunk(convs, 50)) {
    const [rs, ms] = await Promise.all([
      db.from('guesty_reservations').select('id,listing_name,status,check_out').in('id', part.map(c => str(c.reservation_id))),
      db.from('guesty_messages').select('conversation_id,sender,sender_name,body,sent_at,module,is_automated,sent_by:raw->>sentBy').in('conversation_id', part.map(c => str(c.id))).gte('sent_at', new Date(now - 2 * DAY).toISOString()).order('sent_at', { ascending: false }).limit(1000),
    ])
    const stays = new Map<string, any>((must(rs, 'reservations') as any[]).map(r => [str(r.id), r]))
    const msgs = must(ms, 'messages') as any[]
    for (const c of part) {
      const stay = stays.get(str(c.reservation_id))
      if (!stay || !/confirm|checked/i.test(str(stay.status)) || str(stay.check_out).slice(0, 10) < today) continue
      const own = msgs.filter(m => str(m.conversation_id) === str(c.id))
      const at = own.findIndex(m => isTeamReply(m) || (m.sender === 'guest' && m.sent_by === 'host'))
      const waiting = (at < 0 ? own : own.slice(0, at)).filter(m => m.sender === 'guest' && (!m.sent_by || m.sent_by === 'guest') && !isJustThanks(plainText(str(m.body))))
      const first = waiting[waiting.length - 1]
      if (!first) continue
      const wait = waitedMinutes(first.sent_at, now)
      if (wait < 60) continue
      out.push({ key: 'reply:' + str(c.id), check: 'reply', unit: flat(stay.listing_name), what: keep(plainText(str(first.body)), 140) || 'a photo', since: iso(first.sent_at)!, link: '/inbox/' + encodeURIComponent(str(c.id)) })
    }
  }
  // Claims already with a channel and an item on them with no invoice.
  const claims = must(await db.from('claims').select('id,property,unit_no,summary,submitted_on,created_at,claim_items(receipt_url)').eq('stage', 'submitted').is('deleted_at', null).limit(300), 'claims') as any[]
  for (const c of claims) {
    const items = Array.isArray(c.claim_items) ? c.claim_items : []
    if (items.length && items.every((i: any) => flat(i.receipt_url))) continue
    out.push({ key: 'claim_proof:' + str(c.id), check: 'claim_proof', unit: flat([c.property, c.unit_no].filter(Boolean).join(' ')), what: keep(c.summary, 110) || 'No summary', since: iso(c.submitted_on) || iso(c.created_at)!, link: '/claims/' + encodeURIComponent(str(c.id)) })
  }
  return out
}
async function manage(now: number): Promise<number> {
  const db = supabaseAdmin(), at = new Date(now).toISOString()
  const found = await findings(now)
  for (const part of chunk(found, 200)) {
    const { error } = await db.from(FOUND).upsert(part.map(f => ({ key: f.key, check_key: f.check, unit: f.unit.slice(0, 120) || null, what: keep(f.what, 240), link: f.link, since: f.since, last_seen: at, cleared_at: null })), { onConflict: 'key' })
    if (error) throw new Error(FOUND + ': ' + error.message)
  }
  // Only a complete read clears a finding: any failure above throws first.
  must(await db.from(FOUND).update({ cleared_at: at }).is('cleared_at', null).lt('last_seen', at).select('key') as any, FOUND)
  return found.length
}

export async function runDesk(opts: { budgetMs?: number } = {}): Promise<DeskRun> {
  const t0 = Date.now(), deadline = t0 + (opts.budgetMs || 90_000)
  const out: DeskRun = { ok: true, open: 0, quiet: 0, decided: 0, said: 0, judged: 0, findings: 0, ms: 0 }
  const fail = (what: string, e: any) => { out.ok = false; out.error = [out.error, what + ': ' + str(e?.message || e).slice(0, 200)].filter(Boolean).join('; ') }
  const s = await deskSettings()
  if (!s.on) out.skipped = 'switched off'
  else {
    // Each part stands alone: the manager still checks when Slack is down.
    try { out.findings = await manage(t0) } catch (e) { fail('manager', e) }
    try { await coordinate(out, s, t0, deadline - 30_000) } catch (e) { fail('coordinator', e) }
    if (!/migration/.test(out.skipped || '')) try { out.judged = await lookBack(t0, deadline - 5_000) } catch (e) { fail('look back', e) }
  }
  out.ms = Date.now() - t0
  return out
}
