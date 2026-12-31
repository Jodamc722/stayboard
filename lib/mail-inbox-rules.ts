// SHARED INBOX, READ ONLY: the pure parts (GM desk spec, gm-desk/inbox/spec.md, build step 1, Jon 12-29 11:47 AM ET).
// Gmail stays the source of truth: nothing here stores a body. This file turns Gmail's thread JSON into what the
// MailInbox component shows, and decides which mailbox a signed-in person may open. No AI, no actions in step 1.
// Pure, so node tests run it.
import { RECEIPTS_QUERY, ownerOn, ownerTag, receiptKind, type OwnerBook } from './mail-assist-rules'

export type MailFolder = 'needs' | 'inbox' | 'owners' | 'receipts' | 'starred' | 'snoozed' | 'drafts' | 'sent' | 'archive' | 'quiet' | 'search'
export const MAIL_FOLDERS: { key: Exclude<MailFolder, 'search'>; label: string }[] = [
  { key: 'needs', label: 'Needs you' }, { key: 'inbox', label: 'Inbox' }, { key: 'owners', label: 'Owners' }, { key: 'receipts', label: 'Receipts' }, { key: 'starred', label: 'Starred' }, { key: 'snoozed', label: 'Snoozed' },
  { key: 'drafts', label: 'Drafts' }, { key: 'sent', label: 'Sent' }, { key: 'archive', label: 'Archive' },
  { key: 'quiet', label: 'Quiet mail' },
]

// QUIET MAIL = Gmail's own Promotions, Social and Forums tabs. Updates stays in the Inbox, because that is where
// Google, banks and apps put sign-in and security alerts, and those must never be tucked away (spec).
const QUIET = '{category:promotions category:social category:forums}'

/** The Gmail search for a folder, with the person's own search words added. Search alone covers all mail. */
export function folderQuery(folder: string, q: string): string {
  const words = String(q || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
  // 'needs' is the GM desk's own list (lib/mail-inbox); a search from it searches all mail.
  const base: Record<string, string> = {
    needs: '',
    needs_older: '',
    inbox: 'in:inbox -category:promotions -category:social -category:forums',
    // Owners: the owner book's addresses, filled in by the server (lib/mail-inbox). Receipts and invoices: a saved
    // view of the inbox (mail is never moved by it).
    owners: '',
    receipts: RECEIPTS_QUERY,
    starred: 'is:starred',
    snoozed: 'in:snoozed',
    drafts: 'in:drafts',
    sent: 'in:sent',
    archive: '-in:inbox -in:sent -in:drafts -in:spam -in:trash -in:chats',
    quiet: 'in:inbox ' + QUIET,
    search: '',
  }
  const b = Object.prototype.hasOwnProperty.call(base, folder) ? base[folder] : base.inbox
  return [b, words].filter(Boolean).join(' ').trim()
}

/** WHO MAY OPEN A MAILBOX (Vic's rule for personal mail): only the person whose Lighthouse login IS that Google account.
 *  Admins and the owner get no one else's. Step 1 opens it to the owner's own mailbox only. */
export function mailboxAllowed(signedIn: string | null | undefined, mailbox: string | null | undefined, ownerOnly: boolean): boolean {
  const me = String(signedIn || '').trim().toLowerCase()
  const mb = String(mailbox || '').trim().toLowerCase()
  if (!me || !mb || me !== mb) return false
  return ownerOnly
}

const H = (headers: any[], name: string): string => {
  const h = (Array.isArray(headers) ? headers : []).find((x: any) => String(x?.name || '').toLowerCase() === name.toLowerCase())
  return h ? String(h.value || '') : ''
}

/** "Ana Ruiz <ana@x.com>" -> "Ana Ruiz"; a bare address stays as it is. */
export function displayName(from: string): string {
  const s = String(from || '').trim()
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/)
  return (m && m[1].trim()) || s.replace(/[<>]/g, '')
}

export type MailListItem = { id: string; subject: string; from: string; date: string; snippet: string; count: number; unread: boolean; starred: boolean; attachments: boolean; labels: string[]; owner?: string; kind?: '' | 'Invoice' | 'Receipt' }

/** A thread's messages without Jon's unsent drafts (GM desk 12-31: threads.get returns DRAFT messages, and an unsent
 *  draft read as the newest message made a row look answered). Every format (minimal, metadata, full) carries labelIds. */
export const notDrafts = <T = any>(msgs: unknown): T[] => (Array.isArray(msgs) ? msgs : []).filter((m: any) => !(Array.isArray(m?.labelIds) && m.labelIds.includes('DRAFT'))) as T[]

/** One list row from a thread read with format=metadata. With the owner book: the "Owner, unit" tag on an exact
 *  address match (From, To or Cc of any message), and the Receipt or Invoice tag from the subject. */
export function listItem(t: any, book?: OwnerBook): MailListItem {
  const msgs: any[] = notDrafts(t?.messages)
  const first = msgs[0], last = msgs[msgs.length - 1]
  const labels = Array.from(new Set(msgs.flatMap(m => (Array.isArray(m?.labelIds) ? m.labelIds : []).map(String))))
  // Who: the people who wrote in the thread, newest last, as Gmail lists them.
  const names: string[] = []
  for (const m of msgs) { const n = displayName(H(m?.payload?.headers, 'From')); if (n && !names.includes(n)) names.push(n) }
  const ms = Number(last?.internalDate)
  return {
    id: String(t?.id || ''),
    subject: H(first?.payload?.headers, 'Subject') || '(no subject)',
    from: names.slice(-3).join(', '),
    date: Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : '',
    snippet: decodeEntities(String(last?.snippet || '')),
    count: msgs.length,
    unread: labels.includes('UNREAD'),
    starred: labels.includes('STARRED'),
    attachments: msgs.some(m => hasAttachment(m?.payload)),
    labels,
    owner: book ? ownerTag(ownerOn(msgs.flatMap(m => ['From', 'To', 'Cc'].map(n => H(m?.payload?.headers, n))), book)) : '',
    kind: receiptKind(H(first?.payload?.headers, 'Subject')),
  }
}

function hasAttachment(p: any): boolean {
  if (!p) return false
  if (p.filename && p.body?.attachmentId) return true
  return Array.isArray(p.parts) && p.parts.some(hasAttachment)
}

/** Gmail snippets arrive HTML-escaped ("&#39;"). */
export function decodeEntities(s: string): string {
  return String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

/** base64url -> utf-8 text. */
export function b64urlText(data: string): string {
  return Buffer.from(String(data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

// Attachments are named by their MIME part id ("1", "2.1"): Gmail mints a new attachmentId on every read, so the
// part id is the stable handle and the server looks the current attachmentId up when the file is asked for.
export type MailAttachment = { partId: string; attachmentId: string; filename: string; mimeType: string; size: number }
export const isPartId = (s: unknown) => typeof s === 'string' && /^[0-9]{1,3}(\.[0-9]{1,3}){0,6}$/.test(s)
export type MailMessage = { id: string; from: string; to: string; cc: string; date: string; subject: string; text: string; html: string; attachments: MailAttachment[]; unread: boolean }

/** Walk a message's MIME tree: the first text/html and text/plain bodies, and every attachment (by id, no bytes). */
export function walkParts(payload: any): { html: string; text: string; attachments: MailAttachment[] } {
  let html = '', text = ''
  const attachments: MailAttachment[] = []
  const visit = (p: any) => {
    if (!p) return
    const mt = String(p.mimeType || '').toLowerCase()
    if (p.filename && p.body?.attachmentId) {
      attachments.push({ partId: String(p.partId ?? ''), attachmentId: String(p.body.attachmentId), filename: safeFilename(p.filename), mimeType: mt || 'application/octet-stream', size: Number(p.body.size) || 0 })
    } else if (p.body?.data && mt === 'text/html' && !html) html = b64urlText(p.body.data)
    else if (p.body?.data && mt === 'text/plain' && !text) text = b64urlText(p.body.data)
    if (Array.isArray(p.parts)) p.parts.forEach(visit)
  }
  visit(payload)
  return { html, text, attachments }
}

/** One reading-pane message from a message read with format=full. */
export function readMessage(m: any): MailMessage {
  const h = m?.payload?.headers
  const { html, text, attachments } = walkParts(m?.payload)
  const ms = Number(m?.internalDate)
  return {
    id: String(m?.id || ''), from: H(h, 'From'), to: H(h, 'To'), cc: H(h, 'Cc'),
    date: Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : '', subject: H(h, 'Subject'),
    text: text.slice(0, 200_000), html: html.slice(0, 600_000), attachments,
    unread: Array.isArray(m?.labelIds) && m.labelIds.includes('UNREAD'),
  }
}

/** A filename safe for a Content-Disposition header and a download: no paths, quotes or control characters. */
export function safeFilename(name: string): string {
  // eslint-disable-next-line no-control-regex
  const s = String(name || '').replace(/[\x00-\x1f\x7f"\\/]+/g, '_').replace(/^\.+/, '').trim().slice(0, 120)
  return s || 'attachment'
}

/** Gmail ids are hex; anything else never reaches the Gmail URL. Attachment ids are longer base64url strings. */
export const isGmailId = (s: unknown) => typeof s === 'string' && /^[A-Za-z0-9_-]{6,1024}$/.test(s)

// THE READING FRAME'S RULES (Vic's "HTML mail: sanitize, sandboxed frame, remote images off until tapped").
// The browser sanitizes with DOMPurify first; this policy is the second wall: the frame runs no script and loads
// nothing remote until the person taps "Show images".
export function frameCsp(images: boolean): string {
  return `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:${images ? ' https: http:' : ''}; form-action 'none'; base-uri 'none'`
}
