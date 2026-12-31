'use client'
// LISTING DETAILS (Jon, 2026-12-18: "in the listing section, the Guesty fields, like the Wi-Fi, the cleaning fee,
// the base rate, etc., should all live there"). One tab with what Guesty holds about the unit itself: pricing,
// booking rules, guest info (Wi-Fi and the rest) and the property facts. Booking settings and guest info used to
// sit in a side rail of Fix next, where they read as more things to fix; they are reference, so they live here.
//
// Money is shown only to people who can see money (lib/access canSeeMoney): the page passes `prices: null`
// otherwise and this card says so instead of rendering blanks. The cleaning fee saves through the same route
// as the building's bulk panel (/api/bulk-policies, one listing). The base and weekend rates are read-only:
// they are set in Guesty and its pricing tools, so the card says where to change them.
import { useState } from 'react'
import { Check, Copy, Loader2, Pencil, ExternalLink } from 'lucide-react'

export type Prices = {
  currency: string
  base: number | null
  weekend: number | null
  cleaning: number | null
  extraPerson: number | null
  guestsIncluded: number | null
  deposit: number | null
  weeklyFactor: number | null
  monthlyFactor: number | null
}

const money = (n: number | null, cur: string) => n == null ? null
  : new Intl.NumberFormat('en-US', { style: 'currency', currency: cur || 'USD', maximumFractionDigits: n % 1 ? 2 : 0 }).format(n)
const discount = (f: number | null) => f != null && f > 0 && f < 1 ? `${Math.round((1 - f) * 100)}% off` : null

/** The card frame every block on this tab shares: a plain title, an optional action, rows under it. */
export function DetailCard({ id, title, action, children }: { id?: string; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} className="rounded-2xl border border-line bg-white overflow-hidden scroll-mt-20">
      <div className="px-4 py-2.5 border-b border-line flex items-center gap-2">
        <h3 className="text-[13px] font-bold text-ink flex-1">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

export function DetailRow({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="px-4 py-2 flex items-baseline gap-3 text-[13px]">
      <dt className="text-muted w-36 shrink-0">{label}</dt>
      <dd className="font-semibold text-ink flex-1 min-w-0 break-words">{children}</dd>
      {hint && <span className="text-[11px] text-muted text-right shrink-0">{hint}</span>}
    </div>
  )
}

export function PricingCard({ listingId, prices, guestyHref }: { listingId: string; prices: Prices | null; guestyHref: string }) {
  const [edit, setEdit] = useState(false)
  const [fee, setFee] = useState(prices?.cleaning != null ? String(prices.cleaning) : '')
  const [saved, setSaved] = useState<number | null>(prices?.cleaning ?? null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  if (!prices) {
    return (
      <DetailCard title="Pricing">
        <p className="px-4 py-3 text-[12.5px] text-muted">Rates and fees are visible to people with money access.</p>
      </DetailCard>
    )
  }
  const cur = prices.currency || 'USD'

  async function save() {
    const n = Number(fee)
    if (!fee.trim() || !Number.isFinite(n) || n < 0) { setMsg({ ok: false, text: 'Enter a fee of 0 or more.' }); return }
    if (n === saved) { setEdit(false); return }
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/bulk-policies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingIds: [listingId], policy: { cleaningFee: n } }) })
      const j = await r.json().catch(() => ({}))
      const res = Array.isArray(j?.results) ? j.results[0] : null
      if (!r.ok || j?.error || (res && res.ok === false)) throw new Error(j?.error || res?.error || 'Guesty did not take it')
      setSaved(n); setEdit(false); setMsg({ ok: true, text: 'Cleaning fee saved to Guesty.' })
    } catch (e: any) { setMsg({ ok: false, text: String(e?.message || e) }) } finally { setBusy(false) }
  }

  return (
    <DetailCard title="Pricing" action={
      <a href={guestyHref} target="_blank" rel="noopener noreferrer" className="text-[11.5px] font-semibold text-muted hover:text-ink inline-flex items-center gap-1">
        <ExternalLink size={11} /> Rates in Guesty
      </a>
    }>
      <dl className="divide-y divide-line">
        <DetailRow label="Base rate" hint="per night">{money(prices.base, cur) ?? <span className="text-muted font-normal">Not set</span>}</DetailRow>
        {prices.weekend != null && prices.weekend !== prices.base && <DetailRow label="Weekend rate" hint="per night">{money(prices.weekend, cur)}</DetailRow>}
        <DetailRow label="Cleaning fee" hint={edit ? undefined : 'per stay'}>
          {edit ? (
            <span className="inline-flex items-center gap-2 flex-wrap">
              <input type="number" min={0} step="1" value={fee} onChange={e => setFee(e.target.value)} autoFocus
                className="h-7 w-24 rounded-md border border-line px-2 text-[12.5px] font-normal" />
              <button onClick={save} disabled={busy} className="text-[11.5px] font-semibold rounded-md bg-brand-600 text-white px-2 py-1 disabled:opacity-50 inline-flex items-center gap-1">
                {busy ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} Save to Guesty
              </button>
              <button onClick={() => { setEdit(false); setFee(saved != null ? String(saved) : ''); setMsg(null) }} className="text-[11.5px] text-muted font-normal">Cancel</button>
            </span>
          ) : (
            <span className="inline-flex items-center gap-2">
              {money(saved, cur) ?? <span className="text-muted font-normal">Not set</span>}
              <button onClick={() => { setEdit(true); setMsg(null) }} className="text-[11.5px] font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1"><Pencil size={11} /> Edit</button>
            </span>
          )}
        </DetailRow>
        {prices.extraPerson != null && prices.extraPerson > 0 && (
          <DetailRow label="Extra guest fee" hint={prices.guestsIncluded ? `after ${prices.guestsIncluded} guests` : 'per guest'}>{money(prices.extraPerson, cur)}</DetailRow>
        )}
        {prices.deposit != null && prices.deposit > 0 && <DetailRow label="Security deposit">{money(prices.deposit, cur)}</DetailRow>}
        {(discount(prices.weeklyFactor) || discount(prices.monthlyFactor)) && (
          <DetailRow label="Length-of-stay">{[discount(prices.weeklyFactor) && `Weekly ${discount(prices.weeklyFactor)}`, discount(prices.monthlyFactor) && `Monthly ${discount(prices.monthlyFactor)}`].filter(Boolean).join(' · ')}</DetailRow>
        )}
      </dl>
      {msg && <p className={'px-4 py-2 text-[11.5px] border-t border-line ' + (msg.ok ? 'text-emerald-700' : 'text-rose-700')}>{msg.text}</p>}
    </DetailCard>
  )
}

/** The Guesty id, with a copy button: the thing people paste into Slack and Guesty search. */
export function CopyId({ id }: { id: string }) {
  const [done, setDone] = useState(false)
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono text-[12px] font-normal">{id}</span>
      <button onClick={() => { try { navigator.clipboard.writeText(id); setDone(true); setTimeout(() => setDone(false), 1500) } catch { /* no clipboard */ } }}
        className="text-[11.5px] font-semibold text-muted hover:text-ink inline-flex items-center gap-1">
        {done ? <><Check size={11} /> Copied</> : <><Copy size={11} /> Copy</>}
      </button>
    </span>
  )
}
