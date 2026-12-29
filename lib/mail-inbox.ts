// SHARED INBOX, READ ONLY: the Gmail reads behind /api/mail/* (GM desk spec step 1). Gmail is read live with the
// mailbox owner's stored Google connection; no body, summary or list is saved anywhere. Errors come back as plain
// reasons, never thrown, and never echo Gmail's response text.
import 'server-only'
import { accessTokenFor, forgetToken } from './gmail-send'
import { supabaseAdmin } from './supabase-admin'
import { getGoogleReadGrant } from './google-read'
import { folderQuery, listItem, readMessage, isGmailId, isPartId, type MailListItem, type MailMessage } from './mail-inbox-rules'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const RECONNECT = 'Lighthouse cannot read this mailbox yet. Reconnect Google with the Gmail read permission.'

async function g(mailbox: string, path: string): Promise<{ ok: true; data: any } | { ok: false; status: number }> {
  const call = async () => {
    const { token } = await accessTokenFor(mailbox)
    if (!token) return { status: 401 } as any
    return fetch(GMAIL + path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
  }
  let r: any = await call()
  // A held token keeps the permissions it was minted with; after a reconnect, ask once more with a fresh one.
  if (r.status === 403 || r.status === 401) { forgetToken(mailbox); r = await call() }
  if (!r.ok) return { ok: false, status: Number(r.status) || 500 }
  return { ok: true, data: await r.json() }
}

const why = (status: number) => (status === 401 || status === 403 ? RECONNECT : status === 404 ? 'That email is no longer there.' : status === 429 ? 'Gmail asked us to slow down. Try again in a moment.' : 'Gmail could not be read just now.')

type ListOut = { ok: true; items: MailListItem[]; next: string | null; estimate: number } | { ok: false; error: string; status: number }

/** NEEDS YOU (GM desk thread 12-29): the GM desk's open "Needs you" email rows, as their Gmail threads, in the desk's
 *  own order (due, then newest). Only for the mailbox the desk reads. Read only: ids come from the desk, mail from Gmail. */
async function needsYou(mailbox: string, pageToken: string | null): Promise<ListOut> {
  const grant = await getGoogleReadGrant().catch(() => null)
  if (!grant?.email || grant.email.toLowerCase() !== mailbox) return { ok: true, items: [], next: null, estimate: 0 }
  const { data, error } = await supabaseAdmin().from('gm_desk_items').select('source_key').eq('bucket', 'needs_you').eq('status', 'open').eq('kind', 'email')
    .like('source_key', 'gmail:%').order('due', { ascending: true, nullsFirst: false }).order('last_msg_at', { ascending: false }).limit(200)
  if (error) return { ok: false, error: 'The desk list could not be read just now.', status: 502 }
  const all = Array.from(new Set(((data || []) as any[]).map(r => String(r.source_key).slice(6)).filter(isGmailId)))
  const from = pageToken && /^[0-9]{1,4}$/.test(pageToken) ? Number(pageToken) : 0
  const ids = all.slice(from, from + 25)
  const items = await metaRows(mailbox, ids)
  return { ok: true, items, next: from + 25 < all.length ? String(from + 25) : null, estimate: all.length }
}

/** Metadata for a list of thread ids, five at a time, in the order given. Threads Gmail no longer has drop out. */
async function metaRows(mailbox: string, ids: string[]): Promise<MailListItem[]> {
  const out: (MailListItem | null)[] = new Array(ids.length).fill(null)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(5, ids.length) }, async () => {
    while (i < ids.length) {
      const k = i++
      const t = await g(mailbox, `/threads/${ids[k]}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`)
      if (t.ok) out[k] = listItem(t.data)
    }
  }))
  return out.filter((x): x is MailListItem => !!x)
}

/** One page of threads for a folder (25 a page), newest first, as list rows. */
export async function listThreads(mailbox: string, folder: string, q: string, pageToken: string | null): Promise<ListOut> {
  if (folder === 'needs' && !String(q || '').trim()) return needsYou(mailbox, pageToken)
  const p = new URLSearchParams({ maxResults: '25', q: folderQuery(folder, q) })
  if (pageToken && /^[A-Za-z0-9_-]{1,200}$/.test(pageToken)) p.set('pageToken', pageToken)
  const list = await g(mailbox, '/threads?' + p.toString())
  if (!list.ok) return { ok: false, error: why(list.status), status: list.status }
  const ids: string[] = (Array.isArray(list.data?.threads) ? list.data.threads : []).map((t: any) => String(t.id)).filter(isGmailId)
  // Five at a time: 25 metadata reads per page, gentle on Gmail's per-user rate.
  return { ok: true, items: await metaRows(mailbox, ids), next: list.data?.nextPageToken ? String(list.data.nextPageToken) : null, estimate: Number(list.data?.resultSizeEstimate) || 0 }
}

/** A whole thread for the reading pane. HTML comes back raw: the browser sanitizes it and shows it in a sandboxed frame. */
export async function readThread(mailbox: string, id: string): Promise<{ ok: true; id: string; subject: string; messages: MailMessage[] } | { ok: false; error: string; status: number }> {
  if (!isGmailId(id)) return { ok: false, error: 'Not an email id.', status: 400 }
  const t = await g(mailbox, `/threads/${id}?format=full`)
  if (!t.ok) return { ok: false, error: why(t.status), status: t.status }
  // The browser gets part ids only; Gmail's attachmentIds change on every read and stay on the server.
  const messages = (Array.isArray(t.data?.messages) ? t.data.messages : []).map(readMessage).map((m: MailMessage) => ({ ...m, attachments: m.attachments.map(a => ({ ...a, attachmentId: '' })) }))
  return { ok: true, id, subject: messages[0]?.subject || '(no subject)', messages }
}

/** One attachment's bytes, by the message id and the MIME part id (looked up on the message itself). */
export async function readAttachment(mailbox: string, messageId: string, partId: string): Promise<{ ok: true; bytes: Buffer; filename: string; mimeType: string } | { ok: false; error: string; status: number }> {
  if (!isGmailId(messageId) || !isPartId(partId)) return { ok: false, error: 'Not an attachment id.', status: 400 }
  const m = await g(mailbox, `/messages/${messageId}?format=full`)
  if (!m.ok) return { ok: false, error: why(m.status), status: m.status }
  const part = readMessage(m.data).attachments.find(a => a.partId === partId)
  if (!part) return { ok: false, error: 'That attachment is not on this email.', status: 404 }
  if (part.size > 25 * 1024 * 1024) return { ok: false, error: 'That attachment is too large to open here. Open it in Gmail.', status: 413 }
  const a = await g(mailbox, `/messages/${messageId}/attachments/${encodeURIComponent(part.attachmentId)}`)
  if (!a.ok) return { ok: false, error: why(a.status), status: a.status }
  const bytes = Buffer.from(String(a.data?.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  return { ok: true, bytes, filename: part.filename, mimeType: part.mimeType }
}
