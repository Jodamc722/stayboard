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
export const PIN_MIN = 6
export function pinProblem(pin: any): string | null {
  const p = String(pin ?? '').trim()
  if (p.length < PIN_MIN || p.length > 32) return 'Use ' + PIN_MIN + ' to 32 characters.'
  if (/^(.)\1+$/.test(p)) return 'Pick one that is not the same character repeated.'
  if ('01234567890123456789'.includes(p) || '98765432109876543210'.includes(p)) return 'Pick one that is not digits in a row.'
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
