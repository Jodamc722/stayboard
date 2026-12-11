// ONE COPY PER PERSON (Jon, 2026-12-11: "The same person should not have the same email twice").
// Every address appears once across To, Cc and Bcc: To wins over Cc, Cc over Bcc. Two spellings of one mailbox count
// as one: case is ignored, a "+tag" is ignored, and for gmail.com (and googlemail.com) the dots in the name are too,
// since Gmail delivers j.doe@ and jdoe@ to the same inbox. The first spelling seen is the one kept.
// Pure, so it is tested (lib/__tests__/mail-recipients.test.mjs). Used by lib/gmail-send for every send and draft.

/** The bare address of "Name <a@b.com>" or "a@b.com", lowercased. */
export function bareAddress(v: string): string {
  const s = String(v || '').trim()
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(s)
  return (m ? m[1] : s).trim().toLowerCase()
}
/** The mailbox an address delivers to: "J.Doe+x@Gmail.com" -> "jdoe@gmail.com". */
export function mailboxKey(v: string): string {
  const a = bareAddress(v)
  const at = a.lastIndexOf('@')
  if (at < 1) return a
  let user = a.slice(0, at).replace(/\+.*$/, '')
  const domain = a.slice(at + 1) === 'googlemail.com' ? 'gmail.com' : a.slice(at + 1)
  if (domain === 'gmail.com') user = user.replace(/\./g, '')
  return user + '@' + domain
}
export function dedupeRecipients(to: string[], cc: string[] = [], bcc: string[] = []): { to: string[]; cc: string[]; bcc: string[] } {
  const seen = new Set<string>()
  const keep = (list: string[]) => {
    const out: string[] = []
    for (const raw of list || []) {
      const v = String(raw || '').trim()
      if (!v) continue
      const k = mailboxKey(v)
      if (seen.has(k)) continue
      seen.add(k); out.push(v)
    }
    return out
  }
  const t = keep(to), c = keep(cc), b = keep(bcc)
  return { to: t, cc: c, bcc: b }
}
