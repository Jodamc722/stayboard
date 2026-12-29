// CHECK IT AGAIN, JUST BEFORE SAYING IT (Jon, 2026-12-27: "verify by Breezeway, not just Lighthouse, and check other
// outlets … before you post anything"). The reading half; every decision is in lib/eve/still-open-rules.ts (tested).
//
//   Breezeway  each task is read live, plus the home's other cleans today. Lighthouse's copy is up to 30 minutes old and is
//              never the reason something is posted.
//   Slack      the area's housekeeping and maintenance rooms and customer care, today, thread replies included. People
//              often write "2105 ready" long before Finish is tapped.
//   Guesty     the bookings on the unit (a guest who extended has no turnover) and, for a guest's report, the conversation.
//
// WHEN BREEZEWAY DOESN'T ANSWER: it is asked twice. An item that still can't be read is not posted; the next pass, half an
// hour later, looks again. Nothing is asked for on Lighthouse's word alone. The one exception is a safety report (somebody
// hurt, locked out, a leak, a fire): that always goes out unless the conversation itself shows it is over.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { isTaskDone, isTaskGone, isTaskRunning } from '@/lib/task-categories'
import { isLiveStay } from '@/lib/stay-status'
import {
  SAFETY_MAX_AGE_H, askVerdict, cleanVerdict, closesIt, guestStays, guestVerdict, roomSays, safetyWord, sameJob, threadLine, unitsNamed,
  type GuestLine, type LiveTask, type RoomLine, type Verdict,
} from './still-open-rules'

const str = (v: any) => String(v ?? '').trim()
const etDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const wait = (ms: number) => new Promise(res => setTimeout(res, ms))

/** Run `fn` over the list a few at a time, so twenty tasks don't hit Breezeway in one burst. */
async function each<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await fn(xs[k]) } }))
  return out
}

// ── Breezeway, now ─────────────────────────────────────────────────────────────────────────────────────────────────

function toLive(t: any): LiveTask {
  const state = isTaskGone(t.status) ? 'gone' : isTaskDone(t.status, t.finished_at) ? 'done' : isTaskRunning(t.status, t.started_at) ? 'running' : 'open'
  const names = (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => str(a && a.name)).filter(Boolean)
  return { id: str(t.id), state, assignee: names.slice(0, 3).join(' + ') || null, date: str(t.scheduled_date).slice(0, 10) || null, name: t.name || null }
}
const unread = (id: string): LiveTask => ({ id, state: 'unread', assignee: null, date: null })

/** One task as Breezeway has it this minute. Tried twice; 404 is a deleted task; 15 seconds and it counts as no answer. */
export function liveTask(id: string): Promise<LiveTask> {
  return Promise.race([askTask(id), wait(15_000).then(() => unread(id))])
}
async function askTask(id: string): Promise<LiveTask> {
  const { retrieveBreezewayTask, mapBreezewayTask } = await import('@/lib/breezeway')
  for (let k = 0; k < 2; k++) {
    try {
      const r = await retrieveBreezewayTask(id)
      if (r.status === 404) return { ...unread(id), state: 'gone' }
      if (r.ok && r.data && r.data.id) return toLive(mapBreezewayTask(r.data))
    } catch { /* a timeout: once more */ }
    if (!k) await wait(800)
  }
  return unread(id)
}

/** Many tasks at once, a few at a time. */
export async function liveTasks(ids: string[]): Promise<Record<string, LiveTask>> {
  const out: Record<string, LiveTask> = {}
  await each(ids, 6, async id => { out[id] = await liveTask(id) })
  return out
}

/** The other tasks on a home for one day, live. null = could not be read. */
async function liveHome(refId: string, department: 'housekeeping' | 'maintenance', from: string, to: string): Promise<LiveTask[] | null> {
  try {
    const { bzApi, mapBreezewayTask } = await import('@/lib/breezeway')
    const { data } = await supabaseAdmin().from('breezeway_properties').select('home_id').eq('reference_property_id', refId).limit(1)
    const home = Number((data || [])[0]?.home_id)
    const q = Number.isFinite(home) && home ? 'home_id=' + home : 'reference_property_id=' + encodeURIComponent(refId)
    const r = await bzApi(`/task/?${q}&type_department=${department}&scheduled_date=${from},${to}&limit=100`)
    if (!r.ok) return null
    const arr = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.results) ? r.data.results : Array.isArray(r.data?.data) ? r.data.data : []
    return arr.map((t: any) => toLive(mapBreezewayTask(t)))
  } catch { return null }
}

// ── The rooms, today ───────────────────────────────────────────────────────────────────────────────────────────────

/** What people wrote in these rooms in the last `hours`, thread replies included. A room she can't read adds nothing. */
export async function roomLines(channels: (string | null | undefined)[], hours = 10): Promise<RoomLine[]> {
  const ids = Array.from(new Set(channels.map(str).filter(Boolean)))
  return ([] as RoomLine[]).concat(...await each(ids, 3, ch => {
    // One pass asks about several areas and they share the customer care room: read once a minute, not once per area.
    const hit = _rooms.get(ch)
    if (hit && hit.hours >= hours && Date.now() - hit.at < 60_000) return hit.lines
    const lines = readRoom(ch, hours)
    _rooms.set(ch, { at: Date.now(), hours, lines })
    return lines
  }))
}
const _rooms = new Map<string, { at: number; hours: number; lines: Promise<RoomLine[]> }>()
async function readRoom(ch: string, hours: number): Promise<RoomLine[]> {
  const { slackGet } = await import('@/lib/slack')
  const oldest = String(Math.floor(Date.now() / 1000 - hours * 3600))
  const out: RoomLine[] = []
  const add = (m: any, text: string) => { if (text) out.push({ text, at: new Date(Number(m.ts) * 1000).toISOString(), who: m.user || null, bot: !!(m.bot_id || m.subtype === 'bot_message' || !m.user) }) }
  const j = await slackGet('conversations.history', { channel: ch, oldest, limit: '200' })
  if (!j?.ok) return out
  const msgs = ((j.messages || []) as any[]).filter(m => m?.type === 'message' && m.ts)
  for (const m of msgs) add(m, str(m.text))
  // "It's clean" is often a reply under Eve's own post, which history doesn't return.
  const threads = msgs.filter(m => Number(m.reply_count) > 0).slice(0, 15)
  await each(threads, 3, async root => {
    const r = await slackGet('conversations.replies', { channel: ch, ts: String(root.ts), limit: '60' })
    if (!r?.ok) return
    for (const m of ((r.messages || []) as any[]).slice(1)) add(m, threadLine(str(root.text), str(m.text)))
  })
  return out
}

// ── Departure cleans ───────────────────────────────────────────────────────────────────────────────────────────────

export type CleanToCheck = { taskId: string; unit: string; refId?: string | null }
export type CheckedClean = CleanToCheck & Verdict

export async function checkCleans(items: CleanToCheck[], o: { channels: (string | null | undefined)[]; today?: string; now?: Date; lines?: RoomLine[] }): Promise<CheckedClean[]> {
  if (!items.length) return []
  const now = o.now || new Date(), today = o.today || etDay(now)
  const refs = Array.from(new Set(items.map(i => str(i.refId)).filter(Boolean)))
  const { isDepartureCleanName, isPrepTaskName } = await import('@/lib/task-names')
  const [lines, live, homes, stays] = await Promise.all([
    o.lines ? Promise.resolve(o.lines) : roomLines(o.channels).catch(() => [] as RoomLine[]),
    each(items, 5, i => liveTask(i.taskId)),
    each(refs, 4, r => liveHome(r, 'housekeeping', today, today)).then(xs => new Map(refs.map((r, k) => [r, (xs[k] || []).filter(t => isDepartureCleanName(String(t.name || '')) && !isPrepTaskName(String(t.name || '')))]))),
    refs.length
      ? Promise.resolve(supabaseAdmin().from('guesty_reservations').select('listing_id,guest_name,check_in,check_out,status').in('listing_id', refs).lte('check_in', today).gte('check_out', today).limit(500)).then(r => (r.data || []) as any[], () => [] as any[])
      : Promise.resolve([] as any[]),
  ])
  const sinceMs = now.getTime() - 10 * 3600_000
  // Botanica books in Cloudbeds since December, so Guesty's bookings say nothing about who is in the unit.
  return items.map((it, k) => {
    const mine = stays.filter(s => str(s.listing_id) === str(it.refId)).map(s => ({ checkIn: str(s.check_in).slice(0, 10), checkOut: str(s.check_out).slice(0, 10), guest: s.guest_name || null, live: isLiveStay(s.status) }))
    const v = cleanVerdict({ unit: it.unit, today, live: live[k], siblings: homes.get(str(it.refId)) || [], guest: !/botanica/i.test(it.unit) && guestStays(mine, today) ? 'stays' : null, lines, sinceMs, nowMs: now.getTime() })
    return { ...it, ...v }
  })
}

/** Where today's clean stands on each of these bookings' units, from Breezeway now. Missing = not read, or no clean. */
export async function cleanStates(reservationIds: string[], day: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (!reservationIds.length) return out
  const { isDepartureCleanName } = await import('@/lib/task-names')
  const { data } = await supabaseAdmin().from('guesty_reservations').select('id,listing_id').in('id', reservationIds).limit(50)
  await each((data || []) as any[], 4, async r => {
    const mine = (await liveHome(str(r.listing_id), 'housekeeping', day, day) || []).filter(t => t.state !== 'gone' && isDepartureCleanName(String(t.name || '')))
    if (mine.length) out[str(r.id)] = mine.some(t => t.state === 'done') ? 'done' : mine.some(t => t.state === 'running') ? 'in progress' : 'not started'
  })
  return out
}

// ── Things Eve proposed earlier ────────────────────────────────────────────────────────────────────────────────────

/** One waiting proposal (an `eve_actions` payload), checked live. */
export async function checkAsk(payload: any, createdAt: string): Promise<Verdict> {
  const action = str(payload?.action), exec = payload?.exec || {}
  const ageMin = Math.max(0, (Date.now() - Date.parse(createdAt)) / 60000)
  const taskId = str(exec.taskId || exec.task_id)
  if (action === 'task_create') {
    const ref = str(exec.listingId), title = str(exec.title)
    if (!ref || !title) return { go: 'post', why: '' }
    const day = (n: number) => etDay(new Date(Date.now() + n * 86400_000))
    const dept = /house|clean/i.test(str(exec.department)) ? 'housekeeping' as const : 'maintenance' as const
    const tasks = await liveHome(ref, dept, day(-7), day(30))
    // Breezeway silent: proposing a task that may exist is harmless (a person still says yes), so it goes.
    const similar = (tasks || []).filter(t => t.state !== 'gone' && sameJob(title, String(t.name || '')))
    return askVerdict({ action, needsTask: false, similar, ageMin })
  }
  let self = false
  if (action === 'task_assign' && exec.person) {
    try { const { neverAssignRefusal } = await import('@/lib/never-assign'); self = !!(await neverAssignRefusal({ names: [str(exec.person)] })) } catch { /* the executor refuses it again */ }
  }
  return askVerdict({ action, live: taskId && !self ? await liveTask(taskId) : null, needsTask: !!taskId, ageMin, self })
}

// ── A guest's conversation ─────────────────────────────────────────────────────────────────────────────────────────

/** The conversation as Guesty has it now. `fresh` false = Guesty didn't answer and this is Lighthouse's copy. */
export async function guestLines(conversationId: string, sinceIso: string): Promise<{ lines: GuestLine[]; fresh: boolean }> {
  let fresh = false
  try { const { syncMessages } = await import('@/lib/guesty'); await syncMessages(conversationId); fresh = true } catch { /* the copy is at most half an hour old */ }
  try {
    const { data } = await supabaseAdmin().from('guesty_messages').select('sender,sender_name,body,sent_at,module,is_automated').eq('conversation_id', conversationId).gte('sent_at', sinceIso).order('sent_at', { ascending: true }).limit(200)
    const lines = ((data || []) as any[])
      .filter(m => !/^(log|note|notes|internal|internal_note|activity|system)$/i.test(str(m.module)) && /^(guest|host)$/i.test(str(m.sender)))
      .map(m => ({ from: str(m.sender).toLowerCase() === 'guest' ? 'guest' as const : 'us' as const, text: str(m.body).replace(/<[^>]+>/g, ' '), at: str(m.sent_at),
        // Guesty sends its own timed messages as "hook". A welcome note is not an answer to somebody locked out.
        auto: m.is_automated === true || str(m.sender).toLowerCase() !== 'guest' && /^(hook|system)?$/i.test(str(m.sender_name)) }))
    return { lines, fresh }
  } catch { return { lines: [], fresh: false } }
}

/** Has the guest's problem moved since they wrote? `read` false = neither Guesty nor the copy could be read. */
export async function checkGuest(conversationId: string, reportedAt: string, kind = 'other'): Promise<{ state: 'settled' | 'handled' | 'open'; at: string | null; read: boolean }> {
  const g = await guestLines(conversationId, new Date(Date.parse(reportedAt) - 3600_000).toISOString())
  const v = guestVerdict(g.lines, reportedAt, kind)
  return { ...v, read: g.fresh || g.lines.length > 0 }
}

// ── A thread in Slack ──────────────────────────────────────────────────────────────────────────────────────────────

export type OpenItem = { channel: string; msg_ts: string; thread_ts?: string | null; summary: string; evidence?: any }
/**
 * Something Eve is tracking from Slack, looked at again before she brings it up. Over when the Breezeway task it names is
 * finished, or when somebody has said in its thread that it is. `answered` = somebody replied, though not that it is over.
 */
export async function itemNow(it: OpenItem): Promise<{ over: string | null; answered: boolean }> {
  const ids = taskIdsIn([it.summary, it.evidence?.text].join(' '))
  const known = str(it.evidence?.investigation?.taskId)
  if (/^\d{6,12}$/.test(known) && !ids.includes(known)) ids.push(known)
  if (ids.length) {
    const live = await each(ids.slice(0, 4), 4, liveTask)
    if (live.every(t => t.state === 'done' || t.state === 'gone')) return { over: 'its Breezeway task is ' + (live.some(t => t.state === 'done') ? 'finished' : 'cancelled'), answered: true }
  }
  try {
    const { slackGet } = await import('@/lib/slack')
    const r = await slackGet('conversations.replies', { channel: it.channel, ts: str(it.thread_ts || it.msg_ts), limit: '100' })
    const msgs = r?.ok ? ((r.messages || []) as any[]) : []
    const asker = msgs.find(m => str(m.ts) === str(it.msg_ts))?.user
    const later = msgs.filter(m => Number(m.ts) > Number(it.msg_ts) && m.user && !m.bot_id)
    const last = later[later.length - 1]
    if (last && closesIt(str(last.text))) return { over: 'someone said in the thread it is done', answered: true }
    return { over: null, answered: later.some(m => m.user !== asker) }
  } catch { return { over: null, answered: false } }
}

const ASKS = /\?|\b(please|can you|could you|needs?|por favor|puede[ns]?|falta[n]?|necesit\w+)\b/i
/**
 * Something a post asks for that is already over, though the post doesn't declare it: a Breezeway task it names that is
 * finished, or a clean the room has called ready. Returns what is over, or null. Only lines that ask count, so a thank-you
 * for finished work still goes.
 */
export async function postSettled(text: string, channel: string, checked: string[] = []): Promise<string | null> {
  const lines = str(text).split('\n').slice(1).filter(l => ASKS.test(l))
  if (!lines.length) return null
  const ids = taskIdsIn(lines.join('\n')).filter(id => !checked.includes(id)).slice(0, 6)
  for (const t of await each(ids, 4, liveTask)) if (t.state === 'done' || t.state === 'gone') return 'Breezeway task ' + t.id + ' is ' + (t.state === 'done' ? 'finished' : 'cancelled')
  const cleans = lines.filter(l => /\b(clean\w*|turnover|limpi\w*|ready|list[oa])\b/i.test(l) && unitsNamed(l).length === 1)
  if (!cleans.length) return null
  const room = await roomLines([channel], 8)
  for (const l of cleans) { const u = unitsNamed(l)[0]; if (roomSays(room, u)?.signal === 'done') return 'the room already says ' + u + ' is ready' }
  return null
}

/** Slack ids of people who still work here. Somebody whose Lighthouse login is switched off is not tagged any more. */
export async function stillHere(ids: (string | null | undefined)[]): Promise<string[]> {
  const want = Array.from(new Set(ids.map(str).filter(Boolean)))
  if (!want.length) return want
  try {
    const { getDirectory } = await import('@/lib/slack')
    const [dir, off] = await Promise.all([getDirectory(), Promise.resolve(supabaseAdmin().from('app_users').select('email').eq('status', 'disabled').limit(200))])
    const gone = new Set(((off.data || []) as any[]).map(u => str(u.email).toLowerCase()).filter(Boolean))
    const users = new Map(((dir.users || []) as any[]).map(u => [str(u.id), u]))
    return want.filter(id => { const u: any = users.get(id); return !u || (!u.deleted && !gone.has(str(u.email).toLowerCase())) })
  } catch { return want }
}

/** A text without the tags of people who have left. */
export async function withoutGone(text: string): Promise<string> {
  const ids = Array.from(new Set((str(text).match(/<@(U[A-Z0-9]+)>/g) || []).map(x => x.slice(2, -1))))
  if (!ids.length) return text
  const here = new Set(await stillHere(ids))
  return ids.filter(id => !here.has(id)).reduce((t, id) => t.replace(new RegExp(' ?<@' + id + '>', 'g'), ''), text)
}

/** `again`: we answered but nobody has said it is over, so keep looking for a while before letting it go. */
export type GuestReport = { post: boolean; again?: boolean; why: string; text: string | null }
/**
 * A guest's report Eve raised (alert key `guest-issue:thread:<conversation>`), read again before it goes to the room.
 * Settled → nothing. Already answered → nothing for a lockout (customer care is on it), but it is read again every few
 * minutes for three hours and does go out if the guest comes back still outside; a leak, a fire, an injury or a
 * break-in still goes, saying we answered. Not readable → it goes, saying so: with safety, silence is the worse mistake.
 */
export async function guestReport(dedupe: string, title: string, tags: string[]): Promise<GuestReport | null> {
  const key = str(dedupe).replace(/^guest-issue:/, '')
  if (key === str(dedupe) || !key) return null
  const { data } = await supabaseAdmin().from('guest_issue_detections').select('occurred_at,detected_at,conversation_id,reservation_id,unit,guest_name,severity,headline,evidence,link').eq('source_key', key).maybeSingle()
  const d: any = data
  if (!d) return null
  const at = str(d.occurred_at || d.detected_at)
  const hours = (Date.now() - Date.parse(at)) / 3600_000
  if (hours > SAFETY_MAX_AGE_H) return { post: false, why: 'the guest wrote ' + Math.round(hours) + ' hours ago', text: null }
  // The report was already judged ('🚨 Lockout, …'); the words only decide when the title doesn't say.
  const named = safetyWord(title.split(',')[0])
  const kind = named !== 'security' ? named : safetyWord(str(d.headline) + ' ' + str(d.evidence))
  let conv = str(d.conversation_id)
  if (!conv && d.reservation_id) { try { const { data: c } = await supabaseAdmin().from('guesty_conversations').select('id').eq('reservation_id', d.reservation_id).limit(1); conv = str((c || [])[0]?.id) } catch { conv = '' } }
  const g = conv ? await checkGuest(conv, at, str(d.severity) === 'security' ? kind : 'other') : { state: 'open' as const, at: null, read: false }
  if (g.state === 'settled') return { post: false, why: 'the conversation shows it is sorted', text: null }
  if (g.state === 'handled' && (kind === 'lockout' || str(d.severity) !== 'security')) return { post: false, again: hours < 3, why: 'customer care has already answered the guest', text: null }
  const { safetyText } = await import('./teammate-voice')
  const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })
  return { post: true, why: 'still open', text: safetyText({ tags, guest: str(d.guest_name) || null, unit: str(d.unit) || null, kind, quote: str(d.evidence) || str(d.headline), answeredAt: g.at && g.state === 'handled' ? clock(g.at) : null, unread: !g.read, call: key.startsWith('call:'), saidAt: clock(at), link: str(d.link) }) }
}

/** The Breezeway task ids written in a text ("Breezeway task 182…", an app.breezeway.io link). */
export function taskIdsIn(text: string): string[] {
  const out: string[] = []
  const re = /(?:breezeway(?:\.io)?\/?\s*(?:app\/)?task[\s/#:]*|\btask\/)(\d{6,12})/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(String(text || '')))) if (!out.includes(m[1])) out.push(m[1])
  return out
}
export { roomSays }
