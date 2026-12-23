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
import { budgetBlock } from './ai-budget'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { getGoogleReadGrant } from './google-read'
import { gmailGet, hdr, bodyOf } from './boards'
import { threadLink, cleanSubject } from './boards-rules'
import {
  AUDIT_PROMPT, EDIT_PROMPT, SORT_PROMPT, NEW_PROMPT, readNewAsk, addressesIn, applyPatch, cleanPrivateList, isPrivateMail, itemFromRow, maskSecrets, noiseByLabel,
  parseJson, readAudit, readSort, receiptFor, rowPatch, settle, sortItems, undoPatch, MODEL_FIELDS,
  type Item, type Version, type Change,
} from './gm-desk-rules'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const nowIso = () => new Date().toISOString()
export const DESK_KEY = 'gm_desk'                 // { on: boolean, lastRunAt: string | null }
export const PRIVATE_KEY = 'gm_desk_private'      // { senders: string[], words: string[] } — kept out of the repo
const MAX_THREADS = 25                            // per run
const MSGS_TO_MODEL = 4                           // newest messages of a thread the model reads

export class DeskNotReady extends Error { needsMigration = true }
const check = <T extends { error: any }>(r: T): T => {
  if (r.error) {
    const m = str(r.error?.message)
    if (/gm_desk_(items|versions)/.test(m) && /does not exist|schema cache|relation/i.test(m)) throw new DeskNotReady('The GM desk tables are not set up yet (migration 257).')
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
  return sortItems(((data || []) as any[]).map(itemFromRow))
}
export async function itemById(id: string): Promise<Item | null> {
  const { data } = check(await supabaseAdmin().from('gm_desk_items').select('*').eq('id', id).maybeSingle())
  return data ? itemFromRow(data) : null
}
export async function versionsFor(id: string): Promise<Version[]> {
  const { data } = check(await supabaseAdmin().from('gm_desk_versions').select('id,item_id,at,by,changes,undone_at').eq('item_id', id).order('id', { ascending: false }).limit(50))
  return ((data || []) as any[]).map(r => ({ id: Number(r.id), item_id: str(r.item_id), at: str(r.at), by: str(r.by), changes: Array.isArray(r.changes) ? r.changes : [], undone_at: r.undone_at ? str(r.undone_at) : null }))
}
export async function deskState(): Promise<{ on: boolean; lastRunAt: string | null; mailbox: string | null; granted: boolean }> {
  const s = await getSetting<any>(DESK_KEY, {})
  const g = await getGoogleReadGrant()
  return { on: s?.on === true, lastRunAt: s?.lastRunAt ? str(s.lastRunAt) : null, mailbox: g.email, granted: g.granted && g.scopes.some(x => x.endsWith('gmail.readonly')) }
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
  return { ok: true, item: itemFromRow((r.data as any[])[0]) }
}

export async function patchItem(id: string, patch: Record<string, unknown>, actor: 'jon' | 'model', by: string, expect?: string) {
  const it = await itemById(id)
  if (!it) return { ok: false as const, why: 'That item is gone.' }
  // A second Yes on an item already approved does nothing (two taps, or two devices).
  if (actor === 'jon' && patch.status === 'ready' && it.status === 'ready' && Object.keys(patch).length === 1) return { ok: true as const, item: it }
  // Two devices: a change carries the version it was made on. If the item moved since, refuse and show the new one.
  if (expect && expect !== it.updated_at) return { ok: false as const, why: 'This changed on another screen. Here is the latest; check it and try again.', item: it }
  if (it.private && actor === 'model') return { ok: false as const, why: 'Private items are never sent to a model.' }
  const r = applyPatch(actor, it, patch)
  if (!r.ok) return r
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
  if (it.private) return { ok: false as const, why: 'Private items are never sent to a model. Edit it by hand.' }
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

type RunResult = { ok: true; looked: number; made: number; updated: number; private: number; noise: number; skipped: number; stopped?: string } | { ok: false; why: string }

async function callModel(task: 'gm-desk-sort' | 'gm-desk-audit', system: string, content: string, max: number): Promise<string | null> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key || await budgetBlock(task)) return null
  const { model, fallback } = await modelPairFor(task)
  const r = await anthropicMessages(key, { model, max_tokens: max, system, messages: [{ role: 'user', content }] }, fallback, task)
  return r.ok ? textOf(r.data) : null
}

/** Read Jon's inbox (threads changed since the last run) and sort them onto the desk. */
export async function sortMail(opts: { by: string; max?: number } = { by: 'cron' }): Promise<RunResult> {
  const grant = await getGoogleReadGrant()
  const mailbox = grant.email
  if (!mailbox || !grant.granted) return { ok: false, why: 'Jon\'s Google read permission is not on.' }
  const t = await accessTokenFor(mailbox)
  if (!t.token) return { ok: false, why: 'Google is not connected for ' + mailbox + '.' }
  const token = t.token
  const st = await getSettingFresh<any>(DESK_KEY, {})
  const since = st?.lastRunAt ? Math.floor(Date.parse(st.lastRunAt) / 1000) - 600 : Math.floor(Date.now() / 1000) - 3 * 86400
  const startedAt = nowIso()
  const q = 'in:inbox -in:chats -in:drafts after:' + since
  const list = await gmailGet(token, '/threads?maxResults=' + Math.min(50, opts.max || MAX_THREADS) + '&q=' + encodeURIComponent(q))
  if (!list.ok) return { ok: false, why: list.status === 403 ? 'Gmail read permission is missing.' : 'Gmail answered ' + list.status + '.' }
  const ids: string[] = ((list.data?.threads || []) as any[]).map(x => str(x.id)).filter(Boolean).slice(0, opts.max || MAX_THREADS)
  const priv = cleanPrivateList(await getSettingFresh<any>(PRIVATE_KEY, {}))
  const sb = supabaseAdmin()
  const keys = ids.map(id => 'gmail:' + id)
  const { data: have } = check(await sb.from('gm_desk_items').select('*').in('source_key', keys.length ? keys : ['-']))
  const byKey = new Map(((have || []) as any[]).map(r => [str(r.source_key), itemFromRow(r)]))
  const out = { ok: true as const, looked: 0, made: 0, updated: 0, private: 0, noise: 0, skipped: 0, stopped: undefined as string | undefined }
  const started = Date.now()
  for (const id of ids) {
    if (Date.now() - started > 240_000) { out.stopped = 'time'; break }
    out.looked++
    const meta = await gmailGet(token, '/threads/' + encodeURIComponent(id) + '?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc')
    if (!meta.ok) continue
    const msgs = (meta.data?.messages || []) as any[]
    if (!msgs.length) continue
    const last = msgs[msgs.length - 1]
    const lastAt = new Date(Number(last.internalDate) || Date.now()).toISOString()
    const cur = byKey.get('gmail:' + id)
    // Unchanged since we sorted it: nothing to do.
    if (cur && cur.last_msg_at && Date.parse(cur.last_msg_at) >= Date.parse(lastAt)) { out.skipped++; continue }
    const subject = cleanSubject(hdr(msgs[0], 'Subject'))
    const from = hdr(last, 'From')
    const labels: string[] = Array.from(new Set(msgs.flatMap(m => (Array.isArray(m?.labelIds) ? m.labelIds : []) as string[])))
    const contacts = Array.from(new Set(msgs.flatMap(m => [...addressesIn(hdr(m, 'From')), ...addressesIn(hdr(m, 'To')), ...addressesIn(hdr(m, 'Cc'))])))
      .filter(a => a !== mailbox.toLowerCase()).slice(0, 30)
    const base = { kind: 'email', source_key: 'gmail:' + id, sender: maskSecrets(from).slice(0, 200), contacts, link: threadLink(id), last_msg_at: lastAt, updated_at: nowIso() }
    let row: Record<string, unknown>
    // Once private, always private: a sender later dropping off the list never re-opens an item to the model.
    if (cur?.private || isPrivateMail(from, subject, priv)) {
      // Private: no body read, no model, no summary. Only that it exists, so Jon can open it in Gmail.
      row = { ...base, bucket: 'needs_you', title: 'Private email', what: '', todo: 'Open it in Gmail.', plan: '', draft: null, private: true, audit: null }
      out.private++
    } else if (noiseByLabel(labels)) {
      row = { ...base, bucket: 'noise', title: maskSecrets(subject).slice(0, 200), what: '', todo: '', plan: '', private: false, audit: null }
      out.noise++
    } else {
      const full = await gmailGet(token, '/threads/' + encodeURIComponent(id) + '?format=full')
      if (!full.ok) continue
      const fm = ((full.data?.messages || []) as any[]).slice(-MSGS_TO_MODEL)
      const thread = fm.map(m => '--- ' + new Date(Number(m.internalDate) || 0).toISOString().slice(0, 16).replace('T', ' ') + ' UTC · from ' + hdr(m, 'From') + ' · to ' + hdr(m, 'To') + '\n' + bodyOf(m.payload)).join('\n\n')
      const content = maskSecrets('Mailbox owner: ' + mailbox + '\nSubject: ' + subject + '\nGmail labels: ' + labels.join(', ') + '\n\nThread (newest last):\n' + thread)
      const [a, b] = await Promise.all([callModel('gm-desk-sort', SORT_PROMPT, content, 1200), callModel('gm-desk-audit', AUDIT_PROMPT, content, 200)])
      const s = a ? readSort(a, subject) : null
      if (!s) { out.stopped = out.stopped || 'model'; continue }
      const set = settle(s.bucket, b ? readAudit(b) : null)
      const draft = s.draft ? { to: addressesIn(from).filter(x => x !== mailbox.toLowerCase()).slice(0, 1), cc: [], subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject, body: s.draft } : null
      row = { ...base, kind: s.bill ? 'bill' : 'email', bucket: set.bucket, audit: set.audit, title: s.title, what: s.what, todo: s.todo, plan: s.plan, private: false }
      // A draft Jon (or an edit he asked for) already changed is his: a new message updates the summary, not his words.
      if (!cur || !cur.draft || !(await hasEdits(cur.id))) row.draft = draft
    }
    if (cur) {
      // A thread that moved reopens; a pile Jon chose by hand stays his.
      const jonMoved = await jonChose(cur.id, 'bucket')
      if (jonMoved) delete row.bucket
      // A new reply after Jon approved the draft takes the approval back: he sees the new message before anything goes.
      const reopen = cur.status === 'done' || cur.status === 'snoozed' || cur.status === 'ready'
      const note = cur.status === 'ready' ? 'a new reply came in after you approved; approval taken back, check the draft' : 'new message, sorted again'
      const r = await sb.from('gm_desk_items').update({ ...row, status: reopen ? 'open' : cur.status, receipt: [...cur.receipt, { at: nowIso(), by: 'Sorter', what: note }].slice(-50) }).eq('id', cur.id)
      if (!r.error) out.updated++
    } else {
      const r = await sb.from('gm_desk_items').insert({ ...row, status: 'open', receipt: [{ at: nowIso(), by: 'Sorter', what: 'sorted' }] })
      if (!r.error) out.made++
    }
  }
  // Only move the mark when the run finished, so a stopped run picks up the rest next time. (More than 25 changed
  // threads between two runs: the oldest wait for the next "Sort now".)
  if (!out.stopped) await setSetting(DESK_KEY, { ...(st || {}), lastRunAt: startedAt }, opts.by)
  return out
}

async function hasEdits(itemId: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('gm_desk_versions').select('changes').eq('item_id', itemId).is('undone_at', null).limit(50)
  return ((data || []) as any[]).some(v => (v.changes || []).some((c: any) => str(c.field).startsWith('draft.')))
}
async function jonChose(itemId: string, field: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('gm_desk_versions').select('by,changes').eq('item_id', itemId).is('undone_at', null).limit(50)
  return ((data || []) as any[]).some(v => !/^Claude/.test(str(v.by)) && (v.changes || []).some((c: any) => c.field === field))
}
