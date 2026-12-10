'use client'
// ASK ANYTHING ABOUT TODAY (Lighthouse revamp PR 2). One box under the Today header; the answer comes
// from the day picture this person may see (app/api/command/ask). Read-only: a draft is text to copy,
// nothing is sent. It loads nothing until someone asks, so it never slows the page.
import { useState } from 'react'
import { Loader2, Sparkles, X, Copy, Check } from 'lucide-react'

export function TodayAsk() {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [ans, setAns] = useState<{ q: string; text: string } | null>(null)
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)
  const ask = async () => {
    const question = q.trim()
    if (question.length < 3 || busy) return
    setBusy(true); setErr(''); setCopied(false)
    try {
      const r = await fetch('/api/command/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: question }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) throw new Error(j.error || j.message || 'Could not answer that one.')
      setAns({ q: question, text: String(j.answer || '') })
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy(false) }
  }
  return (
    <section className="space-y-2">
      <form onSubmit={e => { e.preventDefault(); ask() }} className="flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 focus-within:border-ink/40">
        <Sparkles size={16} className="text-brand-600 shrink-0" aria-hidden="true" />
        <input value={q} onChange={e => setQ(e.target.value)} maxLength={300} aria-label="Ask anything about today"
          placeholder="Ask anything about today: what’s running behind, what’s at risk, draft a note to the team…"
          className="flex-1 min-w-0 bg-transparent text-[13.5px] outline-none placeholder:text-muted" />
        <button type="submit" disabled={busy || q.trim().length < 3} className="inline-flex items-center gap-1 rounded-lg bg-ink text-white px-3 min-h-[32px] text-[12.5px] font-semibold disabled:opacity-40">
          {busy ? <Loader2 size={13} className="animate-spin" /> : null} Ask
        </button>
      </form>
      {err && <p className="px-1 text-[12px] font-semibold text-rose-700">{err}</p>}
      {ans && (
        <div className="rounded-xl border border-brand-200 bg-brand-50/40 px-4 py-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">{ans.q}</div>
              <div className="text-[13.5px] text-ink whitespace-pre-wrap leading-relaxed">{ans.text}</div>
            </div>
            <button onClick={() => { try { navigator.clipboard.writeText(ans.text); setCopied(true) } catch { /* no clipboard */ } }} aria-label="Copy the answer" title="Copy" className="shrink-0 p-1.5 rounded-md text-muted hover:text-ink">{copied ? <Check size={14} /> : <Copy size={14} />}</button>
            <button onClick={() => setAns(null)} aria-label="Close the answer" className="shrink-0 p-1.5 rounded-md text-muted hover:text-ink"><X size={14} /></button>
          </div>
          <p className="mt-2 text-[11px] text-muted">Based on the numbers you can see today. Nothing is sent; copy a draft to send it yourself.</p>
        </div>
      )}
    </section>
  )
}
