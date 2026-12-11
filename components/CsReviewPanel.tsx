'use client'
// THE CS REVIEW PANEL (lib/cs-review): at the top of every claim and glitch. Customer Service's brief, its suggestion
// (OK / Flag / Deny) with reasons, the claim checklist, and, on a Flag or Deny, the override with a one-line reason.
// The chat is the comment thread already on the page; Customer Service's notes show there as "Customer Service".
import { useEffect, useState } from 'react'
import { CS_VERDICT_LABEL, CS_CLAIM_CHECKS, csHolds, type CsEntity, type CsReview } from '@/lib/cs-review'

const TONE: Record<string, string> = {
  open: 'border-line bg-white text-muted',
  ok: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  flagged: 'border-amber-300 bg-amber-50 text-amber-900',
  denied: 'border-rose-300 bg-rose-50 text-rose-800',
}
const when = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }

export default function CsReviewPanel({ type, id, onChanged, chatAnchor }: { type: CsEntity; id: string; onChanged?: () => void; chatAnchor?: string }) {
  const [review, setReview] = useState<CsReview | null>(null)
  const [canOverride, setCanOverride] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [reason, setReason] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    fetch('/api/cs-review?type=' + type + '&id=' + encodeURIComponent(id), { cache: 'no-store' })
      .then(r => r.json()).then(j => { if (!alive || !j?.ok) return; setReview(j.review || null); setCanOverride(!!j.canOverride); setLoaded(true) })
      .catch(() => {})
    return () => { alive = false }
  }, [type, id, tick])

  const override = async () => {
    if (reason.trim().length < 4) { setErr('Give a one-line reason.'); return }
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/cs-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'override', type, id, reason: reason.trim() }) })
      const j = await r.json()
      if (!r.ok || !j.ok) setErr(j.error || 'Could not save the override')
      else { setReason(''); setOpen(false); setTick(t => t + 1); onChanged?.() }
    } catch { setErr('Could not save the override') }
    setBusy(false)
  }

  if (!loaded) return null
  const v = review?.verdict || 'open'
  const held = csHolds(review)
  const checks = type === 'claim' ? CS_CLAIM_CHECKS.map(c => ({ ...c, v: review?.checklist?.[c.key] ?? null })) : []
  return (
    <section className={'rounded-2xl border p-3 mb-4 ' + (held ? 'border-amber-300 bg-amber-50/40' : 'border-line bg-white')}>
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-sm font-semibold text-ink">CS review</h2>
        <span className={'text-[11.5px] font-semibold px-2 py-0.5 rounded-full border ' + (TONE[v] || TONE.open)}>{CS_VERDICT_LABEL[v] || v}</span>
        {review?.decision === 'overridden' && <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded-full border border-line bg-white text-ink">Overridden by {String(review.decided_by || '').split('@')[0]}</span>}
        {review?.reviewed_at && <span className="text-[11px] text-muted">{when(review.reviewed_at)}</span>}
        {chatAnchor && <a href={'#' + chatAnchor} className="ml-auto text-[12px] font-semibold text-muted hover:text-ink">Chat with Customer Service ↓</a>}
      </div>
      {review?.brief ? <p className="mt-2 text-[13px] text-ink whitespace-pre-wrap">{review.brief}</p>
        : <p className="mt-2 text-[12.5px] text-muted">{review ? 'Customer Service has not written a brief yet.' : 'Not in the Customer Service queue yet.'}</p>}
      {review?.reasons?.length ? <ul className="mt-2 list-disc pl-5 text-[12.5px] text-ink">{review.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul> : null}
      {checks.length > 0 && review && (
        <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[12.5px]">
          {checks.map(c => <li key={c.key} className={c.v === true ? 'text-emerald-800' : c.v === false ? 'text-rose-700' : 'text-muted'}>{c.v === true ? '✓' : c.v === false ? '✗' : '·'} {c.label}</li>)}
        </ul>
      )}
      {review?.decision === 'overridden' && review.decision_note && <p className="mt-2 text-[12px] text-muted">Override reason: {review.decision_note}</p>}
      {held && canOverride && (
        <div className="mt-3">
          {!open ? (
            <button type="button" onClick={() => setOpen(true)} className="text-[12.5px] font-semibold px-3 min-h-[36px] rounded-lg border border-line bg-white text-ink hover:border-ink/40">Override this suggestion</button>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <input value={reason} onChange={e => setReason(e.target.value)} maxLength={300} placeholder="One line: why go ahead anyway"
                className="flex-1 min-w-0 basis-60 text-[13px] px-2 min-h-[36px] rounded-lg border border-line bg-white" />
              <button type="button" onClick={override} disabled={busy} className="text-[12.5px] font-semibold px-3 min-h-[36px] rounded-lg bg-ink text-white disabled:opacity-50">{busy ? 'Saving…' : 'Override'}</button>
              <button type="button" onClick={() => { setOpen(false); setErr('') }} className="text-[12.5px] font-semibold px-2 min-h-[36px] text-muted">Cancel</button>
            </div>
          )}
          {err && <div className="mt-1 text-[12px] text-rose-700">{err}</div>}
        </div>
      )}
    </section>
  )
}
