// VAULT RULES — pure functions, no I/O and no secrets, so the browser form, the server routes and the
// tests (lib/__tests__/vault-rules.test.mjs) all read the same ones.
//
// BANK DETAILS (Jon, 2026-12-22: "a secure way for me to share sensitive information like BANK details
// through lighthouse so that she can gain access"). A bank item is an ordinary vault secret whose
// plaintext is a small JSON of fields, sealed as ONE value. Rules a login does not have:
//   - every field is inside the sealed value; nothing typed there is also kept as a note, username or hint
//   - it is never filed in a group vault, so the only people who can open it are the ones named on it
//   - sharing it lets someone open it, never edit it or pass it on
//   - it is opened only once the opening has been written to the log

export const BANK = 'bank'
export const BANK_HINT = 'Bank details'

export type BankFieldId = 'holder' | 'bank' | 'kind' | 'routing' | 'account' | 'swift' | 'notes'
export const BANK_FIELDS: { id: BankFieldId; label: string; placeholder?: string; long?: boolean; digits?: boolean }[] = [
  { id: 'holder', label: 'Name on the account' },
  { id: 'bank', label: 'Bank' },
  { id: 'kind', label: 'Type', placeholder: 'checking or savings' },
  { id: 'routing', label: 'Routing number', digits: true },
  { id: 'account', label: 'Account number' },
  { id: 'swift', label: 'SWIFT / IBAN', placeholder: 'only for wires from abroad' },
  { id: 'notes', label: 'Anything else', placeholder: 'bank address, wire instructions, online login…', long: true },
]
export type BankDetails = Partial<Record<BankFieldId, string>>

const squash = (v: any) => String(v ?? '').replace(/[\s-]/g, '')

/** The check digit every US routing number carries. Catches one wrong or two swapped digits. */
export function routingOk(v: string): boolean {
  const d = squash(v)
  if (!/^\d{9}$/.test(d) || /^0{9}$/.test(d)) return false
  const n = d.split('').map(Number)
  return (3 * (n[0] + n[3] + n[6]) + 7 * (n[1] + n[4] + n[7]) + (n[2] + n[5] + n[8])) % 10 === 0
}

/** Trim and check what was typed. The message never repeats a value back. */
export function cleanBank(input: any): { ok: true; value: BankDetails } | { ok: false; error: string } {
  const value: BankDetails = {}
  for (const f of BANK_FIELDS) {
    const raw = input && typeof input === 'object' ? input[f.id] : ''
    const s = (typeof raw === 'string' ? raw : '').trim().slice(0, f.long ? 4000 : 200)
    if (s) value[f.id] = f.digits ? squash(s) : s
  }
  if (!value.account && !value.swift) return { ok: false, error: 'Add the account number (or the IBAN).' }
  if (value.routing && !routingOk(value.routing)) return { ok: false, error: 'That routing number has a digit wrong. It should be 9 digits; check it against a check or the bank.' }
  return { ok: true, value }
}
export const bankTouched = (input: any): boolean =>
  !!input && typeof input === 'object' && BANK_FIELDS.some(f => typeof input[f.id] === 'string' && input[f.id].trim())

/** The opened value back into fields. Anything that is not ours (an import, say) is shown as one block. */
export function readBank(plain: string): BankDetails {
  try {
    const j = JSON.parse(plain)
    if (j && typeof j === 'object' && !Array.isArray(j)) {
      const out: BankDetails = {}
      for (const f of BANK_FIELDS) if (typeof j[f.id] === 'string' && j[f.id]) out[f.id] = j[f.id]
      if (Object.keys(out).length) return out
    }
  } catch { /* not JSON */ }
  return { notes: String(plain) }
}

/** A name shows on the list and in the log, so an account number does not belong in it. */
export const looksLikeAccountNumber = (s: any): boolean => /(?:\d[\s-]?){7,}/.test(String(s ?? ''))

// ── PINs ─────────────────────────────────────────────────────────────────────────────────────────
export const PIN_MIN = 8
export function pinProblem(pin: any): string | null {
  const p = String(pin ?? '').trim()
  if (p.length < PIN_MIN || p.length > 64) return 'Use ' + PIN_MIN + ' to 64 characters. Letters, numbers and symbols all work.'
  if (/^(.)\1+$/.test(p)) return 'Pick one that is not the same character repeated.'
  if ('01234567890123456789'.includes(p) || '98765432109876543210'.includes(p)) return 'Pick one that is not digits in a row.'
  if (/^(pass ?word|letmein|qwerty|welcome)[\d!@#$. ]*$/i.test(p)) return 'Pick one that is harder to guess.'
  return null
}

// ── Who may change whose vault access ────────────────────────────────────────────────────────────
/** Letting someone in, widening them or clearing a PIN is the owner's alone. Any admin may close the
 *  door on a team member; an admin's own row, another admin's and the owner's are the owner's to change. */
export function accessChangeProblem(o: { byOwner: boolean; self: boolean; targetOwner: boolean; targetAdmin: boolean; closing: boolean }): string | null {
  if (o.targetOwner && !o.byOwner) return 'Only the owner can change the owner’s vault access.'
  if (o.targetOwner && o.closing) return 'The workspace owner cannot be locked out of the vault.'
  if (o.byOwner) return null
  if (!o.closing) return 'Only the owner can let someone into the vault.'
  if (o.self || o.targetAdmin) return 'Only the owner can change an admin’s vault access.'
  return null
}

/** The bank details form (built 2026-12-22) stays out of the Vault's screens until Jon says to turn it on. */
export const BANK_ENTRY = false

// ── The log, in words (Jon, 2026-12-23: "a log of whose access it and whatever they copy … or open up") ─────
const FIELD_WORDS: Record<string, string> = {
  title: 'name', secret_cipher: 'password', notes_cipher: 'notes', category: 'type', property_id: 'property', unit_no: 'unit',
  username: 'username', url: 'link', expires_on: 'expiry date', collection_id: 'who can open it', tags: 'tags', reservation_id: 'reservation',
}
/** Which fields an edit touched, never what they became. */
export const changedWords = (keys: string[]): string => Array.from(new Set(keys.map(k => FIELD_WORDS[k]).filter(Boolean))).join(', ') || 'no change'

export type LogKind = 'in' | 'open' | 'copy' | 'refused' | 'change'
export type LogRow = { action: string; detail?: string | null; title?: string | null }

/** One line of the log as a sentence without its subject: { verb: 'Copied the password for', thing: 'Airbnb' }. */
export function logWords(r: LogRow): { kind: LogKind; verb: string; thing: string } {
  const d = String(r.detail || ''), t = String(r.title || '')
  const f = ['password', 'username', 'notes'].includes(d) ? 'the ' + d : 'the login'
  switch (r.action) {
    case 'unlock': return { kind: 'in', verb: 'Opened the Vault', thing: '' }
    case 'lock': return { kind: 'in', verb: 'Locked the Vault', thing: '' }
    case 'open': return { kind: 'open', verb: 'Looked at ' + f + ' for', thing: t }
    case 'copy': return { kind: 'copy', verb: 'Copied ' + f + ' for', thing: t }
    // Before 2026-12-23 one action covered both, with the copy in the detail.
    case 'reveal': return /copied/i.test(d) ? { kind: 'copy', verb: 'Copied the password for', thing: t } : { kind: 'open', verb: 'Looked at the password for', thing: t }
    case 'download': {
      const rec = d.match(/(salato-verify|reservation-docs):/)
      return rec ? { kind: 'open', verb: 'Opened a record', thing: rec[1] === 'salato-verify' ? 'Salato verification' : 'Registration form' } : { kind: 'open', verb: 'Opened the file for', thing: t }
    }
    case 'guest_id_view': return { kind: 'open', verb: 'Looked at a guest ID', thing: '' }
    case 'export': return { kind: 'copy', verb: 'Downloaded every login', thing: '' }
    case 'denied':
      if (/locked out/i.test(d)) return { kind: 'refused', verb: 'Was locked out after wrong tries', thing: t }
      if (/^wrong/i.test(d)) return { kind: 'refused', verb: 'Entered a wrong password', thing: t }
      if (/no vault access/i.test(d)) return { kind: 'refused', verb: 'Tried to open the Vault without access', thing: t }
      return { kind: 'refused', verb: 'Was refused', thing: t }
    case 'create': return { kind: 'change', verb: 'Added', thing: t || d.replace(/^\w+: /, '') }
    case 'update': return { kind: 'change', verb: t ? 'Changed ' + (d && d !== 'no change' ? d + ' on' : '') : 'Changed', thing: t || d }
    case 'delete': return { kind: 'change', verb: 'Deleted', thing: t || d }
    case 'import': return { kind: 'change', verb: 'Loaded logins from a file:', thing: d }
    case 'move': return { kind: 'change', verb: 'Changed who can open', thing: d.replace(/ item\(s\) → /, ' logins to ') }
    case 'grant': return { kind: 'change', verb: 'Shared ' + (t || 'a group') + ' with', thing: d.replace(/ \((view|manage)\)$/, '').replace(/ → vault .*/, '') }
    case 'revoke': return { kind: 'change', verb: 'Stopped sharing ' + (t || 'a group') + ' with', thing: d.replace(/ ✕ vault .*/, '') }
    case 'access_grant': return { kind: 'change', verb: 'Let in', thing: d.split(' · ')[0] }
    case 'access_revoke': return { kind: 'change', verb: 'Took access away from', thing: d.split(' · ')[0] }
    case 'access': return { kind: 'change', verb: 'Changed access for', thing: d.split(' · ')[0] }
    case 'access_pin': return { kind: 'change', verb: /cleared/.test(d) ? 'Cleared the Vault password of' : 'Chose a new Vault password', thing: /cleared/.test(d) ? d.split(' · ')[0] : '' }
    case 'code-set': return { kind: 'change', verb: 'Changed the vault code', thing: '' }
    default: return { kind: 'change', verb: String(r.action || '').replace(/[_-]/g, ' '), thing: t || d }
  }
}
/** Automatic lines nobody needs to read in the log. */
export const quietLog = (r: LogRow): boolean => r.action === 'backup'
