// PULL A SIGNED AGREEMENT FROM DRIVE OR GMAIL (Jon 12-11, "just pull from drive now"): pure helpers, no imports, so the
// plain-node test loads them (lib/__tests__/agreement-import-rules.test.mjs). The server side is lib/agreement-import.ts.

/** A Drive file id from a pasted link or a bare id: /file/d/<id>/, /document/d/<id>/, ?id=<id>, or the id itself. */
export function driveIdOf(input: string): string | null {
  const s = String(input || '').trim()
  let m = /\/d\/([A-Za-z0-9_-]{20,})/.exec(s); if (m) return m[1]
  m = /[?&]id=([A-Za-z0-9_-]{20,})/.exec(s); if (m) return m[1]
  return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : null
}

/** A Gmail API message id (hex, 16 chars) from a bare id. Gmail web links use other ids, so only bare hex is taken. */
export function gmailIdOf(input: string): string | null {
  const s = String(input || '').trim()
  return /^[0-9a-f]{12,24}$/i.test(s) ? s.toLowerCase() : null
}

/** Is this the start of a PDF? Only PDFs are attached: the agreement is opened and mailed on as a PDF. */
export function isPdf(bytes: Uint8Array | null | undefined): boolean {
  return !!bytes && bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 // %PDF
}

export const MAX_BYTES = 30 * 1024 * 1024 // the bucket's own limit (lib/owner-onboard-files)

/** The PDF attachments of a Gmail message (format=full payload), walked through nested parts. */
export function pdfParts(payload: any): Array<{ attachmentId: string; filename: string; size: number }> {
  const out: Array<{ attachmentId: string; filename: string; size: number }> = []
  const walk = (p: any, depth: number) => {
    if (!p || depth > 8) return
    const name = String(p.filename || '')
    const id = p.body && p.body.attachmentId ? String(p.body.attachmentId) : ''
    if (id && name && (/\.pdf$/i.test(name) || /application\/pdf/i.test(String(p.mimeType || '')))) out.push({ attachmentId: id, filename: name, size: Number(p.body.size) || 0 })
    for (const c of Array.isArray(p.parts) ? p.parts : []) walk(c, depth + 1)
  }
  walk(payload, 0)
  return out
}

/** The search a person most likely means for this onboarding: building and unit, e.g. "Elser 4313". */
export function defaultQuery(attach: { property?: string; unitLabel?: string } | null | undefined): string {
  const a = attach || {}
  return [String(a.property || '').trim(), String(a.unitLabel || '').trim()].filter(Boolean).join(' ').slice(0, 80)
}

/** Drive search text for files.list: PDFs or Google Docs whose name or text contains every word. Quotes escaped. */
export function driveQuery(text: string): string {
  const words = String(text || '').split(/\s+/).map(w => w.replace(/[\\']/g, '')).filter(w => w.length > 1).slice(0, 5)
  const terms = words.map(w => `fullText contains '${w}'`)
  return ["trashed = false", "(mimeType = 'application/pdf' or mimeType = 'application/vnd.google-apps.document')", ...terms].join(' and ')
}

/** Gmail search: messages with a PDF attachment that match the words. */
export function gmailQuery(text: string): string {
  const words = String(text || '').replace(/["\\]/g, '').split(/\s+/).filter(w => w.length > 1).slice(0, 5)
  return ['has:attachment', 'filename:pdf', '-in:drafts', ...words].join(' ')
}

/** A safe file name for the stored copy. */
export function safeName(name: string): string {
  const n = String(name || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 150) || 'agreement.pdf'
  return /\.pdf$/i.test(n) ? n : n + '.pdf'
}
