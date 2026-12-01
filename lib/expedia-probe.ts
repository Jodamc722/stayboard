import 'server-only'
// WHAT GUESTY HOLDS ABOUT A PROMOTION ON A BOOKING (2026-12-01). The reservation mirror keeps a short list of
// fields and none of them names a promotion, so before the Expedia watch can say "a promotion is attached"
// somebody has to look at the whole record. This reads one reservation in full and returns only WHERE a
// promotion, a rate plan or a discount is mentioned: the path and a short value. Guest details and payment
// details are never walked. Admin diagnostics only.
import { guestyGet } from './guesty'

const SKIP = /^(guest|guests|payments?|paymentMethods?|card|creditCard|phones?|emails?|address|token|accessToken|secret)$/i
const HIT = /promo|rate.?plan|discount|coupon|deal|offer|christmas|xmas|holiday|special|member|package|campaign|markdown/i

export type ProbeHit = { path: string; value: string }

/** Every path in `obj` whose key or short string value looks like a promotion, rate plan or discount. */
export function promoPaths(obj: any, max = 80): ProbeHit[] {
  const out: ProbeHit[] = []
  const walk = (v: any, path: string, depth: number) => {
    if (out.length >= max || depth > 7 || v == null) return
    if (Array.isArray(v)) { v.slice(0, 12).forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1)); return }
    if (typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (SKIP.test(k)) continue
        const p = path ? `${path}.${k}` : k
        const x = (v as any)[k]
        if (HIT.test(k)) { out.push({ path: p, value: (typeof x === 'object' ? JSON.stringify(x) : String(x)).slice(0, 220) }); if (typeof x !== 'object') continue }
        walk(x, p, depth + 1)
      }
      return
    }
    if (typeof v === 'string' && v.length < 400 && HIT.test(v)) out.push({ path, value: v.slice(0, 220) })
  }
  walk(obj, '', 0)
  return out
}

const shape = (v: any): any => {
  const arr = Array.isArray(v) ? v : Array.isArray(v?.results) ? v.results : Array.isArray(v?.data) ? v.data : Array.isArray(v?.promotions) ? v.promotions : null
  if (!arr) return { keys: v && typeof v === 'object' ? Object.keys(v).slice(0, 30) : typeof v }
  return { count: arr.length, keys: arr[0] && typeof arr[0] === 'object' ? Object.keys(arr[0]).slice(0, 40) : [], first: arr.slice(0, 12).map((x: any) => JSON.stringify(x, (k, val) => (SKIP.test(k) ? undefined : val)).slice(0, 700)) }
}

export async function probeReservation(id: string): Promise<any> {
  const out: any = { id }
  try {
    const raw = await guestyGet<any>(`/reservations/${encodeURIComponent(id)}`)
    const r = raw?.data ?? raw
    out.keys = r && typeof r === 'object' ? Object.keys(r).sort() : []
    out.source = r?.source; out.integration = r?.integration ? Object.keys(r.integration) : null
    out.hits = promoPaths(r)
    out.moneyKeys = r?.money && typeof r.money === 'object' ? Object.keys(r.money).sort() : []
  } catch (e: any) { out.error = String(e?.message || e).slice(0, 300) }
  // What the account's own promotion and rate plan lists look like (names and shapes only).
  for (const [name, path] of [['promotions', '/rm-promotions/promotions'], ['ratePlans', '/rm-rate-plans-ext/rate-plans?limit=25'], ['ratePlansV1', '/rate-plans?limit=25']] as const) {
    try { out[name] = shape(await guestyGet<any>(path)) } catch (e: any) { out[name] = { error: String(e?.message || e).slice(0, 200) } }
  }
  return out
}
