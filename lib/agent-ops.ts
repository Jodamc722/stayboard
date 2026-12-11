// AGENT OPS QUEUE: runs Jon-approved rows from agent_ops (migration 208) through the same server functions the
// Lighthouse buttons use. Rules in lib/agent-ops-rules.ts. Called by /api/cron/agent-ops every 5 minutes.
//   review_reply      → lib/review-reply postReviewReply (dry: reads the review, posts nothing)
//   agreement_import  → lib/agreement-import fetchAgreement + uploadAgreementBytes (dry: fetches and checks, stores nothing)
//   garden_port       → lib/garden/port portOne (its own dry mode)
//   garden_reconcile  → lib/garden/calendar-link reconcileRoom (its own dry mode)
//   slack_join        → Slack conversations.join for the bot, public channels only (dry: conversations.info)
// Each row is claimed (queued → running) before it runs, so two runs can never take the same row, and it is never
// retried: an exception after the call started is recorded as 'unknown' for a person to check.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logAdmin } from '@/lib/activity'
import { cleanArgs, mayRun, actorOf, MAX_PER_RUN, type OpRow, type CleanArgs } from '@/lib/agent-ops-rules'

type Outcome = { status: 'done' | 'failed' | 'unknown' | 'refused'; result: Record<string, any> }

async function runOne(row: OpRow, a: CleanArgs): Promise<Outcome> {
  const by = actorOf(row)
  const db = supabaseAdmin()
  if (a.op === 'review_reply') {
    const { data: rv } = await db.from('guesty_reviews').select('id,has_reply,rating,channel,listing_id').eq('id', a.reviewId).maybeSingle()
    if (!rv) return { status: 'failed', result: { error: 'no such review' } }
    if ((rv as any).has_reply) return { status: 'done', result: { alreadyReplied: true } }
    if (row.dry) return { status: 'done', result: { dry: true, wouldPost: true, chars: a.text.length, rating: (rv as any).rating, channel: (rv as any).channel } }
    const out = await postReviewReplyLazy(a.reviewId, a.text)
    const ok = out.ok && out.body?.ok !== false
    return { status: ok ? 'done' : 'failed', result: { httpStatus: out.status, ...pick(out.body, ['ok', 'alreadyReplied', 'closed', 'reason', 'error']) } }
  }
  if (a.op === 'agreement_import') {
    const { readRecord, saveRecord } = await import('@/lib/owner-onboard-server')
    const r = await readRecord(a.code)
    if (!r) return { status: 'failed', result: { error: 'no such onboarding code' } }
    if (r.agreement?.path && !a.replace) return { status: 'done', result: { skipped: 'already has an agreement', name: r.agreement.name } }
    const { fetchAgreement } = await import('@/lib/agreement-import')
    const f = await fetchAgreement({ source: 'drive', fileId: a.fileId })
    if (!f.ok) return { status: 'failed', result: { error: f.error } }
    if (row.dry) return { status: 'done', result: { dry: true, name: f.name, size: f.bytes.length } }
    const { uploadAgreementBytes } = await import('@/lib/owner-onboard-files')
    const path = await uploadAgreementBytes(r.code, f.name, f.bytes)
    const previous = r.agreement?.name || null
    r.agreement = { path, name: f.name.slice(0, 160), size: f.bytes.length, at: new Date().toISOString(), by: String(row.approved_by || '') }
    const w = await saveRecord(r, by)
    if (!w.ok) return { status: 'unknown', result: { error: 'stored the file but could not save the record: ' + (w.error || ''), path } }
    // The onboarding index shows the "agreement" tick from oo_index (lib/owner-onboard-server keeps it in step on save).
    await logAdmin({ email: String(row.approved_by || ''), area: 'owner-onboarding', action: 'agreement-import', target: r.code,
      detail: { source: 'drive', file: a.fileId, name: f.name, size: f.bytes.length, replaced: previous, via: by } })
    return { status: 'done', result: { name: f.name, size: f.bytes.length, replaced: previous } }
  }
  if (a.op === 'garden_port') {
    const { portOne } = await import('@/lib/garden/port')
    const out: any = await portOne(a.guestyId, by, { dry: row.dry, baseFallback: a.baseFallback, fromToday: a.fromToday, paymentType: a.paymentType })
    return { status: out?.ok ? 'done' : 'failed', result: trim(out) }
  }
  if (a.op === 'garden_reconcile') {
    const L = await import('@/lib/garden/calendar-link')
    const out = await L.reconcileRoom(a.room, a.from, a.to, by, row.dry, undefined, { person: true })
    return { status: out.conflicts.length ? 'failed' : 'done', result: trim({ did: out.did, conflicts: out.conflicts, verified: out.verified, ms: out.ms }) }
  }
  if (a.op === 'slack_join') {
    const { slackGet, slackApi } = await import('@/lib/slack')
    const info = await slackGet('conversations.info', { channel: a.channel })
    if (!info?.ok) return { status: 'failed', result: { error: String(info?.error || 'conversations.info failed') } }
    const ch = info.channel || {}
    if (ch.is_private) return { status: 'refused', result: { error: 'private channel: a person must /invite the bot', name: ch.name } }
    if (ch.is_member) return { status: 'done', result: { alreadyMember: true, name: ch.name } }
    if (row.dry) return { status: 'done', result: { dry: true, wouldJoin: true, name: ch.name } }
    const j = await slackApi('conversations.join', { channel: a.channel })
    return { status: j?.ok ? 'done' : 'failed', result: { name: ch.name, ...(j?.ok ? { joined: true } : { error: String(j?.error || 'join failed') }) } }
  }
  return { status: 'refused', result: { error: 'unknown op' } }
}

async function postReviewReplyLazy(id: string, text: string) {
  const { postReviewReply } = await import('@/lib/review-reply')
  return postReviewReply(id, text)
}
const pick = (o: any, keys: string[]) => { const x: Record<string, any> = {}; for (const k of keys) if (o && o[k] !== undefined) x[k] = o[k]; return x }
/** Results are kept small: a JSON round trip, cut to 8 KB. */
function trim(v: any): any {
  try { const t = JSON.stringify(v ?? null); return t.length <= 8000 ? JSON.parse(t) : { cut: true, head: t.slice(0, 8000) } } catch { return { error: 'unserialisable result' } }
}

export async function runAgentOps(): Promise<{ ok: boolean; taken: number; ran: number; refused: number; errors: string[] }> {
  const db = supabaseAdmin()
  const errors: string[] = []
  const { data, error } = await db.from('agent_ops').select('id,op,args,dry,approved_by,status').eq('status', 'queued').order('id', { ascending: true }).limit(MAX_PER_RUN)
  if (error) return { ok: false, taken: 0, ran: 0, refused: 0, errors: [error.message] }
  let live = 0, ran = 0, refused = 0
  for (const row of (data || []) as OpRow[]) {
    const may = mayRun(row, live)
    if (!may.run) {
      if (may.refuse) {
        await db.from('agent_ops').update({ status: 'refused', result: { error: may.reason }, ran_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'queued')
        refused++
      }
      continue
    }
    const c = cleanArgs(row.op, row.args)
    if (!c.ok) {
      await db.from('agent_ops').update({ status: 'refused', result: { error: c.error }, ran_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'queued')
      refused++; continue
    }
    // Claim it. If another run took it first, leave it.
    const { data: claimed } = await db.from('agent_ops').update({ status: 'running', ran_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'queued').select('id')
    if (!claimed || !(claimed as any[]).length) continue
    if (!row.dry) live++
    let out: Outcome
    try { out = await runOne(row, c.args) }
    catch (e: any) { out = { status: 'unknown', result: { error: String(e?.message || e).slice(0, 500), note: 'not retried; check before queuing again' } } }
    const w = await db.from('agent_ops').update({ status: out.status, result: out.result }).eq('id', row.id)
    if (w.error) errors.push(`#${row.id}: ${w.error.message}`)
    ran++
  }
  return { ok: !errors.length, taken: (data || []).length, ran, refused, errors }
}
