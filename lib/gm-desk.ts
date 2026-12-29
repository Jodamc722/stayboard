// GM DESK — the server side. The rules and the reasons are in lib/gm-desk-rules.ts.
//
// JON ONLY. Every caller (app/api/gm/desk, app/api/cron/gm-desk) checks the owner's login or the cron secret first;
// this file trusts that check and reads with the service role. The tables have no policies at all.
//
// THE MAIL RUN (sortMail): Jon's inbox, read-only, with his own Google connection (the gmail.readonly grant of 11-23)
// and the same Gmail reader as /boards (lib/boards gmailGet/bodyOf). Only threads that changed since the last run:
//   1. private mail (HR) is matched on sender and subject first: stored as a private item with no summary, and its
//      body is never read or sent to a model;
//   2. Gmail's promotions and social tabs are noise without a model call;
//   3. everything else: the last few messages, masked, go to the sorter and, separately and blind, to the checker.
//      The more urgent pile wins and the card says where they differed.
// Nothing is starred, labelled, archived, drafted in Gmail or sent. The scheduled run is off unless app_settings
// gm_desk.on is true (Jon's call); "Sort now" on the page runs it for him.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { accessTokenFor } from './gmail-send'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { budgetBlock, spendNow, bustBudgetCache } from './ai-budget'
import { hourLimit } from './ai-budget-rules'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { getGoogleReadGrant } from './google-read'
import { gmailGet, hdr, bodyOf } from './boards'
import { threadLink, cleanSubject } from './boards-rules'
import {
  AUDIT_PROMPT, EDIT_PROMPT, SORT_PROMPT, NEW_PROMPT, readNewAsk, addressesIn, applyPatch, cleanPrivateList, isPrivateMail, itemFromRow, maskSecrets, noiseByLabel,
  ARCHIVED_NOTE, archivedNoReply, sentKey, isOurSentThread, OWN_REPORT_SOURCES, recheckPick, recheckTriedToday, deskWrite, isMachineMail, machineBucket, machineNeedsRead, nowLineET, privateListReady, replyTarget, lessonLines, etStamp, yesProblem, relatedSafe, isAccessAlert, isCodeMail, reopensOn, CODE_TITLE, isLegalMail, isLegalRow, legalTitle, readLegalIds, LEGAL_IDS_KEY, type Lesson,
  parseJson, readAudit, readSort, receiptFor, rowPatch, settle, sortItems, undoPatch, MODEL_FIELDS,
  CHAT_PROMPT, readChat, clampDue, chatLine, chaseGroups, chaseDraft, chaseKey, chaseRefreshable, CHASE_WAITING, chaseDueNow, opLine, addDays, etDay, finishLine, FINISHED, cleanQuestions, type Kind,
  DRAFT_CHECK_PROMPT, readDraftCheck, draftPasses, coveredDrafts, heldLine,
  type Item, type Version, type Change,
} from './gm-desk-rules'
import { gatherFacts } from './gm-desk-facts'
import { SLACK_DEFAULT_CHANNEL, SLACK_AGENT, slackPlanOf, matchPerson, slackPostText, slackRefs, slackProblem, slackFromOp, needsSpanish, cleanNote, type SlackPlan } from './gm-desk-rules'
import { lookUp, saveLookup } from './gm-desk-lookup'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const nowIso = () => new Date().toISOString()
export const DESK_KEY = 'gm_desk'                 // { on: boolean, lastRunAt: string | null }
export const PRIVATE_KEY = 'gm_desk_private'      // { senders: string[], words: string[] } — kept out of the repo
const MAX_THREADS = 25                            // per run
const PREVIEW_MAX = 10                            // rows per preview run (each one is a paid sort + check)
const MSGS_TO_MODEL = 4                           // newest messages of a thread the model reads

export class DeskNotReady extends Error { needsMigration = true }
const check = <T extends { error: any }>(r: T): T => {
  if (r.error) {
    const m = str(r.error?.message)
    if (/gm_desk_(items|versions)/.test(m) && /does not exist|schema cache|relation/i.test(m)) throw new DeskNotReady('The GM desk tables are not set up yet (migration 257).')
    if (/gm_desk_log|questions|follow_every|workdays|kind_check/.test(m) && /does not exist|schema cache|relation|column|violates/i.test(m)) throw new DeskNotReady('The chat box, trackers and Completed need migration 258.')
    throw new Error(m || 'The desk could not be read.')
  }
  return r
}

// ── Read ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listDesk(opts: { done?: boolean } = {}): Promise<Item[]> {
  const sb = supabaseAdmin()
  let q = sb.from('gm_desk_items').select('*').order('last_msg_at', { ascending: false, nullsFirst: false }).limit(400)
  if (!opts.done) q = q.neq('status', 'done')
  const { data } = check(await q)
  const items = ((data || []) as any[]).map(itemFromRow)
  // A Slack note on its way: read what became of it, a few a load (each is one small read).
  const waiting = items.filter(it => it.kind === 'slack' && (it.draft?.slack?.state === 'queued' || it.draft?.slack?.state === 'deleting')).slice(0, 5)
  for (const w of waiting) { const n = await slackRefresh(w).catch(() => w); const i = items.findIndex(x => x.id === w.id); if (i >= 0) items[i] = n }
  return sortItems(items)
}
export async function itemById(id: string): Promise<Item | null> {
  const { data } = check(await supabaseAdmin().from('gm_desk_items').select('*').eq('id', id).maybeSingle())
  return data ? itemFromRow(data) : null
}
export async function versionsFor(id: string): Promise<Version[]> {
  const { data } = check(await supabaseAdmin().from('gm_desk_versions').select('id,item_id,at,by,changes,undone_at').eq('item_id', id).order('id', { ascending: false }).limit(50))
  return ((data || []) as any[]).map(r => ({ id: Number(r.id), item_id: str(r.item_id), at: str(r.at), by: str(r.by), changes: Array.isArray(r.changes) ? r.changes : [], undone_at: r.undone_at ? str(r.undone_at) : null }))
}
export type LastRun = { at: string; failed: number; left: number; stopped: string | null }
export async function deskState(): Promise<{ on: boolean; lastRunAt: string | null; lastRun: LastRun | null; mailbox: string | null; granted: boolean }> {
  const s = await getSetting<any>(DESK_KEY, {})
  const g = await getGoogleReadGrant()
  const lr = s?.lastRun && typeof s.lastRun === 'object' ? { at: str(s.lastRun.at), failed: Number(s.lastRun.failed) || 0, left: Number(s.lastRun.left) || 0, stopped: s.lastRun.stopped ? str(s.lastRun.stopped) : null } : null
  return { on: s?.on === true, lastRunAt: s?.lastRunAt ? str(s.lastRunAt) : null, lastRun: lr, mailbox: g.email, granted: g.granted && g.scopes.some(x => x.endsWith('gmail.readonly')) }
}

// ── Change ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Save one patch and its version. The write only lands if the row still has the updated_at we read, so two edits at
 * once never overwrite each other silently: the second is refused and the page reloads the item.
 */
async function save(it: Item, next: Item, changes: Change[], by: string): Promise<{ ok: true; item: Item } | { ok: false; why: string }> {
  const sb = supabaseAdmin()
  const at = nowIso()
  const receipt = [...it.receipt, receiptFor(by, changes)].slice(-50)
  const r = check(await sb.from('gm_desk_items').update({ ...rowPatch(next, changes), receipt, updated_at: at }).eq('id', it.id).eq('updated_at', it.updated_at).select('*'))
  if (!(r.data || []).length) return { ok: false, why: 'This item changed while you were editing. It has been reloaded.' }
  check(await sb.from('gm_desk_versions').insert({ item_id: it.id, by, changes }))
  const saved = itemFromRow((r.data as any[])[0])
  await logFinish(it, saved, by)
  return { ok: true, item: saved }
}

/**
 * The Completed log, written here at the moment the status changes (never from the page). Finishing adds a line;
 * bringing it back marks the line undone and keeps it.
 */
async function logFinish(before: Item, after: Item, by: string) {
  if (before.status === after.status) return
  const sb = supabaseAdmin()
  if (FINISHED.has(before.status)) check(await sb.from('gm_desk_log').update({ undone_at: nowIso() }).eq('item_id', after.id).is('undone_at', null))
  if (after.kind === 'tracker' && FINISHED.has(after.status)) await dropChaseDrafts(after.id, after.status === 'done' && after.questions.every(q => !!q.answer.trim()) ? 'Every question was answered.' : 'The tracker was closed.')
  if (FINISHED.has(after.status)) {
    const lg = !after.private && (await maybeLegal(after.id))
    check(await sb.from('gm_desk_log').insert({
      item_id: after.id, kind: after.kind, title: after.private ? 'Private email' : lg ? 'Legal email' : after.title.slice(0, 200), outcome: finishLine(after, after.status),
      by: by.replace(/ \(undo\)$/, ''), receipt: after.private || lg ? [] : after.receipt.slice(-5),
    }))
  }
}

/** A tracker that closes drops its follow-up drafts still waiting (each keeps a version, so it can be brought back). */
async function dropChaseDrafts(trackerId: string, why: string) {
  const sb = supabaseAdmin()
  const { data } = check(await sb.from('gm_desk_items').select('id,status,reason,receipt').like('source_key', 'chase:' + trackerId + ':%').in('status', ['open', 'snoozed', 'failed', 'ready']))
  for (const r of (data || []) as any[]) {
    const receipt = [...(Array.isArray(r.receipt) ? r.receipt : []), { at: nowIso(), by: 'Claude', what: 'dropped: ' + why }].slice(-50)
    const u = check(await sb.from('gm_desk_items').update({ status: 'no', reason: why, receipt, updated_at: nowIso() }).eq('id', r.id).eq('status', r.status).select('id'))
    if ((u.data || []).length) check(await sb.from('gm_desk_versions').insert({ item_id: r.id, by: 'Claude', changes: [{ field: 'status', before: r.status, after: 'no' }, { field: 'reason', before: str(r.reason), after: why }] }))
  }
}

export async function patchItem(id: string, patch: Record<string, unknown>, actor: 'jon' | 'model', by: string, expect?: string) {
  const it = await itemById(id)
  if (!it) return { ok: false as const, why: 'That item is gone.' }
  // A second Yes on an item already approved does nothing (two taps, or two devices).
  if (actor === 'jon' && patch.status === 'ready' && it.status === 'ready' && Object.keys(patch).length === 1) return { ok: true as const, item: it }
  // Two devices: a change carries the version it was made on. If the item moved since, refuse and show the new one.
  if (expect && expect !== it.updated_at) return { ok: false as const, why: 'This changed on another screen. Here is the latest; check it and try again.', item: it }
  if (actor === 'model' && (it.private || (await maybeLegal(it.id)))) return { ok: false as const, why: 'Private and legal items are never sent to a model.' }
  const r = applyPatch(actor, it, patch)
  if (!r.ok) return r
  // The last check at the moment of Yes: To, blanks, a time that has passed, and a newer message on the thread.
  if (r.next.status === 'ready' && it.status !== 'ready') {
    const why = yesProblem(r.next)
    if (why) return { ok: false as const, why, item: it }
    if (it.kind === 'email' && it.source_key.startsWith('gmail:')) {
      const newer = await newerMessage(it.source_key.slice(6), it.last_msg_at)
      if (newer) return { ok: false as const, why: 'A new reply came in after this was written. Tap Refresh, then check the draft.', item: it }
    }
  }
  return save(it, r.next, r.changes, by)
}

export async function undoVersion(versionId: number, by: string) {
  const sb = supabaseAdmin()
  const { data: v } = check(await sb.from('gm_desk_versions').select('id,item_id,changes,undone_at').eq('id', versionId).maybeSingle())
  if (!v) return { ok: false as const, why: 'That change is gone.' }
  const it = await itemById(str((v as any).item_id))
  if (!it) return { ok: false as const, why: 'That item is gone.' }
  const r = undoPatch(it, { changes: (v as any).changes || [], undone_at: (v as any).undone_at })
  if (!r.ok) return r
  const s = await save(it, r.next, r.changes, by + ' (undo)')
  if (s.ok) check(await sb.from('gm_desk_versions').update({ undone_at: nowIso(), undone_by: by }).eq('id', versionId).is('undone_at', null))
  return s
}

/** "Change it to ...": Jon types what he wants, the model returns the fields to change, and the model's rules apply. */
export async function askEdit(id: string, request: string, by: string) {
  const it = await itemById(id)
  if (!it) return { ok: false as const, why: 'That item is gone.' }
  if (it.private || (await maybeLegal(it.id))) return { ok: false as const, why: 'Private and legal items are never sent to a model. Edit it by hand.' }
  const ask = str(request).trim().slice(0, 1500)
  if (!ask) return { ok: false as const, why: 'Say what to change.' }
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return { ok: false as const, why: 'The AI key is not set.' }
  const brake = await budgetBlock('gm-desk-edit')
  if (brake) return { ok: false as const, why: brake }
  const content = [
    'Jon\'s request: ' + ask,
    '',
    'ITEM (data):',
    JSON.stringify({ title: it.title, what: it.what, todo: it.todo, plan: it.plan, owner: it.owner, due: it.due, draft: it.draft }, null, 1),
    'Addresses on the thread: ' + (it.contacts.join(', ') || '(none)'),
    'Today: ' + new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()),
  ].join('\n')
  const { model, fallback } = await modelPairFor('gm-desk-edit')
  const r = await anthropicMessages(key, { model, max_tokens: 1500, system: EDIT_PROMPT, messages: [{ role: 'user', content: maskSecrets(content) }] }, fallback, 'gm-desk-edit')
  if (!r.ok) return { ok: false as const, why: 'The model did not answer. Try again.' }
  const j = parseJson(textOf(r.data))
  if (!j) return { ok: false as const, why: 'The model\'s answer could not be read. Try saying it another way.' }
  const patch: Record<string, unknown> = {}
  for (const k of Object.keys(j)) if ((MODEL_FIELDS as readonly string[]).includes(k)) patch[k] = typeof j[k] === 'string' ? maskSecrets(j[k]) : j[k]
  // Anything else it sent (an approval, a pile, an amount) is the model reaching past its rules: refuse the whole answer.
  const extra = Object.keys(j).filter(k => !(MODEL_FIELDS as readonly string[]).includes(k))
  if (extra.length) return { ok: false as const, why: 'The model tried to change ' + extra.join(', ') + '. ' + 'Only Jon can do that; nothing was changed.' }
  return patchItem(id, patch, 'model', 'Claude, asked by ' + by)
}

/** New ask: Jon's words become a draft item (email or task). Nothing goes anywhere until his Yes. */
export async function newAsk(text: string, by: string) {
  const ask = str(text).trim().slice(0, 1500)
  if (!ask) return { ok: false as const, why: 'Say what you need done.' }
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return { ok: false as const, why: 'The AI key is not set.' }
  const brake = await budgetBlock('gm-desk-edit')
  if (brake) return { ok: false as const, why: brake }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const { model, fallback } = await modelPairFor('gm-desk-edit')
  const r = await anthropicMessages(key, { model, max_tokens: 1500, system: NEW_PROMPT, messages: [{ role: 'user', content: 'Today: ' + today + '\nJon: ' + maskSecrets(ask) }] }, fallback, 'gm-desk-edit')
  if (!r.ok) return { ok: false as const, why: 'Claude is busy. Your words are kept; try again.' }
  const a = readNewAsk(textOf(r.data))
  if (!a) return { ok: false as const, why: 'That could not be turned into a draft. Try saying it another way.' }
  const ins = check(await supabaseAdmin().from('gm_desk_items').insert({
    kind: a.kind, source_key: 'ask:' + crypto.randomUUID(), bucket: 'needs_you', title: a.title, sender: 'Your ask', what: a.what, todo: '', plan: a.plan,
    draft: { to: [], cc: [], subject: a.subject, body: a.body }, contacts: [], owner: a.kind === 'task' ? null : 'Jon', due: a.due, status: 'open',
    receipt: [{ at: nowIso(), by, what: 'asked: ' + maskSecrets(ask).slice(0, 200) }], last_msg_at: nowIso(),
  }).select('*'))
  return { ok: true as const, item: itemFromRow((ins.data as any[])[0]) }
}

/**
 * The chat box. Jon's words are saved FIRST, as a reminder for tomorrow, so nothing is lost if the model fails or the
 * budget brake is on. Then the model decides: a reminder (with its day), a tracker (with its questions), or a draft.
 * A day that has passed, or no day, becomes tomorrow and the line back says so.
 */
export async function chatAsk(text: string, by: string, openId?: string): Promise<{ ok: true; item: Item; line: string } | { ok: false; why: string }> {
  const ask = str(text).replace(/\s+/g, ' ').trim().slice(0, 1500)
  if (!ask) return { ok: false, why: 'Type what you need.' }
  const sb = supabaseAdmin()
  const today = etDay()
  const first = clampDue(null, today)
  const ins = check(await sb.from('gm_desk_items').insert({
    kind: 'reminder', source_key: 'chat:' + crypto.randomUUID(), bucket: 'needs_you', title: maskSecrets(ask).slice(0, 200), sender: 'Your ask',
    what: '', todo: '', plan: '', draft: null, contacts: [], owner: 'Jon', due: first.due, status: 'open',
    receipt: [{ at: nowIso(), by, what: 'asked: ' + maskSecrets(ask).slice(0, 200) }], last_msg_at: nowIso(),
  }).select('*'))
  const saved = itemFromRow((ins.data as any[])[0])
  const kept = (why: string) => ({ ok: true as const, item: saved, line: why + ' I kept it as a reminder for tomorrow: ' + saved.title })
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return kept('Claude is not set up.')
  const brake = await budgetBlock('gm-desk-edit')
  if (brake) return kept('Claude is paused for now.')
  const { model, fallback } = await modelPairFor('gm-desk-edit')
  // The item Jon has open, if any, so "send a note to Guillermo about this" knows what "this" is. Never a private one.
  const open = openId ? await itemById(openId).catch(() => null) : null
  const ctx = open && !open.private ? '\nOpen item: ' + maskSecrets([open.title, open.sender, open.what, open.todo].filter(Boolean).join(' · ')).slice(0, 600) : ''
  const r = await anthropicMessages(key, { model, max_tokens: 1500, system: CHAT_PROMPT, messages: [{ role: 'user', content: nowLineET() + '\nToday: ' + today + ctx + '\nJon: ' + maskSecrets(ask) }] }, fallback, 'gm-desk-edit')
  const a = r.ok ? readChat(textOf(r.data)) : null
  if (!a) return kept(r.ok ? 'I could not tell what that was.' : 'Claude did not answer.')
  let kind: Kind, row: Record<string, unknown>, due: string, defaulted: boolean
  if (a.type === 'draft') {
    const c = clampDue(a.ask.due, today); kind = a.ask.kind; due = c.due; defaulted = c.defaulted
    row = { kind, title: a.ask.title, what: a.ask.what, plan: a.ask.plan, draft: { to: [], cc: [], subject: a.ask.subject, body: a.ask.body }, owner: kind === 'task' ? null : 'Jon', due: a.ask.due ? due : null }
  } else if (a.type === 'slack') {
    kind = 'slack'; due = today; defaulted = false
    const plan = await slackPlanFor(a, open && !open.private ? [open.title, open.what, open.todo].join('\n') : '')
    row = { kind, bucket: 'needs_you', title: a.title, what: 'Slack note to ' + a.people.join(' and ') + ' in #' + plan.channel + '.', todo: 'Check it, then tap Send to Slack',
      plan: '', draft: { to: ['#' + plan.channel], cc: [], subject: '', body: a.bodyEn, slack: plan }, owner: 'Jon', due: today }
  } else if (a.type === 'tracker') {
    const c = clampDue(a.due, today); kind = 'tracker'; due = c.due; defaulted = c.defaulted
    const q = cleanQuestions(a.questions, [])
    row = { kind, title: a.title, what: a.what, due, questions: q.ok ? q.list : [] }
  } else {
    const c = clampDue(a.due, today); kind = 'reminder'; due = c.due; defaulted = c.defaulted
    row = { kind, title: a.title, due }
  }
  const up = check(await sb.from('gm_desk_items').update({ ...row, updated_at: nowIso() }).eq('id', saved.id).eq('updated_at', saved.updated_at).select('*'))
  if (!(up.data || []).length) return kept('It changed while I was reading it.')
  let item = itemFromRow((up.data as any[])[0])
  check(await sb.from('gm_desk_versions').insert({ item_id: item.id, by: 'Claude', changes: [{ field: 'title', before: saved.title, after: item.title }, { field: 'due', before: saved.due, after: item.due }] }))
  if (a.type === 'slack') {
    // What the desk checked before writing it: the work the note is about, read-only, on the item's receipt.
    const res = await lookUp([a.topic, a.bodyEn, open && !open.private ? open.title + '\n' + open.what : ''].join('\n')).catch(() => null)
    if (res) {
      const refs = res.openTasks.slice(0, 5).map(id => ({ kind: 'bz_task' as const, id }))
      const withRefs = refs.length && item.draft?.slack ? await sb.from('gm_desk_items').update({ draft: { ...item.draft, slack: { ...item.draft.slack, refs } }, updated_at: nowIso() }).eq('id', item.id).eq('updated_at', item.updated_at).select('*') : null
      if (withRefs && (withRefs.data || []).length) item = itemFromRow((withRefs.data as any[])[0])
      item = (await saveLookup(item, res).catch(() => null)) || item
    }
  }
  return { ok: true, item, line: chatLine(kind, item.title, item.due || due, defaulted && kind !== 'email' && kind !== 'task') }
}

/**
 * "Draft follow-up" on a tracker: one draft per person with only their open questions, skipping anyone already drafted
 * today. Drafts are ordinary desk items Jon edits and says yes to; sending stays off, so they go no further. The
 * tracker's next follow-up moves on by its every-N-days (working days only when set).
 */
export async function chaseTracker(id: string, by: string): Promise<{ ok: true; item: Item; drafts: Item[]; kept?: Item[] } | { ok: false; why: string; item?: Item }> {
  const it = await itemById(id)
  if (!it || it.kind !== 'tracker') return { ok: false, why: 'That tracker is gone.' }
  if (it.status !== 'open') return { ok: false, why: 'This tracker is closed.' }
  const today = etDay()
  const groups = chaseGroups(it.questions, today)
  if (!groups.length) return { ok: false, why: it.questions.some(q => !q.answer.trim()) ? 'Everyone with an open question already has a draft from today.' : 'Every question is answered.' }
  const sb = supabaseAdmin()
  const drafts: Item[] = []
  const kept: Item[] = []
  for (const g of groups) {
    const d = chaseDraft(it.title, g.who, g.questions)
    // One waiting draft per person: if one is still open, refresh it (unless Jon edited it) instead of making a twin.
    const { data: waiting } = check(await sb.from('gm_desk_items').select('*').like('source_key', chaseKey(it.id, g.who) + '%').in('status', [...CHASE_WAITING]).order('created_at', { ascending: false }).limit(1))
    const old = (waiting || [])[0] ? itemFromRow((waiting as any[])[0]) : null
    if (old) {
      const { count } = check(await sb.from('gm_desk_versions').select('id', { count: 'exact', head: true }).eq('item_id', old.id).eq('by', 'Jon'))
      // Approved (waiting to send) or edited by Jon: keep it as it is, and make no second one.
      if (!chaseRefreshable(old.status, count || 0)) { kept.push(old); continue }
      const draft = { ...(old.draft || { to: [], cc: [] }), subject: d.subject, body: d.body, at: nowIso() }
      const u = check(await sb.from('gm_desk_items').update({ draft, status: 'open', due: today, what: 'From your tracker "' + it.title.slice(0, 120) + '": ' + g.questions.length + ' open.', updated_at: nowIso() }).eq('id', old.id).eq('updated_at', old.updated_at).select('*'))
      if ((u.data || []).length) {
        check(await sb.from('gm_desk_versions').insert({ item_id: old.id, by: 'Claude', changes: [{ field: 'draft.body', before: old.draft?.body || '', after: d.body }] }))
        drafts.push(itemFromRow((u.data as any[])[0]))
      }
      continue
    }
    const r = await sb.from('gm_desk_items').insert({
      kind: 'email', source_key: chaseKey(it.id, g.who) + today, bucket: 'needs_you',
      title: 'Follow up with ' + g.who + ': ' + it.title.slice(0, 120), sender: 'Your ask', what: 'From your tracker "' + it.title.slice(0, 120) + '": ' + g.questions.length + ' open.',
      todo: 'Pick who it goes to, check it, then Yes.', plan: '', draft: { to: [], cc: [], subject: d.subject, body: d.body }, contacts: [], owner: 'Jon', due: today, status: 'open',
      receipt: [{ at: nowIso(), by, what: 'drafted from the tracker' }], last_msg_at: nowIso(),
    }).select('*')
    if (r.error && /duplicate|unique/i.test(str(r.error.message))) continue
    check(r)
    drafts.push(itemFromRow((r.data as any[])[0]))
  }
  const at = nowIso()
  const ids = new Set(groups.flatMap(g => g.questions.map(q => q.id)))
  const p = applyPatch('jon', it, { questions: it.questions.map(q => (ids.has(q.id) ? { ...q, drafted_at: at } : q)), due: addDays(today, it.follow_every, it.workdays) })
  if (!p.ok) return { ok: false, why: p.why, item: it }
  const s = await save(it, p.next, p.changes, by)
  return s.ok ? { ok: true, item: s.item, drafts, kept } : { ok: false, why: s.why, item: it }
}

/**
 * The scheduled run's part: every open tracker whose follow-up day has come gets its drafts made (or refreshed) and
 * lands in Needs you. Drafts only: sending stays off. At most 20 trackers a run.
 */
export async function chaseDue(by = 'Scheduled run'): Promise<{ trackers: number; drafts: number }> {
  const today = etDay()
  const { data } = check(await supabaseAdmin().from('gm_desk_items').select('*').eq('kind', 'tracker').eq('status', 'open').lte('due', today).limit(20))
  let n = 0, d = 0
  for (const it of ((data || []) as any[]).map(itemFromRow).filter(x => chaseDueNow(x, today))) {
    const x = await chaseTracker(it.id, by).catch(() => null)
    if (x && x.ok) { n++; d += x.drafts.length }
  }
  return { trackers: n, drafts: d }
}

export type DoneLine = { key: string; at: string; title: string; outcome: string; by: string; itemId: string | null; source: 'desk' | 'agent' | 'board' }
/** Completed: the desk's own log, plus agent jobs that ran live and board tasks marked done. Newest first. */
export async function completedList(search = ''): Promise<DoneLine[]> {
  const sb = supabaseAdmin()
  const q = str(search).replace(/[%_,()]/g, ' ').trim().slice(0, 80)
  let a = sb.from('gm_desk_log').select('id,at,item_id,title,outcome,by').is('undone_at', null).order('at', { ascending: false }).limit(200)
  // args are read on the server only to name the unit and the fields changed (opLine); no message text leaves here.
  const b = sb.from('agent_ops').select('id,op,args,requested_by,ran_at,created_at').eq('status', 'done').eq('dry', false).order('id', { ascending: false }).limit(300)
  let c = sb.from('agent_desk_tasks').select('id,title,agent,done_at,updated_at').eq('state', 'done').order('done_at', { ascending: false, nullsFirst: false }).limit(100)
  if (q) { a = a.ilike('title', '%' + q + '%'); c = c.ilike('title', '%' + q + '%') }
  const [ra, rb, rc, rl] = await Promise.all([a, b, c, sb.from('guesty_listings').select('id,nickname').limit(2000)])
  const nick = new Map(((rl.error ? [] : rl.data) || []).map((x: any) => [str(x.id), str(x.nickname)]))
  check(ra)
  const out: DoneLine[] = []
  for (const r of (ra.data || []) as any[]) out.push({ key: 'd' + r.id, at: str(r.at), title: str(r.title), outcome: str(r.outcome), by: str(r.by), itemId: r.item_id ? str(r.item_id) : null, source: 'desk' })
  // The other two are read only if they answer; the desk's own log never waits on them.
  const ql = q.toLowerCase()
  for (const r of (rb.error ? [] : rb.data || []) as any[]) {
    const a0 = r.args || {}
    const unit = nick.get(str(a0.listingId)) || str(a0.unit || a0.nickname || '')
    const l = opLine(str(r.op), a0, unit)
    const line: DoneLine = { key: 'o' + r.id, at: str(r.ran_at || r.created_at), title: l.title, outcome: l.outcome + 'Ran live, job ' + r.id + '.', by: str(r.requested_by || 'agent').slice(0, 60), itemId: null, source: 'agent' }
    if (ql && !(line.title + ' ' + line.outcome + ' ' + line.by).toLowerCase().includes(ql)) continue
    out.push(line)
  }
  for (const r of (rc.error ? [] : rc.data || []) as any[]) out.push({ key: 't' + r.id, at: str(r.done_at || r.updated_at), title: maskSecrets(str(r.title)).slice(0, 200), outcome: 'Marked done on the agent board.', by: str(r.agent || 'agent').slice(0, 60), itemId: null, source: 'board' })
  return out.filter(x => x.at).sort((x, y) => y.at.localeCompare(x.at)).slice(0, 300)
}

/** "The email it answers": the thread's last few messages, read from Gmail when Jon opens the item, masked, never stored. */
export async function threadFor(id: string): Promise<{ ok: true; mails: { from: string; at: string; body: string }[] } | { ok: false; why: string }> {
  const it = await itemById(id)
  if (!it) return { ok: false, why: 'That item is gone.' }
  if (it.private) return { ok: false, why: 'Private mail is not read here. Open it in Gmail.' }
  if (!it.source_key.startsWith('gmail:')) return { ok: true, mails: [] }
  const grant = await getGoogleReadGrant()
  if (!grant.email || !grant.granted) return { ok: false, why: 'Gmail read permission is off.' }
  const t = await accessTokenFor(grant.email)
  if (!t.token) return { ok: false, why: 'Google is not connected.' }
  const r = await gmailGet(t.token, '/threads/' + encodeURIComponent(it.source_key.slice(6)) + '?format=full')
  if (!r.ok) return { ok: false, why: 'Gmail answered ' + r.status + '.' }
  const all = (r.data?.messages || []) as any[]
  // The private list may have grown since this item was sorted: check it again on what Gmail says now.
  const priv = cleanPrivateList(await getSettingFresh<any>(PRIVATE_KEY, {}))
  if (isPrivateMail(it.sender, it.title, priv) || all.some(m => isPrivateMail(hdr(m, 'From'), hdr(all[0], 'Subject'), priv))) return { ok: false, why: 'Private mail is not read here. Open it in Gmail.' }
  const msgs = all.slice(-MSGS_TO_MODEL)
  return { ok: true, mails: msgs.map(m => ({ from: maskSecrets(hdr(m, 'From')).slice(0, 200), at: new Date(Number(m.internalDate) || 0).toISOString(), body: maskSecrets(bodyOf(m.payload)) })) }
}

// ── The mail run ─────────────────────────────────────────────────────────────────────────────────────────────────

type RunResult = { ok: true; preview: PreviewRow[]; drafted: number; held: number; covered: number; looked: number; made: number; updated: number; private: number; noise: number; machine: number; skipped: number; failed: number; failedIds: string[]; left: number; deferred: number; rechecked: number; recheckFailed: number; stopped?: string } | { ok: false; why: string }

async function callModel(task: 'gm-desk-sort' | 'gm-desk-audit' | 'gm-desk-draftcheck', system: string, content: string, max: number): Promise<string | null> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return null
  const blocked = await budgetBlock(task).catch(() => null)
  if (blocked) return null
  const { model, fallback } = await modelPairFor(task)
  const r = await anthropicMessages(key, { model, max_tokens: max, system, messages: [{ role: 'user', content }] }, fallback, task)
  return r.ok ? textOf(r.data) : null
}

const WORKERS = 5                                 // threads read at once
const LIST_CAP = 1000                             // thread ids listed per run (all received mail, not just the inbox)

/** Read Jon's received mail (inbox AND archived; threads changed since the last run, or the last `days`) and sort it. */
export type PreviewRow = { id: string; title: string; todo: string; draft: Item['draft']; held: boolean; facts: number; calendar: boolean }
export async function sortMail(opts: { by: string; days?: number; preview?: string[] } = { by: 'cron' }): Promise<RunResult> {
  // PREVIEW (GM thread 12-26): sort the named desk rows again and RETURN what the sorter would write, saving nothing to
  // the desk, so Jon can see real draft quality first. Owner only, at most PREVIEW_MAX rows, non-private only.
  const dry = Array.isArray(opts.preview)
  const grant = await getGoogleReadGrant()
  const mailbox = grant.email
  if (!mailbox || !grant.granted) return { ok: false, why: 'Jon\'s Google read permission is not on.' }
  const priv = cleanPrivateList(await getSettingFresh<any>(PRIVATE_KEY, {}))
  // Never sort without the private list: HR mail must be matched before any model sees it.
  if (!privateListReady(priv)) return { ok: false, why: 'The private-mail list is missing, so nothing was read.' }
  const legalRead = await legalSet()
  // Never sort without the legal list either: a hand-marked legal row must not reach the model (PR 621 pattern).
  if (!legalRead) return { ok: false, why: 'The legal list could not be read, so nothing was read.' }
  const legal = legalRead
  const t = await accessTokenFor(mailbox)
  if (!t.token) return { ok: false, why: 'Google is not connected for ' + mailbox + '.' }
  const token = t.token
  const st = await getSettingFresh<any>(DESK_KEY, {})
  // One read at a time: two quick taps, or a tap during the scheduled run, start one read.
  if (st?.runningSince && Date.now() - Date.parse(st.runningSince) < 290_000) return { ok: false, why: 'A refresh is already running. It will show here when it finishes.' }
  await setSetting(DESK_KEY, { ...(st || {}), runningSince: nowIso() }, opts.by)
  const days = Math.max(1, Math.min(14, Math.floor(Number(opts.days) || 0)))
  // A run that did not finish (the hourly AI limit, a read error) leaves a backfill mark, so later runs reach back to it.
  const back = st?.backfillSince ? Math.floor(Date.parse(st.backfillSince) / 1000) : 0
  const fromLast = st?.lastRunAt ? Math.floor(Date.parse(st.lastRunAt) / 1000) - 600 : Math.floor(Date.now() / 1000) - 7 * 86400
  const since = opts.days ? Math.floor(Date.now() / 1000) - days * 86400 : (back && back < fromLast ? back : fromLast)
  const startedAt = nowIso()
  // All received mail, not only the inbox: an archived thread with no reply is still open business.
  const q = '-in:chats -in:drafts -in:spam -in:trash -category:promotions -category:social after:' + since
  const ids: string[] = []
  let page = ''
  if (dry) {
    const { data: pr } = await supabaseAdmin().from('gm_desk_items').select('id,source_key,private').in('id', (opts.preview || []).slice(0, PREVIEW_MAX))
    for (const r of (pr || []) as any[]) if (!r.private && !legal.has(str(r.id)) && str(r.source_key).startsWith('gmail:')) ids.push(str(r.source_key).slice(6))
  } else do {
    const list = await gmailGet(token, '/threads?maxResults=500&q=' + encodeURIComponent(q) + (page ? '&pageToken=' + encodeURIComponent(page) : ''))
    if (!list.ok) { await setSetting(DESK_KEY, { ...(st || {}), runningSince: null }, opts.by); return { ok: false, why: list.status === 403 ? 'Gmail read permission is missing.' : 'Gmail answered ' + list.status + '.' } }
    for (const x of (list.data?.threads || []) as any[]) if (str(x.id)) ids.push(str(x.id))
    page = str(list.data?.nextPageToken)
  } while (page && ids.length < LIST_CAP)
  const sb = supabaseAdmin()
  const byKey = new Map<string, Item>()
  for (let i = 0; i < ids.length; i += 200) {
    const keys = ids.slice(i, i + 200).map(id => 'gmail:' + id)
    const { data: have } = check(await sb.from('gm_desk_items').select('*').in('source_key', keys))
    for (const r of (have || []) as any[]) byKey.set(str(r.source_key), itemFromRow(r))
  }
  const out = { ok: true as const, preview: [] as PreviewRow[], drafted: 0, held: 0, covered: 0, looked: 0, made: 0, updated: 0, private: 0, noise: 0, machine: 0, skipped: 0, failed: 0, failedIds: [] as string[], left: 0, deferred: 0, rechecked: 0, recheckFailed: 0, stopped: undefined as string | undefined }
  const started = Date.now()
  const nowLine = nowLineET()
  const fail = (id: string) => { out.failed++; if (out.failedIds.length < 20) out.failedIds.push(id) }

  // What Lighthouse itself sent in the window (email_log), so our own routes, runs and digests are filed with no model.
  // Only Lighthouse's own report sources count; owner onboarding, invoices and the like are real business.
  const ourFroms = new Set<string>(), sentAt = new Map<string, number[]>()
  {
    const { data: sent } = await sb.from('email_log').select('source,from_email,subject,sent_at').eq('ok', true).in('source', Array.from(OWN_REPORT_SOURCES)).gte('sent_at', new Date((since - 2 * 86400) * 1000).toISOString()).limit(5000)
    for (const r of (sent || []) as any[]) {
      const f = str(r.from_email).trim().toLowerCase(), k = sentKey(cleanSubject(str(r.subject))), t = Date.parse(str(r.sent_at))
      if (!f || !k || !Number.isFinite(t)) continue
      ourFroms.add(f); const l = sentAt.get(k) || []; l.push(t); sentAt.set(k, l)
    }
  }
  const lessons = await learned().catch(() => '')
  const done = new Set<string>()
  const people = new Set<string>()
  let aiStopped = false
  // The run's own count of model reads left this hour, taken fresh at the start. The shared spend check is cached for
  // 60 s, so five workers could pass it together (12-25: 70 reads went through against a limit of 40).
  const sp = await spendNow(true).catch(() => null)
  let aiLeft = sp ? Math.max(0, hourLimit('gm-desk-sort', sp.budget) - (sp.hour['gm-desk-sort'] || 0)) : 0
  let aiReads = 0
  const one = async (id: string, force = false) => {
    done.add(id)
    out.looked++
    const meta = await gmailGet(token, '/threads/' + encodeURIComponent(id) + '?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc')
    if (!meta.ok) return fail(id)
    const msgs = (meta.data?.messages || []) as any[]
    if (!msgs.length) return fail(id)
    const last = msgs[msgs.length - 1]
    const lastAt = new Date(Number(last.internalDate) || Date.now()).toISOString()
    const cur = byKey.get('gmail:' + id)
    // A recheck only updates a row that exists; it never inserts (12-25: the insert hit the unique key after both paid calls).
    if (deskWrite(!!cur, force) === 'skip') { out.skipped++; return }
    // Our own sent mail with nobody else in the thread: filed, no model. Runs before the unchanged check so rows
    // sorted before this rule are cleared too. Private still wins.
    if (dry && !cur) { out.skipped++; return }
    if (!cur?.private && isOurSentThread(msgs.map(m => ({ from: hdr(m, 'From'), at: Number(m.internalDate) || 0 })), cleanSubject(hdr(msgs[0], 'Subject')), ourFroms, sentAt, priv)) {
      if (dry || (cur && cur.bucket === 'notification' && cur.status === 'done')) { out.skipped++; return }
      // A row Jon acted on (approved, edited, or moved to a pile) keeps his choice.
      if (cur && (cur.status === 'ready' || (await hasEdits(cur.id)) || (await jonChose(cur.id, 'bucket')))) { out.skipped++; return }
      const subj = maskSecrets(cleanSubject(hdr(msgs[0], 'Subject'))).slice(0, 200)
      const row = { kind: 'email', source_key: 'gmail:' + id, sender: maskSecrets(hdr(last, 'From')).slice(0, 200), link: threadLink(id), last_msg_at: lastAt, updated_at: nowIso(), bucket: 'notification', title: subj, what: 'Sent by Lighthouse.', todo: '', plan: '', draft: null, private: false, audit: null, status: 'done' }
      const r = cur
        ? await sb.from('gm_desk_items').update({ ...row, receipt: [...cur.receipt, { at: nowIso(), by: 'Sorter', what: 'our own sent mail, filed' }].slice(-50) }).eq('id', cur.id)
        : await sb.from('gm_desk_items').insert({ ...row, contacts: [], receipt: [{ at: nowIso(), by: 'Sorter', what: 'our own sent mail, filed' }] })
      if (r.error) return fail(id)
      out.machine++; if (cur) out.updated++; else out.made++
      return
    }
    // Unchanged since we sorted it: nothing to do.
    if (!force && cur && cur.last_msg_at && Date.parse(cur.last_msg_at) >= Date.parse(lastAt)) { out.skipped++; return }
    const subject = cleanSubject(hdr(msgs[0], 'Subject'))
    const from = hdr(last, 'From')
    const froms = msgs.map(m => hdr(m, 'From'))
    const labels: string[] = Array.from(new Set(msgs.flatMap(m => (Array.isArray(m?.labelIds) ? m.labelIds : []) as string[])))
    const contacts = Array.from(new Set(msgs.flatMap(m => [...addressesIn(hdr(m, 'From')), ...addressesIn(hdr(m, 'To')), ...addressesIn(hdr(m, 'Cc'))])))
      .filter(a => a !== mailbox.toLowerCase()).slice(0, 30)
    const archived = archivedNoReply(last?.labelIds, from, mailbox)
    const base = { kind: 'email', source_key: 'gmail:' + id, sender: maskSecrets(from).slice(0, 200), contacts, link: threadLink(id), last_msg_at: lastAt, updated_at: nowIso() }
    let row: Record<string, unknown>
    let closeIt = false
    let factCount = 0, calRead = false
    let replaced: Item['draft'] = null
    // Once private, always private: a sender later dropping off the list never re-opens an item to the model.
    // Every From line counts, so a private sender anywhere in the thread keeps it from the model.
    if (cur && legal.has(cur.id)) {
      // Marked legal by hand: Jon's row stays as it is (title, draft, to-do). No model reads the new mail; a new
      // message from them reopens it with a note.
      if (dry) { out.skipped++; return }
      const r = await sb.from('gm_desk_items').update({ last_msg_at: lastAt, updated_at: nowIso(), ...(reopensOn(from, mailbox) ? { status: 'open', todo: 'New message since this was written. Read it in Gmail before using the draft.' } : {}) }).eq('id', cur.id)
      if (!r.error) out.updated++; else fail(id)
      return
    }
    // Legal mail never goes quiet: an Urgent row with a neutral title, the Gmail link and Done. Nothing reads it.
    if (isLegalRow(cur || {}) || froms.some(f => isLegalMail(f, subject))) {
      row = { ...base, bucket: 'needs_you', title: isLegalRow(cur || {}) ? cur!.title : legalTitle(from), what: '', todo: 'Open it in Gmail. Nothing here has read it.', plan: '', draft: null, private: true, audit: null, due: cur?.due || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()) }
      if (addressesIn(from).includes(mailbox.toLowerCase())) closeIt = true
      out.private++
    } else if (cur?.private || froms.some(f => isPrivateMail(f, subject, priv))) {
      row = { ...base, bucket: 'needs_you', title: 'Private email', what: '', todo: 'Open it in Gmail.', plan: '', draft: null, private: true, audit: null, due: null }
      // Jon answered last: nothing for him to do (headers only).
      if (addressesIn(from).includes(mailbox.toLowerCase())) closeIt = true
      out.private++
    } else if (isCodeMail(subject)) {
      // One-time codes and sign-in links: never shown, and the subject (which can hold the code) is not stored.
      row = { ...base, bucket: 'noise', title: CODE_TITLE, what: '', todo: '', plan: '', draft: null, private: false, audit: null }
      out.noise++
    } else if (cur && addressesIn(from).includes(mailbox.toLowerCase()) && cur.bucket === 'needs_you') {
      // Jon answered from his mail app and nobody has written since: it waits on them now. No model call.
      row = { ...base, bucket: 'waiting', todo: 'You replied. Waiting on them.', draft: cur.draft && !(await hasEdits(cur.id)) ? null : cur.draft }
    } else if (noiseByLabel(labels)) {
      row = { ...base, bucket: 'noise', title: maskSecrets(subject).slice(0, 200), what: '', todo: '', plan: '', private: false, audit: null }
      out.noise++
    } else if (froms.every(f => isMachineMail(f)) && isAccessAlert(subject, from)) {
      // Access and security alerts always show, with no model.
      row = { ...base, bucket: 'look_into', title: maskSecrets(subject).slice(0, 200), what: 'An access or security alert.', todo: 'Check it was you or someone you expect.', plan: '', private: false, audit: null }
      out.machine++
    } else if (froms.every(f => isMachineMail(f)) && !machineNeedsRead(subject)) {
      // System mail, by sender, no model. A long run of alerts in one thread is one item to look into.
      const bucket = machineBucket(msgs.length)
      row = { ...base, bucket, title: maskSecrets(subject).slice(0, 200), what: msgs.length > 1 ? msgs.length + ' automated messages in this thread.' : 'An automated message.', todo: bucket === 'look_into' ? 'See why this keeps alerting.' : '', plan: '', private: false, audit: null }
      out.machine++
    } else if (aiStopped) {
      // The AI limit stopped answering earlier in this run: leave this thread for the next run (not a failure), and
      // keep going through the threads that need no AI (12-25: one stop used to throw away the rest of a 1,000 scan).
      out.deferred++
      return
    } else if (aiLeft <= 0) {
      out.stopped = out.stopped || 'model'; aiStopped = true; out.deferred++
      return
    } else {
      // Taken before any await, so two workers can never both use the last read.
      aiLeft--
      // Every 10 reads the spend check is read fresh, so the daily automatic cap stops the run on time too.
      if (++aiReads % 10 === 0) bustBudgetCache()
      // Only the newest messages, one by one: a 98-message thread in one read was too big and was skipped silently.
      const tail = msgs.slice(-MSGS_TO_MODEL)
      const full = await Promise.all(tail.map(m => gmailGet(token, '/messages/' + encodeURIComponent(str(m.id)) + '?format=full')))
      if (full.some(f => !f.ok)) return fail(id)
      const fm = full.map(f => (f.ok ? f.data : null) as any)
      const thread = fm.map(m => '--- ' + etStamp(Number(m.internalDate) || 0) + ' · from ' + hdr(m, 'From') + ' · to ' + hdr(m, 'To') + (hdr(m, 'Cc') ? ' · cc ' + hdr(m, 'Cc') : '') + '\n' + bodyOf(m.payload)).join('\n\n')
      // Later mail on the same subject OR with the same person (any thread), so a matter answered elsewhere is not left
      // open. Each related thread shows its newest message's date, sender and snippet.
      const person = replyTarget(froms, mailbox)[0] || ''
      const terms = [subject.length >= 6 ? 'subject:"' + subject.replace(/"/g, '').slice(0, 80) + '"' : '', person ? 'from:' + person : '', person ? 'to:' + person : ''].filter(Boolean)
      let related = ''
      if (terms.length) {
        const rl = await gmailGet(token, '/threads?maxResults=6&q=' + encodeURIComponent('{' + terms.join(' ') + '} -in:chats -in:drafts after:' + Math.floor(Date.parse(lastAt) / 1000 - 3600)))
        const others = rl.ok ? ((rl.data?.threads || []) as any[]).filter(x => str(x.id) !== id).slice(0, 4) : []
        const lines: string[] = []
        for (const x of others) {
          // A private thread is never shown, however it was found: every From, its subject, and the desk's own flag.
          const known = byKey.get('gmail:' + str(x.id))
          if (known?.private || (known && legal.has(known.id))) continue
          const m = await gmailGet(token, '/threads/' + encodeURIComponent(str(x.id)) + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject')
          if (!m.ok) continue
          const rm = (m.data?.messages || []) as any[]
          const lm = rm.slice(-1)[0]
          if (!lm || !relatedSafe(rm.map(y => hdr(y, 'From')), hdr(rm[0], 'Subject'), priv)) continue
          if (!known) { const { data: pv } = await sb.from('gm_desk_items').select('id,private').eq('source_key', 'gmail:' + str(x.id)).maybeSingle(); if ((pv as any)?.private || legal.has(str((pv as any)?.id))) continue }
          if (Number(lm.internalDate) > Date.parse(lastAt) - 3600_000) lines.push(maskSecrets('- ' + etStamp(Number(lm.internalDate)) + ' · from ' + hdr(lm, 'From') + ': ' + str(lm.snippet || x.snippet).slice(0, 240)))
        }
        if (lines.length) related = '\n\nLater mail with the same person or subject, in OTHER threads (newest message of each):\n' + lines.join('\n')
      }
      const content = maskSecrets(nowLine + '\nMailbox owner: ' + mailbox + '\nSubject: ' + subject + '\nGmail labels: ' + labels.join(', ') + (archived ? '\nThis thread was archived and Jon has not replied.' : '') + '\nMessages in thread: ' + msgs.length + '\n\nThread (newest last):\n' + thread + related)
      // LOOK UP FIRST (Jon 12-26): what Lighthouse already knows about these people, and Jon's own earlier mail with
      // them, so the draft arrives finished. Private threads never got this far; earlier mail is private-checked too.
      const { facts, team, calendar } = await gatherFacts({ contacts, text: subject + '\n' + thread, mailbox, skipItem: cur?.id, skipIds: legal })
      let earlier = ''
      if (person) {
        const el = await gmailGet(token, '/threads?maxResults=4&q=' + encodeURIComponent('from:me to:' + person + ' -in:chats -in:drafts before:' + Math.floor(Date.parse(lastAt) / 1000)))
        const ex = el.ok ? ((el.data?.threads || []) as any[]).filter(t => str(t.id) !== id).slice(0, 3) : []
        const ml: string[] = []
        for (const t of ex) {
          const known = byKey.get('gmail:' + str(t.id)); if (known?.private || (known && legal.has(known.id))) continue
          const m = await gmailGet(token, '/threads/' + encodeURIComponent(str(t.id)) + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject')
          if (!m.ok) continue
          const rm = (m.data?.messages || []) as any[]
          if (!relatedSafe(rm.map(y => hdr(y, 'From')), hdr(rm[0], 'Subject'), priv)) continue
          if (!known) { const { data: pv } = await sb.from('gm_desk_items').select('id,private').eq('source_key', 'gmail:' + str(t.id)).maybeSingle(); if ((pv as any)?.private || legal.has(str((pv as any)?.id))) continue }
          const mine = rm.filter(y => addressesIn(hdr(y, 'From')).includes(mailbox.toLowerCase())).slice(-1)[0]
          if (mine) ml.push('M' + (ml.length + 1) + ': ' + etStamp(Number(mine.internalDate)) + ' · "' + cleanSubject(hdr(rm[0], 'Subject')).slice(0, 80) + '": ' + str(mine.snippet).slice(0, 240))
        }
        if (ml.length) earlier = '\n\nJon\'s earlier mail with this person (his own words; match his tone and anything he already decided):\n' + maskSecrets(ml.join('\n'))
      }
      const allowed = Array.from(new Set([...contacts, ...team.map(t => t.email)]))
      factCount = facts ? facts.split('\n').length : 0; calRead = !!calendar
      const extra = (facts ? '\n\nFacts from Lighthouse (tag them in "sources"):\n' + facts : '\n\nFacts from Lighthouse: none found.') + earlier
        + '\n\n' + (calendar ? "Jon's calendar, busy times (ET), next 10 days: " + calendar : "Jon's calendar: not read. Do not offer or accept a time.")
        + (team.length ? '\n\nTeam (ask the right one when a fact is missing):\n' + team.map(t => '- ' + t.name + ' <' + t.email + '>' + (t.covers ? ': ' + t.covers : '')).join('\n') : '')
        + '\n\nAddresses you may use: ' + allowed.join(', ')
      // The sorter learns from Jon's corrections; the checker stays blind to them, so it is still a second opinion.
      const [a, b] = await Promise.all([callModel('gm-desk-sort', SORT_PROMPT, content + extra + lessons, 1600), callModel('gm-desk-audit', AUDIT_PROMPT, content, 200)])
      const s = a ? readSort(a, subject, allowed) : null
      if (!s) { out.stopped = out.stopped || 'model'; aiStopped = true; out.deferred++; return }
      const set = settle(s.bucket, b ? readAudit(b) : null)
      // THE DRAFT CHECK: a second read of the draft against the thread and the facts. No pass (or no check) = no draft.
      let draft: Item['draft'] = null, held = ''
      if (s.draft) {
        const c = await callModel('gm-desk-draftcheck', DRAFT_CHECK_PROMPT, content + extra + '\n\nDRAFT TO CHECK:\n' + s.draft, 300)
        const chk = c ? readDraftCheck(c) : null
        if (draftPasses(s.draft, chk)) {
          const to = s.to.length ? s.to : replyTarget(froms, mailbox)
          draft = { to, cc: s.cc.filter(x => !to.includes(x)), subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject, body: s.draft, at: nowIso() }
          out.drafted++
        } else { held = heldLine(chk, s.decide || s.todo); out.held++ }
      }
      const todo = held || s.decide || s.todo
      row = { ...base, kind: s.bill ? 'bill' : 'email', bucket: set.bucket, audit: set.audit, title: s.title, what: (archived ? ARCHIVED_NOTE + ' ' : '') + s.what, todo, plan: s.plan, private: false }
      if (s.due && !(cur && (await jonChose(cur.id, 'due')))) row.due = s.due
      // A draft Jon (or an edit he asked for) already changed is his: a new message updates the summary, not his words.
      // An existing draft someone edited (GM thread 12-26: the to-do must always describe the draft that is showing):
      // - a recheck keeps it, and keeps the to-do and plan that went with it;
      // - a NEW message from them: Jon's own words stay, marked "written before their last reply", with the new draft
      //   one tap away; a draft Claude rewrote is replaced, and the old one is saved as a version (Undo brings it back).
      if (dry || !cur || !cur.draft || !(await hasEdits(cur.id))) row.draft = draft
      // A recheck, or Jon (or a machine) wrote last: nothing new from them, so the edited draft and its to-do stand.
      else if (force || !reopensOn(from, mailbox)) { row.draft = cur.draft; row.todo = cur.todo; row.plan = cur.plan }
      else if (await jonTyped(cur.id)) {
        const { fresh: _f, before: _b, ...mine } = cur.draft
        row.draft = { ...mine, before: lastAt, ...(draft ? { fresh: { to: draft.to, cc: draft.cc, subject: draft.subject, body: draft.body, at: draft.at } } : {}) }
        row.todo = 'Written before their last reply. ' + (draft ? 'A new draft answers it: tap "Use the new draft" to swap, or keep yours.' : 'Check your draft against what they said.')
        row.plan = cur.plan
      } else {
        row.draft = draft
        replaced = cur.draft
      }
      if (!force && person) people.add(person)
    }
    if (dry) {
      // Preview: report what would be written, write nothing. Private rows report only that they stay private.
      if (cur && out.preview.length < PREVIEW_MAX) out.preview.push(row.private ? { id: cur.id, title: 'Private email', todo: '', draft: null, held: false, facts: 0, calendar: false }
        : { id: cur.id, title: str(row.title || cur.title), todo: str(row.todo ?? cur.todo), draft: (row.draft as Item['draft']) ?? null, held: /^No draft yet/.test(str(row.todo)), facts: factCount, calendar: calRead })
      return
    }
    if (cur) {
      // A pile Jon chose stays on a recheck; a NEWER message may move it again.
      if (force && (await jonChose(cur.id, 'bucket'))) delete row.bucket
      // A newer message reopens anything closed (Done, Later, Approved, No, Given); a recheck never reopens.
      // ...but only when the newest message is from a PERSON: a machine mail or Jon's own reply never reopens it.
      const reopen = !force && reopensOn(from, mailbox) && (cur.status === 'done' || cur.status === 'snoozed' || cur.status === 'ready' || cur.status === 'no' || cur.status === 'given')
      const note = force ? 'checked again against today\'s date' : cur.status === 'ready' ? 'a new reply came in after you approved; approval taken back, check the draft' : 'new message, sorted again'
      const r = await sb.from('gm_desk_items').update({ ...row, status: closeIt ? 'done' : reopen ? 'open' : cur.status, receipt: [...cur.receipt, { at: nowIso(), by: 'Sorter', what: replaced ? 'new message: new draft; the earlier one is saved (Undo brings it back)' : note }].slice(-50) }).eq('id', cur.id)
      if (!r.error) out.updated++; else fail(id)
      // The replaced draft is one Undo away: a version holding the old words and the new.
      if (!r.error && replaced) {
        const nd = (row.draft || null) as Item['draft']
        await sb.from('gm_desk_versions').insert({ item_id: cur.id, by: 'Sorter', changes: [{ field: 'draft.body', before: replaced.body, after: nd?.body || '' }, { field: 'draft.to', before: replaced.to, after: nd?.to || [] }, { field: 'draft.cc', before: replaced.cc, after: nd?.cc || [] }, { field: 'draft.subject', before: replaced.subject, after: nd?.subject || '' }] })
      }
    } else {
      const r = await sb.from('gm_desk_items').insert({ ...row, status: closeIt ? 'done' : 'open', receipt: [{ at: nowIso(), by: 'Sorter', what: 'sorted' }] })
      if (!r.error) out.made++; else fail(id)
    }
  }

  let next = 0
  const worker = async () => {
    while (next < ids.length) {
      if (Date.now() - started > 240_000) { out.stopped = out.stopped || 'time'; return }
      // After an AI stop the scan goes on: unchanged threads are skipped and no-AI threads are still sorted; the rest
      // are deferred to the next run (the backfill mark stays because the run was not clean).
      const id = ids[next++]
      try { await one(id, dry) } catch { fail(id) }
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, worker))
  out.left = Math.max(0, ids.length - next)
  if (dry) {
    // Release the lock only; no recheck, no tidy-up, and lastRunAt / backfill marks stay as they were.
    const st3 = await getSettingFresh<any>(DESK_KEY, {})
    await setSetting(DESK_KEY, { ...(st3 || st || {}), runningSince: null }, opts.by)
    return out
  }
  // Then the daily recheck: open drafts and due dates sorted on an earlier day are read again against today.
  // Its rows are loaded into byKey first (they are usually not in today's Gmail list), each thread is tried at most
  // once a day, and a recheck failure never holds back lastRunAt (12-25 hotfix).
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const tried = recheckTriedToday(st?.recheckTried, today)
  if (!out.stopped) {
    const { data: open } = await sb.from('gm_desk_items').select('*').eq('status', 'open').eq('private', false).like('source_key', 'gmail:%').order('updated_at', { ascending: true }).limit(200)
    const rows = ((open || []) as any[]).map(itemFromRow).filter(r => !legal.has(r.id))
    const again = recheckPick(rows, today, { people, done, tried, senderAddrs: addressesIn })
    for (const it of rows) if (again.includes(it.source_key.slice(6))) byKey.set(it.source_key, it)
    // Every failure in this phase is a recheck's (the first pass has finished), so it is moved off out.failed after.
    const f0 = out.failed, u0 = out.updated, s0 = out.stopped
    let k = 0
    const reworker = async () => {
      while (k < again.length) {
        if (Date.now() - started > 240_000 || aiStopped) return
        const id = again[k++]
        tried[id] = today
        try { await one(id, true) } catch { fail(id) }
      }
    }
    await Promise.all(Array.from({ length: WORKERS }, reworker))
    out.rechecked = out.updated - u0
    out.recheckFailed = out.failed - f0
    out.failed = f0
    out.stopped = s0
  }
  if (page) out.stopped = out.stopped || 'more'
  // ONE DRAFT PER PERSON (Jon 12-26): of the open drafts to the same person, the newest keeps its draft; the others say
  // they are covered there. A draft Jon edited is his and is never cleared.
  try {
    const { data: od } = await sb.from('gm_desk_items').select('*').eq('status', 'open').eq('private', false).not('draft', 'is', null).limit(300)
    const rows = ((od || []) as any[]).map(itemFromRow).filter(r => !legal.has(r.id))
    const byId = new Map(rows.map(r => [r.id, r]))
    for (const c of coveredDrafts(rows)) {
      const r = byId.get(c.id), by = byId.get(c.by); if (!r || !by || (await hasEdits(r.id))) continue
      const u = await sb.from('gm_desk_items').update({ draft: null, todo: 'Covered by your reply on "' + by.title.slice(0, 80) + '".', receipt: [...r.receipt, { at: nowIso(), by: 'Sorter', what: 'draft folded into the reply to the same person' }].slice(-50) }).eq('id', r.id).eq('status', 'open')
      if (!u.error) out.covered++
    }
  } catch { /* a display tidy-up: never fails the run */ }
  // Only move the mark when every thread was read, so a stopped or failed run picks up the rest next time.
  const clean = !out.stopped && out.failed === 0
  const sinceIso = new Date(since * 1000).toISOString()
  const st2 = await getSettingFresh<any>(DESK_KEY, {})   // re-read: Jon may have turned the schedule on during the run
  await setSetting(DESK_KEY, { ...(st2 || st || {}), runningSince: null, recheckTried: tried, backfillSince: clean ? null : (st?.backfillSince && Date.parse(st.backfillSince) < since * 1000 ? st.backfillSince : sinceIso), ...(clean ? { lastRunAt: startedAt } : {}), lastRun: { rechecked: out.rechecked, recheckFailed: out.recheckFailed, failedIds: out.failedIds, at: startedAt, by: opts.by, looked: out.looked, made: out.made, updated: out.updated, failed: out.failed, left: out.left, deferred: out.deferred, stopped: out.stopped || null } }, opts.by)
  return out
}

/** Jon's corrections, newest first: pile moves, No with a reason, and his own draft wording. Never private items. */
async function learned(): Promise<string> {
  const sb = supabaseAdmin()
  const { data: vs } = await sb.from('gm_desk_versions').select('item_id,by,changes,at').is('undone_at', null).order('id', { ascending: false }).limit(300)
  const mine = ((vs || []) as any[]).filter(v => !/^Claude|^Sorter/.test(str(v.by)))
  if (!mine.length) return ''
  const ids = Array.from(new Set(mine.map(v => str(v.item_id)))).slice(0, 100)
  const { data: its } = await sb.from('gm_desk_items').select('id,sender,title,private,reason,draft').in('id', ids)
  const legal = await legalSet()
  if (!legal) return ''
  const byId = new Map(((its || []) as any[]).filter(i => !i.private && !legal.has(str(i.id))).map(i => [str(i.id), { ...i, had_draft: !!i.draft }]))
  const out: Lesson[] = []
  let wording = 0
  for (const v of mine) {
    const it = byId.get(str(v.item_id))
    if (!it) continue
    for (const c of (v.changes || []) as any[]) {
      if (c.field === 'bucket') out.push({ kind: 'pile', sender: str(it.sender), title: str(it.title), from: str(c.before), to: str(c.after) })
      else if (c.field === 'status' && c.after === 'done' && it.had_draft) out.push({ kind: 'done', sender: str(it.sender), title: str(it.title) })
      else if (c.field === 'status' && c.after === 'no' && str(it.reason).trim()) out.push({ kind: 'no', sender: str(it.sender), title: str(it.title), text: str(it.reason) })
      else if (c.field === 'draft.body' && wording < 3 && str(c.after).trim()) { wording++; out.push({ kind: 'wording', sender: str(it.sender), title: str(it.title), text: str(c.after) }) }
    }
    if (out.length >= 20) break
  }
  return lessonLines(out)
}

/** Is there a message on the thread newer than the one the item was sorted from? A read error counts as "yes", so Yes
 *  never goes through on a thread we could not check. */
async function newerMessage(threadId: string, lastMsgAt: string | null): Promise<boolean> {
  const grant = await getGoogleReadGrant()
  if (!grant.email || !grant.granted) return true
  const t = await accessTokenFor(grant.email)
  if (!t.token) return true
  const meta = await gmailGet(t.token, '/threads/' + encodeURIComponent(threadId) + '?format=minimal')
  if (!meta.ok) return true
  const msgs = (meta.data?.messages || []) as any[]
  const last = Number(msgs[msgs.length - 1]?.internalDate) || 0
  return !!lastMsgAt && last > Date.parse(lastMsgAt) + 1000
}

async function hasEdits(itemId: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('gm_desk_versions').select('changes').eq('item_id', itemId).is('undone_at', null).limit(50)
  return ((data || []) as any[]).some(v => (v.changes || []).some((c: any) => str(c.field).startsWith('draft.')))
}
/** Rows marked legal by hand (setting, never the repo). Read fresh every time; null = the read failed (fail closed). */
async function legalSet(): Promise<Set<string> | null> {
  return readLegalIds(() => supabaseAdmin().from('app_settings').select('value').eq('key', LEGAL_IDS_KEY).limit(1))
}
/** True when the row may be legal: on the list, or the list could not be read. */
async function maybeLegal(id: string): Promise<boolean> {
  const l = await legalSet()
  return !l || l.has(id)
}
/** A draft edit Jon typed himself (not Claude, not the Sorter). */
async function jonTyped(itemId: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('gm_desk_versions').select('by,changes').eq('item_id', itemId).is('undone_at', null).limit(50)
  return ((data || []) as any[]).some(v => !/^(Claude|Sorter)/.test(str(v.by)) && (v.changes || []).some((c: any) => str(c.field).startsWith('draft.')))
}
/** "Use the new draft": the sorter's draft for their newest message replaces Jon's earlier one (saved as a version). */
export async function useFreshDraft(id: string, by: string): Promise<{ ok: true } | { ok: false; why: string }> {
  const it = await itemById(id)
  if (!it || it.private || !it.draft?.fresh) return { ok: false, why: 'There is no new draft on this item.' }
  const f = it.draft.fresh
  const next: Item = { ...it, draft: { to: f.to, cc: f.cc, subject: f.subject, body: f.body, at: f.at || nowIso() }, todo: it.todo.replace(/^Written before their last reply\.[^.]*\.\s*/, '') || 'Copy the reply and send it in Gmail.' }
  const changes: Change[] = [{ field: 'draft.body', before: it.draft.body, after: f.body }, { field: 'draft.to', before: it.draft.to, after: f.to }, { field: 'draft.cc', before: it.draft.cc, after: f.cc }, { field: 'draft.subject', before: it.draft.subject, after: f.subject }]
  const r = await save(it, next, changes, by)
  if (!r.ok) return r
  await supabaseAdmin().from('gm_desk_items').update({ todo: next.todo }).eq('id', id)
  return { ok: true }
}
async function jonChose(itemId: string, field: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('gm_desk_versions').select('by,changes').eq('item_id', itemId).is('undone_at', null).limit(50)
  return ((data || []) as any[]).some(v => !/^Claude/.test(str(v.by)) && (v.changes || []).some((c: any) => c.field === field))
}


// ── Slack notes (Jon 2026-12-29). Rules and reasons: lib/gm-desk-rules.ts, "Slack notes from the chat box". ──────────

const SLACK_PEOPLE_KEY = 'gm_desk_slack_people'   // { aliases: { "ronnie": "U..." } } — Jon's names for people; kept out of the repo

/** Who and where: the people against the Slack directory (aliases first), the channel by name, else the team room. */
async function slackPlanFor(a: { people: string[]; channel: string; bodyEn: string; bodyEs: string }, _context: string): Promise<SlackPlan> {
  const { getDirectory } = await import('./slack')
  const dir = await getDirectory().catch(() => ({ users: [], channels: [] } as any))
  const set = await getSettingFresh<any>(SLACK_PEOPLE_KEY, {}).catch(() => ({}))
  const aliases: Record<string, string> = {}
  for (const [k, v] of Object.entries((set && set.aliases) || {})) aliases[String(k).toLowerCase()] = String(v)
  const users = ((dir.users || []) as any[]).filter(u => !u.guest).map(u => ({ id: str(u.id), name: str(u.name) }))
  const name = a.channel || SLACK_DEFAULT_CHANNEL
  const ch = ((dir.channels || []) as any[]).find(c => str(c.name).toLowerCase() === name) || null
  return slackPlanOf({
    channel: name, channelId: ch && ch.isMember !== false ? str(ch.id) : null, people: a.people.map(p => matchPerson(p, users, aliases)),
    en: a.bodyEn, es: needsSpanish(name) ? a.bodyEs : '', refs: [], state: 'draft', opId: null, ts: null, note: ch && ch.isMember === false ? 'The Eve bot is not in #' + name + ' yet.' : '', at: null,
  })
}

async function saveSlack(it: Item, plan: SlackPlan, extra: Record<string, unknown>, what: string, by: string): Promise<{ ok: true; item: Item } | { ok: false; why: string }> {
  const at = nowIso()
  const receipt = [...it.receipt, { at, by, what }].slice(-50)
  const r = check(await supabaseAdmin().from('gm_desk_items').update({ draft: { ...it.draft, slack: plan }, receipt, updated_at: at, ...extra }).eq('id', it.id).eq('updated_at', it.updated_at).select('*'))
  const row = ((r.data || []) as any[])[0]
  return row ? { ok: true, item: itemFromRow(row) } : { ok: false, why: 'It changed while you were looking at it. It has been reloaded.' }
}

/**
 * Send to Slack: Jon's press. Queues ONE agent_ops slack_post (the Eve bot, every agent-post check at run time, within
 * five minutes). Nothing else posts from the desk. The item moves to In progress until the post is in or refused.
 */
export async function slackSend(id: string, by: string): Promise<{ ok: true; item: Item } | { ok: false; why: string; item?: Item }> {
  const it = await itemById(id)
  if (!it) return { ok: false, why: 'That item is gone.' }
  const plan = it.draft?.slack
  if (it.kind !== 'slack' || !plan) return { ok: false, why: 'This is not a Slack note.', item: it }
  if (plan.state === 'queued' || plan.state === 'posted') return { ok: false, why: plan.state === 'posted' ? 'It is already in Slack.' : 'It is already on its way.', item: it }
  const why = slackProblem(it)
  if (why) return { ok: false, why, item: it }
  const body = str(it.draft?.body).trim()
  const { cleanArgs } = await import('./agent-ops-rules')
  const args = { channel: plan.channelId, text: slackPostText(plan, body), threadTs: null, agent: SLACK_AGENT, now: true, refs: slackRefs(plan, body) }
  const c = cleanArgs('slack_post', args)
  if (!c.ok) return { ok: false, why: 'Slack would not take it: ' + c.error, item: it }
  const ins = await supabaseAdmin().from('agent_ops').insert({ op: 'slack_post', args, dry: false, requested_by: 'gm-desk:' + by }).select('id')
  const opId = Number(((ins.data || []) as any[])[0]?.id)
  if (ins.error || !opId) return { ok: false, why: 'It could not be queued just now. Nothing was posted.', item: it }
  return saveSlack(it, { ...plan, state: 'queued', opId, note: '', at: nowIso() }, { status: 'open', bucket: 'waiting', owner: 'Eve bot' }, 'queued for #' + plan.channel + ' (Send to Slack)', by)
}

/** Read what became of the queued post and say so on the item. A held or failed post comes back to For you. */
export async function slackRefresh(it: Item): Promise<Item> {
  const plan = it.draft?.slack
  if (it.kind !== 'slack' || !plan || !plan.opId || (plan.state !== 'queued' && plan.state !== 'deleting')) return it
  const { data } = await supabaseAdmin().from('agent_ops').select('status,result').eq('id', plan.opId).maybeSingle()
  const got = slackFromOp(data as any)
  if (!got) return it
  if (plan.state === 'deleting') {
    const gone = got.state === 'posted' || got.state === 'deleted'
    const s = await saveSlack(it, { ...plan, state: gone ? 'deleted' : 'posted', note: gone ? '' : 'The delete did not go through: ' + got.note }, gone ? { status: 'done' } : {}, gone ? 'deleted from Slack' : 'delete failed', 'Slack')
    return s.ok ? s.item : it
  }
  const extra = got.state === 'posted' ? {} : { status: 'failed', bucket: 'needs_you', owner: 'Jon' }
  const s = await saveSlack(it, { ...plan, state: got.state, ts: got.ts, note: got.note }, extra, got.state === 'posted' ? 'posted in #' + plan.channel : (got.state === 'held' ? 'held: ' : 'not posted: ') + got.note.slice(0, 160), 'Slack')
  return s.ok ? s.item : it
}

/** Delete from Slack: the bot's own post, through the agent_ops slack_delete (its own message only, checked at run time). */
export async function slackDelete(id: string, by: string): Promise<{ ok: true; item: Item } | { ok: false; why: string; item?: Item }> {
  const it = await itemById(id)
  const plan = it?.draft?.slack
  if (!it || !plan || plan.state !== 'posted' || !plan.ts || !plan.channelId) return { ok: false, why: 'There is no post of this note to delete.', item: it || undefined }
  const args = { channel: plan.channelId, ts: plan.ts, threadTs: null, agent: SLACK_AGENT }
  const ins = await supabaseAdmin().from('agent_ops').insert({ op: 'slack_delete', args, dry: false, requested_by: 'gm-desk:' + by }).select('id')
  const opId = Number(((ins.data || []) as any[])[0]?.id)
  if (ins.error || !opId) return { ok: false, why: 'The delete could not be queued just now.', item: it }
  return saveSlack(it, { ...plan, state: 'deleting', opId }, {}, 'asked to delete it from Slack', by)
}

/** Redo Spanish: the Spanish half from the English as it stands now (Jon edited it). Shown before anything posts. */
export async function slackSpanish(id: string, by: string): Promise<{ ok: true; item: Item } | { ok: false; why: string; item?: Item }> {
  const it = await itemById(id)
  const plan = it?.draft?.slack
  if (!it || !plan) return { ok: false, why: 'This is not a Slack note.' }
  const body = str(it.draft?.body).trim()
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return { ok: false, why: 'Claude is not set up.', item: it }
  const brake = await budgetBlock('gm-desk-edit')
  if (brake) return { ok: false, why: brake, item: it }
  const { model, fallback } = await modelPairFor('gm-desk-edit')
  const r = await anthropicMessages(key, { model, max_tokens: 800, system: 'Translate this short Slack note for a cleaning and maintenance team into plain, friendly Spanish. Keep names, unit names and times exactly. Return ONLY the Spanish text.', messages: [{ role: 'user', content: maskSecrets(body) }] }, fallback, 'gm-desk-edit')
  const es = r.ok ? cleanNote(textOf(r.data)) : ''
  if (!es) return { ok: false, why: 'Claude did not answer. Try again.', item: it }
  return saveSlack(it, { ...plan, en: body, es }, {}, 'Spanish redone from the edit', by)
}

/** Look it up now, on Jon's tap (any item that is not private). */
export async function lookNow(id: string): Promise<{ ok: true; item: Item } | { ok: false; why: string }> {
  const it = await itemById(id)
  if (!it) return { ok: false, why: 'That item is gone.' }
  if (it.private) return { ok: false, why: 'Private mail is never looked up.' }
  const res = await lookUp([it.title, it.what, it.todo, it.sender].join('\n')).catch(() => null)
  if (!res) return { ok: false, why: 'The look-up did not answer. Try again.' }
  const saved = await saveLookup(it, res).catch(() => null)
  return saved ? { ok: true, item: saved } : { ok: false, why: 'It changed while I was looking. Try again.' }
}
