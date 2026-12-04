// SHE STUDIES THE HISTORY. The method and the reasons are lib/eve/deep-study-rules.ts; this file
// reads, calls the model and writes.
//
// THE WORK LIST. One unit is one slice of the records:
//   claims              every claim on file
//   glitch:<building>   the guest issues logged at one building in the window
//   guest:<building>:<topic>  the guest messages the team answered about one subject at one building
//   slack:<room>        what her hourly Slack reading noted in one room
//   reviews:<building>  one building's reviews
// A run takes the next units that have not been studied in RESTUDY_DAYS, biggest first, until its
// call budget, the hour's AI room, the day's study allowance or the clock runs out. What was studied
// is kept in app_settings `eve_deep_study`, so a run picks up where the last one stopped.
//
// WHAT IT WRITES. Lines in her own memory, each with the records behind it. What the team tells
// guests is a rule for that building, standing as observed only after a second reading found nobody
// doing the opposite. Everything else is an insight with its count. Nothing is sent, posted or
// changed anywhere else.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { plainText } from '@/lib/message-text'
import { rollupBuilding } from '@/lib/optimize-score'
import { brainCall } from './brain'
import { saveMemory, canonBuilding } from './memory'
import { agentAllowed } from './agent-mode'
import { scrubStoredText } from './redact'
import { hourRoom } from './practice'
import { casesIn, TOPIC_LABEL, type PMsg, type PracticeCase } from './practice-rules'
import { spread, studySystem, studyUser, parseLines, keepInsight, backing, CHECK_LINES_SYSTEM, checkLinesUser, marksForLines, guestVerdict, CITE_MIN, type StudyItem, type StudySubject, bookingLines, BOOKINGS_MIN, type Booking } from './deep-study-rules'

export const DEEP_STUDY_KEY = 'eve_deep_study'
const WINDOW_DAYS = 180
const RESTUDY_DAYS = 30
const str = (v: any) => (v == null ? '' : String(v))
const day = (v: any) => str(v).slice(0, 10)

export type DeepStudyState = { on: boolean; dayUsd: number; done: Record<string, { at: string; lines: number; kept: number }> }
export function normDeepStudy(v: any): DeepStudyState {
  const done: DeepStudyState['done'] = {}
  if (v?.done && typeof v.done === 'object') for (const k of Object.keys(v.done).slice(0, 4000)) { const d = v.done[k]; if (d?.at) done[k] = { at: str(d.at), lines: Number(d.lines) || 0, kept: Number(d.kept) || 0 } }
  const usd = Number(v?.dayUsd)
  return { on: v?.on !== false, dayUsd: Number.isFinite(usd) && usd >= 0 ? Math.min(10, usd) : 1.5, done }
}

export type StudyRun = {
  ok: boolean; skipped?: string; error?: string
  calls: number; units: number; unitsLeft: number
  learned: { rules: number; waiting: number; twoWays: number; insights: number; dropped: number }
  studied: { unit: string; records: number; lines: number; kept: number }[]
  spentToday: number | null
  ms: number
}

async function spentToday(): Promise<number | null> {
  try {
    // Midnight Eastern, as a UTC instant (close enough across the daylight change for an allowance).
    const et = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10)
    const since = new Date(et + 'T05:00:00Z').toISOString()
    const { data, error } = await supabaseAdmin().from('ai_usage').select('cost_usd').eq('task', 'deep-study').gte('at', since).limit(5000)
    if (error) return null
    return Math.round(((data as any[]) || []).reduce((a, r) => a + (Number(r.cost_usd) || 0), 0) * 1000) / 1000
  } catch { return null }
}

type Listing = { id: string; name: string; building: string }
async function listings(): Promise<Record<string, Listing>> {
  const out: Record<string, Listing> = {}
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,title,building').order('id').limit(1000)
  for (const l of ((data as any[]) || [])) {
    const name = str(l.nickname || l.title)
    out[str(l.id)] = { id: str(l.id), name, building: rollupBuilding(l.building, name) }
  }
  return out
}

type Unit = { key: string; subject: StudySubject; building?: string; topic?: string; room?: string; size: number }

/** One page-through of a table, newest first. */
async function pageAll(build: (from: number, to: number) => any, maxPages = 12): Promise<any[]> {
  const out: any[] = []
  for (let p = 0; p < maxPages; p++) {
    const { data, error } = await build(p * 1000, p * 1000 + 999)
    if (error) break
    const rows = (data as any[]) || []
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

/** The whole work list, biggest slices first within each kind. Guest units are per building here; their topics are found when the building is read. */
async function workList(ls: Record<string, Listing>, since: string): Promise<{ units: Unit[]; convsByBuilding: Record<string, string[]>; glitches: any[]; slack: any[]; reviews: any[]; claims: any[]; tasks: any[]; calls: any[]; resv: any[]; insp: any[] }> {
  const db = supabaseAdmin()
  const [convs, glitches, slack, reviews, claims, tasks, callsRaw, resv, insp] = await Promise.all([
    pageAll((a, b) => db.from('guesty_conversations').select('id,listing_id,last_message_at').gte('last_message_at', since).order('last_message_at', { ascending: false }).range(a, b)),
    pageAll((a, b) => db.from('glitches').select('id,unit,listing_id,category,priority,overview,resolution,root_cause,created_at,closed_at,created_by,reported_via').gte('created_at', since).order('created_at', { ascending: false }).range(a, b), 3),
    pageAll((a, b) => db.from('eve_slack_items').select('id,channel_name,kind,summary,owner_name,building,status,closed_reason,first_seen').gte('first_seen', since).order('first_seen', { ascending: false }).range(a, b), 4),
    pageAll((a, b) => db.from('guesty_reviews').select('id,listing_id,rating,content,channel,created_at').gte('created_at', since).is('removed_at', null).order('created_at', { ascending: false }).range(a, b), 4),
    pageAll((a, b) => db.from('claims').select('id,property,unit_no,channel,stage,outcome,check_out,discovered_on,submitted_on,decided_on,paid_on,amount_sought,amount_paid,summary,guest_called,created_by').is('deleted_at', null).order('created_at', { ascending: false }).range(a, b), 1),
    // The rest of the records (2026-12-03): finished maintenance work, phone calls with a summary, every booking made, inspections.
    pageAll((a, b) => db.from('breezeway_tasks_sync').select('id,reference_property_id,name,status,assignee_name,finished_by_name,finished_at,total_minutes').ilike('type_department', 'maint%').gte('finished_at', since).order('finished_at', { ascending: false }).range(a, b), 4),
    pageAll((a, b) => db.from('talkroute_calls').select('id,direction,call_at,duration,summary,reservation_id').not('summary', 'is', null).not('reservation_id', 'is', null).gte('call_at', since).order('call_at', { ascending: false }).range(a, b), 5),
    pageAll((a, b) => db.from('guesty_reservations').select('id,listing_id,status,source,nights,created_at,check_in').gte('created_at', since).order('created_at', { ascending: false }).range(a, b), 12),
    pageAll((a, b) => db.from('inspection_results').select('task_id,listing_id,unit,kind,finished_at,inspector,subject_name,pass_rate,score,misses').gte('finished_at', since).order('finished_at', { ascending: false }).range(a, b), 2),
  ])
  const convsByBuilding: Record<string, string[]> = {}
  for (const c of convs) { const b = ls[str(c.listing_id)]?.building; if (!b || b === 'Unassigned') continue; (convsByBuilding[b] = convsByBuilding[b] || []).push(str(c.id)) }
  const count = (rows: any[], f: (r: any) => string) => { const m: Record<string, number> = {}; for (const r of rows) { const k = f(r); if (k) m[k] = (m[k] || 0) + 1 } return m }
  const gB = count(glitches.filter(g => str(g.category) !== 'Duplicate'), g => ls[str(g.listing_id)]?.building || '')
  const sR = count(slack, s => str(s.channel_name))
  const rB = count(reviews.filter(r => str(r.content).trim().length > 30), r => ls[str(r.listing_id)]?.building || '')
  const by = (m: Record<string, number>, min: number) => Object.entries(m).filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1])
  const units: Unit[] = []
  if (claims.length >= CITE_MIN) units.push({ key: 'claims', subject: 'claims', size: claims.length })
  for (const [b, n] of by(gB, 6)) units.push({ key: 'glitch:' + b, subject: 'glitch', building: b, size: n })
  for (const [b, ids] of Object.entries(convsByBuilding).filter(([, ids]) => ids.length >= 15).sort((a, b) => b[1].length - a[1].length)) units.push({ key: 'guest:' + b, subject: 'guest', building: b, size: ids.length })
  for (const [r, n] of by(sR, 8)) units.push({ key: 'slack:' + r, subject: 'slack', room: r, size: n })
  for (const [b, n] of by(rB, 10)) units.push({ key: 'reviews:' + b, subject: 'reviews', building: b, size: n })
  // A call belongs to the building of its booking.
  const listingOfRes: Record<string, string> = {}
  for (const r of resv) listingOfRes[str(r.id)] = str(r.listing_id)
  const calls = callsRaw.map(c => ({ ...c, building: ls[listingOfRes[str(c.reservation_id)]]?.building || '' })).filter(c => c.building && c.building !== 'Unassigned' && str(c.summary).trim().length > 30)
  const bOf = (id: any) => { const b = ls[str(id)]?.building; return b && b !== 'Unassigned' ? b : '' }
  for (const [b, n] of by(count(tasks, t => bOf(t.reference_property_id)), 20)) units.push({ key: 'tasks:' + b, subject: 'tasks', building: b, size: n })
  for (const [b, n] of by(count(calls, c => c.building), 12)) units.push({ key: 'calls:' + b, subject: 'calls', building: b, size: n })
  for (const [b, n] of by(count(insp, r => bOf(r.listing_id)), 6)) units.push({ key: 'inspections:' + b, subject: 'inspections', building: b, size: n })
  for (const [b, n] of by(count(resv.filter(r => /^(confirmed|closed|checked)/i.test(str(r.status))), r => bOf(r.listing_id)), BOOKINGS_MIN)) units.push({ key: 'bookings:' + b, subject: 'bookings', building: b, size: n })
  return { units, convsByBuilding, glitches, slack, reviews, claims, tasks, calls, resv, insp }
}

const hours = (a: any, b: any) => { const t = Date.parse(str(b)) - Date.parse(str(a)); return Number.isFinite(t) && t > 0 ? Math.round(t / 3600_000) : null }
const daysBetween = (a: any, b: any) => { const t = Date.parse(day(b) + 'T12:00:00Z') - Date.parse(day(a) + 'T12:00:00Z'); return Number.isFinite(t) ? Math.round(t / 86400_000) : null }

/** The guest messages the team answered at one building, as cases, newest first. */
async function buildingCases(convIds: string[], since: string): Promise<PracticeCase[]> {
  const db = supabaseAdmin()
  const ids = convIds.slice(0, 320)
  let all: PracticeCase[] = []
  for (let i = 0; i < ids.length; i += 40) {
    const { data } = await db.from('guesty_messages').select('id,conversation_id,sender,sender_name,module,is_automated,body,sent_at').in('conversation_id', ids.slice(i, i + 40)).gte('sent_at', since).order('sent_at', { ascending: true }).limit(3000)
    const byConv = new Map<string, PMsg[]>()
    for (const m of ((data as any[]) || [])) { const k = str(m.conversation_id); const a = byConv.get(k) || []; a.push(m as PMsg); byConv.set(k, a) }
    byConv.forEach(msgs => { all = all.concat(casesIn(msgs, plainText)) })
  }
  return all.sort((a, b) => Date.parse(b.replyAt) - Date.parse(a.replyAt))
}

export async function runDeepStudy(opts: { limit?: number; deadline?: number; only?: string; force?: boolean } = {}): Promise<StudyRun> {
  const t0 = Date.now()
  const out: StudyRun = { ok: true, calls: 0, units: 0, unitsLeft: 0, learned: { rules: 0, waiting: 0, twoWays: 0, insights: 0, dropped: 0 }, studied: [], spentToday: null, ms: 0 }
  const done = () => { out.ms = Date.now() - t0; return out }
  try {
    if (!process.env.ANTHROPIC_API_KEY) { out.skipped = 'AI is not configured'; return done() }
    const state = normDeepStudy(await getSettingFresh<any>(DEEP_STUDY_KEY, null))
    if (!state.on && !opts.force) { out.skipped = 'the study is switched off'; return done() }
    const gate = await agentAllowed('memory_rule').catch(() => ({ mode: 'observe' } as any))
    if (gate.mode === 'observe') { out.skipped = 'memory rung is 0: she is not learning on her own'; return done() }
    out.spentToday = await spentToday()
    if (out.spentToday != null && out.spentToday >= state.dayUsd) { out.skipped = `today's study allowance ($${state.dayUsd.toFixed(2)}) is used`; return done() }
    let callsLeft = Math.max(2, Math.min(60, opts.limit ?? 30))
    const room = await hourRoom(['deep-study'])
    if (room != null) { if (room < 4) { out.skipped = 'the hourly AI limit for the study is nearly used; the next round can run within the hour'; return done() } callsLeft = Math.min(callsLeft, room) }
    const deadline = opts.deadline || (t0 + 220_000)
    const since = new Date(Date.now() - WINDOW_DAYS * 86400_000).toISOString()
    const period = `${day(since)} to ${day(new Date().toISOString())}`
    const ls = await listings()
    const wl = await workList(ls, since)
    const fresh = (key: string) => { const d = state.done[key]; return !!d && Date.now() - Date.parse(d.at) < RESTUDY_DAYS * 86400_000 }
    const now = () => new Date().toISOString()
    const until = new Date(Date.now() + 150 * 86400_000).toISOString().slice(0, 10)
    const scopeOf = (b?: string) => (b ? 'building:' + (canonBuilding(b) || b) : 'portfolio')
    const mark = (key: string, lines: number, kept: number, records: number) => { state.done[key] = { at: now(), lines, kept }; out.studied.push({ unit: key, records, lines, kept }); out.units++ }

    const call = async (system: string, user: string) => { out.calls++; callsLeft--; return brainCall(system, user, 2500, 'deep-study').catch(() => null) }

    /** A slice that yields insights: one reading, lines kept when enough different records show them. */
    const insightUnit = async (key: string, subject: StudySubject, header: string, items: StudyItem[], scope: string, kind: 'insight' | 'issue', needPeople: boolean) => {
      const shown = spread(items)
      if (shown.length < CITE_MIN) return mark(key, 0, 0, shown.length)
      const res = await call(studySystem(subject), studyUser(header, shown))
      if (!res) return   // no answer tonight; it stays on the list
      const lines = parseLines(res, shown.length)
      let kept = 0
      for (const l of lines) {
        if (!keepInsight(l.cites, shown, needPeople)) { out.learned.dropped++; continue }
        const text = scrubStoredText(l.text)
        if (text !== l.text) { out.learned.dropped++; continue }
        const b = backing(l.cites, shown)
        const m: any = await saveMemory({
          kind, text, why: `From her study of the records (${period}): ${header.split('\n')[0].slice(0, 160)}`, scope, weight: 5, source: 'system', confidence: 0.8, created_by: 'deep-study', expires_on: until,
          evidence: { from: 'study', subject, unit: key, period, n: b.records, people: b.people || undefined, ids: l.cites.map(c => shown[c - 1]?.id).filter(Boolean).slice(0, 12) },
        }).catch(() => ({ ok: false }))
        if (m?.ok) { kept++; out.learned.insights++ } else out.learned.dropped++
      }
      mark(key, lines.length, kept, shown.length)
    }

    /** What the team tells guests about one subject at one building: a reading, then a separate check of every line against every reply. */
    const guestTopic = async (key: string, building: string, topic: string, cases: PracticeCase[]) => {
      const items: StudyItem[] = spread(cases).map(c => ({ id: c.ref, conv: c.conversationId, by: c.replyBy, at: c.replyAt, text: `GUEST: ${c.guestMsg.slice(0, 240)} || TEAM (${c.replyBy || 'teammate'}): ${c.reply.slice(0, 420)}` }))
      const header = `Building: ${building}. Subject: ${TOPIC_LABEL[topic] || topic}. ${items.length} of ${cases.length} guest messages the team answered, ${period}.`
      const res = await call(studySystem('guest'), studyUser(header, items))
      if (!res) return
      const lines = parseLines(res, items.length)
      if (!lines.length) return mark(key, 0, 0, items.length)
      const chk = await call(CHECK_LINES_SYSTEM, checkLinesUser(lines, items))
      if (!chk) return
      const marks = marksForLines(chk, lines.length, items.length)
      let kept = 0
      const at = now()
      for (let i = 0; i < lines.length; i++) {
        const text = scrubStoredText(lines[i].text)
        if (text !== lines[i].text) { out.learned.dropped++; continue }
        const v = guestVerdict(marks[i], items)
        if (v.verdict === 'drop') { out.learned.dropped++; continue }
        const shown = (v.verdict === 'two_ways' ? marks[i].contradicts : marks[i].supports).map(c => items[c - 1]).filter(Boolean)
        const seen = marks[i].supports.map(c => items[c - 1]).filter(Boolean).slice(0, 12).map(x => ({ conv: str(x.conv), by: x.by, at: x.at }))
        const quote = shown[0] ? scrubStoredText(shown[0].text.split('|| TEAM')[1] || shown[0].text).replace(/^\s*\([^)]*\):\s*/, '').replace(/\d{4,}/g, '••••').slice(0, 300) : null
        const evidence: any = {
          from: 'study', subject: 'guest', unit: key, topic, building, period, seen, speaker: shown[0]?.by || null, said_at: shown[0]?.at || null, quote, permalink: shown[0]?.conv ? '/inbox/' + shown[0].conv : null,
          status: v.verdict === 'confirmed' ? 'confirmed' : 'pending',
        }
        if (v.verdict === 'confirmed') { evidence.verified_by = 'observed'; evidence.verified_at = at; evidence.verified_note = `In the replies she studied, the team did this in ${v.sup.threads} threads by ${v.sup.people} people, and never the opposite.` }
        if (v.verdict === 'two_ways') evidence.records_check = { at, verdict: 'contradicted', supports: v.sup.threads, contradicts: v.con.threads, people: v.sup.people, note: `At ${building} the team answered this both ways: ${v.sup.threads} replies did it, ${v.con.threads} did the opposite.`, examples: shown.slice(0, 3).map(x => ({ by: x.by || null, at: x.at, conv: x.conv, quote: scrubStoredText(x.text).replace(/\d{4,}/g, '••••').slice(0, 240) })) }
        const m: any = await saveMemory({
          kind: 'rule', text, why: `From her study of ${items.length} replies the team sent about ${(TOPIC_LABEL[topic] || topic).toLowerCase()} at ${building} (${period}).`,
          scope: scopeOf(building), weight: v.verdict === 'confirmed' ? 6 : 5, source: 'eve', created_by: 'deep-study', evidence,
        }).catch(() => ({ ok: false }))
        if (!m?.ok) { out.learned.dropped++; continue }
        kept++
        if (v.verdict === 'confirmed') out.learned.rules++; else if (v.verdict === 'two_ways') out.learned.twoWays++; else out.learned.waiting++
      }
      mark(key, lines.length, kept, items.length)
    }

    const todo = wl.units.filter(u => (!opts.only || u.key.startsWith(opts.only)))
    for (const u of todo) {
      if (Date.now() > deadline) break
      if (callsLeft < 2 && u.subject !== 'bookings') continue
      if (u.subject === 'claims') {
        if (fresh(u.key)) continue
        const items: StudyItem[] = wl.claims.map(c => ({ id: str(c.id), by: '', at: str(c.submitted_on || c.discovered_on), text: `${str(c.property)} ${str(c.unit_no)} · ${str(c.channel)} · stage ${str(c.stage)}${c.outcome ? ', outcome ' + str(c.outcome) : ''} · filed ${c.submitted_on && c.check_out ? daysBetween(c.check_out, c.submitted_on) + ' days after checkout' : 'not yet'} · sought ${c.amount_sought != null ? '$' + c.amount_sought : 'n/a'}, paid ${c.amount_paid != null ? '$' + c.amount_paid : 'nothing yet'} · guest called first: ${c.guest_called ? 'yes' : 'no'} · ${str(c.summary).slice(0, 260)}` }))
        await insightUnit(u.key, 'claims', `Every damage claim on file, ${items.length} of them, ${period}.`, items, 'portfolio', 'insight', false)
      } else if (u.subject === 'glitch') {
        if (fresh(u.key)) continue
        const rows = wl.glitches.filter(g => str(g.category) !== 'Duplicate' && ls[str(g.listing_id)]?.building === u.building)
        const items: StudyItem[] = rows.map(g => { const h = hours(g.created_at, g.closed_at); return { id: str(g.id), by: str(g.created_by), at: str(g.created_at), text: `${day(g.created_at)} · ${str(g.unit)} · ${str(g.category) || 'no category'} · ${str(g.priority) || 'normal'} · ${h != null ? 'closed in ' + h + 'h' : 'still open'} · ${str(g.overview).slice(0, 320)}${g.resolution ? ' · FIX: ' + str(g.resolution).slice(0, 160) : ''}` } })
        await insightUnit(u.key, 'glitch', `Building: ${u.building}. ${rows.length} guest issues logged, ${period}.`, items, scopeOf(u.building), 'issue', false)
      } else if (u.subject === 'slack') {
        if (fresh(u.key)) continue
        const rows = wl.slack.filter(s => str(s.channel_name) === u.room)
        const items: StudyItem[] = rows.map(s => ({ id: str(s.id), by: str(s.owner_name), at: str(s.first_seen), text: `${day(s.first_seen)} · ${str(s.kind)} · ${str(s.status)}${s.closed_reason ? ' (' + str(s.closed_reason) + ')' : ''} · ${str(s.summary).slice(0, 360)}` }))
        await insightUnit(u.key, 'slack', `Slack room: ${u.room}. ${rows.length} notes from her hourly reading, ${period}.`, items, 'portfolio', 'insight', false)
      } else if (u.subject === 'reviews') {
        if (fresh(u.key)) continue
        const rows = wl.reviews.filter(r => str(r.content).trim().length > 30 && ls[str(r.listing_id)]?.building === u.building)
        const items: StudyItem[] = rows.map(r => ({ id: str(r.id), by: '', at: str(r.created_at), text: `${day(r.created_at)} · ${ls[str(r.listing_id)]?.name || ''} · ${str(r.channel)} · rated ${r.rating ?? '?'} · ${str(r.content).replace(/\s+/g, ' ').slice(0, 420)}` }))
        await insightUnit(u.key, 'reviews', `Building: ${u.building}. ${rows.length} guest reviews, ${period}.`, items, scopeOf(u.building), 'insight', false)
      } else if (u.subject === 'tasks') {
        if (fresh(u.key)) continue
        const rows = wl.tasks.filter(t => ls[str(t.reference_property_id)]?.building === u.building)
        const items: StudyItem[] = rows.map(t => ({ id: str(t.id), by: str(t.finished_by_name || t.assignee_name), at: str(t.finished_at), text: `${day(t.finished_at)} · ${ls[str(t.reference_property_id)]?.name || ''} · ${str(t.name).slice(0, 140)} · done by ${str(t.finished_by_name || t.assignee_name) || 'unknown'}${Number(t.total_minutes) > 0 ? ' · ' + Math.round(Number(t.total_minutes)) + ' min' : ''}` }))
        await insightUnit(u.key, 'tasks', `Building: ${u.building}. ${rows.length} maintenance tasks finished, ${period}.`, items, scopeOf(u.building), 'insight', false)
      } else if (u.subject === 'calls') {
        if (fresh(u.key)) continue
        const rows = wl.calls.filter(c => c.building === u.building)
        const items: StudyItem[] = rows.map(c => ({ id: str(c.id), by: '', at: str(c.call_at), text: `${day(c.call_at)} · ${str(c.direction) === 'inbound' ? 'the guest called' : 'we called'} · ${Math.round((Number(c.duration) || 0) / 60)} min · ${str(c.summary).replace(/\s+/g, ' ').slice(0, 420)}` }))
        await insightUnit(u.key, 'calls', `Building: ${u.building}. ${rows.length} phone calls with guests, ${period}.`, items, scopeOf(u.building), 'insight', false)
      } else if (u.subject === 'inspections') {
        if (fresh(u.key)) continue
        const rows = wl.insp.filter(r => ls[str(r.listing_id)]?.building === u.building)
        const items: StudyItem[] = rows.map(r => ({ id: str(r.task_id), by: str(r.inspector), at: str(r.finished_at), text: `${day(r.finished_at)} · ${str(r.unit)} · ${str(r.kind)} · ${r.pass_rate != null ? Math.round(Number(r.pass_rate) * 100) + '% passed' : 'no checks answered'}${r.score ? ' · score ' + r.score : ''}${r.subject_name ? ' · about ' + str(r.subject_name) + "'s work" : ''} · missed: ${(Array.isArray(r.misses) ? r.misses : []).map((m: any) => str(m?.item_en)).filter(Boolean).slice(0, 8).join('; ') || 'nothing'}` }))
        await insightUnit(u.key, 'inspections', `Building: ${u.building}. ${rows.length} inspections finished, ${period}.`, items, scopeOf(u.building), 'insight', false)
      } else if (u.subject === 'bookings' && u.building) {
        // Counted, not read: no model call (deep-study-rules bookingLines).
        if (fresh(u.key)) continue
        const rows: Booking[] = wl.resv.filter(r => ls[str(r.listing_id)]?.building === u.building).map(r => ({ status: str(r.status), source: str(r.source), nights: Number(r.nights) || 0, createdAt: str(r.created_at), checkIn: str(r.check_in) }))
        const lines = bookingLines(canonBuilding(u.building) || u.building, rows, period)
        let kept = 0
        for (const text of lines) {
          const m: any = await saveMemory({ kind: 'insight', text, why: `Counted from every booking made at ${u.building}, ${period}.`, scope: scopeOf(u.building), weight: 5, source: 'system', confidence: 0.9, created_by: 'deep-study', expires_on: new Date(Date.now() + 45 * 86400_000).toISOString().slice(0, 10), evidence: { from: 'study', subject: 'bookings', unit: u.key, period, n: rows.length } }).catch(() => ({ ok: false }))
          if (m?.ok) { kept++; out.learned.insights++ }
        }
        mark(u.key, lines.length, kept, rows.length)
      } else if (u.subject === 'guest' && u.building) {
        // The building is "studied" when every topic with enough cases has been.
        if (fresh(u.key)) continue
        const cases = await buildingCases(wl.convsByBuilding[u.building] || [], since)
        const byTopic = new Map<string, PracticeCase[]>()
        for (const c of cases) { if (c.topic === 'other') continue; const a = byTopic.get(c.topic) || []; a.push(c); byTopic.set(c.topic, a) }
        const topics = Array.from(byTopic.entries()).filter(([, cs]) => new Set(cs.map(c => c.conversationId)).size >= 5).sort((a, b) => b[1].length - a[1].length)
        let allDone = true
        for (const [topic, cs] of topics) {
          const key = `${u.key}:${topic}`
          if (fresh(key)) continue
          if (callsLeft < 2 || Date.now() > deadline) { allDone = false; break }
          // One case per thread, so eight replies are eight looks at the habit.
          const seenConv = new Set<string>()
          const one = cs.filter(c => { if (seenConv.has(c.conversationId)) return false; seenConv.add(c.conversationId); return true })
          await guestTopic(key, u.building, topic, one)
          if (!state.done[key]) allDone = false
        }
        if (allDone) state.done[u.key] = { at: now(), lines: 0, kept: 0 }
      }
      // Kept as it goes: a run cut short by the clock loses nothing it finished.
      await setSetting(DEEP_STUDY_KEY, state, 'deep-study')
    }
    out.unitsLeft = wl.units.filter(u => !fresh(u.key)).length
    out.spentToday = await spentToday()
    return done()
  } catch (e: any) {
    out.ok = false; out.error = str(e?.message || e).slice(0, 240)
    return done()
  }
}

export type StudyReport = { on: boolean; dayUsd: number; unitsDone: number; lastAt: string | null; lines: { rules: number; waiting: number; twoWays: number; insights: number }; bySubject: Record<string, number>; recent: { text: string; subject: string; unit: string; n: number | null; status: string }[]; spentToday: number | null }

/** What the study has taught her so far, read back from her memory. */
export async function deepStudyReport(): Promise<StudyReport> {
  const state = normDeepStudy(await getSettingFresh<any>(DEEP_STUDY_KEY, null))
  const keys = Object.keys(state.done)
  const base: StudyReport = { on: state.on, dayUsd: state.dayUsd, unitsDone: keys.length, lastAt: keys.map(k => state.done[k].at).sort().pop() || null, lines: { rules: 0, waiting: 0, twoWays: 0, insights: 0 }, bySubject: {}, recent: [], spentToday: await spentToday() }
  try {
    const { data } = await supabaseAdmin().from('eve_memory').select('text,kind,evidence,created_at').is('superseded_by', null).eq('created_by', 'deep-study').order('created_at', { ascending: false }).limit(3000)
    for (const r of ((data as any[]) || [])) {
      const ev = r.evidence || {}
      const subject = str(ev.subject) || 'other'
      base.bySubject[subject] = (base.bySubject[subject] || 0) + 1
      const status = subject !== 'guest' ? 'insight' : ev.records_check?.verdict === 'contradicted' ? 'two ways' : str(ev.status) === 'confirmed' ? 'rule' : 'waiting'
      if (status === 'insight') base.lines.insights++; else if (status === 'rule') base.lines.rules++; else if (status === 'two ways') base.lines.twoWays++; else base.lines.waiting++
      if (base.recent.length < 16) base.recent.push({ text: str(r.text), subject, unit: str(ev.unit), n: Number(ev.n) || (Array.isArray(ev.seen) ? ev.seen.length : null), status })
    }
  } catch { /* the counts stay at zero */ }
  return base
}
