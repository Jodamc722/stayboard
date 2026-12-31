// SHARED INBOX, AGENT HELP (GM desk spec step 1, Jon 2026-12-30: "agents embedded into the inbox ... everything is
// just generated better"). On each email Jon opens in /gm Inbox: a 1 to 2 line summary and a finished reply in the
// box, with Shorter, Warmer and "Draft it for me". The rules are in lib/mail-assist-rules.ts.
//
// - The same look-up-first writer as the GM desk (SORT_PROMPT + gatherFacts + Jon's earlier mail), then the same blind
//   draft check (DRAFT_CHECK_PROMPT). No pass, no draft.
// - A desk row that already holds a draft for this thread, written at or after the newest message, is reused with no
//   model call. A newer message means a new draft.
// - Runs only when Jon opens an email or taps (spec: "AI runs only on new mail ... and on tap"), inside the current AI
//   budget (budgetBlock), and the answer is kept in mail_state against the newest message id, so a second open is free.
// - Private, legal, code and machine mail: no model call, no summary, no draft (assistGate). Every From line counts.
// - Nothing here sends, drafts in Gmail, labels or archives. Gmail is read with the mailbox owner's own connection.
// The caller (app/api/mail/assist) has already checked that the signed-in person IS the mailbox.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { accessTokenFor } from './gmail-send'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { budgetBlock } from './ai-budget'
import { getGoogleReadGrant } from './google-read'
import { gmailGet, hdr, bodyOf } from './boards'
import { cleanSubject } from './boards-rules'
import {
  SORT_PROMPT, DRAFT_CHECK_PROMPT, readSort, readDraftCheck, draftPasses, heldLine, parseJson, addressesIn, cleanPrivateList, maskSecrets,
  nowLineET, replyTarget, relatedSafe, etStamp, readLegalIds, LEGAL_IDS_KEY, BLANK_RE, isLegalRow, type PrivateList,
} from './gm-desk-rules'
import { gatherFacts } from './gm-desk-facts'
import { PRIVATE_KEY } from './gm-desk'
import { assistGate, gateLine, readPrivateList, draftAllowed, fresh, deskDraftFits, cleanDraft, reSubject, TONE_PROMPT, toneAsk, forceDraftNote, summaryLines, type Draft, type Tone } from './mail-assist-rules'
import { isGmailId, notDrafts } from './mail-inbox-rules'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: unknown) => str(v).trim().toLowerCase()
const nowIso = () => new Date().toISOString()
const MSGS_TO_MODEL = 4

export type AssistOut =
  | { ok: true; summary: string; draft: Draft | null; held: string; source: 'model' | 'desk' | 'jon' | 'none'; blocked: string; notReady?: boolean; stale?: boolean }
  | { ok: false; why: string; status: number }

const notMine = { ok: true as const, summary: '', draft: null, held: '', source: 'none' as const, blocked: 'Agent help is on for the GM desk mailbox only.' }

async function callModel(task: 'gm-desk-sort' | 'gm-desk-draftcheck', system: string, content: string, max: number): Promise<string | null> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return null
  const blocked = await budgetBlock(task).catch(() => null)
  if (blocked) return null
  const { model, fallback } = await modelPairFor(task)
  const r = await anthropicMessages(key, { model, max_tokens: max, system, messages: [{ role: 'user', content }] }, fallback, task)
  return r.ok ? textOf(r.data) : null
}

type Ctx = {
  mailbox: string; token: string; id: string; subject: string; newestId: string; newestAt: string
  msgs: any[]; froms: string[]; contacts: string[]; labels: string[]
  desk: { id: string; private: boolean; title: string; what: string; todo: string; draft: any; last_msg_at: string | null } | null
  legal: Set<string>; priv: PrivateList
}

/** Read the thread's headers and everything the gate needs. Fails closed when the private or legal list can't be read. */
async function context(mailbox: string, id: string): Promise<{ ok: true; c: Ctx } | { ok: false; why: string; status: number } | { ok: true; c: null; blocked: string }> {
  if (!isGmailId(id)) return { ok: false, why: 'Not an email id.', status: 400 }
  const grant = await getGoogleReadGrant().catch(() => null)
  if (!grant?.email || low(grant.email) !== low(mailbox)) return { ok: true, c: null, blocked: notMine.blocked }
  const priv = await readPrivateList(() => supabaseAdmin().from('app_settings').select('value').eq('key', PRIVATE_KEY).limit(1))
  if (!priv) return { ok: true, c: null, blocked: 'The private list could not be read, so no assistant read this email.' }
  const legal = await readLegalIds(() => supabaseAdmin().from('app_settings').select('value').eq('key', LEGAL_IDS_KEY).limit(1))
  if (!legal) return { ok: true, c: null, blocked: 'The legal list could not be read, so no assistant read this email.' }
  const t = await accessTokenFor(mailbox)
  if (!t.token) return { ok: false, why: 'Google is not connected for this mailbox.', status: 409 }
  const r = await gmailGet(t.token, '/threads/' + encodeURIComponent(id) + '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject')
  if (!r.ok) return { ok: false, why: r.status === 404 ? 'That email is no longer there.' : 'Gmail could not be read just now.', status: r.status === 404 ? 404 : 502 }
  const msgs = notDrafts<any>(r.data?.messages)
  if (!msgs.length) return { ok: false, why: 'That email is empty.', status: 404 }
  const last = msgs[msgs.length - 1]
  const { data: d } = await supabaseAdmin().from('gm_desk_items').select('id,private,title,what,todo,draft,last_msg_at').eq('source_key', 'gmail:' + id).maybeSingle()
  const desk = d ? { id: str((d as any).id), private: !!(d as any).private, title: str((d as any).title), what: str((d as any).what), todo: str((d as any).todo), draft: (d as any).draft || null, last_msg_at: (d as any).last_msg_at ? str((d as any).last_msg_at) : null } : null
  const contacts = Array.from(new Set(msgs.flatMap(m => [...addressesIn(hdr(m, 'From')), ...addressesIn(hdr(m, 'To')), ...addressesIn(hdr(m, 'Cc'))]))).filter(a => a !== low(mailbox)).slice(0, 30)
  const c: Ctx = {
    mailbox, token: t.token, id, subject: cleanSubject(hdr(msgs[0], 'Subject')) || '(no subject)', newestId: str(last.id),
    newestAt: new Date(Number(last.internalDate) || 0).toISOString(), msgs, froms: msgs.map(m => hdr(m, 'From')), contacts,
    labels: Array.from(new Set(msgs.flatMap(m => (Array.isArray(m.labelIds) ? m.labelIds : []).map(str)))), desk, legal, priv,
  }
  const gate = assistGate({ froms: c.froms, subject: hdr(msgs[0], 'Subject'), labels: c.labels, deskPrivate: !!desk?.private, deskLegal: !!desk && (legal.has(desk.id) || isLegalRow(desk)), priv })
  if (!gate.ok) return { ok: true, c: null, blocked: gateLine(gate.why) }
  return { ok: true, c }
}

type StateRow = { summary: string | null; summary_for_message_id: string | null; draft: any; draft_for_message_id: string | null; draft_source: string | null }
async function readState(mailbox: string, id: string): Promise<{ ok: true; row: StateRow | null } | { ok: false }> {
  const r = await supabaseAdmin().from('mail_state').select('summary,summary_for_message_id,draft,draft_for_message_id,draft_source').eq('mailbox', low(mailbox)).eq('thread_id', id).maybeSingle()
  if (r.error) return { ok: false }
  return { ok: true, row: (r.data as any) || null }
}
async function writeState(mailbox: string, id: string, patch: Partial<StateRow>): Promise<void> {
  await supabaseAdmin().from('mail_state').upsert({ mailbox: low(mailbox), thread_id: id, ...patch, updated_at: nowIso() }, { onConflict: 'mailbox,thread_id' })
}

/** The model's read: the thread's newest messages, masked, plus what Lighthouse knows and Jon's earlier mail. */
async function modelInput(c: Ctx): Promise<{ content: string; extra: string; allowed: string[] }> {
  const tail = c.msgs.slice(-MSGS_TO_MODEL)
  const full = await Promise.all(tail.map(m => gmailGet(c.token, '/messages/' + encodeURIComponent(str(m.id)) + '?format=full')))
  const fm = full.map(f => (f.ok ? f.data : null)).filter(Boolean) as any[]
  const thread = fm.map(m => '--- ' + etStamp(Number(m.internalDate) || 0) + ' · from ' + hdr(m, 'From') + ' · to ' + hdr(m, 'To') + (hdr(m, 'Cc') ? ' · cc ' + hdr(m, 'Cc') : '') + '\n' + bodyOf(m.payload)).join('\n\n')
  const content = maskSecrets(nowLineET() + '\nMailbox owner: ' + c.mailbox + '\nSubject: ' + c.subject + '\nGmail labels: ' + c.labels.join(', ') + '\nMessages in thread: ' + c.msgs.length + '\n\nThread (newest last):\n' + thread)
  const { facts, team, calendar } = await gatherFacts({ contacts: c.contacts, text: c.subject + '\n' + thread, mailbox: c.mailbox, skipItem: c.desk?.id, skipIds: c.legal })
  // Jon's own earlier mail with this person, each thread checked private and legal first (the sorter's rule).
  let earlier = ''
  const person = replyTarget(c.froms, c.mailbox)[0] || ''
  if (person) {
    const el = await gmailGet(c.token, '/threads?maxResults=4&q=' + encodeURIComponent('from:me to:' + person + ' -in:chats -in:drafts before:' + Math.floor(Date.parse(c.newestAt) / 1000)))
    const ex = el.ok ? ((el.data?.threads || []) as any[]).filter(t => str(t.id) !== c.id).slice(0, 3) : []
    const ml: string[] = []
    for (const t of ex) {
      const { data: pv, error: pe } = await supabaseAdmin().from('gm_desk_items').select('id,private').eq('source_key', 'gmail:' + str(t.id)).maybeSingle()
      if (pe) continue   // can't tell if it's private: leave it out
      if ((pv as any)?.private || c.legal.has(str((pv as any)?.id))) continue
      const m = await gmailGet(c.token, '/threads/' + encodeURIComponent(str(t.id)) + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject')
      if (!m.ok) continue
      const rm = notDrafts<any>(m.data?.messages)
      if (!relatedSafe(rm.map(y => hdr(y, 'From')), hdr(rm[0], 'Subject'), c.priv)) continue
      const mine = rm.filter(y => addressesIn(hdr(y, 'From')).includes(low(c.mailbox))).slice(-1)[0]
      if (mine) ml.push('M' + (ml.length + 1) + ': ' + etStamp(Number(mine.internalDate)) + ' · "' + cleanSubject(hdr(rm[0], 'Subject')).slice(0, 80) + '": ' + str(mine.snippet).slice(0, 240))
    }
    if (ml.length) earlier = '\n\nJon\'s earlier mail with this person (his own words; match his tone and anything he already decided):\n' + maskSecrets(ml.join('\n'))
  }
  const allowed = Array.from(new Set([...c.contacts, ...team.map(t => t.email)]))
  const extra = (facts ? '\n\nFacts from Lighthouse (tag them in "sources"):\n' + facts : '\n\nFacts from Lighthouse: none found.') + earlier
    + '\n\n' + (calendar ? "Jon's calendar, busy times (ET), next 10 days: " + calendar : "Jon's calendar: not read. Do not offer or accept a time.")
    + (team.length ? '\n\nTeam (ask the right one when a fact is missing):\n' + team.map(t => '- ' + t.name + ' <' + t.email + '>' + (t.covers ? ': ' + t.covers : '')).join('\n') : '')
    + '\n\nAddresses you may use: ' + allowed.join(', ')
  return { content, extra, allowed }
}

/** One draft through the blind check. Returns the draft, or the line that says why it is held. */
async function checked(content: string, extra: string, body: string): Promise<{ ok: true } | { ok: false; held: string }> {
  const ch = await callModel('gm-desk-draftcheck', DRAFT_CHECK_PROMPT, content + extra + '\n\nDRAFT TO CHECK:\n' + body, 300)
  const chk = ch ? readDraftCheck(ch) : null
  return draftPasses(body, chk) ? { ok: true } : { ok: false, held: heldLine(chk, '') }
}

/** Write the summary and, if it passes, the draft. `force` = "Draft it for me", with Jon's own words. */
async function write(c: Ctx, force: boolean, ask: string): Promise<AssistOut> {
  const { content, extra, allowed } = await modelInput(c)
  const a = await callModel('gm-desk-sort', SORT_PROMPT, content + extra + (force ? forceDraftNote(ask) : ''), 1600)
  const s = a ? readSort(a, c.subject, allowed) : null
  if (!s) return { ok: false, why: 'The assistant is not answering just now (the AI limit, or a hiccup). Try again in a few minutes.', status: 503 }
  const summary = summaryLines(s.what, s.decide || s.todo)
  let draft: Draft | null = null, held = ''
  if (s.draft) {
    const k = await checked(content, extra, s.draft)
    if (k.ok) {
      const to = s.to.length ? s.to : replyTarget(c.froms, c.mailbox)
      // The model's addresses are kept only if they are already on the thread (cleanDraft); if none are left, reply to the sender.
      draft = cleanDraft({ to, cc: s.cc.filter(x => !to.includes(x)), subject: reSubject(c.subject), body: s.draft }, c.contacts, reSubject(c.subject))
      if (draft && !draft.to.length) draft = { ...draft, to: replyTarget(c.froms, c.mailbox).filter(a => c.contacts.includes(a)) }
    } else held = k.held
  } else if (force) held = 'No draft yet. ' + (s.todo || 'The assistant found nothing to answer here.')
  await writeState(c.mailbox, c.id, { summary, summary_for_message_id: c.newestId, ...(draft || force ? { draft, draft_for_message_id: c.newestId, draft_source: draft ? 'model' : null } : { draft: null, draft_for_message_id: c.newestId, draft_source: null }) })
  return { ok: true, summary, draft, held, source: draft ? 'model' : 'none', blocked: '' }
}

/** Opening an email: the stored help if it fits the newest message, else the desk's draft if it fits, else a new one. */
export async function assistOpen(mailbox: string, id: string): Promise<AssistOut> {
  const x = await context(mailbox, id)
  if (!x.ok) return x
  if (!x.c) return { ...notMine, blocked: (x as any).blocked }
  const c = x.c
  const st = await readState(mailbox, id)
  if (!st.ok) return { ok: true, summary: '', draft: null, held: '', source: 'none', blocked: 'Agent help needs one setup step on the server (migration 262).', notReady: true }
  const row = st.row
  if (row && fresh(row.summary_for_message_id, c.newestId)) {
    const draft = row.draft && fresh(row.draft_for_message_id, c.newestId) ? cleanDraft(row.draft, draftAllowed(c.contacts, row.draft, row.draft_source), reSubject(c.subject)) : null
    return { ok: true, summary: str(row.summary), draft, held: '', source: draft ? ((row.draft_source as any) || 'model') : 'none', blocked: '' }
  }
  // An edit Jon saved for an older message stays his, marked stale: the page offers a fresh draft beside it.
  const jonStale = row?.draft_source === 'jon' && row.draft ? cleanDraft(row.draft, draftAllowed(c.contacts, row.draft, 'jon'), reSubject(c.subject)) : null
  if (c.desk && deskDraftFits(c.desk, c.newestAt)) {
    const draft = cleanDraft(c.desk.draft, c.contacts, reSubject(c.subject))
    const summary = summaryLines(c.desk.what, c.desk.todo)
    if (draft && !BLANK_RE.test(draft.body)) {
      await writeState(mailbox, id, { summary, summary_for_message_id: c.newestId, draft, draft_for_message_id: c.newestId, draft_source: 'desk' })
      return { ok: true, summary, draft, held: '', source: 'desk', blocked: '' }
    }
  }
  const out = await write(c, false, '')
  if (out.ok && jonStale && !out.draft) return { ...out, draft: jonStale, source: 'jon', stale: true }
  return out
}

/** A tap in the panel: a fresh draft, "Draft it for me", Shorter, Warmer, or saving Jon's own edit. */
export async function assistDo(mailbox: string, id: string, act: 'redraft' | 'draft' | Tone | 'save', x0: { body?: unknown; ask?: unknown }): Promise<AssistOut> {
  const x = await context(mailbox, id)
  if (!x.ok) return x
  if (!x.c) return { ...notMine, blocked: (x as any).blocked }
  const c = x.c
  const st = await readState(mailbox, id)
  if (!st.ok) return { ok: false, why: 'Agent help needs one setup step on the server (migration 262).', status: 503 }
  if (act === 'redraft' || act === 'draft') return write(c, act === 'draft', str(x0.ask))
  // Shorter, Warmer and Save start from the draft on the page (Jon may have edited it); addresses stay on the thread.
  const base = cleanDraft(x0.body, draftAllowed(c.contacts, st.row?.draft, st.row?.draft_source), reSubject(c.subject))
  if (!base) return { ok: false, why: 'There is no draft to change yet. Tap "Draft it for me".', status: 400 }
  if (act === 'save') {
    await writeState(mailbox, id, { draft: base, draft_for_message_id: c.newestId, draft_source: 'jon' })
    return { ok: true, summary: str(st.row?.summary), draft: base, held: '', source: 'jon', blocked: '' }
  }
  const { content, extra } = await modelInput(c)
  const a = await callModel('gm-desk-sort', TONE_PROMPT, content + extra + '\n\nJon asks: ' + toneAsk(act) + '\n\nDRAFT:\n' + base.body, 1200)
  const body = maskSecrets(str(parseJson(a)?.body).replace(/\r\n/g, '\n').trim()).slice(0, 6000)
  if (!body) return { ok: false, why: 'The assistant is not answering just now. Try again in a moment.', status: 503 }
  const k = await checked(content, extra, body)
  if (!k.ok) return { ok: false, why: k.held.replace(/^No draft yet\. /, 'That version did not pass the check. '), status: 422 }
  const draft = { ...base, body }
  await writeState(mailbox, id, { draft, draft_for_message_id: c.newestId, draft_source: 'model' })
  return { ok: true, summary: str(st.row?.summary), draft, held: '', source: 'model', blocked: '' }
}
