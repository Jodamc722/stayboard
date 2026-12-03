// WHAT SHE HOLDS, CHECKED AGAINST WHAT THE TEAM DOES. The rules and the reasons are
// lib/eve/corroborate-rules.ts; this file reads, calls the model and writes.
//
// One run: three weeks of real replies the team sent to guests are read once and indexed; a batch of
// the lines waiting to be confirmed (the ones guest replies can speak to, never-checked first) is put
// next to the replies on the same subject; one small call per line marks each reply as supporting,
// contradicting or unrelated; and the line is confirmed as observed, flagged as contradicted for a
// person, or left alone. Every line looked at is stamped (evidence.records_check).
//
// The only writes are to her own memory rows: a stamp, and for a confirmed line the same fields a
// lesson shown often enough gets (lib/eve/draft-grade.ts observed). Nothing is rejected or deleted.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { plainText } from '@/lib/message-text'
import { brainCall } from './brain'
import { isPendingMemory } from './memory'
import { agentAllowed } from './agent-mode'
import { scrubStoredText } from './redact'
import { isTeamReply } from './draft-grade-rules'
import { worthLearningFrom } from './practice-rules'
import { checkable, dueForCheck, indexReplies, evidenceFor, CHECK_SYSTEM, checkUser, marksOf, decide, narrowScope, homeBuilding, EVIDENCE_MIN, type Reply, type Check } from './corroborate-rules'
import { canonBuilding } from './memory'
import { rollupBuilding } from '@/lib/optimize-score'

const str = (v: any) => (v == null ? '' : String(v))
const REPLY_DAYS = 21

export type CorroborateRun = {
  ok: boolean; skipped?: string; error?: string
  replies: number; waiting: number; checkable: number; checked: number
  confirmed: number; contradicted: number; unclear: number; noEvidence: number
  examples: { verdict: string; text: string; note: string }[]
  ms: number
}

/** The replies a person on the team sent to guests in the last REPLY_DAYS, as plain words. */
async function teamReplies(days = REPLY_DAYS): Promise<Reply[]> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - days * 86400_000).toISOString()
  const out: Reply[] = []
  for (let from = 0; from < 16000; from += 1000) {
    const { data, error } = await db.from('guesty_messages')
      .select('id,conversation_id,sender,sender_name,module,is_automated,body,sent_at')
      .eq('sender', 'host').gte('sent_at', since)
      .order('sent_at', { ascending: false }).range(from, from + 999)
    if (error) throw error
    const rows = (data as any[]) || []
    for (const m of rows) {
      if (!isTeamReply(m)) continue
      const text = plainText(str(m.body)).replace(/\s+/g, ' ').trim()
      if (!worthLearningFrom(text)) continue
      out.push({ id: str(m.id), conv: str(m.conversation_id), by: str(m.sender_name).trim(), at: str(m.sent_at), text: text.slice(0, 600) })
    }
    if (rows.length < 1000) break
  }
  return out
}

/** conversation id → the building of its listing, as her memory names buildings. Unknown ones are left out. */
async function buildingMap(convIds: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  try {
    const ids = Array.from(new Set(convIds.filter(Boolean)))
    const db = supabaseAdmin()
    const { data: ls } = await db.from('guesty_listings').select('id,nickname,title,building').order('id').limit(1000)
    const b: Record<string, string> = {}
    for (const l of ((ls as any[]) || [])) { const name = rollupBuilding(l.building, str(l.nickname || l.title)); if (name && name !== 'Unassigned') b[str(l.id)] = canonBuilding(name) || name }
    for (let i = 0; i < ids.length; i += 150) {
      const { data: cs } = await db.from('guesty_conversations').select('id,listing_id').in('id', ids.slice(i, i + 150))
      for (const c of ((cs as any[]) || [])) { const n = b[str(c.listing_id)]; if (n) out[str(c.id)] = n }
    }
  } catch { /* lines are then checked portfolio-wide, as before */ }
  return out
}

/** One nightly pass. `limit` is how many lines get a model call; lines with too little evidence are stamped without one. */
export async function runCorroborate(opts: { limit?: number; deadline?: number } = {}): Promise<CorroborateRun> {
  const t0 = Date.now()
  const out: CorroborateRun = { ok: true, replies: 0, waiting: 0, checkable: 0, checked: 0, confirmed: 0, contradicted: 0, unclear: 0, noEvidence: 0, examples: [], ms: 0 }
  const done = () => { out.ms = Date.now() - t0; return out }
  try {
    if (!process.env.ANTHROPIC_API_KEY) { out.skipped = 'AI is not configured'; return done() }
    // Confirming a line is writing her memory: the same rung as any memory she writes on her own.
    const gate = await agentAllowed('memory_rule').catch(() => ({ mode: 'observe' } as any))
    if (gate.mode === 'observe') { out.skipped = 'memory rung is 0: she is not learning on her own'; return done() }
    const db = supabaseAdmin()
    let limit = Math.max(1, Math.min(120, opts.limit ?? 36))
    // Inside the hourly AI brake, never into it (lib/eve/practice.ts hourRoom).
    const room = await (await import('./practice')).hourRoom(['corroborate'])
    if (room != null) {
      if (room < 3) { out.skipped = 'the hourly AI limit for the records check is nearly used; the next pass can run within the hour'; return done() }
      limit = Math.min(limit, room)
    }
    const deadline = opts.deadline || (t0 + 200_000)
    const today = new Date().toISOString().slice(0, 10)

    // The waiting lines. Small rows; read in pages.
    const waiting: any[] = []
    for (let from = 0; from < 6000; from += 1000) {
      const { data, error } = await db.from('eve_memory')
        .select('id,kind,text,scope,weight,source,evidence,expires_on,status,created_at')
        .is('superseded_by', null).in('kind', ['rule', 'correction', 'preference', 'decision'])
        .order('created_at', { ascending: false }).range(from, from + 999)
      if (error) throw error
      const rows = (data as any[]) || []
      for (const r of rows) {
        if (r.expires_on && str(r.expires_on) < today) continue
        if (/^(rejected|expired)$/i.test(str(r.status))) continue
        if (isPendingMemory(r)) waiting.push(r)
      }
      if (rows.length < 1000) break
    }
    out.waiting = waiting.length
    const can = waiting.filter(r => checkable(str(r.text)) && !str(r.scope).startsWith('person:'))
    out.checkable = can.length
    const due = can.filter(r => dueForCheck(r.evidence))
      // Never-checked first, then the ones a document gave her (a written rule the team may have left behind).
      .sort((a, b) => (a.evidence?.records_check ? 1 : 0) - (b.evidence?.records_check ? 1 : 0) || (str(a.source) === 'doc' ? 0 : 1) - (str(b.source) === 'doc' ? 0 : 1))
    if (!due.length) { out.skipped = 'every line guest replies can speak to has been checked recently'; return done() }

    const replies = await teamReplies()
    out.replies = replies.length
    if (replies.length < 50) { out.skipped = 'too few team replies on record to check against'; return done() }
    // Where each reply was sent from, so a line about one building is checked against that building only.
    const convBuilding = await buildingMap(replies.map(r => r.conv))
    for (const r of replies) r.building = convBuilding[r.conv] || ''
    const names = Array.from(new Set(replies.map(r => r.building || '').filter(Boolean)))
    const idx = indexReplies(replies)
    const perBuilding = new Map<string, ReturnType<typeof indexReplies>>()
    const indexFor = (home: string | null) => {
      if (!home) return idx
      if (!perBuilding.has(home)) perBuilding.set(home, indexReplies(replies.filter(r => r.building === home).map(r => ({ ...r, toks: undefined }))))
      return perBuilding.get(home)!
    }
    const homeOf = (r: any): string | null => {
      const sc = str(r.scope)
      if (sc.startsWith('building:')) return names.find(n => n.toLowerCase() === sc.slice(9).toLowerCase()) || sc.slice(9)
      return homeBuilding([r.evidence?.title, r.text], names)
    }

    const stamp = async (r: any, c: Check, ev: Reply[], marks: string[]) => {
      const now = new Date().toISOString()
      const prior = r.evidence && typeof r.evidence === 'object' && !Array.isArray(r.evidence) ? r.evidence : {}
      const shown = ev.map((x, i) => ({ x, m: marks[i] })).filter(e => e.m === (c.verdict === 'contradicted' ? 'contradicts' : 'supports')).slice(0, 3)
        .map(e => ({ by: e.x.by || null, at: e.x.at, conv: e.x.conv, quote: scrubStoredText(e.x.text).replace(/\d{4,}/g, '••••').slice(0, 240) }))
      const next: any = { ...prior, records_check: { at: now, verdict: c.verdict, supports: c.supports, contradicts: c.contradicts, people: c.people, note: c.note, examples: shown } }
      const patch: any = { evidence: next, updated_at: now }
      if (c.verdict === 'confirmed') {
        // A line holds where the replies behind it came from (corroborate-rules narrowScope).
        const home = homeOf(r)
        const where = home && !str(r.scope).startsWith('building:') ? { scope: 'building:' + home, at: [home] } : narrowScope(str(r.scope) || 'portfolio', ev.filter((_, i) => marks[i] === 'supports').map(x => x.building || ''))
        if (where.scope !== (str(r.scope) || 'portfolio')) { patch.scope = where.scope; next.original_scope = str(r.scope) || 'portfolio' }
        next.seen_at = where.at.slice(0, 8)
        next.status = 'confirmed'; next.verified_by = 'observed'; next.verified_at = now
        next.verified_note = `The team did this in ${c.supports} replies by ${c.people} people, and never the opposite.`
        next.original_status = str(prior.status) || null
        patch.weight = Math.max(Number(r.weight) || 5, 6)
      }
      const { error } = await db.from('eve_memory').update(patch).eq('id', r.id).is('superseded_by', null)
      return !error
    }

    let calls = 0
    const one = async (r: any) => {
      const ev = evidenceFor(str(r.text), indexFor(homeOf(r)))
      if (ev.length < EVIDENCE_MIN) {
        if (await stamp(r, { verdict: 'no_evidence', supports: 0, contradicts: 0, people: 0, note: '' }, [], [])) { out.checked++; out.noEvidence++ }
        return
      }
      const res = await brainCall(CHECK_SYSTEM, checkUser(str(r.text), ev), 900, 'corroborate').catch(() => null)
      if (!res) return   // no opinion tonight; it stays due
      const marks = marksOf(res, ev.length)
      const c = decide(ev, marks, str(res.note))
      if (!(await stamp(r, c, ev, marks))) return
      out.checked++
      if (c.verdict === 'confirmed') out.confirmed++
      else if (c.verdict === 'contradicted') out.contradicted++
      else out.unclear++
      if (c.verdict !== 'unclear' && out.examples.length < 8) out.examples.push({ verdict: c.verdict, text: str(r.text).slice(0, 160), note: c.note })
    }
    // Lines with evidence get the calls; walk the due list until the call budget or the clock runs out.
    for (let i = 0; i < due.length && calls < limit && Date.now() < deadline; i += 4) {
      const batch = due.slice(i, i + 4)
      calls += batch.filter(r => evidenceFor(str(r.text), indexFor(homeOf(r))).length >= EVIDENCE_MIN).length
      await Promise.all(batch.map(r => one(r).catch(() => undefined)))
    }
    return done()
  } catch (e: any) {
    out.ok = false; out.error = str(e?.message || e).slice(0, 240)
    return done()
  }
}

export type CorroborateReport = { checked: number; confirmed: number; contradicted: number; lastAt: string | null; disputes: { id: string; text: string; note: string; supports: number; contradicts: number; at: string; examples: { by: string | null; quote: string }[] }[]; newlyObserved: { id: string; text: string; note: string; at: string }[] }

/** What the checks have found so far: the lines the team contradicts (for a person), and the ones that now stand as observed. */
export async function corroborateReport(days = 30): Promise<CorroborateReport> {
  const base: CorroborateReport = { checked: 0, confirmed: 0, contradicted: 0, lastAt: null, disputes: [], newlyObserved: [] }
  try {
    const { data, error } = await supabaseAdmin().from('eve_memory')
      .select('id,text,evidence,updated_at').is('superseded_by', null).not('evidence->records_check', 'is', null)
      .order('updated_at', { ascending: false }).limit(2000)
    if (error) throw error
    const since = Date.now() - days * 86400_000
    for (const r of ((data as any[]) || [])) {
      const c = r.evidence?.records_check
      if (!c || !(Date.parse(str(c.at)) > since)) continue
      base.checked++
      if (!base.lastAt || str(c.at) > base.lastAt) base.lastAt = str(c.at)
      if (c.verdict === 'confirmed') { base.confirmed++; if (base.newlyObserved.length < 12) base.newlyObserved.push({ id: str(r.id), text: str(r.text), note: str(c.note), at: str(c.at) }) }
      if (c.verdict === 'contradicted' && str(r.evidence?.status) !== 'confirmed') {
        base.contradicted++
        if (base.disputes.length < 12) base.disputes.push({ id: str(r.id), text: str(r.text), note: str(c.note), supports: Number(c.supports) || 0, contradicts: Number(c.contradicts) || 0, at: str(c.at), examples: (Array.isArray(c.examples) ? c.examples : []).slice(0, 2).map((e: any) => ({ by: e?.by || null, quote: str(e?.quote) })) })
      }
    }
    return base
  } catch { return base }
}
