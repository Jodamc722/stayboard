// Send email through the Gmail API using a teammate's stored Google connection.
//
// WHY GMAIL AND NOT A MAIL VENDOR. The company's existing daily financial brief already arrives
// from a plain @stay-hospitality.com Gmail, deliverability inside the domain is a non-issue, and
// the app ALREADY holds Google OAuth refresh tokens (google_tokens, migration 012) for
// Send-to-Drive. Extending that grant with gmail.send means: no DNS records, no new vendor, no
// new secret — one consent click by the mailbox owner.
//
// The refresh token never leaves the server; failures return a reason string, never throw, so a
// broken mailbox can't take down the cron that was trying to use it.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { recordEmail, sourceFromSubject } from './automation-runs'
import { dedupeRecipients } from './mail-recipients'

// One refresh per mailbox per ~45 minutes, not one per call: the sent-sweep asks Gmail once per
// unsent notice, and each ask was refreshing the token first (2026-10-02).
const TOKENS = new Map<string, { token: string; until: number }>()
/** A Google access token for a connected mailbox (also used by the calendar: lib/owner-onboard-calendar). */
/** Drop the access token held in memory for a mailbox. An access token keeps the permissions it was minted with,
 *  so after someone reconnects Google with a new permission the held one still answers 403 for up to 45 minutes.
 *  A caller that gets a permission error forgets it and asks again (Jon reconnecting for the calendar, 2026-11-19). */
export function forgetToken(email: string) { TOKENS.delete(String(email || '').toLowerCase()) }
export async function accessTokenFor(email: string): Promise<{ token?: string; error?: string }> {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) return { error: 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set' }
  const hot = TOKENS.get(email.toLowerCase())
  if (hot && hot.until > Date.now()) return { token: hot.token }
  try {
    const { data } = await supabaseAdmin().from('google_tokens').select('refresh_token').eq('user_email', email.toLowerCase()).maybeSingle()
    if (!data?.refresh_token) return { error: `No Google connection for ${email} — connect it (with the Gmail permission) first.` }
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId, client_secret: clientSecret,
        refresh_token: data.refresh_token, grant_type: 'refresh_token',
      }),
      cache: 'no-store',
    })
    const d: any = await r.json()
    if (!r.ok || !d.access_token) return { error: `Google token refresh failed: ${String(d.error_description || d.error || r.status)}` }
    // If the stored grant predates the Gmail scope, the send below will 403 — the caller surfaces
    // that as "reconnect Google with the Gmail permission".
    TOKENS.set(email.toLowerCase(), { token: String(d.access_token), until: Date.now() + 45 * 60_000 })
    return { token: String(d.access_token) }
  } catch (e: any) { return { error: String(e?.message || e) } }
}

// A raw-message payload can contain non-ASCII bytes (an accented guest name in the HTML). We keep
// the raw string as latin1 so every byte survives the final base64url pass unchanged.
function rawToB64url(raw: string): string {
  return Buffer.from(raw, 'latin1').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// RFC 2047 encoded-word for a header value that may contain non-ASCII (e.g. the subject line).
function encodeHeader(s: string): string {
  const v = String(s || '').replace(/[\r\n]+/g, ' ')
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7F]*$/.test(v)) return v
  return '=?UTF-8?B?' + Buffer.from(v, 'utf8').toString('base64') + '?='
}

// Base64 body wrapped at 76 chars per line, per RFC 2045.
function b64Wrapped(buf: Buffer): string {
  const b = buf.toString('base64')
  const lines: string[] = []
  for (let i = 0; i < b.length; i += 76) lines.push(b.slice(i, i + 76))
  return lines.join('\r\n')
}

let boundarySeq = 0
function boundary(tag: string): string {
  boundarySeq += 1
  return '==_' + tag + '_' + boundarySeq + '_' + Math.random().toString(36).slice(2, 12) + '=='
}

export type GmailAttachment = {
  filename: string
  content: Buffer | Uint8Array
  contentType: string
  contentId?: string   // present -> inline image referenced from the HTML as cid:<contentId>
}

// Build the RFC822 message. HTML-only stays a single text/html part (unchanged wire shape). With
// attachments we nest: multipart/mixed [ multipart/related [ html, inline images ], files... ].
function buildRaw(opts0: { to: string[]; cc?: string[]; bcc?: string[]; subject: string; html: string; text?: string; attachments?: GmailAttachment[]; inReplyTo?: string; references?: string }): string {
  // Each person once across To, Cc and Bcc (Jon, 2026-12-11), for every send and every draft.
  const opts = { ...opts0, ...dedupeRecipients(opts0.to, opts0.cc || [], opts0.bcc || []) }
  // A reply names the message it answers, so every mail program files it in the same conversation.
  const clean = (v?: string) => String(v || '').replace(/[\r\n]+/g, ' ').trim()
  const headReply = (clean(opts.inReplyTo) ? `In-Reply-To: ${clean(opts.inReplyTo)}\r\n` : '') + (clean(opts.references || opts.inReplyTo) ? `References: ${clean(opts.references || opts.inReplyTo)}\r\n` : '')
  const headTo = headReply + `To: ${opts.to.join(', ')}\r\n`
  const cc = (opts.cc || []).map(c => String(c || '').trim()).filter(Boolean)
  // Blind copies ride in the headers: Gmail delivers to them and strips the line from what the
  // other recipients receive. A draft keeps the line, so it is still there when a person presses Send.
  const bcc = (opts.bcc || []).map(c => String(c || '').replace(/[\r\n,]+/g, ' ').trim()).filter(Boolean)
  const headCc = (cc.length ? `Cc: ${cc.join(', ')}\r\n` : '') + (bcc.length ? `Bcc: ${bcc.join(', ')}\r\n` : '')
  const headSubj = `Subject: ${encodeHeader(opts.subject)}\r\n`
  const atts = (opts.attachments || []).filter(a => a && a.content)

  const htmlPart =
    `Content-Type: text/html; charset="UTF-8"\r\n` +
    `Content-Transfer-Encoding: base64\r\n\r\n` +
    b64Wrapped(Buffer.from(opts.html, 'utf8'))

  if (!atts.length) {
    // WITH A PLAIN-TEXT VERSION (the owner welcome, 2026-12-11): multipart/alternative [ text, html ], so a mail
    // program that shows text gets a readable letter instead of stripped tags.
    if (opts.text && opts.text.trim()) {
      const altB = boundary('alt')
      const textPart = `Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n` + b64Wrapped(Buffer.from(opts.text, 'utf8'))
      return headTo + headCc + headSubj + `MIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="${altB}"\r\n\r\n` +
        `--${altB}\r\n` + textPart + `\r\n--${altB}\r\n` + htmlPart + `\r\n--${altB}--\r\n`
    }
    // Base64-encode the HTML so accented characters survive intact.
    return headTo + headCc + headSubj + `MIME-Version: 1.0\r\n` + htmlPart
  }

  const inline: GmailAttachment[] = []
  const files: GmailAttachment[] = []
  for (let i = 0; i < atts.length; i++) { (atts[i].contentId ? inline : files).push(atts[i]) }

  const filePart = (a: GmailAttachment): string => {
    const buf = Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content)
    const name = String(a.filename || 'attachment').replace(/[\r\n"]+/g, '')
    return (
      `Content-Type: ${a.contentType}; name="${name}"\r\n` +
      `Content-Transfer-Encoding: base64\r\n` +
      `Content-Disposition: attachment; filename="${name}"\r\n\r\n` +
      b64Wrapped(buf)
    )
  }
  const inlinePart = (a: GmailAttachment): string => {
    const buf = Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content)
    const name = String(a.filename || 'image').replace(/[\r\n"]+/g, '')
    const cid = String(a.contentId).replace(/[\r\n<>]+/g, '')
    return (
      `Content-Type: ${a.contentType}\r\n` +
      `Content-Transfer-Encoding: base64\r\n` +
      `Content-ID: <${cid}>\r\n` +
      `Content-Disposition: inline; filename="${name}"\r\n\r\n` +
      b64Wrapped(buf)
    )
  }

  // The HTML plus any inline images form a multipart/related unit.
  let relatedBlock: string
  if (inline.length) {
    const relB = boundary('rel')
    let s = `Content-Type: multipart/related; boundary="${relB}"\r\n\r\n`
    s += `--${relB}\r\n` + htmlPart + `\r\n`
    for (let i = 0; i < inline.length; i++) s += `--${relB}\r\n` + inlinePart(inline[i]) + `\r\n`
    s += `--${relB}--`
    relatedBlock = s
  } else {
    relatedBlock = htmlPart
  }

  // If there are no separate file attachments and no inline images, we already returned above.
  // With only inline images we still need a mixed wrapper is unnecessary — related is enough — but
  // keeping a single mixed wrapper for both cases keeps the structure simple and valid.
  const mixB = boundary('mix')
  let body = `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${mixB}"\r\n\r\n`
  body += `--${mixB}\r\n` + relatedBlock + `\r\n`
  for (let i = 0; i < files.length; i++) body += `--${mixB}\r\n` + filePart(files[i]) + `\r\n`
  body += `--${mixB}--`
  return headTo + headCc + headSubj + body
}

/**
 * Create a DRAFT in the mailbox instead of sending (Jon, 2026-08-18: "auto draft messages for the
 * reservation front desk notices in the inbox the day of arrival"). Same MIME builder as
 * sendGmail; hits /drafts so the message sits in Drafts for a human to review and press send.
 * NOTE: drafts.create needs the gmail.compose scope — if the Google connection was granted
 * send-only, this returns a reconnect message rather than failing cryptically.
 */
export async function draftGmail(opts: {
  fromEmail: string
  to: string[]
  cc?: string[]
  /** Blind copies, kept on the draft so they go when it is sent. */
  bcc?: string[]
  subject: string
  html: string
  /** a plain-text version, sent as multipart/alternative (no attachments) */
  text?: string
  attachments?: GmailAttachment[]
}): Promise<{ ok: boolean; draftId?: string; error?: string }> {
  const { to, cc } = dedupeRecipients(opts.to, opts.cc || [], opts.bcc || [])
  if (!to.length && !cc.length) return { ok: false, error: 'no recipients' }
  const { token, error } = await accessTokenFor(opts.fromEmail)
  if (!token) return { ok: false, error }
  const raw = buildRaw({ to, cc, bcc: opts.bcc, subject: opts.subject, html: opts.html, text: opts.text, attachments: opts.attachments })
  try {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { raw: rawToB64url(raw) } }),
      cache: 'no-store',
    })
    if (r.ok) {
      const j = await r.json().catch(() => ({} as any))
      return { ok: true, draftId: String(j?.id || '') }
    }
    const body = await r.text().catch(() => '')
    if (/insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(body)) {
      return { ok: false, error: 'The Google connection cannot create drafts — reconnect Google and approve the compose/draft permission.' }
    }
    return { ok: false, error: `Gmail draft failed (${r.status}): ${body.slice(0, 300)}` }
  } catch (e: any) { return { ok: false, error: String(e?.message || e) } }
}

/**
 * REPLACE what a waiting draft says, in place. The draft keeps its id, so whatever is watching for
 * it to be sent (lib/walk-reports settleDrafts) keeps watching the same one, and no second draft is
 * left beside it. 'gone' = the draft is no longer there (sent or discarded): nothing was written.
 */
export async function updateGmailDraft(opts: { fromEmail: string; draftId: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; html: string; text?: string }): Promise<{ ok: boolean; gone?: boolean; error?: string }> {
  // same dedupe and plain-text part as draftGmail, so an edited draft stays multipart (Cole's PR 263 audit)
  const { to, cc } = dedupeRecipients(opts.to.map(t => String(t || '').trim()).filter(Boolean), opts.cc || [], opts.bcc || [])
  if (!to.length) return { ok: false, error: 'no recipients' }
  const { token, error } = await accessTokenFor(opts.fromEmail)
  if (!token) return { ok: false, error }
  const raw = buildRaw({ to, cc, bcc: opts.bcc, subject: opts.subject, html: opts.html, text: opts.text })
  try {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts/' + encodeURIComponent(opts.draftId), {
      method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { raw: rawToB64url(raw) } }), cache: 'no-store',
    })
    if (r.ok) return { ok: true }
    if (r.status === 404) return { ok: false, gone: true, error: 'the draft is no longer in Drafts' }
    return { ok: false, error: `Gmail draft update failed (${r.status}): ${(await r.text().catch(() => '')).slice(0, 300)}` }
  } catch (e: any) { return { ok: false, error: String(e?.message || e) } }
}

/**
 * Is a draft still sitting in Drafts? In Gmail, SENDING a draft deletes the draft object (the
 * message moves to Sent) — so "the draft is gone" is the observable fact that someone acted on it.
 * Returns 'exists' | 'gone' | 'error'.
 */
export async function draftStatus(fromEmail: string, draftId: string): Promise<'exists' | 'gone' | 'error'> {
  const { token } = await accessTokenFor(fromEmail)
  if (!token) return 'error'
  try {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts/' + encodeURIComponent(draftId) + '?format=minimal', {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
    })
    if (r.status === 404) return 'gone'
    return r.ok ? 'exists' : 'error'
  } catch { return 'error' }
}

/** Discard a draft we created (used only to replace a defective one — e.g. missing its PDF). */
export async function deleteDraft(fromEmail: string, draftId: string): Promise<boolean> {
  const { token } = await accessTokenFor(fromEmail)
  if (!token) return false
  try {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts/' + encodeURIComponent(draftId), {
      method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
    })
    return r.ok || r.status === 404
  } catch { return false }
}

/**
 * Was a message with this subject actually SENT from the mailbox since `sinceEpochSec`?
 *   true / false  — Gmail answered
 *   null          — inconclusive (no token, network)
 *   'noscope'     — the mailbox's connection cannot search mail at all (403: it was granted
 *                   send + compose only, which is enough to file drafts and nothing more)
 *
 * 2026-10-02 (Jon: "front desk notices need to be marked sent when sent"): every Elser notice the
 * desk had sent was still showing "to send". support@ is connected with gmail.send + gmail.compose,
 * so this search came back 403 on every notice and the sweep counted them all "inconclusive",
 * silently, for weeks. The caller now gets told, and falls back to a mailbox that CAN read.
 */
export async function foundInSent(fromEmail: string, subject: string, sinceEpochSec: number): Promise<boolean | null | 'noscope'> {
  return foundMail(fromEmail, 'in:sent ' + subjectQuery(subject), sinceEpochSec)
}

/**
 * The same question asked of ANOTHER mailbox: did `readerEmail` receive a message FROM `fromEmail`
 * with this subject? Every notice copies the office (jon@ is on cc), and jon@'s connection holds
 * gmail.readonly — so his copy is proof the notice went out, when support@ cannot be searched.
 */
export async function foundMailFrom(readerEmail: string, fromEmail: string, subject: string, sinceEpochSec: number): Promise<boolean | null | 'noscope'> {
  return foundMail(readerEmail, 'from:' + fromEmail + ' ' + subjectQuery(subject), sinceEpochSec)
}

// Gmail's subject search is a phrase match on tokens; the slashes, commas and dashes in a notice
// subject ("Stay Hospitality / Lucas Theis / 4102 / Oct 1, 2026 - Oct 5, 2026") are not tokens.
// Quote the whole thing and let Gmail tokenize it — the punctuation drops out on both sides.
function subjectQuery(subject: string): string { return 'subject:"' + subject.replace(/"/g, ' ').replace(/\s+/g, ' ').trim() + '"' }

async function foundMail(mailbox: string, q0: string, sinceEpochSec: number): Promise<boolean | null | 'noscope'> {
  const { token } = await accessTokenFor(mailbox)
  if (!token) return null
  try {
    const q = q0 + ' after:' + Math.floor(sinceEpochSec)
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=3&q=' + encodeURIComponent(q), {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
    })
    if (r.status === 403) return 'noscope'
    if (!r.ok) return null
    const j = await r.json().catch(() => ({} as any))
    return Array.isArray(j.messages) && j.messages.length > 0
  } catch { return null }
}

export async function sendGmail(opts: {
  fromEmail: string           // whose mailbox sends (must have a google_tokens row with gmail.send)
  to: string[]
  cc?: string[]               // carbon-copy recipients (also delivered to; shown as Cc)
  bcc?: string[]              // blind copies (delivered to; shown to nobody)
  subject: string
  html: string
  /** a plain-text version, sent as multipart/alternative (no attachments) */
  text?: string
  attachments?: GmailAttachment[]
  /** Which automation sent it, for email_log.source. Optional: without it the subject is read for a guess, as before. */
  source?: string
  /** A reply inside an existing Gmail conversation: the thread's id, and the Message-ID header of the message answered. */
  threadId?: string
  inReplyTo?: string
  references?: string
  /** Send a message over about 1 MB through Gmail's upload address, which takes up to 35 MB. Asked for by the email review, whose answer carries the original files. */
  largeUpload?: boolean
  /** ALSO IN THE SENDER'S INBOX (Jon, 2026-12-14: onboarding emails "should also land in my inbox not just sent").
   *  Gmail files a message you send only under Sent, even with yourself copied. With this, the same message is added to
   *  the sender's Inbox, unread, in the same conversation (users.messages.insert; needs the write-only gmail.insert
   *  permission: /api/google/auth?scopes=inbox). Without it, nothing else is sent (no copy from support@ or anyone,
   *  Jon 2026-12-14). Best effort only. 'insert-only' is kept as a synonym for true. */
  inboxCopy?: boolean | 'insert-only'
  /** Projects today only: the list's signature, so Jon's copy is dropped when the list is the same as last time. */
  bundleSig?: string
}): Promise<{ ok: boolean; error?: string; id?: string; inbox?: 'labeled' | 'failed'; bundled?: boolean }> {
  let to = opts.to.map(t => String(t || '').trim()).filter(Boolean)
  let cc = (opts.cc || []).map(t => String(t || '').trim()).filter(Boolean)
  // BLOCKED ADDRESSES (Jon, 2026-12-23: no Lighthouse email to Bethany). lib/mail-block-rules.
  try {
    const { getSettingFresh } = await import('./app-settings')
    const { MAIL_BLOCK_KEY, cleanBlocklist, stripBlocked } = await import('./mail-block-rules')
    const st = stripBlocked(cleanBlocklist(await getSettingFresh<unknown>(MAIL_BLOCK_KEY, null)), to, cc, opts.bcc || [], opts.subject)
    if (st.removed.length) {
      to = st.to; cc = st.cc; opts = { ...opts, bcc: st.bcc }
      if (!to.length && !cc.length) return { ok: true, error: 'every recipient is blocked; not sent' }
    }
  } catch { /* the blocklist never stops an email */ }
  if (!to.length && !cc.length) return { ok: false, error: 'no recipients' }
  // JON'S QUIET PLAN (Jon 2026-12-14, noise audit): his copy of the daily briefs goes into ONE morning and ONE evening
  // email (lib/jon-digest), and he is off the booking audit. Everyone else on the list still gets this email now.
  // A warning or [TEST] email, a reply in a thread, and any email whose bundle can't be saved go out as before.
  if (opts.source && !opts.threadId) {
    try {
      const { quietSettings, stashMail } = await import('./jon-digest')
      const { mailRoute } = await import('./jon-digest-rules')
      const q = await quietSettings()
      const r = mailRoute({ source: opts.source, subject: opts.subject, to, cc, s: q.mail })
      if (r.kind === 'split') {
        const held = r.slot ? await stashMail({ slot: r.slot, source: opts.source, subject: opts.subject, html: opts.html, sig: opts.bundleSig || null }) : { ok: true }
        if (held.ok) {
          to = r.to; cc = r.cc
          if (!to.length && cc.length) { to = cc; cc = [] }
          if (!to.length) return { ok: true, bundled: true }
        }
      }
    } catch { /* the bundle never stops an email: it goes out as it is */ }
  }
  const { token, error } = await accessTokenFor(opts.fromEmail)
  if (!token) return { ok: false, error }
  const raw = buildRaw({ to, cc, bcc: opts.bcc, subject: opts.subject, html: opts.html, text: opts.text, attachments: opts.attachments, inReplyTo: opts.inReplyTo, references: opts.references })
  try {
    let r: Response
    if (opts.largeUpload && raw.length > 1_000_000) {
      // Two parts: the small JSON (which conversation it belongs to), then the message itself as it is.
      const b = boundary('up')
      const body = Buffer.concat([
        Buffer.from(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(opts.threadId ? { threadId: opts.threadId } : {})}\r\n--${b}\r\nContent-Type: message/rfc822\r\n\r\n`, 'utf8'),
        Buffer.from(raw, 'latin1'),
        Buffer.from(`\r\n--${b}--`, 'utf8'),
      ])
      r = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${b}` }, body, cache: 'no-store',
      })
    } else r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(opts.threadId ? { raw: rawToB64url(raw), threadId: opts.threadId } : { raw: rawToB64url(raw) }),
      cache: 'no-store',
    })
    if (r.ok) {
      // RECEIPT. Every brief in this app funnels through here, so this one line is what makes
      // "did the 7am brief go out, and to whom" answerable — without threading a logging call
      // through six cron routes and every future one, which is the kind of wiring that gets
      // forgotten and then quietly lies.
      recordEmail({ source: opts.source || sourceFromSubject(opts.subject), fromEmail: opts.fromEmail, to, cc, subject: opts.subject, ok: true, attachments: (opts.attachments || []).length })
      const sent: any = await r.json().catch(() => ({}))
      const id = String(sent?.id || ''), sentThread = String(sent?.threadId || '')
      if (!opts.inboxCopy) return { ok: true, id }
      const inbox = await putInInbox(token, raw, sentThread, opts).catch(() => 'failed' as const)
      return { ok: true, id, inbox }
    }
    const body = await r.text().catch(() => '')
    // Two very different 403s: scope missing on the TOKEN vs Gmail API disabled on the PROJECT.
    // Never collapse them — the fix for each is different and misdiagnosis costs a day.
    if (/insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(body)) {
      const err = 'The Google connection has no Gmail permission — reconnect Google (it will ask for "Send email on your behalf").'
      recordEmail({ source: opts.source || sourceFromSubject(opts.subject), fromEmail: opts.fromEmail, to, cc, subject: opts.subject, ok: false, error: err })
      return { ok: false, error: err }
    }
    if (/has not been used in project|is disabled|SERVICE_DISABLED/i.test(body)) {
      const m = body.match(/https:\/\/console\.developers\.google\.com[^"\\\s]*/)
      return { ok: false, error: 'The Gmail API is not enabled on the Google Cloud project — enable it' + (m ? ' at ' + m[0] : ' (APIs & Services → Library → Gmail API → Enable)') + ', wait a minute, then retry.' }
    }
    const err = `Gmail send failed (${r.status}): ${body.slice(0, 300)}`
    recordEmail({ source: opts.source || sourceFromSubject(opts.subject), fromEmail: opts.fromEmail, to, cc, subject: opts.subject, ok: false, error: err })
    return { ok: false, error: err }
  } catch (e: any) {
    const err = String(e?.message || e)
    recordEmail({ source: opts.source || sourceFromSubject(opts.subject), fromEmail: opts.fromEmail, to, cc, subject: opts.subject, ok: false, error: err })
    return { ok: false, error: err }
  }
}

/** NO SEPARATE COPIES (Jon 2026-12-14: "Please fix the way it sent to support... Or anyone. We should be copied on it").
 *  The sender's own copy is the very message, filed in their Inbox beside the Sent one (gmail.insert). If the mailbox
 *  has not granted that, nothing else is sent: never a "Your copy" mail from support@ or any other mailbox (that put
 *  an owner's one-time sign-in link in a shared mailbox). The team sees the real email through To/Cc. */
async function putInInbox(token: string, raw: string, threadId: string, opts: { fromEmail: string }): Promise<'labeled' | 'failed'> {
  const ins = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages?internalDateSource=receivedTime', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: rawToB64url(`From: ${opts.fromEmail.replace(/[\r\n]+/g, '')}\r\n` + raw), labelIds: ['INBOX', 'UNREAD'], ...(threadId ? { threadId } : {}) }), cache: 'no-store',
  }).catch(() => null)
  return ins?.ok ? 'labeled' : 'failed'
}

// ── COMPAT EXPORTS for the desk's "Add to drafts" button + the support-draft watch (built in a
// parallel session, 2026-08-19, and clobbered once by an upload from this one — never again:
// these names are part of the file's contract now). Same call as draftGmail; result carries `id`.
export async function createGmailDraft(opts: {
  fromEmail: string
  to: string[]
  cc?: string[]
  subject: string
  html: string
  attachments?: GmailAttachment[]
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const r = await draftGmail(opts)
  return { ok: r.ok, id: r.draftId, error: r.error }
}

// 'gone' = no longer in Drafts (the sweep reads that as "a human sent it"). Anything unprovable
// returns 'unknown' so a notice is never falsely stamped sent over a network blip.
export async function checkGmailDraftExists(fromEmail: string, draftId: string): Promise<'present' | 'gone' | 'unknown'> {
  const s = await draftStatus(fromEmail, String(draftId || '').trim())
  return s === 'exists' ? 'present' : s === 'gone' ? 'gone' : 'unknown'
}

// ── DRAFTS FOLDER INVENTORY (2026-08-19). One morning two auto-drafters each filed a copy of the
// same notices, and the watch only remembers ONE draft id per notice — the other copy is invisible
// to every check above. The orphan sweep in notice-drafts needs to SEE the folder, not guess ids:
// subject + whether a PDF rides along is enough to recognize a duplicate that must not be sent.
export async function listGmailDrafts(fromEmail: string, max = 25): Promise<{ id: string; subject: string; hasPdf: boolean }[] | null> {
  const { token } = await accessTokenFor(fromEmail)
  if (!token) return null
  try {
    const lr = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts?maxResults=' + Math.min(Math.max(1, max), 50), {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
    })
    if (!lr.ok) return null
    const lj: any = await lr.json().catch(() => null)
    const ids: string[] = (Array.isArray(lj?.drafts) ? lj.drafts : []).map((d: any) => String(d?.id || '')).filter(Boolean)
    const out: { id: string; subject: string; hasPdf: boolean }[] = []
    for (const id of ids) {
      const dr = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts/' + encodeURIComponent(id) + '?format=full', {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
      })
      if (!dr.ok) continue
      const dj: any = await dr.json().catch(() => null)
      const headers: any[] = dj?.message?.payload?.headers || []
      const subject = String(headers.find((h: any) => /^subject$/i.test(String(h?.name || '')))?.value || '')
      let hasPdf = false
      const walk = (p: any) => {
        if (!p || hasPdf) return
        if (/application\/pdf/i.test(String(p.mimeType || '')) || /\.pdf$/i.test(String(p.filename || ''))) { hasPdf = true; return }
        for (const c of (Array.isArray(p.parts) ? p.parts : [])) walk(c)
      }
      walk(dj?.message?.payload)
      out.push({ id, subject, hasPdf })
    }
    return out
  } catch { return null }
}

// Full state of one draft — labels and internal date. When a draft "exists" to the API but the
// desk swears the folder is empty, the answer is in here: a TRASH label, a 1970 date sorting it
// to the void, or a missing DRAFT label all look identical from draftStatus's yes/no.
export async function inspectDraft(fromEmail: string, draftId: string): Promise<{ labelIds: string[]; internalDate: string; dateHeader: string } | null> {
  const { token } = await accessTokenFor(fromEmail)
  if (!token) return null
  try {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts/' + encodeURIComponent(draftId) + '?format=metadata', {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
    })
    if (!r.ok) return null
    const j: any = await r.json().catch(() => null)
    const msg = j?.message || {}
    const headers: any[] = msg.payload?.headers || []
    const dateHeader = String(headers.find((h: any) => /^date$/i.test(String(h?.name || '')))?.value || '')
    return { labelIds: Array.isArray(msg.labelIds) ? msg.labelIds : [], internalDate: String(msg.internalDate || ''), dateHeader }
  } catch { return null }
}
