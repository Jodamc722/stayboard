// PULL A SIGNED AGREEMENT FROM DRIVE OR GMAIL INTO AN ONBOARDING (Jon 12-11: "just pull from drive now").
// The server fetches the file with the Google READ grant (lib/google-read: drive.readonly + gmail.readonly on the
// owner's mailbox), checks it is a PDF, stores it like an uploaded agreement (lib/owner-onboard-files) and records it on
// the onboarding. It never sends email and never writes to Google. Rules: lib/agreement-import-rules.
import 'server-only'
import { accessTokenFor, forgetToken } from './gmail-send'
import { getGoogleReadGrant } from './google-read'
import { driveQuery, gmailQuery, isPdf, pdfParts, MAX_BYTES, safeName } from './agreement-import-rules'

export type Candidate = { source: 'drive' | 'gmail'; id: string; attachmentId?: string; name: string; size: number; when: string | null; where: string }

async function token(): Promise<{ token?: string; mailbox?: string; error?: string }> {
  const g = await getGoogleReadGrant()
  if (!g.granted || !g.email) return { error: 'Google read access is not connected (Settings → Google, read permission).' }
  const t = await accessTokenFor(g.email)
  return t.token ? { token: t.token, mailbox: g.email } : { error: t.error || 'No Google token.' }
}
async function gget(url: string, tok: string): Promise<Response> {
  return fetch(url, { headers: { Authorization: 'Bearer ' + tok }, cache: 'no-store' })
}

/** Drive and Gmail files that may be the agreement, newest first. Names and dates only, never contents. */
export async function findCandidates(text: string): Promise<{ ok: boolean; items: Candidate[]; error?: string }> {
  const t = await token(); if (!t.token) return { ok: false, items: [], error: t.error }
  const items: Candidate[] = []
  const errs: string[] = []
  try {
    const u = 'https://www.googleapis.com/drive/v3/files?pageSize=10&orderBy=modifiedTime%20desc&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name,size,modifiedTime,mimeType)&q=' + encodeURIComponent(driveQuery(text))
    const r = await gget(u, t.token)
    if (r.ok) { const d: any = await r.json(); for (const f of d.files || []) items.push({ source: 'drive', id: String(f.id), name: String(f.name), size: Number(f.size) || 0, when: f.modifiedTime || null, where: f.mimeType === 'application/vnd.google-apps.document' ? 'Drive (Google Doc, saved as PDF)' : 'Drive' }) }
    else errs.push('Drive ' + r.status)
  } catch (e: any) { errs.push('Drive: ' + String(e?.message || e)) }
  try {
    const r = await gget('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=8&q=' + encodeURIComponent(gmailQuery(text)), t.token)
    if (r.ok) {
      const d: any = await r.json()
      for (const m of (d.messages || []).slice(0, 8)) {
        const mr = await gget(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=full&fields=id,internalDate,payload`, t.token)
        if (!mr.ok) continue
        const md: any = await mr.json()
        const subject = String(((md.payload?.headers || []) as any[]).find(h => /^subject$/i.test(h.name))?.value || '').slice(0, 80)
        for (const p of pdfParts(md.payload)) items.push({ source: 'gmail', id: String(md.id), attachmentId: p.attachmentId, name: p.filename, size: p.size, when: md.internalDate ? new Date(Number(md.internalDate)).toISOString() : null, where: 'Gmail' + (subject ? ': ' + subject : '') })
      }
    } else errs.push('Gmail ' + r.status)
  } catch (e: any) { errs.push('Gmail: ' + String(e?.message || e)) }
  if (errs.some(e => /403/.test(e)) && t.mailbox) forgetToken(t.mailbox)
  items.sort((a, b) => String(b.when || '').localeCompare(String(a.when || '')))
  return { ok: items.length > 0 || errs.length === 0, items, error: errs.length ? errs.join('; ') : undefined }
}

/** The file's bytes and name, from Drive (a Google Doc is exported as PDF) or a Gmail attachment. PDFs only. */
export async function fetchAgreement(src: { source: 'drive'; fileId: string } | { source: 'gmail'; messageId: string; attachmentId: string }): Promise<{ ok: true; bytes: Buffer; name: string } | { ok: false; error: string }> {
  const t = await token(); if (!t.token) return { ok: false, error: t.error || 'No Google token.' }
  let bytes: Buffer, name: string
  if (src.source === 'drive') {
    const id = encodeURIComponent(src.fileId)
    const mr = await gget(`https://www.googleapis.com/drive/v3/files/${id}?supportsAllDrives=true&fields=id,name,size,mimeType`, t.token)
    if (!mr.ok) return { ok: false, error: 'Drive could not open that file (' + mr.status + ').' }
    const meta: any = await mr.json()
    if (Number(meta.size) > MAX_BYTES) return { ok: false, error: 'That file is over 30 MB.' }
    const isDoc = meta.mimeType === 'application/vnd.google-apps.document'
    if (!isDoc && meta.mimeType !== 'application/pdf') return { ok: false, error: 'Only a PDF or a Google Doc can be attached (that file is ' + String(meta.mimeType) + ').' }
    const r = await gget(isDoc ? `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=application%2Fpdf` : `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, t.token)
    if (!r.ok) return { ok: false, error: 'Drive download failed (' + r.status + ').' }
    bytes = Buffer.from(await r.arrayBuffer()); name = safeName(String(meta.name || 'agreement'))
  } else {
    const mr = await gget(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(src.messageId)}?format=full&fields=id,payload`, t.token)
    if (!mr.ok) return { ok: false, error: 'Gmail could not open that message (' + mr.status + ').' }
    const part = pdfParts(((await mr.json()) as any).payload).find(p => p.attachmentId === src.attachmentId)
    if (!part) return { ok: false, error: 'That message has no such PDF attachment.' }
    if (part.size > MAX_BYTES) return { ok: false, error: 'That file is over 30 MB.' }
    const r = await gget(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(src.messageId)}/attachments/${encodeURIComponent(src.attachmentId)}`, t.token)
    if (!r.ok) return { ok: false, error: 'Gmail download failed (' + r.status + ').' }
    const d: any = await r.json()
    bytes = Buffer.from(String(d.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64'); name = safeName(part.filename)
  }
  if (bytes.length > MAX_BYTES) return { ok: false, error: 'That file is over 30 MB.' }
  if (!isPdf(bytes)) return { ok: false, error: 'That file is not a PDF.' }
  return { ok: true, bytes, name }
}

/** A unit photo saved to Drive (Jon 12-29, W 1406): its bytes, read with the same Google READ grant. Images only. */
export async function fetchDriveImage(fileId: string, maxBytes: number): Promise<{ ok: true; bytes: Buffer; type: string; name: string } | { ok: false; error: string }> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(fileId)) return { ok: false, error: 'not a Drive file id' }
  const t = await token(); if (!t.token) return { ok: false, error: t.error || 'No Google token.' }
  const id = encodeURIComponent(fileId)
  const mr = await gget(`https://www.googleapis.com/drive/v3/files/${id}?supportsAllDrives=true&fields=id,name,parents,size,mimeType,trashed`, t.token)
  if (!mr.ok) return { ok: false, error: 'Drive could not open that file (' + mr.status + ')' }
  const meta: any = await mr.json()
  if (meta.trashed) return { ok: false, error: 'that Drive file is in the trash' }
  const type = String(meta.mimeType || '')
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return { ok: false, error: 'not a JPEG, PNG or WebP photo (' + type + ')' }
  if (Number(meta.size) > maxBytes) return { ok: false, error: 'photo is too big' }
  const r = await gget(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, t.token)
  if (!r.ok) return { ok: false, error: 'Drive download failed (' + r.status + ')' }
  const bytes = Buffer.from(await r.arrayBuffer())
  if (bytes.length > maxBytes) return { ok: false, error: 'photo is too big' }
  return { ok: true, bytes, type, name: safeName(String(meta.name || 'photo')).slice(0, 80) }
}
