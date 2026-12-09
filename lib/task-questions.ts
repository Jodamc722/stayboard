// STAFF QUESTIONS ON TASKS (Jon via the Customer Service Manager, 2026-12-09). The crew asks inside a Breezeway task's
// comments and tags "@Stay Help" (a plain "?" would catch ordinary crew-to-crew questions). Every 15 minutes this reads
// the comments on today's and yesterday's live tasks and copies each tagged one into task_questions (once, by comment
// id). Customer Service drafts an answer; a person approves it in Lighthouse (/task-questions) and only then is it
// posted back to the same Breezeway task. Draft completions work the same way: prepared, then confirmed by a person.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { breezewayConfigured, listBreezewayComments, createBreezewayComment, completeBreezewayTask } from './breezeway'

import { isHelpQuestion, questionText } from './task-questions-tag'
import { codeNearDigits, looksLikeDoorCode } from './eve/redact'

// Breezeway task reports are public links, and anyone with schedule:view reads task_questions, so a door code never
// goes into an answer (Security review of PR 189). Codes go out the usual way, to the share list only.
export const CODE_REFUSAL = 'Door codes are not posted to tasks. Send it the usual way.'
export function answerHasCode(text: string): boolean { return codeNearDigits(text) || looksLikeDoorCode(text) }

const firstName = (email: string) => { const w = String(email || '').split('@')[0].split(/[._-]/)[0]; return w ? w[0].toUpperCase() + w.slice(1) : 'staff' }

const etDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + offset * 86400000))

export async function scanTaskQuestions(opts: { deadline?: number } = {}): Promise<{ ok: boolean; tasks: number; read: number; found: number; added: number; error?: string }> {
  const out = { ok: true, tasks: 0, read: 0, found: 0, added: 0 }
  if (!breezewayConfigured()) return { ...out, ok: false, error: 'Breezeway is not configured' }
  const db = supabaseAdmin()
  const { data, error } = await db.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,reference_property_id')
    .gte('scheduled_date', etDay(-1)).lte('scheduled_date', etDay(0)).not('status', 'in', '(deleted,cancelled)').limit(600)
  if (error) return { ...out, ok: false, error: error.message }
  const tasks = (data || []) as any[]
  out.tasks = tasks.length
  const units = new Map<string, string>()
  const refs = Array.from(new Set(tasks.map(t => String(t.reference_property_id || '')).filter(Boolean)))
  if (refs.length) { const { data: l } = await db.from('guesty_listings').select('id,nickname').in('id', refs); for (const x of (l || []) as any[]) units.set(String(x.id), String(x.nickname || '')) }
  const deadline = opts.deadline || Date.now() + 50_000
  let i = 0
  const worker = async () => {
    while (i < tasks.length && Date.now() < deadline) {
      const t = tasks[i++]
      const c = await listBreezewayComments(t.id).catch(() => ({ ok: false, comments: [] as any[] }))
      if (!c.ok) continue
      out.read++
      const rows = c.comments.filter(x => x.id && isHelpQuestion(x.body)).map(x => ({
        task_id: String(t.id), comment_id: String(x.id), task_name: t.name || null, listing_id: t.reference_property_id || null,
        unit: units.get(String(t.reference_property_id || '')) || null, asked_by: x.by || null,
        question: questionText(x.body).slice(0, 2000) || x.body.slice(0, 2000), asked_at: x.at || null,
      }))
      out.found += rows.length
      if (rows.length) {
        const { data: ins } = await db.from('task_questions').upsert(rows, { onConflict: 'comment_id', ignoreDuplicates: true }).select('id')
        out.added += (ins || []).length
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  return out
}

/** Approve a drafted answer: post it to the Breezeway task as the approver's Breezeway person, then mark it answered.
 *  ownPerson=false means the approver has no Breezeway person of their own and the pinned one posts, so the comment
 *  names who approved it. The row is claimed (posted_at) before Breezeway is called, so a double click posts once. */
export async function approveAnswer(id: number, answer: string, by: string, personId: number | null, ownPerson = true): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data: q } = await db.from('task_questions').select('*').eq('id', id).maybeSingle()
  if (!q) return { ok: false, error: 'No such question.' }
  if ((q as any).status === 'answered') return { ok: false, error: 'Already answered.' }
  const text = String(answer || (q as any).draft_answer || '').trim()
  if (!text) return { ok: false, error: 'There is no answer to post.' }
  if (answerHasCode(text)) return { ok: false, error: CODE_REFUSAL }
  const now = new Date().toISOString()
  const { data: claimed } = await db.from('task_questions').update({ posted_at: now }).eq('id', id).neq('status', 'answered').is('posted_at', null).select('id')
  if (!claimed || !claimed.length) return { ok: false, error: 'Someone is already posting this answer.' }
  const body = ownPerson ? text : `${text}\n(via Lighthouse, ${firstName(by)})`
  // a throw releases the claim too, so the row never sticks on "already posting"
  const r = await createBreezewayComment((q as any).task_id, body, personId).catch((e: any) => ({ ok: false, status: 0, text: String(e?.message || e) }) as any)
  if (!r.ok) {
    await db.from('task_questions').update({ draft_answer: text, posted_at: null, post_error: `Breezeway ${r.status}: ${String(r.text || '').slice(0, 200)}` }).eq('id', id)
    return { ok: false, error: `Breezeway did not take the comment (${r.status}).` }
  }
  await db.from('task_questions').update({ status: 'answered', draft_answer: text, approved_by: by, approved_at: now, posted_at: now, post_error: null }).eq('id', id)
  return { ok: true }
}

/** Confirm a prepared completion: complete the task in Breezeway, then record who confirmed it. */
export async function confirmCompletion(id: number, by: string): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data: d } = await db.from('task_completion_drafts').select('*').eq('id', id).maybeSingle()
  if (!d) return { ok: false, error: 'No such draft.' }
  if ((d as any).state !== 'pending') return { ok: false, error: `Already ${(d as any).state}.` }
  const now = new Date().toISOString()
  const { data: claimed } = await db.from('task_completion_drafts').update({ decided_at: now }).eq('id', id).eq('state', 'pending').is('decided_at', null).select('id')
  if (!claimed || !claimed.length) return { ok: false, error: 'Someone is already confirming this.' }
  const r = await completeBreezewayTask((d as any).task_id).catch((e: any) => ({ ok: false, status: 0, text: String(e?.message || e) }) as any)
  await db.from('task_completion_drafts').update(r.ok ? { state: 'confirmed', decided_by: by, decided_at: now, result: 'completed in Breezeway' } : { decided_at: null, result: `Breezeway ${r.status}: ${String(r.text || '').slice(0, 200)}` }).eq('id', id)
  return r.ok ? { ok: true } : { ok: false, error: `Breezeway did not complete the task (${r.status}).` }
}
