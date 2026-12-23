// THE GUEST MESSAGE AGENT (Jon, 2026-12-23). The rules and the reasons are lib/guest-agent-rules.ts; this file reads
// the threads, calls the models and writes guest_agent_log.
//
// IT CANNOT MESSAGE A GUEST. Nothing here calls Guesty or any send route. For each guest ask in the pilot it works out
// what it would have done, from the thread as it stood when the guest wrote, and stores that beside the team's reply.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh } from './app-settings'
import { plainText } from './message-text'
import { etDay, stayPhase } from './inbox-queue'
import { draftGuestReply } from './guest-reply-draft'
import { scrubStoredText, codeNearDigits } from './eve/redact'
import { isTeamReply } from './eve/draft-grade-rules'
import { JUDGE_SYSTEM, judgeUser, cleanVerdict } from './eve/practice-rules'
import { startOfDayET } from './review-autopost-rules'
import { maskWifi,
  AGENT_KEY, AGENT_REPLY_RULES, CHECK_SYSTEM, asksIn, cleanAgentSettings, cleanCheck, draftProblems, gateMessage,
  type AMsg, type AgentSettings, type Ask,
} from './guest-agent-rules'

const TABLE = 'guest_agent_log'
const str = (v: any) => (v == null ? '' : String(v))
const flat = (v: any) => plainText(str(v)).replace(/\s+/g, ' ').trim()
const keep = (v: any, n: number) => scrubStoredText(flat(v)).slice(0, n)
const MIN = 60_000, HOUR = 3600_000, DAY = 24 * HOUR
/** A guest often writes in bursts: an ask is read once it has been quiet this long, or the team has answered. */
const SETTLE_MS = 2 * MIN
/** The team's reply counts as the answer for this long; after that the row says nobody replied. */
const REPLY_WINDOW_MS = 12 * HOUR

export async function agentSettings(): Promise<AgentSettings> { return cleanAgentSettings(await getSettingFresh<any>(AGENT_KEY, null)) }

export type AgentRun = { ok: boolean; skipped?: string; error?: string; found: number; read: number; ready: number; person: number; noReply: number; compared: number; ms: number }

type Stay = { id: string; listing_id: string; listing_name: string; check_in: string; check_out: string; status: string }
type Item = { ask: Ask; thread: AMsg[]; conv: { id: string; channel: string }; stay: Stay | null; building: string; unhappy: boolean }

const chunk = <T,>(a: T[], n: number): T[][] => { const out: T[][] = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out }
const must = <T,>(r: { data: T | null; error: any }, what: string): T => { if (r.error) throw new Error(what + ': ' + str(r.error.message)); return (r.data || []) as T }

/** The guest asks in the pilot buildings that have no row yet, newest first. */
async function newAsks(s: AgentSettings, now: number): Promise<Item[]> {
  const db = supabaseAdmin()
  const since = new Date(now - s.lookbackHours * HOUR).toISOString()
  const listings = must(await db.from('guesty_listings').select('id,building').in('building', s.buildings).limit(1000), 'listings') as any[]
  const buildingOf = new Map<string, string>(listings.map(l => [str(l.id), str(l.building)]))
  if (!buildingOf.size) return []
  let convs: any[] = []
  for (const ids of chunk(Array.from(buildingOf.keys()), 100)) {
    convs = convs.concat(must(await db.from('guesty_conversations').select('id,reservation_id,listing_id,channel').in('listing_id', ids).ilike('channel', 'airbnb%').gte('last_message_at', since).limit(1000), 'conversations') as any[])
  }
  if (!convs.length) return []
  const threads = new Map<string, AMsg[]>()
  const stays = new Map<string, Stay>(), unhappy = new Set<string>()
  // Two days before the window, for what the guest had already raised.
  const from = new Date(now - s.lookbackHours * HOUR - 2 * DAY).toISOString()
  for (const part of chunk(convs, 40)) {
    const ids = part.map(c => str(c.id)), resIds = part.map(c => str(c.reservation_id)).filter(Boolean)
    const [rs, sen] = await Promise.all([
      db.from('guesty_reservations').select('id,listing_id,listing_name,check_in,check_out,status').in('id', resIds),
      db.from('guesty_conversation_sentiment').select('conversation_id,dissatisfied,complaint').in('conversation_id', ids),
    ])
    for (const r of must(rs, 'reservations') as any[]) stays.set(str(r.id), r)
    for (const x of must(sen, 'sentiment') as any[]) if (x.dissatisfied || x.complaint) unhappy.add(str(x.conversation_id))
    // Pages: a long thread must not push another one out of the read.
    for (let at = 0; at < 20_000; at += 1000) {
      const rows = must(await db.from('guesty_messages').select('id,conversation_id,sender,sender_name,body,sent_at,module,is_automated,attachments,sent_by:raw->>sentBy')
        .in('conversation_id', ids).gte('sent_at', from).order('sent_at', { ascending: true }).order('id', { ascending: true }).range(at, at + 999), 'messages') as any[]
      for (const m of rows) { const k = str(m.conversation_id); const a = threads.get(k) || []; a.push(m as AMsg); threads.set(k, a) }
      if (rows.length < 1000) break
    }
  }
  const out: Item[] = []
  for (const c of convs) {
    const thread = threads.get(str(c.id)) || []
    const stay = stays.get(str(c.reservation_id)) || null
    for (const ask of asksIn(thread, m => isTeamReply(m as any))) {
      const t = Date.parse(ask.last.sent_at)
      if (t < now - s.lookbackHours * HOUR) continue
      if (!ask.reply && now - t < SETTLE_MS) continue
      out.push({ ask, thread, conv: { id: str(c.id), channel: str(c.channel) }, stay, building: buildingOf.get(str(stay?.listing_id || c.listing_id)) || '', unhappy: unhappy.has(str(c.id)) })
    }
  }
  const done = new Set<string>()
  for (const ids of chunk(out.map(x => str(x.ask.last.id)), 150)) {
    for (const r of must(await db.from(TABLE).select('guest_msg_id').in('guest_msg_id', ids), TABLE) as any[]) done.add(str(r.guest_msg_id))
  }
  return out.filter(x => !done.has(str(x.ask.last.id))).sort((a, b) => Date.parse(b.ask.last.sent_at) - Date.parse(a.ask.last.sent_at))
}

/** What the records say about this home for the pilot's subjects. The Wi-Fi password only for a guest in the home or arriving today. */
async function homeFacts(stay: Stay, building: string, today: string): Promise<{ facts: string[]; wifiPassword: string | null }> {
  const db = supabaseAdmin()
  const [l, u, p] = await Promise.all([
    db.from('guesty_listings').select('amenities:raw->amenities,wifiName:raw->>wifiName,wifiPassword:raw->>wifiPassword').eq('id', stay.listing_id).maybeSingle(),
    db.from('unit_faq').select('parking').eq('listing_id', stay.listing_id).maybeSingle(),
    db.from('property_faq').select('parking').eq('building', building).maybeSingle(),
  ])
  const facts: string[] = []
  // The unit's own line wins. Where it is empty, the building's.
  const parking = scrubStoredText(flat((u.data as any)?.parking) || flat((p.data as any)?.parking)).slice(0, 900)
  if (parking) facts.push(`Parking at this home, from the property FAQ: "${parking}"`)
  const am = (l.data as any)?.amenities
  // The pool and its neighbours are left off on purpose: they close, and the pilot never answers about them.
  const names = (Array.isArray(am) ? am : []).map(str).filter(a => a && !/pool|hot tub|sauna|allowed|suitable|detector|extinguisher|first aid/i.test(a))
  if (names.length) facts.push(`This unit's amenity list on its listing: ${names.join(', ')}.`)
  const name = flat((l.data as any)?.wifiName), pw = str((l.data as any)?.wifiPassword).trim()
  const here = stay.check_in <= today && stay.check_out >= today
  if (name) facts.push(here && pw ? `This unit's Wi-Fi network is "${name}" and the password is "${pw}".` : `This unit's Wi-Fi network is "${name}". The password is not in these facts.`)
  return { facts, wifiPassword: here && name && pw ? pw : null }
}

/** The home's Wi-Fi password, whoever is staying. Used only to take it out of what is stored. */
async function wifiOf(listingId: string | null | undefined): Promise<string | null> {
  if (!listingId) return null
  const r = must(await supabaseAdmin().from('guesty_listings').select('wifiPassword:raw->>wifiPassword').eq('id', listingId).maybeSingle(), 'guesty_listings') as any
  return str(r?.wifiPassword).trim() || null
}

async function readOne(x: Item, s: AgentSettings): Promise<any> {
  const { ask, stay, conv } = x
  const at = Date.parse(ask.last.sent_at)
  const text = ask.msgs.map(m => flat(m.body)).filter(Boolean).join('\n')
  const ids = new Set(ask.msgs.map(m => m.id))
  const recent = x.thread.filter(m => m.sender === 'guest' && (!m.sent_by || m.sent_by === 'guest') && !ids.has(m.id) && Date.parse(m.sent_at) < at && at - Date.parse(m.sent_at) <= 2 * DAY).map(m => flat(m.body)).join('\n')
  const today = etDay(at)
  const phase = stay ? stayPhase({ checkIn: str(stay.check_in).slice(0, 10), checkOut: str(stay.check_out).slice(0, 10), status: stay.status }, today) : 'none'
  const secret = await wifiOf(stay?.listing_id)
  const row: any = {
    guest_msg_id: str(ask.last.id), conversation_id: conv.id, reservation_id: stay?.id || null, listing_id: stay?.listing_id || null,
    unit: stay ? str(stay.listing_name).slice(0, 120) : null, building: x.building || null, channel: conv.channel || null,
    guest_at: ask.last.sent_at, asked: keep(maskWifi(text, secret), 1200) || '(no words)',
  }
  const gate = gateMessage({
    building: x.building, channel: conv.channel, status: str(stay?.status), phase, text, recent, unhappy: x.unhappy,
    hasAttachment: ask.msgs.some(m => Array.isArray(m.attachments) && m.attachments.length > 0),
  }, s)
  if (gate.act !== 'draft') return { ...row, status: gate.act, reason: gate.reason, topics: 'topics' in gate ? gate.topics : [] }
  row.topics = gate.topics

  const home = await homeFacts({ ...stay!, check_in: str(stay!.check_in).slice(0, 10), check_out: str(stay!.check_out).slice(0, 10) }, x.building, today)
  // The thread as it stood when the guest pressed send: the team's own reply is never in front of it.
  const d = await draftGuestReply(conv.id, { before: new Date(at + 1).toISOString(), task: 'guest-agent', extraFacts: home.facts, extraRules: AGENT_REPLY_RULES })
  if (!d.ok || !d.draft) return { retry: str(d.error) || 'no draft' }
  // Stored without the Wi-Fi password: the page is read by more people than the thread is.
  const hide = (t: string) => keep(maskWifi(t, secret), 4000)
  row.draft = hide(d.draft).slice(0, 1500)
  row.facts = hide(str(d.facts))
  const wrong = draftProblems({
    draft: d.draft, facts: str(d.facts), guestText: text, warnings: d.warnings, wifiPassword: home.wifiPassword,
    codeHit: codeNearDigits(home.wifiPassword ? d.draft.split(home.wifiPassword).join('') : d.draft),
  })
  if (wrong.length) return { ...row, status: 'person', reason: maskWifi(wrong[0], secret).slice(0, 240), check_why: maskWifi(wrong.slice(1).join('; '), secret).slice(0, 400) || null }
  const { brainCall } = await import('./eve/brain')
  const c = cleanCheck(await brainCall(CHECK_SYSTEM, `${str(d.facts)}\n\nTHE GUEST'S MESSAGE:\n${text.slice(0, 1500)}\n\nTHE REPLY:\n${d.draft}`, 800, 'guest-agent-check').catch(() => null))
  c.why = maskWifi(str(c.why), secret)
  return { ...row, status: c.pass ? 'ready' : 'person', reason: c.pass ? null : 'the second check said no: ' + c.why, check_why: c.why || null }
}

/** Puts the team's real reply beside each draft and compares the two. Rows with no draft get nothing. */
async function compareWithTeam(limit: number, now: number, deadline: number): Promise<number> {
  const db = supabaseAdmin()
  const rows = must(await db.from(TABLE).select('id,conversation_id,listing_id,guest_at,asked,draft,facts,unit,channel').not('draft', 'is', null).is('team_outcome', null).order('guest_at', { ascending: true }).limit(limit), TABLE) as any[]
  const { brainCall } = await import('./eve/brain')
  let n = 0
  for (const r of rows) {
    if (Date.now() > deadline) break
    const t = Date.parse(r.guest_at)
    const msgs = must(await db.from('guesty_messages').select('id,sender,sender_name,body,sent_at,module,is_automated,sent_by:raw->>sentBy').eq('conversation_id', r.conversation_id).gt('sent_at', r.guest_at).lte('sent_at', new Date(t + REPLY_WINDOW_MS).toISOString()).order('sent_at', { ascending: true }).limit(40), 'messages') as any[]
    const reply = msgs.find(m => isTeamReply(m) || (m.sender === 'guest' && m.sent_by === 'host'))
    if (!reply) {
      if (now - t > REPLY_WINDOW_MS) await db.from(TABLE).update({ team_outcome: 'none', team_why: 'nobody on the team replied within 12 hours' }).eq('id', r.id)
      continue
    }
    // The draft is stored masked, so the reply is masked the same way before the two are compared.
    const text = maskWifi(flat(reply.body), await wifiOf(r.listing_id))
    const v = cleanVerdict(await brainCall(JUDGE_SYSTEM, judgeUser({ guestMsg: r.asked, answer: r.draft, reply: text, unit: str(r.unit), channel: str(r.channel), given: str(r.facts) }), 900, 'guest-agent-judge').catch(() => null))
    if (!v) continue
    const { error } = await db.from(TABLE).update({ team_reply: keep(text, 1500), team_reply_by: str(reply.sender_name).slice(0, 80) || null, team_reply_at: reply.sent_at, team_outcome: v.outcome, team_why: v.why || null }).eq('id', r.id)
    if (!error) n++
  }
  return n
}

/** One pass: read new asks, then compare earlier drafts with what the team sent. Safe to run twice at once (guest_msg_id is unique). */
export async function runGuestAgent(opts: { budgetMs?: number; perRun?: number } = {}): Promise<AgentRun> {
  const t0 = Date.now(), deadline = t0 + (opts.budgetMs || 80_000)
  const out: AgentRun = { ok: true, found: 0, read: 0, ready: 0, person: 0, noReply: 0, compared: 0, ms: 0 }
  const done = () => { out.ms = Date.now() - t0; return out }
  try {
    const s = await agentSettings()
    if (!s.on) { out.skipped = 'the agent is switched off'; return done() }
    const db = supabaseAdmin()
    const { count, error } = await db.from(TABLE).select('id', { count: 'exact', head: true }).not('draft', 'is', null).gte('created_at', startOfDayET(t0))
    if (error) { out.skipped = 'guest_agent_log is not readable (migration 255): ' + str(error.message).slice(0, 120); return done() }
    let left = Math.min(opts.perRun || 6, Math.max(0, s.dailyCap - (count || 0)))
    const items = await newAsks(s, t0)
    out.found = items.length
    let failed = 0
    for (const x of items) {
      if (Date.now() > deadline - 25_000) { out.skipped = 'out of time, the rest on the next run'; break }
      if (left <= 0) { out.skipped = 'enough drafts for this run or today'; break }
      const row = await readOne(x, s)
      // One ask that will not draft must not hold up the rest; three in a row means the model or the budget is the problem.
      if (row.retry) { out.skipped = 'could not draft: ' + row.retry; if (++failed >= 3) break; continue }
      failed = 0
      if (row.draft) left--
      const { error: e } = await db.from(TABLE).upsert(row, { onConflict: 'guest_msg_id', ignoreDuplicates: true })
      if (e) throw new Error('not written: ' + e.message)
      out.read++
      if (row.status === 'ready') out.ready++; else if (row.status === 'person') out.person++; else out.noReply++
    }
    out.compared = await compareWithTeam(8, t0, deadline - 10_000)
    return done()
  } catch (e: any) { out.ok = false; out.error = str(e?.message || e).slice(0, 240); return done() }
}
