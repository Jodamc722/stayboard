'use client'
import { useState } from 'react'
import { UploadCloud, Loader2, Check, AlertTriangle } from 'lucide-react'

// Re-sends the guest link of every APPROVED guidebook into the Guesty "Guidebook" custom field
// (one per listing, the newest approved book). Drafts are never sent: the route skips them
// (Jon, 2026-12-18: "link does not push to guesty until approved").
export function PushGuestyButton() {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  async function push() {
    if (busy) return
    // Nothing is written to Guesty without a person confirming (Jon, 2026-11-20), and only approved
    // books are written at all (2026-12-18).
    if (!window.confirm('Re-send the guest link of every APPROVED guidebook into Guesty\u2019s Guidebook field, one per listing? Drafts are not sent \u2014 approve them in Review first.')) return
    setBusy(true); setMsg(''); setErr('')
    try {
      const r = await fetch('/api/guidebook/push-guesty', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ all: true }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d?.ok) throw new Error(d?.error || 'Push failed')
      setMsg('Pushed ' + (d.pushed ?? 0) + ' of ' + (d.total ?? 0) + ' approved to Guesty')
    } catch (e: any) {
      setErr(e?.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={push} disabled={busy} title="Re-send each approved guidebook's guest link into the Guesty Guidebook custom field (drafts are skipped)" className="inline-flex items-center gap-1 text-[12px] font-semibold rounded-lg border border-neutral-200 bg-white text-ink px-2.5 py-1 hover:bg-app disabled:opacity-50">
        {busy ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={13} />}
        {busy ? 'Pushing…' : 'Push approved to Guesty'}
      </button>
      {msg && <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-green-700"><Check size={13} />{msg}</span>}
      {err && <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-rose-600"><AlertTriangle size={13} />{err}</span>}
    </span>
  )
}
