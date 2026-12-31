// Which kind of money movement a Cloudbeds Accounting API transaction is (pure, tested).
// Cloudbeds voids carry the original code with a "V" suffix ("8100" → "8100V"); refunds, authorizations and deposits
// are named in the internal code's description (GET /accounting/v1.0/internal-transaction-codes).
export type CbCode = { code: string; description: string; group: string }
export type PaymentKind = 'charge' | 'refund' | 'void' | 'authorization' | 'deposit'
export function paymentKind(t: { internalTransactionCode?: string | null; description?: string | null; amount?: number | string | null }, code?: CbCode | null): PaymentKind {
  const c = String(t?.internalTransactionCode || '')
  if (/V$/i.test(c)) return 'void'
  const words = `${code?.description || ''} ${t?.description || ''}`
  if (/refund/i.test(words)) return 'refund'
  if (/\bvoid/i.test(words)) return 'void'
  if (/authori[sz]/i.test(words)) return 'authorization'
  if (/deposit/i.test(words)) return 'deposit'
  return 'charge'
}

/** Cloudbeds' free text on a payment, with any run of 8+ digits (spaces or dashes inside allowed) cut to its last 4
 *  (Vic, PR 696): a full card or account number never lands in garden_payments. */
export function maskDigits(x: unknown): string | null {
  const s = typeof x === 'string' ? x : x == null ? '' : String(x)
  if (!s.trim()) return null
  return s.replace(/\d(?:[ -]?\d){7,}/g, m => { const d = m.replace(/\D/g, ''); return '••••' + d.slice(-4) }).slice(0, 200)
}
