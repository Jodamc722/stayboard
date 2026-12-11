// PROPERTY FAQ — MISSING-FACT FLOW v2 (Jon, 2026-12-09; spec sections 8 and 9 by Paige, Properties).
//
//   "It should first ask CCS or Bernadette or supervisor etc, if they do not know it should send a Breezeway
//    task with a link to fill out." · "Should not ask 100s of questions, should be manageable."
//
//   1. ASK PEOPLE FIRST. Ten core questions (lib/unit-facts-rules CORE): four per building, asked once, and six
//      per unit. Responders are the building supervisor (Slack routing groups), CCS (as one pool, in their
//      room), Bernadette and Karla. At most 5 questions per responder per day, one batch at 10 AM ET, rotated,
//      never the same question to two people. Priority: a recent guest issue the fact would have helped, an
//      arrival within 7 days, then building revenue. Answers come back by Slack thread reply or in Lighthouse
//      ("Questions for you" on /faq) and land straight in the FAQ with the person and date as the source.
//   2. THEN BREEZEWAY. A "don't know", or two batches with no answer, moves the unit's open questions to one
//      Breezeway "Unit facts check" (one per unit at a time, at most 10 new a week). The task links to
//      /facts/<code>, a short form with just that unit's questions and photo upload; submitting it fills the
//      FAQ and completes the task.
//   3. JON'S SWITCH. Asking and task creation are both OFF until Jon turns them on (app_settings faq_ask), and
//      both have a dry-run preview. Codes and Wi-Fi passwords only ever go to unit_secrets.
import 'server-only'
import { createHash, randomBytes } from 'crypto'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { getSetting, setSetting } from './app-settings'
import { postToChannel, dmUser, slackGet, emailForSlackUser } from './slack'
import { getSlackRules, BERNADETTE_SLACK_ID, KARLA_SLACK_ID, CCS_SLACK_GROUP_ID, EVE_CHANNELS } from './slack-rules'
import { notify } from './notify'
import { createBreezewayTask, completeBreezewayTask } from './breezeway'
import { scrubStoredText } from './eve/redact'
import { faqShape, shapeAnswered, shapeQuestions } from './faq-shape'
import {
  CORE, QUESTION, CHECK_NAME, openCore, buildingTarget, sameAs, isDontKnow, isNone, splitWifi, issueTopics,
  scoreItem, planBatch, askText, shouldEscalate, pickEscalations, checkDescription, parseAnswers,
  type OpenItem, type Responder, type Signals, type Question,
} from './unit-facts-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()
const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
export const PHOTO_BUCKET = 'property-faq'
const notReady = (e: any) => /facts_answers|facts_asks|unit_faq|unit_facts_checks|form_code_hash|does not exist|schema cache/i.test(String(e?.message || e || ''))
export const ASK_MIGRATION = 'Run migration 192_property_faq.sql'
const hash = (code: string) => createHash('sha256').update(str(code)).digest('hex')
const etDay = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const etHour = (d = new Date()) => Number(d.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false })) % 24

// ── Jon's switch ─────────────────────────────────────────────────────────────────────────────────
export const ASK_KEY = 'faq_ask'
export type AskSettings = { asking: boolean; tasks: boolean; sendHour: number; perDay: number; weeklyTasks: number; lastBatchDay: string | null }
const DEFAULTS: AskSettings = { asking: false, tasks: false, sendHour: 10, perDay: 5, weeklyTasks: 10, lastBatchDay: null }
const clamp = (n: any, lo: number, hi: number, d: number) => { const x = Number(n); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : d }
export async function askSettings(): Promise<AskSettings> {
  const v = await getSetting<any>(ASK_KEY, null)
  const o = v && typeof v === 'object' ? v : {}
  return {
    asking: o.asking === true, tasks: o.tasks === true, sendHour: clamp(o.sendHour, 6, 20, 10), perDay: clamp(o.perDay, 1, 10, 5),
    weeklyTasks: clamp(o.weeklyTasks, 0, 50, 10), lastBatchDay: o.lastBatchDay ? str(o.lastBatchDay) : null,
  }
}
export async function saveAskSettings(patch: Partial<AskSettings>, by: string): Promise<{ ok: boolean; settings: AskSettings; error?: string }> {
  const cur = await askSettings()
  const next: AskSettings = {
    ...cur,
    ...(patch.asking !== undefined ? { asking: patch.asking === true } : {}),
    ...(patch.tasks !== undefined ? { tasks: patch.tasks === true } : {}),
    ...(patch.sendHour !== undefined ? { sendHour: clamp(patch.sendHour, 6, 20, cur.sendHour) } : {}),
    ...(patch.perDay !== undefined ? { perDay: clamp(patch.perDay, 1, 10, cur.perDay) } : {}),
    ...(patch.weeklyTasks !== undefined ? { weeklyTasks: clamp(patch.weeklyTasks, 0, 50, cur.weeklyTasks) } : {}),
    ...(patch.lastBatchDay !== undefined ? { lastBatchDay: patch.lastBatchDay } : {}),
  }
  const r = await setSetting(ASK_KEY, next, by)
  return { ok: r.ok, settings: next, error: r.error }
}

// ── who answers ──────────────────────────────────────────────────────────────────────────────────
export async function responders(): Promise<Responder[]> {
  const out: Responder[] = []
  try {
    const rules = await getSlackRules()
    const seen = new Set<string>()
    for (const g of rules.groups || []) {
      if (g.vendor) continue                                   // a vendor building's people are not ours to ask
      for (const sid of g.supervisors || []) {
        if (!sid || sid === BERNADETTE_SLACK_ID || sid === KARLA_SLACK_ID) continue
        const prev = out.find(r => r.id === sid)
        if (prev) { if (prev.buildings !== 'all') prev.buildings.push(...g.buildings); continue }
        if (seen.has(sid)) continue
        seen.add(sid)
        const email = await emailForSlackUser(sid).catch(() => null)
        out.push({ id: sid, name: 'Supervisor (' + g.label + ')', slackId: sid, emails: email ? [email] : [], buildings: g.buildings.slice() })
      }
    }
  } catch { /* no rules: the three below still answer */ }
  let ccsEmails: string[] = []
  try {
    const { data } = await supabaseAdmin().from('app_users').select('email,access_role,active').eq('access_role', 'cs')
    ccsEmails = ((data || []) as any[]).filter(u => u.active !== false).map(u => str(u.email).toLowerCase()).filter(Boolean)
  } catch { /* none */ }
  out.push({ id: BERNADETTE_SLACK_ID, name: 'Bernadette', slackId: BERNADETTE_SLACK_ID, emails: ['bernadette@stay-hospitality.com'], buildings: 'all' })
  out.push({ id: KARLA_SLACK_ID, name: 'Karla', slackId: KARLA_SLACK_ID, emails: ['karla@stay-hospitality.com'], buildings: 'all' })
  out.push({ id: 'ccs', name: 'CCS', slackId: null, emails: ccsEmails, buildings: 'all', pool: true })
  return out
}

// ── what is known ────────────────────────────────────────────────────────────────────────────────
type AnswerRow = { target: string; key: string; building: string | null; listing_id: string | null; answer: string | null; same_as: string | null; photos: string[]; source: string | null; source_name: string | null; answered_at: string }
async function answers(): Promise<{ ready: boolean; rows: AnswerRow[] }> {
  const db = supabaseAdmin()
  const probe = await db.from('facts_answers').select('target', { head: true, count: 'exact' })
  if (probe.error) return { ready: !notReady(probe.error), rows: [] }
  try {
    const r = await pageRows((a, b) => db.from('facts_answers').select('*').order('target').order('key').range(a, b), 20)
    return { ready: true, rows: r.rows as AnswerRow[] }
  } catch (e) { return { ready: !notReady(e), rows: [] } }
}
/** The answer for a target, following "same as unit X" inside the building (one hop). */
export function resolveAnswer(rows: AnswerRow[], unitsByBuilding: Record<string, { listing_id: string; unit: string }[]>, target: string, key: string): AnswerRow | null {
  const r = rows.find(a => a.target === target && a.key === key) || null
  if (!r || !r.same_as) return r
  const mate = (unitsByBuilding[str(r.building)] || []).find(u => str(u.unit).toLowerCase() === str(r.same_as).toLowerCase())
  const other = mate ? rows.find(a => a.target === mate.listing_id && a.key === key && !a.same_as) : null
  return other ? { ...other, same_as: r.same_as, source: r.source, source_name: r.source_name } : r
}

async function units(): Promise<any[]> {
  const db = supabaseAdmin()
  const out: any[] = []
  for (let from = 0; from < 6000; from += 1000) {
    const { data, error } = await db.from('unit_faq').select('listing_id,building,unit,nickname,wifi_name,has_wifi_password,quirks').order('listing_id').range(from, from + 999)
    if (error) throw error
    out.push(...((data || []) as any[]))
    if (!data || data.length < 1000) break
  }
  return out
}

async function signals(listingBuilding: Record<string, string>): Promise<Signals> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 30 * 86400000).toISOString()
  const today = etDay(), week = etDay(new Date(Date.now() + 7 * 86400000))
  const back90 = etDay(new Date(Date.now() - 90 * 86400000))
  const [iss, arr, rev] = await Promise.all([
    pageRows((a, b) => db.from('guest_issue_detections').select('listing_id,category,headline').gte('detected_at', since).not('listing_id', 'is', null).order('detected_at').range(a, b), 10).then(r => r.rows as any[], () => []),
    pageRows((a, b) => db.from('guesty_reservations').select('listing_id,status').gte('check_in', today).lte('check_in', week).order('id').range(a, b), 5).then(r => r.rows as any[], () => []),
    pageRows((a, b) => db.from('guesty_reservations').select('listing_id,money_total,status').gte('check_in', back90).lte('check_in', today).order('id').range(a, b), 20).then(r => r.rows as any[], () => []),
  ])
  const issues: Record<string, string[]> = {}
  for (const i of iss) { const id = str(i.listing_id); const t = issueTopics(i.category, i.headline); if (t.length) issues[id] = Array.from(new Set((issues[id] || []).concat(t))) }
  const arrivals = new Set(arr.filter(r => !/cancel|declin|inquiry/i.test(str(r.status))).map(r => str(r.listing_id)))
  const revenue: Record<string, number> = {}
  for (const r of rev) { if (/cancel|declin|inquiry/i.test(str(r.status))) continue; const b = listingBuilding[str(r.listing_id)]; if (b) revenue[b] = (revenue[b] || 0) + (Number(r.money_total) || 0) }
  return { issues, arrivals, revenue }
}

/** Every open core question, scored. Building questions once per building. */
export async function openItems(): Promise<{ ready: boolean; items: OpenItem[]; error?: string }> {
  let us: any[]
  try { us = await units() } catch (e) { return { ready: false, items: [], error: notReady(e) ? ASK_MIGRATION : String((e as any)?.message || e) } }
  const a = await answers()
  if (!a.ready) return { ready: false, items: [], error: ASK_MIGRATION }
  const shape = await faqShape()
  const answered = shapeAnswered(new Set(a.rows.filter(r => str(r.answer) || r.same_as || (r.photos || []).length).map(r => r.target + '|' + r.key)), shape)
  const { data: props } = await supabaseAdmin().from('property_faq').select('building,parking')
  const parkingOf: Record<string, string> = {}
  for (const p of (props || []) as any[]) parkingOf[str(p.building)] = str(p.parking)
  const lb: Record<string, string> = {}
  const byB: Record<string, string[]> = {}
  for (const u of us) { const b = str(u.building); if (!b) continue; lb[str(u.listing_id)] = b; (byB[b] = byB[b] || []).push(str(u.listing_id)) }
  const sig = await signals(lb)
  const maxRev = Math.max(0, ...Object.values(sig.revenue))
  const items: OpenItem[] = []
  const doneB = new Set<string>()
  for (const u of us) {
    const b = str(u.building)
    const qs = shapeQuestions(str(u.listing_id), b, openCore({ listingId: str(u.listing_id), building: b, wifiName: str(u.wifi_name), hasWifiPassword: !!u.has_wifi_password }, answered, parkingOf[b] || ''), shape)
    for (const q of qs) {
      if (q.level === 'building') {
        if (doneB.has(b + '|' + q.key)) continue
        doneB.add(b + '|' + q.key)
        const s = scoreItem(q, byB[b] || [], b, sig, maxRev)
        items.push({ target: buildingTarget(b), key: q.key, building: b, listingId: null, unit: null, ...s })
      } else {
        if (q.key === 'u_trips' && Array.isArray(u.quirks) && u.quirks.length) continue
        const s = scoreItem(q, [str(u.listing_id)], b, sig, maxRev)
        items.push({ target: str(u.listing_id), key: q.key, building: b || '(no building)', listingId: str(u.listing_id), unit: str(u.unit) || str(u.nickname), ...s })
      }
    }
  }
  return { ready: true, items }
}

// ── the daily batch ──────────────────────────────────────────────────────────────────────────────
export type BatchPreview = { responder: string; name: string; channel: string; count: number; text: string; items: { building: string; unit: string | null; key: string; question: string; why: string }[] }
export async function planToday(): Promise<{ ready: boolean; open: number; busy: number; batches: BatchPreview[]; error?: string; plan?: { responder: Responder; items: OpenItem[] }[] }> {
  const [o, rs, st] = await Promise.all([openItems(), responders(), askSettings()])
  if (!o.ready) return { ready: false, open: 0, busy: 0, batches: [], error: o.error }
  const db = supabaseAdmin()
  const { data: live } = await db.from('facts_asks').select('target,key').in('status', ['asked', 'escalated'])
  const busy = new Set(((live || []) as any[]).map(r => str(r.target) + '|' + str(r.key)))
  const { data: openChecks } = await db.from('unit_facts_checks').select('listing_id').eq('status', 'open')
  for (const c of (openChecks || []) as any[]) for (const q of CORE) if (q.level === 'unit') busy.add(str(c.listing_id) + '|' + q.key)
  const busyCount = busy.size
  const dayNo = Math.floor(Date.parse(etDay() + 'T12:00:00Z') / 86400000)
  const plan = planBatch(o.items, rs, busy, { perDay: st.perDay, day: dayNo })
  const link = APP_URL + '/faq?view=questions'
  const batches = plan.map(p => ({
    responder: p.responder.id, name: p.responder.name, channel: p.responder.pool ? '#vr-customercareteam (@ccs)' : 'Slack DM' + (p.responder.emails.length ? ' + Lighthouse inbox' : ''),
    count: p.items.length, text: askText(p.responder.pool ? 'CCS team' : p.responder.name.replace(/^Supervisor.*$/, 'there'), p.items, link),
    items: p.items.map(i => ({ building: i.building, unit: i.unit, key: i.key, question: QUESTION[i.key]?.question || i.key, why: i.why })),
  }))
  return { ready: true, open: o.items.length, busy: busyCount, batches, plan }
}

/** Yesterday's unanswered asks become 'expired' (one unanswered batch each). */
async function expireStale(): Promise<number> {
  const cutoff = new Date(Date.now() - 20 * 3600000).toISOString()
  const { data } = await supabaseAdmin().from('facts_asks').update({ status: 'expired' }).eq('status', 'asked').lt('asked_at', cutoff).select('id')
  return (data || []).length
}

/** Sends today's batch. Refuses unless Jon's switch is on (or `force` from the owner's own button). */
export async function sendBatch(by: string, opts: { force?: boolean } = {}): Promise<{ ok: boolean; sent: number; questions: number; expired: number; errors: string[]; skipped?: string }> {
  const st = await askSettings()
  if (!st.asking && !opts.force) return { ok: false, sent: 0, questions: 0, expired: 0, errors: [], skipped: 'Asking is off. Jon turns it on in /faq → Asking.' }
  const expired = await expireStale()
  const p = await planToday()
  if (!p.ready) return { ok: false, sent: 0, questions: 0, expired, errors: [p.error || ASK_MIGRATION] }
  const db = supabaseAdmin()
  const link = APP_URL + '/faq?view=questions'
  const errors: string[] = []
  let sent = 0, questions = 0
  for (const a of p.plan || []) {
    const r = a.responder
    const batchId = randomBytes(16).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
    const text = askText(r.pool ? 'CCS team' : r.name.replace(/^Supervisor.*$/, 'there'), a.items, link)
    const post = r.pool ? await postToChannel(EVE_CHANNELS.ccsJon, `<!subteam^${CCS_SLACK_GROUP_ID}> ` + text) : r.slackId ? await dmUser(r.slackId, text) : { ok: false, error: 'no Slack id' }
    if (!post.ok) errors.push(`${r.name}: Slack ${post.error || 'failed'}`)
    const rows = a.items.map((it, i) => ({
      batch_id: batchId, num: i + 1, target: it.target, key: it.key, building: it.building, listing_id: it.listingId,
      responder: r.id, responder_name: r.name, emails: r.emails, slack_channel: post.ok ? post.channel || null : null, slack_ts: post.ok ? post.ts || null : null, why: it.why,
    }))
    const ins = await db.from('facts_asks').insert(rows)
    if (ins.error) { errors.push(`${r.name}: ${ins.error.message}`); continue }
    if (r.emails.length) await notify(r.emails, { kind: 'faq_question', title: `${a.items.length} Property FAQ question${a.items.length === 1 ? '' : 's'} for you`, body: a.items.slice(0, 3).map(i => `${i.building}${i.unit ? ' ' + i.unit : ''}: ${QUESTION[i.key]?.question || i.key}`).join(' · '), link: '/faq?view=questions', actor: by }).catch(() => null)
    sent++; questions += a.items.length
  }
  await saveAskSettings({ lastBatchDay: etDay() }, by)
  return { ok: !errors.length, sent, questions, expired, errors }
}

// ── answers in ───────────────────────────────────────────────────────────────────────────────────
/** Puts one answer into the FAQ. Wi-Fi passwords go to unit_secrets; "same as" follows that unit. */
export async function applyFact(f: { target: string; key: string; answer: string; photos?: string[]; source: string; sourceName?: string | null }): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const q = QUESTION[f.key]
  if (!q) return { ok: false, error: 'Unknown question.' }
  const isB = f.target.startsWith('b:')
  const building = isB ? f.target.slice(2) : null
  const listingId = isB ? null : f.target
  const now = new Date().toISOString()
  let answer = str(f.answer).slice(0, 2000)
  const same = !isB ? sameAs(answer) : null
  let b = building
  if (listingId) {
    const { data: u } = await db.from('unit_faq').select('building,quirks,sources,open_questions').eq('listing_id', listingId).maybeSingle()
    b = str((u as any)?.building) || null
    const patch: any = { updated_at: now, sources: { ...(((u as any)?.sources) || {}) } }
    if (f.key === 'u_wifi' && !same && answer) {
      const w = splitWifi(answer)
      if (w.name) { patch.wifi_name = w.name; patch.sources.wifi_name = f.source }
      if (w.password) {
        await db.from('unit_secrets').upsert({ listing_id: listingId, kind: 'wifi_password', value: w.password, source: f.source, updated_at: now })
        patch.has_wifi_password = true
        answer = answer.split(w.password).join('[saved to secrets]')
      }
    }
    if (f.key === 'u_trips' && answer && !same && !isNone(answer)) {
      const quirks = Array.isArray((u as any)?.quirks) ? (u as any).quirks.slice() : []
      quirks.push({ text: scrubStoredText(answer), source: f.source, at: now })
      patch.quirks = quirks
    }
    const oq = Array.isArray((u as any)?.open_questions) ? (u as any).open_questions : []
    patch.open_questions = oq.filter((x: any) => x?.key !== f.key)
    if (u) await db.from('unit_faq').update(patch).eq('listing_id', listingId)
  }
  const row = {
    target: f.target, key: f.key, building: b, listing_id: listingId, answer: same ? null : scrubStoredText(answer) || null, same_as: same,
    photos: (f.photos || []).slice(0, 8), source: f.source, source_name: f.sourceName || null, answered_at: now,
  }
  const up = await db.from('facts_answers').upsert(row)
  if (up.error) return { ok: false, error: notReady(up.error) ? ASK_MIGRATION : up.error.message }
  await db.from('facts_asks').update({ status: 'answered', answered_at: now, answered_by: f.sourceName || f.source }).eq('target', f.target).eq('key', f.key).in('status', ['asked', 'expired'])
  return { ok: true }
}

/** One ask answered in Lighthouse, or "don't know". */
export async function answerAsk(o: { askId: string; answer: string; dontKnow?: boolean; photos?: string[]; email: string; name?: string | null; owner: boolean; isCs: boolean }): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data: a } = await db.from('facts_asks').select('*').eq('id', o.askId).maybeSingle()
  if (!a) return { ok: false, error: 'That question is gone.' }
  const me = str(o.email).toLowerCase()
  const mine = o.owner || ((a as any).emails || []).map((e: string) => e.toLowerCase()).includes(me) || ((a as any).responder === 'ccs' && o.isCs)
  if (!mine) return { ok: false, error: 'This question was sent to someone else.' }
  if (o.dontKnow || isDontKnow(o.answer)) {
    await db.from('facts_asks').update({ status: 'dont_know', answered_at: new Date().toISOString(), answered_by: me }).eq('id', o.askId)
    return { ok: true }
  }
  if (!str(o.answer) && !(o.photos || []).length) return { ok: false, error: 'Type an answer, add a photo, or press Don’t know.' }
  return applyFact({ target: (a as any).target, key: (a as any).key, answer: o.answer, photos: o.photos, source: 'person:' + me, sourceName: o.name || me })
}

/** Reads thread replies on today's and yesterday's batches ("2: under the sink", "3: don't know"). */
export async function readSlackReplies(): Promise<{ read: number; answered: number; dontKnow: number }> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 3 * 86400000).toISOString()
  const { data } = await db.from('facts_asks').select('*').in('status', ['asked', 'expired']).gte('asked_at', since).not('slack_ts', 'is', null).limit(500)
  const threads: Record<string, any[]> = {}
  for (const a of (data || []) as any[]) (threads[a.slack_channel + '|' + a.slack_ts] = threads[a.slack_channel + '|' + a.slack_ts] || []).push(a)
  let read = 0, answered = 0, dontKnow = 0
  for (const [k, asks] of Object.entries(threads)) {
    const [channel, ts] = k.split('|')
    const r = await slackGet('conversations.replies', { channel, ts, limit: '100' })
    if (!r?.ok || !Array.isArray(r.messages)) continue
    read++
    const qs: Question[] = asks.slice().sort((x, y) => x.num - y.num).map(a => ({ key: a.id, question: '' }))
    const byNum: Question[] = []
    for (const a of asks) byNum[a.num - 1] = { key: a.id, question: '' }
    for (const m of r.messages.slice(1)) {
      if (m.bot_id || !m.user) continue
      const parsed = parseAnswers(str(m.text), byNum.length ? byNum : qs)
      const who = str(m.user)
      const email = await emailForSlackUser(who).catch(() => null)
      for (const [askId, text] of Object.entries(parsed)) {
        const a = asks.find(x => x.id === askId)
        if (!a || a.status === 'answered' || a.status === 'dont_know') continue
        if (isDontKnow(text)) { await db.from('facts_asks').update({ status: 'dont_know', answered_at: new Date().toISOString(), answered_by: 'slack:' + who }).eq('id', a.id); a.status = 'dont_know'; dontKnow++; continue }
        const ok = await applyFact({ target: a.target, key: a.key, answer: text, source: 'slack:' + who, sourceName: email || who })
        if (ok.ok) { a.status = 'answered'; answered++ }
      }
    }
  }
  return { read, answered, dontKnow }
}

/** What a person has been asked and not answered yet (the owner sees everyone's). */
export async function myQuestions(o: { email: string; owner: boolean; isCs: boolean }): Promise<{ ready: boolean; rows: any[] }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('facts_asks').select('id,num,target,key,building,listing_id,responder,responder_name,emails,status,why,asked_at').in('status', ['asked', 'expired']).order('asked_at', { ascending: false }).limit(300)
  if (error) return { ready: !notReady(error), rows: [] }
  const me = str(o.email).toLowerCase()
  const rows = ((data || []) as any[]).filter(a => o.owner || (a.emails || []).map((e: string) => e.toLowerCase()).includes(me) || (a.responder === 'ccs' && o.isCs))
  const ids = Array.from(new Set(rows.map(r => r.listing_id).filter(Boolean)))
  const unitOf: Record<string, string> = {}
  if (ids.length) { const { data: us } = await db.from('unit_faq').select('listing_id,unit,nickname').in('listing_id', ids); for (const u of (us || []) as any[]) unitOf[u.listing_id] = str(u.unit) || str(u.nickname) }
  return { ready: true, rows: rows.map(r => ({ ...r, emails: undefined, unit: r.listing_id ? unitOf[r.listing_id] || null : null, question: QUESTION[r.key]?.question || r.key, photo: !!QUESTION[r.key]?.photo, level: QUESTION[r.key]?.level })) }
}

// ── Breezeway fallback ───────────────────────────────────────────────────────────────────────────
/** One "Unit facts check" for a unit, with a /facts/<code> form link. The code is returned once and stored hashed. */
export async function createCheckFor(listingId: string, questions: Question[], by: string): Promise<{ ok: boolean; taskId?: string; error?: string }> {
  const db = supabaseAdmin()
  const code = randomBytes(12).toString('hex')
  const link = APP_URL + '/facts/' + code
  const today = etDay()
  const r = await createBreezewayTask({
    name: CHECK_NAME, type_department: 'inspection', type_priority: 'normal', scheduled_date: today,
    description: checkDescription(questions, link), reference_property_id: listingId, source: 'unit-facts-check', by,
  })
  if (!r.ok || !r.data?.id) return { ok: false, error: `Breezeway ${r.status}` }
  const ins = await db.from('unit_facts_checks').insert({
    listing_id: listingId, task_id: str(r.data.id), questions: questions.map(q => ({ key: q.key, question: q.question })), created_by: by,
    form_code_hash: hash(code), form_expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
  })
  if (ins.error) return { ok: false, taskId: str(r.data.id), error: ins.error.message }
  return { ok: true, taskId: str(r.data.id) }
}

/** Units whose questions got "don't know" or two unanswered batches. dryRun lists them; otherwise needs Jon's switch. */
export async function escalate(by: string, opts: { dryRun?: boolean } = {}): Promise<{ ok: boolean; ready: boolean; candidates: { listingId: string; building: string; unit: string; questions: string[]; score: number }[]; created: number; cap: number; thisWeek: number; errors: string[]; skipped?: string }> {
  const st = await askSettings()
  const db = supabaseAdmin()
  let asks: any[] = [], error: any = null
  const probe = await db.from('facts_asks').select('id', { head: true, count: 'exact' })
  if (probe.error) error = probe.error
  else try { asks = (await pageRows((a, b) => db.from('facts_asks').select('target,key,status,listing_id,building').not('listing_id', 'is', null).in('status', ['dont_know', 'expired', 'asked']).order('asked_at').range(a, b), 10)).rows as any[] } catch (e) { error = e }
  if (error) return { ok: false, ready: !notReady(error), candidates: [], created: 0, cap: st.weeklyTasks, thisWeek: 0, errors: [notReady(error) ? ASK_MIGRATION : error.message] }
  const a = await answers()
  const shape = await faqShape()
  const answered = shapeAnswered(new Set(a.rows.map(r => r.target + '|' + r.key)), shape)
  const byItem: Record<string, any[]> = {}
  for (const x of (asks || []) as any[]) (byItem[x.target + '|' + x.key] = byItem[x.target + '|' + x.key] || []).push(x)
  const perUnit: Record<string, Set<string>> = {}
  for (const [k, xs] of Object.entries(byItem)) {
    if (answered.has(k) || !shouldEscalate(xs)) continue
    const [target, key] = k.split('|')
    ;(perUnit[target] = perUnit[target] || new Set()).add(key)
  }
  const ids = Object.keys(perUnit)
  const { data: us } = ids.length ? await db.from('unit_faq').select('listing_id,building,unit,nickname,wifi_name,has_wifi_password').in('listing_id', ids) : { data: [] as any[] }
  // A Breezeway task carries ALL of the unit's open unit questions, not just the escalated one.
  const cands = ((us || []) as any[]).map(u => {
    const qs = shapeQuestions(str(u.listing_id), str(u.building), openCore({ listingId: str(u.listing_id), building: str(u.building), wifiName: str(u.wifi_name), hasWifiPassword: !!u.has_wifi_password }, answered), shape).filter(q => q.level === 'unit')
    return { listingId: str(u.listing_id), building: str(u.building), unit: str(u.unit) || str(u.nickname), questions: qs.map(q => q.key), score: perUnit[str(u.listing_id)]?.size || 0 }
  }).filter(c => c.questions.length)
  const { data: open } = await db.from('unit_facts_checks').select('listing_id').eq('status', 'open')
  const openSet = new Set(((open || []) as any[]).map(r => str(r.listing_id)))
  const weekStart = new Date(Date.now() - 7 * 86400000).toISOString()
  const { count } = await db.from('unit_facts_checks').select('id', { count: 'exact', head: true }).gte('created_at', weekStart)
  const thisWeek = count || 0
  const pick = new Set(pickEscalations(cands, openSet, thisWeek, st.weeklyTasks))
  const chosen = cands.filter(c => pick.has(c.listingId))
  if (opts.dryRun) return { ok: true, ready: true, candidates: chosen, created: 0, cap: st.weeklyTasks, thisWeek, errors: [] }
  if (!st.tasks) return { ok: false, ready: true, candidates: chosen, created: 0, cap: st.weeklyTasks, thisWeek, errors: [], skipped: 'Breezeway tasks are off. Jon turns them on in /faq → Asking.' }
  const errors: string[] = []
  let created = 0
  for (const c of chosen) {
    const r = await createCheckFor(c.listingId, c.questions.map(k => QUESTION[k]), by)
    if (!r.ok) { errors.push(`${c.building} ${c.unit}: ${r.error}`); continue }
    await db.from('facts_asks').update({ status: 'escalated' }).eq('target', c.listingId).in('status', ['asked', 'expired', 'dont_know'])
    created++
  }
  return { ok: !errors.length, ready: true, candidates: chosen, created, cap: st.weeklyTasks, thisWeek, errors }
}

// ── the /facts/<code> form (public: the code is the capability) ──────────────────────────────────
async function checkByCode(code: string): Promise<any | null> {
  if (!/^[0-9a-f]{24}$/.test(str(code))) return null
  const { data } = await supabaseAdmin().from('unit_facts_checks').select('*').eq('form_code_hash', hash(code)).maybeSingle()
  return data || null
}
export async function formByCode(code: string): Promise<{ ok: boolean; status: number; error?: string; form?: { building: string; unit: string; questions: { key: string; question: string; photo: boolean }[]; submitted: boolean } }> {
  const c = await checkByCode(code)
  if (!c) return { ok: false, status: 404, error: 'This link is not valid.' }
  if (c.form_expires_at && Date.parse(c.form_expires_at) < Date.now()) return { ok: false, status: 410, error: 'This link has expired. Ask your supervisor for a new one.' }
  const { data: u } = await supabaseAdmin().from('unit_faq').select('building,unit,nickname').eq('listing_id', c.listing_id).maybeSingle()
  const qs = (Array.isArray(c.questions) ? c.questions : []).map((q: any) => QUESTION[str(q.key)]).filter(Boolean) as Question[]
  return { ok: true, status: 200, form: { building: str((u as any)?.building), unit: str((u as any)?.unit) || str((u as any)?.nickname), questions: qs.map(q => ({ key: q.key, question: q.question, photo: !!q.photo })), submitted: !!c.submitted_at } }
}
export async function submitForm(code: string, body: { name: string; answers: Record<string, string>; photos: Record<string, string[]> }): Promise<{ ok: boolean; status: number; error?: string; saved?: number }> {
  const c = await checkByCode(code)
  if (!c) return { ok: false, status: 404, error: 'This link is not valid.' }
  if (c.submitted_at) return { ok: false, status: 409, error: 'This form was already sent. Thank you!' }
  if (c.form_expires_at && Date.parse(c.form_expires_at) < Date.now()) return { ok: false, status: 410, error: 'This link has expired.' }
  const name = str(body.name).slice(0, 80)
  if (!name) return { ok: false, status: 400, error: 'Add your name.' }
  // Claim it first, atomically: two taps on Send (or two phones) cannot both write.
  const claimedAt = new Date().toISOString()
  const { data: claimed } = await supabaseAdmin().from('unit_facts_checks').update({ submitted_at: claimedAt, submitted_by: name }).eq('id', c.id).is('submitted_at', null).select('id')
  if (!(claimed || []).length) return { ok: false, status: 409, error: 'This form was already sent. Thank you!' }
  const keys = new Set<string>((Array.isArray(c.questions) ? c.questions : []).map((q: any) => str(q.key)))
  let saved = 0
  const plain: Record<string, string> = {}
  for (const k of Array.from(keys)) {
    const ans = str(body.answers?.[k]).slice(0, 2000)
    const photos = (body.photos?.[k] || []).filter(p => typeof p === 'string' && p.startsWith('forms/' + c.id + '/')).slice(0, 8)
    if (!ans && !photos.length) continue
    if (isDontKnow(ans) && !photos.length) { plain[k] = "don't know"; continue }
    const r = await applyFact({ target: c.listing_id, key: k, answer: ans, photos, source: 'form:' + c.id, sourceName: name + ' (Breezeway form)' })
    if (r.ok) { saved++; plain[k] = k === 'u_wifi' ? '(saved)' : scrubStoredText(ans).slice(0, 300) }
  }
  const now = new Date().toISOString()
  await supabaseAdmin().from('unit_facts_checks').update({ status: 'answered', synced_at: now, answers: plain }).eq('id', c.id)
  if (c.task_id) await completeBreezewayTask(c.task_id).catch(() => null)
  return { ok: true, status: 200, saved }
}
/** A photo for the form (by code) or for an in-app answer. Private bucket; images only, 12 MB. */
export async function savePhoto(scope: { checkId?: string; askId?: string }, bytes: Buffer, contentType: string): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(contentType)) return { ok: false, error: 'Photos only (JPG, PNG, WebP, HEIC).' }
  if (bytes.length > 12 * 1024 * 1024) return { ok: false, error: 'That photo is over 12 MB.' }
  const db = supabaseAdmin()
  try { await db.storage.createBucket(PHOTO_BUCKET, { public: false }) } catch { /* exists */ }
  const ext = /png/.test(contentType) ? 'png' : /webp/.test(contentType) ? 'webp' : /hei/.test(contentType) ? 'heic' : 'jpg'
  const dir = scope.checkId ? 'forms/' + scope.checkId : 'asks/' + str(scope.askId)
  const path = dir + '/' + randomBytes(8).toString('hex') + '.' + ext
  const up = await db.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType, upsert: false })
  return up.error ? { ok: false, error: up.error.message } : { ok: true, path }
}
export const FORM_PHOTO_CAP = 40
export async function formPhoto(code: string, bytes: Buffer, contentType: string) {
  const c = await checkByCode(code)
  if (!c || c.submitted_at) return { ok: false, error: 'This link is not valid.' }
  if (c.form_expires_at && Date.parse(c.form_expires_at) < Date.now()) return { ok: false, error: 'This link has expired.' }
  const { data: have } = await supabaseAdmin().storage.from(PHOTO_BUCKET).list('forms/' + c.id, { limit: FORM_PHOTO_CAP + 1 })
  if ((have || []).length >= FORM_PHOTO_CAP) return { ok: false, error: `That is the most photos one form takes (${FORM_PHOTO_CAP}).` }
  return savePhoto({ checkId: c.id }, bytes, contentType)
}
export async function signPhotos(paths: string[]): Promise<Record<string, string>> {
  const ps = paths.filter(Boolean).slice(0, 200)
  if (!ps.length) return {}
  const { data } = await supabaseAdmin().storage.from(PHOTO_BUCKET).createSignedUrls(ps, 3600)
  const out: Record<string, string> = {}
  for (const d of (data || []) as any[]) if (d?.path && d?.signedUrl) out[d.path] = d.signedUrl
  return out
}

/** The facts for one unit or building, for the unit card (answers with source, building facts included). */
export async function factsFor(listingId: string): Promise<{ unit: any[]; building: any[] }> {
  const db = supabaseAdmin()
  const { data: u } = await db.from('unit_faq').select('building').eq('listing_id', listingId).maybeSingle()
  const b = str((u as any)?.building)
  const a = await answers()
  const { data: mates } = b ? await db.from('unit_faq').select('listing_id,unit').eq('building', b) : { data: [] as any[] }
  const ub: Record<string, { listing_id: string; unit: string }[]> = { [b]: ((mates || []) as any[]).map(m => ({ listing_id: str(m.listing_id), unit: str(m.unit) })) }
  const pick = (target: string, level: 'unit' | 'building') => CORE.concat(Object.values(QUESTION).filter(q => !q.core)).filter(q => q.level === level)
    .map(q => ({ q, r: resolveAnswer(a.rows, ub, target, q.key) })).filter(x => x.r)
    .map(x => ({ key: x.q.key, group: x.q.group, question: x.q.question, answer: x.r!.answer, sameAs: x.r!.same_as, photos: x.r!.photos || [], source: x.r!.source_name || x.r!.source, at: x.r!.answered_at }))
  const unit = pick(listingId, 'unit'), building = b ? pick(buildingTarget(b), 'building') : []
  const urls = await signPhotos(unit.concat(building).flatMap(f => f.photos))
  const sign = (f: any) => ({ ...f, photos: f.photos.map((p: string) => urls[p]).filter(Boolean) })
  return { unit: unit.map(sign), building: building.map(sign) }
}
/** The hourly cron: replies always; the batch at the send hour once a day; escalation after the batch. */
export async function runFactFlow(by = 'cron'): Promise<{ replies: any; batch: any; escalated: any }> {
  const st = await askSettings()
  const replies = st.asking ? await readSlackReplies() : { read: 0, answered: 0, dontKnow: 0 }
  let batch: any = null, escalated: any = null
  if (st.asking && etHour() === st.sendHour && st.lastBatchDay !== etDay()) batch = await sendBatch(by)
  if (st.tasks && etHour() === st.sendHour) escalated = await escalate(by)
  return { replies, batch, escalated }
}
