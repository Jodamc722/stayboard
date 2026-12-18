// Server side of the Customer Service review (lib/cs-review for the rules). Reads and writes cs_reviews (migration
// 198) with the service key. Every read fails open before the migration: no row, nothing held.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { keyFromRequest, accessForApiKey, keyIdFor } from './api-keys'
import { keyLogCtx, logKeyRequest, rowsOf, type KeyLogCtx } from './api-key-log'
import { rateHit, scopeMoney } from './api-key-scope'
import { canSeeMoney } from './access'
import { cleanText } from './api-v1-text'
import { csHolds, cleanChecklist, cleanReasons, isCsVerdict, overrideLine, type CsEntity, type CsReview } from './cs-review'

export const CS_COLS = 'entity_type,entity_id,brief,verdict,reasons,checklist,reviewed_by,reviewed_at,decision,decision_note,decided_by,decided_at,created_at,updated_at'
export const CS_AUTHOR = 'service'
const notReady = (e: any) => /cs_reviews|does not exist|schema cache/i.test(String(e?.message || e || ''))
const str = (v: unknown) => String(v ?? '')

/**
 * THE CUSTOMER SERVICE KEY. Only an APP key whose feature list names 'cs-review' writes here; a person's key, or an
 * app key for anything else, is refused even when it can read every feed. Same 60-a-minute limit as /api/v1.
 */
export async function csKeyGate(req: Request): Promise<{ ok: true; keyId: string; features: string[] | null; canMoney: boolean; log: KeyLogCtx } | { ok: false; status: number; error: string } | null> {
  const key = keyFromRequest(req)
  if (!key) return null
  // Every keyed call goes in the API key request log (lib/api-key-log), refusals included. A made-up key writes no row.
  const log = keyLogCtx(req, 'cs-review')
  const refuse = (status: number, error: string) => { logKeyRequest(log, status, null); return { ok: false as const, status, error } }
  const r = await accessForApiKey(key)
  if (!r) {
    log.keyId = await keyIdFor(key)
    if (log.keyId) logKeyRequest(log, 401, null)
    return { ok: false, status: 401, error: 'invalid or revoked API key' }
  }
  log.keyId = r.keyId
  if (r.kind !== 'app' || !r.features?.includes('cs-review')) return refuse(403, 'This key is not the Customer Service key.')
  const wait = rateHit(r.keyId)
  if (wait) return refuse(429, `More than 60 calls a minute on this key. Try again in ${wait}s.`)
  return { ok: true, keyId: r.keyId, features: r.features, canMoney: scopeMoney(r.features, canSeeMoney(r.access)), log }
}

/** Send a keyed answer and log it (status + rows) in the API key request log. */
export function csSend(log: KeyLogCtx, res: Response, rows: number | null = null): Response {
  logKeyRequest(log, res.status, rows)
  return res
}
export { rowsOf }

export async function getReview(type: CsEntity, id: string): Promise<CsReview | null> {
  const { data, error } = await supabaseAdmin().from('cs_reviews').select(CS_COLS).eq('entity_type', type).eq('entity_id', id).maybeSingle()
  if (error) { if (!notReady(error)) console.warn('[cs-review] read', error.message); return null }
  return (data as any) || null
}

/** Is this claim or glitch held by a Flag or Deny that nobody has overridden? Fails open. */
export async function csHoldFor(type: CsEntity, id: string): Promise<{ held: boolean; review: CsReview | null }> {
  const review = await getReview(type, id).catch(() => null)
  return { held: csHolds(review), review }
}

async function exists(type: CsEntity, id: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false
  const { data } = await supabaseAdmin().from(type === 'claim' ? 'claims' : 'glitches').select('id').eq('id', id).maybeSingle()
  return !!data
}

/** Customer Service's brief and suggestion. Only the fields sent change. */
export async function saveReview(type: CsEntity, id: string, b: any): Promise<{ ok: boolean; error?: string; review?: CsReview }> {
  if (!(await exists(type, id))) return { ok: false, error: `no ${type} ${id}` }
  const now = new Date().toISOString()
  const row: Record<string, any> = { entity_type: type, entity_id: id, reviewed_by: CS_AUTHOR, reviewed_at: now, updated_at: now }
  // shown to anyone with view on Claims or Glitches: door codes and the like are scrubbed (Security, PR 195)
  if ('brief' in b) row.brief = cleanText(str(b.brief).trim().slice(0, 4000)) || null
  if ('verdict' in b) { if (!isCsVerdict(b.verdict)) return { ok: false, error: 'verdict must be open, ok, flagged or denied' }; row.verdict = b.verdict }
  if ('reasons' in b) row.reasons = cleanReasons(b.reasons).map(r => cleanText(r) || '').filter(Boolean)
  if ('checklist' in b && type === 'claim') row.checklist = cleanChecklist(b.checklist)
  const before = await getReview(type, id)
  // a NEW Flag or Deny after an override is a new suggestion: it asks again
  if (row.verdict && before && row.verdict !== before.verdict && (row.verdict === 'flagged' || row.verdict === 'denied')) {
    row.decision = null; row.decision_note = null; row.decided_by = null; row.decided_at = null
  }
  const { data, error } = await supabaseAdmin().from('cs_reviews').upsert(row, { onConflict: 'entity_type,entity_id' }).select(CS_COLS).single()
  if (error) return { ok: false, error: notReady(error) ? 'run migration 198 (cs_reviews) first' : error.message }
  return { ok: true, review: data as any }
}

/** A chat line on the claim or glitch (app_comments, the thread already on both pages). */
export async function postNote(type: CsEntity, id: string, author: string, body: string): Promise<{ ok: boolean; error?: string }> {
  const text = (author === CS_AUTHOR ? cleanText(str(body).trim().slice(0, 2000)) || '' : str(body).trim().slice(0, 2000))
  if (!text) return { ok: false, error: 'empty note' }
  if (!(await exists(type, id))) return { ok: false, error: `no ${type} ${id}` }
  const { error } = await supabaseAdmin().from('app_comments').insert({ entity_type: type, entity_id: id, author_email: author, body: text, mentions: [] })
  return error ? { ok: false, error: error.message } : { ok: true }
}

/** A teammate overrides a Flag or Deny with a one-line reason: logged on the review, the record's history and the chat. */
export async function overrideReview(type: CsEntity, id: string, by: string, reason: string): Promise<{ ok: boolean; error?: string; review?: CsReview }> {
  const why = str(reason).replace(/\s+/g, ' ').trim().slice(0, 300)
  if (why.length < 4) return { ok: false, error: 'Give a one-line reason for the override.' }
  const before = await getReview(type, id)
  if (!before || !(before.verdict === 'flagged' || before.verdict === 'denied')) return { ok: false, error: 'There is no Flag or Deny to override.' }
  const now = new Date().toISOString()
  const db = supabaseAdmin()
  const { data, error } = await db.from('cs_reviews').update({ decision: 'overridden', decision_note: why, decided_by: by, decided_at: now, updated_at: now })
    .eq('entity_type', type).eq('entity_id', id).select(CS_COLS).single()
  if (error) return { ok: false, error: error.message }
  const line = overrideLine(before.verdict, why)
  const table = type === 'claim' ? 'claims' : 'glitches'
  const { data: rec } = await db.from(table).select('history').eq('id', id).maybeSingle()
  const hist = Array.isArray((rec as any)?.history) ? (rec as any).history.slice(-99) : []
  hist.push({ at: now, by, action: 'cs_override', from: before.verdict, note: why })
  await db.from(table).update({ history: hist }).eq('id', id)
  await postNote(type, id, by, line)
  console.log('[cs-review] override', JSON.stringify({ type, id, by, verdict: before.verdict }))
  return { ok: true, review: data as any }
}

/** The queue: suggestions still open, and Flags or Denies nobody has overridden, newest first, with a title. */
/** `only` limits the queue to the kinds the caller may view (a Glitches-only login never sees claim rows). */
export async function csQueue(limit = 200, only?: CsEntity[]): Promise<{ ready: boolean; rows: any[] }> {
  const db = supabaseAdmin()
  if (only && !only.length) return { ready: true, rows: [] }
  let qy = db.from('cs_reviews').select(CS_COLS).in('verdict', ['open', 'flagged', 'denied']).is('decided_at', null)
  if (only) qy = qy.in('entity_type', only)
  const { data, error } = await qy.order('created_at', { ascending: false }).limit(limit)
  if (error) return { ready: !notReady(error), rows: [] }
  const rows = (data || []) as any[]
  const ids = (t: string) => rows.filter(r => r.entity_type === t).map(r => r.entity_id)
  const [cl, gl] = await Promise.all([
    ids('claim').length ? db.from('claims').select('id,stage,guest_name,property,unit_no,channel,deleted_at').in('id', ids('claim')) : Promise.resolve({ data: [] as any[] }),
    ids('glitch').length ? db.from('glitches').select('id,status,unit,overview').in('id', ids('glitch')) : Promise.resolve({ data: [] as any[] }),
  ])
  const cm = new Map(((cl as any).data || []).map((c: any) => [str(c.id), c]))
  const gm = new Map(((gl as any).data || []).map((g: any) => [str(g.id), g]))
  const out = rows.map(r => {
    if (r.entity_type === 'claim') {
      const c: any = cm.get(r.entity_id)
      if (!c || c.deleted_at) return null
      return { ...r, title: [c.property, c.unit_no].filter(Boolean).join(' ') + (c.guest_name ? ' · ' + String(c.guest_name).split(' ')[0] : ''), state: c.stage, link: '/claims/' + r.entity_id }
    }
    const g: any = gm.get(r.entity_id)
    if (!g) return null
    return { ...r, title: (g.unit ? g.unit + ' · ' : '') + String(g.overview || 'Glitch').split('\n')[0].slice(0, 80), state: g.status, link: '/glitches?id=' + r.entity_id }
  }).filter(Boolean)
  return { ready: true, rows: out }
}
