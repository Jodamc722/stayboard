'use client'
// THE FIX BUTTON (Jon, 2026-12-19: "an agent that will go in and fix it, or you can then say fix and then
// prompt what you want to fix … built into Lighthouse"). On every page: tap Fix, point at the wrong number
// (or don't), say what is off. The agent (lib/fix/agent.ts) reads what the page was given, the data and
// the code behind it, and comes back with why and a proposed fix. Data fixes are applied only when an
// admin taps Approve; code fixes come with a ready prompt for Claude, who builds them as a pull request.
// All reports: /fixes.
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { isSealedPage } from '@/lib/fix/rules'
import { Wrench, X, Crosshair, Send, Check, Undo2, Copy, Loader2, ExternalLink } from 'lucide-react'

export function openFix() {
  try { window.dispatchEvent(new CustomEvent('lh:fix')) } catch { /* SSR */ }
}

/** The small button the Shell shows in the page strip (desktop) and the header (phone). */
export function FixButton({ compact }: { compact?: boolean }) {
  if (compact) {
    return (
      <button type="button" onClick={openFix} aria-label="Report wrong data" title="Wrong number? Fix it"
        className="hidden min-[390px]:grid w-10 h-10 rounded-lg border border-line place-items-center text-muted hover:text-ink active:bg-app">
        <Wrench size={16} />
      </button>
    )
  }
  return (
    <button type="button" onClick={openFix} title="Something on this page is wrong? Point at it and say what is off."
      className="ml-auto inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-line bg-white text-[12px] font-semibold text-muted hover:text-ink hover:bg-app">
      <Wrench size={13} /> Fix
    </button>
  )
}

export type FixRequest = {
  id: string; created_at: string; updated_at: string; reporter: string | null; page_path: string | null; page_label: string | null
  picked: { text?: string; label?: string; context?: string } | null; message: string
  thread: { role: 'user' | 'agent'; text: string; at?: string; by?: string }[]
  status: 'investigating' | 'answered' | 'needs_approval' | 'building' | 'fixed' | 'not_wrong' | 'failed' | 'closed'
  finding: { verdict: string; summary: string; cause: string; where: string; confidence: number; checked: string[] } | null
  proposals: any[]; error: string | null; run_meta?: any
}

export const FIX_STATUS: Record<FixRequest['status'], { label: string; tone: string }> = {
  investigating: { label: 'Checking…', tone: 'bg-slate-100 text-slate-700' },
  answered: { label: 'Answered', tone: 'bg-sky-50 text-sky-700' },
  needs_approval: { label: 'Fix waiting for approval', tone: 'bg-amber-50 text-amber-800' },
  building: { label: 'Code fix being built', tone: 'bg-violet-50 text-violet-700' },
  fixed: { label: 'Fixed', tone: 'bg-emerald-50 text-emerald-700' },
  not_wrong: { label: 'Not wrong', tone: 'bg-slate-100 text-slate-700' },
  failed: { label: 'Could not finish', tone: 'bg-rose-50 text-rose-700' },
  closed: { label: 'Closed', tone: 'bg-slate-100 text-slate-500' },
}

const btn = 'inline-flex items-center justify-center gap-1.5 min-h-[34px] text-[12.5px] font-semibold rounded-lg px-3 py-1.5 border border-line bg-white text-ink hover:bg-slate-50 disabled:opacity-50'
const btnP = 'inline-flex items-center justify-center gap-1.5 min-h-[34px] text-[12.5px] font-semibold rounded-lg px-3 py-1.5 bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-50'
const inp = 'w-full text-[16px] sm:text-[13px] border border-line rounded-lg px-2.5 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-brand-200'

async function api(method: 'GET' | 'POST', body?: any, qs = ''): Promise<any> {
  const r = await fetch('/api/fix' + qs, method === 'GET' ? { cache: 'no-store' } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok && !j.request) throw new Error(j.message || j.error || 'Something went wrong')
  return j
}

const fmtVal = (v: any) => v === null || v === undefined ? 'empty' : typeof v === 'object' ? JSON.stringify(v) : String(v)

function DataCard({ p, admin, act }: { p: any; admin: boolean; act: (op: string, pid: string) => Promise<void> }) {
  const first = Array.isArray(p.preview) ? p.preview[0] : null
  const [busy, setBusy] = useState(false)
  const go = async (op: string) => { setBusy(true); try { await act(op, p.id) } finally { setBusy(false) } }
  return (
    <div className="rounded-xl border border-line p-3 space-y-2 bg-white">
      <div className="flex items-start gap-2">
        <span className="text-[10.5px] uppercase tracking-wide font-semibold text-muted mt-0.5">Data</span>
        <div className="text-[13px] font-semibold text-ink flex-1">{p.title}</div>
        <StateTag state={p.state} />
      </div>
      <p className="text-[12.5px] text-ink/80">{p.why}</p>
      <div className="text-[12px] rounded-lg bg-app px-2.5 py-2 space-y-1">
        <div className="text-muted">{p.table} · {Object.entries(p.match || {}).map(([k, v]) => `${k} = ${fmtVal(v)}`).join(', ')} · {p.rows || 1} row{(p.rows || 1) === 1 ? '' : 's'}</div>
        {Object.entries(p.set || {}).map(([k, v]) => (
          <div key={k}><span className="font-semibold">{k}</span>: {first ? <><span className="line-through text-muted">{fmtVal(first[k])}</span> → </> : null}<span className="text-emerald-700 font-semibold">{fmtVal(v)}</span></div>
        ))}
      </div>
      {p.mirror && <p className="text-[12px] text-amber-800">This table is copied from another system; its next sync can put the old value back. The lasting fix is in that system or the sync.</p>}
      {p.note && <p className="text-[12px] text-muted">{p.note}</p>}
      {admin && p.state === 'proposed' && (
        <div className="flex gap-2"><button className={btnP} disabled={busy} onClick={() => go('approve')}><Check size={14} /> Approve and apply</button><button className={btn} disabled={busy} onClick={() => go('reject')}>Reject</button></div>
      )}
      {admin && p.state === 'applied' && <button className={btn} disabled={busy} onClick={() => go('undo')}><Undo2 size={14} /> Undo</button>}
      {!admin && p.state === 'proposed' && <p className="text-[12px] text-muted">Waiting for an admin to approve.</p>}
    </div>
  )
}

function CodeCard({ p, admin, act }: { p: any; admin: boolean; act: (op: string, pid: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [more, setMore] = useState(false)
  const go = async (op: string) => { setBusy(true); try { await act(op, p.id) } finally { setBusy(false) } }
  const copy = async () => { try { await navigator.clipboard.writeText(p.prompt); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* no clipboard */ } }
  return (
    <div className="rounded-xl border border-line p-3 space-y-2 bg-white">
      <div className="flex items-start gap-2">
        <span className="text-[10.5px] uppercase tracking-wide font-semibold text-muted mt-0.5">Code</span>
        <div className="text-[13px] font-semibold text-ink flex-1">{p.title}</div>
        <StateTag state={p.state} />
      </div>
      <p className="text-[12.5px] text-ink/80">{p.why}</p>
      {Array.isArray(p.files) && p.files.length > 0 && <div className="text-[11.5px] text-muted font-mono break-all">{p.files.join(' · ')}</div>}
      <button className="text-[12px] text-brand-700 font-semibold" onClick={() => setMore(!more)}>{more ? 'Hide the change' : 'Show the change and the prompt'}</button>
      {more && (
        <div className="space-y-2">
          <pre className="text-[11.5px] whitespace-pre-wrap rounded-lg bg-app px-2.5 py-2">{p.change}</pre>
          <pre className="text-[11.5px] whitespace-pre-wrap rounded-lg bg-app px-2.5 py-2 max-h-60 overflow-auto">{p.prompt}</pre>
        </div>
      )}
      {p.note && <p className="text-[12px] text-muted">{p.note}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={btn} onClick={copy}><Copy size={14} /> {copied ? 'Copied' : 'Copy prompt for Claude'}</button>
        {admin && p.state === 'proposed' && <><button className={btnP} disabled={busy} onClick={() => go('approve')}><Check size={14} /> Approve</button><button className={btn} disabled={busy} onClick={() => go('reject')}>Reject</button></>}
        {admin && p.state === 'approved' && <button className={btn} disabled={busy} onClick={() => go('done')}><Check size={14} /> Mark shipped</button>}
      </div>
      {p.state === 'approved' && <p className="text-[12px] text-muted">Approved. Ask Claude to build the approved Lighthouse fixes; it comes back as a pull request to merge.</p>}
    </div>
  )
}

function StateTag({ state }: { state: string }) {
  const m: Record<string, [string, string]> = {
    proposed: ['Proposed', 'bg-amber-50 text-amber-800'], applied: ['Applied', 'bg-emerald-50 text-emerald-700'], approved: ['Approved', 'bg-violet-50 text-violet-700'],
    done: ['Shipped', 'bg-emerald-50 text-emerald-700'], rejected: ['Rejected', 'bg-slate-100 text-slate-500'], undone: ['Undone', 'bg-slate-100 text-slate-600'], failed: ['Failed', 'bg-rose-50 text-rose-700'],
  }
  const [label, tone] = m[state] || [state, 'bg-slate-100 text-slate-600']
  return <span className={'shrink-0 text-[10.5px] font-semibold rounded-full px-2 py-0.5 ' + tone}>{label}</span>
}

/** One report: the finding, the proposed fixes, and a box to tell the agent more. Used in the panel and on /fixes. */
export function FixRequestView({ req, admin, onChange }: { req: FixRequest; admin: boolean; onChange: (r: FixRequest | null) => void }) {
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const st = FIX_STATUS[req.status] || FIX_STATUS.answered
  const act = async (op: string, proposalId: string) => {
    setErr('')
    try { const j = await api('POST', { op, id: req.id, proposalId }); if (j.request) onChange(j.request); if (j.ok === false && j.error) setErr(j.error) } catch (e: any) { setErr(e.message) }
  }
  const send = async () => {
    if (!reply.trim()) return
    setBusy(true); setErr('')
    try { await api('POST', { op: 'reply', id: req.id, message: reply.trim() }); setReply(''); onChange({ ...req, status: 'investigating', thread: req.thread.concat([{ role: 'user', text: reply.trim() }]) }) } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }
  const close = async () => { try { await api('POST', { op: 'close', id: req.id }); onChange({ ...req, status: 'closed' }) } catch (e: any) { setErr(e.message) } }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className={'text-[11px] font-semibold rounded-full px-2 py-0.5 ' + st.tone}>{st.label}</span>
        {req.page_path && <a href={req.page_path} className="text-[11.5px] text-muted hover:text-ink inline-flex items-center gap-1">{req.page_label || req.page_path} <ExternalLink size={11} /></a>}
      </div>
      {req.picked?.text && <div className="text-[12px] text-muted">Pointed at: <span className="text-ink font-semibold">“{req.picked.text.slice(0, 120)}”</span>{req.picked.label ? <> · {req.picked.label.slice(0, 80)}</> : null}</div>}
      <div className="space-y-2">
        {req.thread.map((t, i) => (
          <div key={i} className={'text-[13px] rounded-xl px-3 py-2 whitespace-pre-wrap ' + (t.role === 'user' ? 'bg-app text-ink' : 'bg-brand-50/60 text-ink')}>
            <div className="text-[10.5px] uppercase tracking-wide font-semibold text-muted mb-0.5">{t.role === 'user' ? (t.by || req.reporter || 'You').split('@')[0] : 'Fix agent'}</div>
            {t.text}
          </div>
        ))}
        {req.status === 'investigating' && <div className="text-[13px] text-muted inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Reading the page, the data and the code. This takes a minute or two.</div>}
        {req.status === 'failed' && <div className="text-[13px] text-rose-700">{req.error || 'The check did not finish.'}</div>}
      </div>
      {req.finding && req.status !== 'investigating' && (
        <div className="text-[12.5px] space-y-1">
          <div><span className="font-semibold">Why:</span> {req.finding.cause}</div>
          <div className="text-muted">Where: {req.finding.where} · confidence {Math.round((req.finding.confidence || 0) * 100)}%</div>
          {req.finding.checked?.length > 0 && <details className="text-muted"><summary className="cursor-pointer">What it checked</summary><ul className="list-disc ml-5 mt-1">{req.finding.checked.map((c, i) => <li key={i}>{c}</li>)}</ul></details>}
        </div>
      )}
      {Array.isArray(req.proposals) && req.proposals.length > 0 && (
        <div className="space-y-2">
          {req.proposals.map(p => p.kind === 'code' ? <CodeCard key={p.id} p={p} admin={admin} act={act} /> : <DataCard key={p.id} p={p} admin={admin} act={act} />)}
        </div>
      )}
      {err && <div className="text-[12.5px] text-rose-700">{err}</div>}
      {req.status !== 'investigating' && req.status !== 'closed' && (
        <div className="space-y-2">
          <textarea className={inp} rows={2} value={reply} onChange={e => setReply(e.target.value)} placeholder="Not quite? Tell it what to check or exactly what to fix…" />
          <div className="flex gap-2">
            <button className={btnP} disabled={busy || !reply.trim()} onClick={send}><Send size={14} /> Send</button>
            <button className={btn} onClick={close}>Close report</button>
          </div>
        </div>
      )}
    </div>
  )
}

function pageApis(): string[] {
  try {
    const out: string[] = []
    for (const e of performance.getEntriesByType('resource') as PerformanceResourceTiming[]) {
      try {
        const u = new URL(e.name)
        if (u.origin !== location.origin || !u.pathname.startsWith('/api/') || u.pathname.startsWith('/api/fix')) continue
        const s = u.pathname + u.search
        const at = out.indexOf(s); if (at >= 0) out.splice(at, 1)
        out.push(s)
      } catch { /* skip */ }
    }
    return out.slice(-15)
  } catch { return [] }
}

const textOf = (el: Element | null) => (el && (el as HTMLElement).innerText ? (el as HTMLElement).innerText : el?.textContent || '').replace(/\s+/g, ' ').trim()

function describe(el: HTMLElement): { text: string; label: string; context: string } {
  const text = textOf(el).slice(0, 300)
  let label = '', context = ''
  let cur: HTMLElement | null = el.parentElement
  for (let i = 0; cur && i < 7; i++, cur = cur.parentElement) {
    const t = textOf(cur)
    if (!label && t && t !== text && t.length <= 200) label = t
    if (t.length <= 800) context = t
    else break
  }
  return { text, label: label.slice(0, 200), context: context.slice(0, 800) }
}

/** Mounted once in the Shell. Opens on openFix(). */
export function FixHost({ pageLabel }: { pageLabel?: string | null }) {
  const path = usePathname()
  const sealed = isSealedPage(path)   // the vault: describe it in words, nothing on the page is captured
  const [open, setOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<{ text: string; label: string; context: string } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [req, setReq] = useState<FixRequest | null>(null)
  const [admin, setAdmin] = useState(false)
  const hl = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const on = () => { setOpen(true); setReq(null); setPicked(null); setMessage(''); setErr('') }
    window.addEventListener('lh:fix', on)
    return () => window.removeEventListener('lh:fix', on)
  }, [])

  // Point at it: the next tap on the page is the thing that is wrong. Nothing on the page runs.
  useEffect(() => {
    if (!picking) return
    const clear = () => { if (hl.current) { hl.current.style.outline = ''; hl.current.style.outlineOffset = '' ; hl.current = null } }
    const over = (e: Event) => {
      const t = e.target as HTMLElement
      if (!t || t.closest('[data-fix-ui]')) return
      clear(); hl.current = t; t.style.outline = '2px solid #f59e0b'; t.style.outlineOffset = '2px'
    }
    const click = (e: Event) => {
      const t = e.target as HTMLElement
      if (!t || t.closest('[data-fix-ui]')) return
      e.preventDefault(); e.stopPropagation()
      clear(); setPicked(describe(t)); setPicking(false); setOpen(true)
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { clear(); setPicking(false); setOpen(true) } }
    document.addEventListener('mouseover', over, true)
    document.addEventListener('click', click, true)
    document.addEventListener('keydown', key, true)
    return () => { clear(); document.removeEventListener('mouseover', over, true); document.removeEventListener('click', click, true); document.removeEventListener('keydown', key, true) }
  }, [picking])

  // While the agent works, look every few seconds.
  const poll = useCallback(async (id: string) => {
    for (let i = 0; i < 120; i++) {
      await new Promise(r => setTimeout(r, 3000))
      try {
        const j = await api('GET', undefined, '?id=' + encodeURIComponent(id))
        setAdmin(!!j.admin)
        setReq(j.request)
        if (j.request.status !== 'investigating') return
      } catch { /* keep trying */ }
    }
  }, [])
  useEffect(() => { if (req && req.status === 'investigating') poll(req.id) }, [req?.id, req?.status === 'investigating']) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!message.trim()) return
    setBusy(true); setErr('')
    try {
      const j = await api('POST', { op: 'create', message: message.trim(), pagePath: (path || '') + (typeof location !== 'undefined' ? location.search : ''), pageLabel: pageLabel || document.title, picked: sealed ? null : picked, apis: pageApis() })
      setReq({ id: j.id, created_at: '', updated_at: '', reporter: null, page_path: path, page_label: pageLabel || null, picked, message, thread: [{ role: 'user', text: message.trim() }], status: 'investigating', finding: null, proposals: [], error: null })
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  if (picking) {
    return (
      <div data-fix-ui className="print:hidden fixed z-[60] top-3 left-1/2 -translate-x-1/2 rounded-full bg-ink text-white text-[13px] px-4 py-2 shadow-lg flex items-center gap-3">
        <Crosshair size={15} /> Tap the number that is wrong
        <button className="underline text-white/80" onClick={() => { setPicking(false); setOpen(true) }}>Cancel</button>
      </div>
    )
  }
  if (!open) return null
  return (
    <div data-fix-ui className="print:hidden fixed z-50 inset-0 sm:inset-auto sm:bottom-5 sm:right-4 sm:w-[430px] sm:max-h-[85vh] flex flex-col bg-white sm:border sm:border-line sm:rounded-2xl sm:shadow-2xl overflow-hidden pt-safe sm:pt-0">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-line">
        <Wrench size={16} className="text-brand-700" />
        <div className="font-semibold text-[14px] text-ink flex-1">Fix something on this page</div>
        <a href="/fixes" className="text-[12px] text-muted hover:text-ink">All reports</a>
        <button aria-label="Close" onClick={() => setOpen(false)} className="w-8 h-8 grid place-items-center rounded-lg text-muted hover:text-ink"><X size={16} /></button>
      </div>
      <div className="flex-1 overflow-auto px-4 py-3 space-y-3 pb-safe">
        {!req ? (
          <>
            <p className="text-[12.5px] text-muted">{sealed ? 'Nothing on this page is captured. Leave out any code, password or account number, and' : 'Point at the wrong number if you can, then'} say what is off or exactly what you want fixed. The agent checks the page, the data and the code, tells you why, and proposes the fix. Nothing changes until an admin approves it.</p>
            {!sealed && <div className="flex items-center gap-2">
              <button className={btn} onClick={() => { setOpen(false); setPicking(true) }}><Crosshair size={14} /> {picked ? 'Point again' : 'Point at it'}</button>
              {picked && <span className="text-[12px] text-ink truncate">“{picked.text.slice(0, 60) || '(empty)'}”</span>}
            </div>}
            <textarea className={inp} rows={4} autoFocus value={message} onChange={e => setMessage(e.target.value)}
              placeholder="e.g. Messages waiting says 2 but the board shows 20. Or: set the clean fee on Elser 1615 to $150." />
            {err && <div className="text-[12.5px] text-rose-700">{err}</div>}
            <button className={btnP} disabled={busy || !message.trim()} onClick={submit}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Check and fix</button>
          </>
        ) : (
          <FixRequestView req={req} admin={admin} onChange={r => setReq(r)} />
        )}
      </div>
    </div>
  )
}
