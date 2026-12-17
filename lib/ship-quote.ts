// LIVE CARRIER QUOTE (Jon 2026-12-17). Asks Shippo for the real USPS / UPS / FedEx prices for one parcel from our
// office to the guest, picks the cheapest, and adds the markup (lib/ship-quote-rules). Server only: the key
// (SHIPPO_API_KEY, Vercel) and the guest's address never reach the page. Without a key or an office address it says
// so, and the page keeps the built-in estimate (lib/lost-found-ship), labelled as an estimate.
import { getSettingFresh } from './app-settings'
import { readRates, quoteFromRates, shippoShipment, addrProblem, type QuoteAddr, type LiveQuote, type QuoteFail } from './ship-quote-rules'

// The key: SHIPPO_API_KEY in Vercel, or the one the team saved on the Lost & Found page (app_settings 'shippo_key',
// write-only: no route ever returns it; app_settings has RLS on with no policies, so only the server reads it).
export const SHIPPO_KEY_SETTING = 'shippo_key'
async function shippoKey(): Promise<string> {
  if (process.env.SHIPPO_API_KEY) return process.env.SHIPPO_API_KEY
  const v = await getSettingFresh<any>(SHIPPO_KEY_SETTING, null).catch(() => null)
  return v && typeof v.key === 'string' ? v.key : ''
}
export async function liveQuoteOn(): Promise<boolean> { return !!(await shippoKey()) }
/** A Shippo LIVE token looks like shippo_live_ + 40 hex; test tokens (shippo_test_) give made-up prices, so refuse them. */
export function shippoKeyProblem(k: string): string {
  const t = String(k || '').trim()
  if (/^shippo_test_/.test(t)) return 'That is a TEST token — its prices are not real. Generate a LIVE token in Shippo (Settings > API).'
  if (!/^shippo_live_[A-Za-z0-9]{20,80}$/.test(t)) return 'That does not look like a Shippo live token (it starts with shippo_live_).'
  return ''
}

export async function liveQuote(o: { from: QuoteAddr | null; to: QuoteAddr | null; lbs: number; dims: [number, number, number]; markupPct: number }): Promise<LiveQuote | QuoteFail> {
  const key = await shippoKey()
  if (!key) return { ok: false, setup: true, reason: 'Live carrier quotes are not switched on yet (no Shippo key) — this is the built-in estimate.' }
  const pf = addrProblem(o.from, 'from'); if (pf) return { ok: false, setup: true, reason: pf }
  const pt = addrProblem(o.to, 'to'); if (pt) return { ok: false, reason: pt }
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000)
    const res = await fetch('https://api.goshippo.com/shipments/', {
      method: 'POST', signal: ctl.signal, cache: 'no-store',
      headers: { Authorization: 'ShippoToken ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(shippoShipment({ from: o.from!, to: o.to!, lbs: o.lbs, dims: o.dims })),
    }).finally(() => clearTimeout(t))
    const j = await res.json().catch(() => null)
    if (!res.ok) return { ok: false, reason: 'The carrier service did not answer (' + res.status + ') — try again, or use the USPS calculator.' }
    return quoteFromRates(readRates(j), o.markupPct)
  } catch {
    return { ok: false, reason: 'Could not reach the carrier service — try again, or use the USPS calculator.' }
  }
}
