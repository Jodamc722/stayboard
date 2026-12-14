// THE CHIEF OF STAFF EMAIL, the server side. The rules and the reasons are in lib/cos-mail-rules.ts.
// One pass: search jon@'s Gmail for mail to eve@, skip what the rules skip, ask the model which agent takes it,
// put it on the Agent desk (agent_desk_tasks + a feed line), forward owner handoffs to the onboarding intake,
// answer the team sender in one line, and log the message id in mail_routed so it is never routed twice.
// OFF until Jon turns it on (POST /api/cos-mail { op: 'on' }).
import 'server-only'
import { accessTokenFor, forgetToken, sendGmail, type GmailAttachment } from './gmail-send'
import { getSetting, setSetting } from './app-settings'
import { anthropicMessages } from './anthropic-call'
import { textOf } from './anthropic-text'
import { modelPairFor } from './ai-models'
import { supabaseAdmin } from './supabase-admin'
import { mailText } from './mail-review-rules'
import { addressOf, nameOf, type MailHeaders, type MailPart } from './clean-invoice-mail-rules'
import { laneOf } from './eve/handoff-rules'
import {
  COS_ADDRESS, COS_MAILBOX, ONBOARD_FORWARD, MAX_PER_DAY, RETENTION_DAYS, ROUTE_PROMPT, EMPTY_COS_STATE, cleanCosState, skipReason,
  readableAttachments, answerTo, answerSubject, answerHtml, parseRoute, deskRow, scrub, type CosState, type Routed, type Route,
} from './cos-mail-rules'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const STATE = 'cos_mail'
const LOCK = 'cos_mail_lock'
const QUERY = `{deliveredto:${COS_ADDRESS} to:${COS_ADDRESS} cc:${COS_ADDRESS} bcc:${COS_ADDRESS}} newer_than:7d -in:drafts`
const etDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function cosState(): Promise<CosState> { return cleanCosState(await getSetting<unknown>(STATE, EMPTY_COS_STATE).catch(() => EMPTY_COS_STATE)) }
async function save(s: CosState, by: string) { await setSetting(STATE, { ...s, handled: s.handled.slice(0, 200) }, by) }
export async function setCosOn(on: boolean, by: string) { const s = await cosState(); s.on = on; await save(s, by); return s }

const hdrs = (m: any, name: string): string[] => (m?.payload?.headers || []).filter((h: any) => String(h.name).toLowerCase() === name.toLowerCase()).map((h: any) => String(h.value || ''))
const hdr = (m: any, name: string) => hdrs(m, name)[0] || ''
const headersOf = (m: any): MailHeaders => ({ from: hdr(m, 'From'), to: hdr(m, 'To'), cc: hdr(m, 'Cc'), bcc: hdr(m, 'Bcc'), deliveredTo: hdr(m, 'Delivered-To'), subject: hdr(m, 'Subject'), autoSubmitted: hdr(m, 'Auto-Submitted'), precedence: hdr(m, 'Precedence'), messageId: hdr(m, 'Message-ID') || hdr(m, 'Message-Id'), references: hdr(m, 'References'), inReplyTo: hdr(m, 'In-Reply-To') })
const b64 = (s: string) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64')
const unhtml = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d|blockquote)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
function read(payload: any): { text: string; parts: MailPart[] } {
  let plain = '', html = ''
  const parts: MailPart[] = []
  const walk = (p: any) => {
    if (!p) return
    if (p.filename && p.body?.attachmentId) {
      const disp = String((p.headers || []).find((h: any) => String(h.name).toLowerCase() === 'content-disposition')?.value || '')
      parts.push({ filename: String(p.filename), mimeType: String(p.mimeType || ''), size: Number(p.body.size) || 0, attachmentId: String(p.body.attachmentId), inline: /^inline/i.test(disp) })
    } else if (p.mimeType === 'text/plain' && p.body?.data && !plain) plain = b64(p.body.data).toString('utf8')
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = b64(p.body.data).toString('utf8')
    for (const c of p.parts || []) walk(c)
  }
  walk(payload)
  return { text: mailText(plain || unhtml(html)), parts }
}

async function routeOne(h: MailHeaders, text: string, files: { part: MailPart; bytes: Buffer }[]): Promise<Route> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new Error('AI is not configured')
  const content: any[] = []
  for (const f of files) {
    content.push({ type: 'text', text: `Attached file "${f.part.filename}":` })
    if (/pdf/i.test(f.part.mimeType) || /\.pdf$/i.test(f.part.filename)) content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.bytes.toString('base64') } })
    else content.push({ type: 'image', source: { type: 'base64', media_type: /png/i.test(f.part.mimeType) ? 'image/png' : /webp/i.test(f.part.mimeType) ? 'image/webp' : /gif/i.test(f.part.mimeType) ? 'image/gif' : 'image/jpeg', data: f.bytes.toString('base64') } })
  }
  content.push({ type: 'text', text: `THE EMAIL\nFrom: ${h.from}\nTo: ${h.to}${h.cc ? '\nCc: ' + h.cc : ''}\nSubject: ${h.subject}\n\n${(text || '(no text in the body)').slice(0, 20000)}\n\nToday is ${etDay()}. Return the JSON.` })
  const { model, fallback } = await modelPairFor('cos-mail')
  const r = await anthropicMessages(key, { model, max_tokens: 800, system: ROUTE_PROMPT, messages: [{ role: 'user', content }] }, fallback, 'cos-mail')
  if (!r.ok) throw new Error(String(r.data?.error?.message || `the router answered ${r.status}`).slice(0, 200))
  const route = parseRoute(textOf(r.data))
  if (!route) throw new Error('the router gave no usable answer')
  return route
}

export type CosRun = { ok: boolean; ran: boolean; handled: Routed[]; waiting: number; error?: string; note?: string }

export async function scanCosMail(opts: { force?: boolean; by?: string; budgetMs?: number } = {}): Promise<CosRun> {
  const by = opts.by || 'cos-mail'
  const state = await cosState()
  if (!state.on && !opts.force) return { ok: true, ran: false, handled: [], waiting: 0, note: 'off' }
  const started = Date.now(), budget = opts.budgetMs ?? 200_000
  const lock = await getSetting<{ until?: number } | null>(LOCK, null).catch(() => null)
  if (lock?.until && lock.until > Date.now()) return { ok: true, ran: false, handled: [], waiting: 0, note: 'a pass is already running' }
  await setSetting(LOCK, { until: Date.now() + budget + 90_000 }, by)
  const db = supabaseAdmin()
  const done: Routed[] = []
  let waiting = 0
  const finish = async (error?: string): Promise<CosRun> => {
    state.lastRun = new Date().toISOString(); state.lastError = error || done.find(d => d.error)?.error || null
    await save(state, by); await setSetting(LOCK, { until: 0 }, by)
    return { ok: !error, ran: true, handled: done, waiting: Math.max(0, waiting), ...(error ? { error } : {}) }
  }
  try {
    // Retention: the log keeps RETENTION_DAYS.
    await db.from('mail_routed').delete().lt('at', new Date(Date.now() - RETENTION_DAYS * 86400000).toISOString()).then(() => null, () => null)
    let { token, error } = await accessTokenFor(COS_MAILBOX)
    if (!token) return await finish(`${COS_MAILBOX} is not connected to Google${error ? ' (' + error + ')' : ''}.`)
    const g = (path: string) => fetch(GMAIL + path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
    let list = await g(`/messages?maxResults=25&q=${encodeURIComponent(QUERY)}`)
    if (list.status === 403) { forgetToken(COS_MAILBOX); const again = await accessTokenFor(COS_MAILBOX); if (again.token) { token = again.token; list = await g(`/messages?maxResults=25&q=${encodeURIComponent(QUERY)}`) } }
    if (!list.ok) return await finish(`Gmail search failed (${list.status}).`)
    const ids: string[] = ((await list.json().catch(() => ({} as any))).messages || []).map((m: any) => String(m.id))
    // Never twice: the log is the record, the state list only shows the last ones.
    const { data: logged } = ids.length ? await db.from('mail_routed').select('id').in('id', ids) : { data: [] as any[] }
    const seen = new Set<string>([...(logged || []).map((r: any) => String(r.id)), ...state.handled.map(h => h.id)])
    const fresh = ids.filter(id => !seen.has(id)).reverse()
    waiting = fresh.length
    const today = etDay()
    if (state.day !== today) { state.day = today; state.count = 0 }

    for (const id of fresh) {
      if (Date.now() - started > budget * 0.6) break
      const r = await g(`/messages/${id}?format=full`)
      if (!r.ok) continue
      const m = await r.json()
      const h = headersOf(m)
      const { text, parts } = read(m.payload)
      const threadId = String(m.threadId || '')
      const from = addressOf(h.from)
      const subject = scrub(h.subject).slice(0, 200)
      const rec: Routed = { id, at: new Date().toISOString(), from, subject: subject.slice(0, 160), line: '', replied: false }
      const log = async (outcome: string, lane: string | null, taskId: string | null) => {
        await db.from('mail_routed').insert({ id, sender: from, subject, lane, task_id: taskId, outcome: outcome.slice(0, 200) }).then(() => null, () => null)
      }
      const skip = skipReason(h, hdrs(m, 'Authentication-Results'), text)
      if (skip) { rec.line = 'left alone: ' + skip; await log(rec.line, null, null); state.handled.unshift(rec); done.push(rec); waiting--; await save(state, by); continue }
      if (state.count >= MAX_PER_DAY) { state.lastError = `Stopped for today after ${MAX_PER_DAY} emails.`; break }
      state.count++

      const { take } = readableAttachments(parts)
      const files: { part: MailPart; bytes: Buffer }[] = []
      for (const p of take) {
        const a = await g(`/messages/${id}/attachments/${p.attachmentId}`)
        if (!a.ok) continue
        const j = await a.json().catch(() => null)
        if (j?.data) files.push({ part: p, bytes: b64(j.data) })
      }
      let route: Route | null = null, problem = '', forwarded = false, taskId: string | null = null
      try {
        route = await routeOne(h, text, files)
        if (route.kind === 'owner_handoff') {
          // The onboarding intake (and its review) takes owners. It reads mail Jon forwards to jon+onboarding@.
          const atts: GmailAttachment[] = files.filter(f => /pdf/i.test(f.part.mimeType) || /\.pdf$/i.test(f.part.filename)).map(f => ({ filename: f.part.filename, content: f.bytes, contentType: 'application/pdf' }))
          const esc = (v: string) => String(v || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as any)[c])
          // The original team sender is copied, so the intake and its answer reach the salesperson too (Security, PR 222).
          const fw = await sendGmail({ fromEmail: COS_MAILBOX, to: [ONBOARD_FORWARD], cc: from && from !== COS_MAILBOX ? [from] : [], subject: 'Fwd: ' + h.subject.slice(0, 180), source: 'cos-mail',
            html: `<p>---------- Forwarded message ---------<br>From: ${esc(h.from)}<br>Subject: ${esc(h.subject)}</p><pre style="white-space:pre-wrap;font-family:inherit">${esc(text.slice(0, 20000))}</pre>`, attachments: atts })
          if (!fw.ok) throw new Error('the handoff could not be passed to onboarding: ' + String(fw.error || '').slice(0, 120))
          forwarded = true
          rec.line = 'owner handoff passed to onboarding'
        } else {
          const row = deskRow(route, nameOf(h.from) || from, threadId ? `https://mail.google.com/mail/u/0/#all/${threadId}` : '')
          const { data, error: e } = await db.from('agent_desk_tasks').insert(row).select('id').single()
          if (e || !data) throw new Error('the desk did not take it: ' + String(e?.message || 'no row').slice(0, 120))
          taskId = String((data as any).id)
          await db.from('agent_desk_events').insert({ agent: 'eve', kind: 'email', area: row.area, title: `Email → ${laneOf(row.agent)?.name || row.agent}: ${row.title}`.slice(0, 200), detail: row.detail, link: row.link, task_id: taskId }).then(() => null, () => null)
          rec.line = `to ${laneOf(route.lane)?.name || route.lane}: ${route.title}`
          rec.lane = route.lane
        }
      } catch (e: any) { problem = scrub(String(e?.message || e)).slice(0, 200); rec.line = 'not routed: ' + problem; rec.error = problem }
      await log(rec.line, route?.lane || null, taskId)
      state.handled.unshift(rec); await save(state, by)

      const who = answerTo(h.from)
      const s = await sendGmail({ fromEmail: COS_MAILBOX, to: who.to, cc: who.cc, subject: answerSubject(h.subject), source: 'cos-mail',
        html: answerHtml({ first: (nameOf(h.from) || '').split(/\s+/)[0], route, forwarded, problem: problem || undefined }),
        threadId, inReplyTo: h.messageId, references: (h.references + ' ' + h.messageId).trim() })
      rec.replied = s.ok; if (!s.ok) rec.error = s.error
      await save(state, by)
      done.push(rec); waiting--
    }
    return await finish()
  } catch (e: any) { return await finish(String(e?.message || e).slice(0, 200)) }
}
