'use client'
import { useEffect, useMemo, useState } from 'react'
import { lintField, lintCopy, blocks, vrboBytes, vrboCombined, fateOf, VRBO_MAX_BYTES, type CopyField } from '@/lib/channel-lint'
import { ChannelFateStrip } from '@/components/ChannelFateStrip'
import { Sparkles, Wand2, AlertTriangle, Info, UploadCloud, Check, RotateCcw, RefreshCw, MessageSquarePlus, Pencil } from 'lucide-react'

/** A reply that is not JSON (a timeout or crash page) becomes a plain message, not "Unexpected token '<'". */
async function readJson(res: Response): Promise<any> {
  const text = await res.text()
  try { return JSON.parse(text) } catch {
    return { error: res.status === 504 || res.status === 524 || /timeout|timed out/i.test(text)
      ? 'This took longer than the server allows. Try again — or regenerate one section at a time.'
      : 'The server had a problem (' + res.status + '). Try again in a minute.' }
  }
}

type Content = { title: string; summary: string; space: string; access: string; neighborhood: string; transit: string; notes: string }
type Result = {
  listingId: string
  titleMax: number
  current: Content
  proposed: Content
  reviewSignal?: { count: number; avgRating: number | null }
  rationale: string
  warnings: string[]
}

const FIELDS: { key: keyof Content; label: string; rows: number }[] = [
  { key: 'title', label: 'Title', rows: 2 },
  { key: 'summary', label: 'Summary', rows: 5 },
  { key: 'space', label: 'The space', rows: 6 },
  { key: 'access', label: 'Guest access', rows: 4 },
  { key: 'neighborhood', label: 'Neighborhood', rows: 5 },
  { key: 'transit', label: 'Getting around', rows: 4 },
  { key: 'notes', label: 'Other notes', rows: 4 },
]

export function ListingOptimizer({ listingId, name }: { listingId: string; name: string }) {
  const [open, setOpen] = useState(false)
  const [genPrompt, setGenPrompt] = useState('')  // optional 'make sure X is included' instruction
  const [wasRecreate, setWasRecreate] = useState(false)  // true when the current result came from a full Recreate
  const [busy, setBusy] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [edited, setEdited] = useState<Content | null>(null)
  const [include, setInclude] = useState<Record<string, boolean>>({})
  const [pushedMsg, setPushedMsg] = useState<string | null>(null)
  // Per-section state
  const [prompts, setPrompts] = useState<Record<string, string>>({})
  const [showPrompt, setShowPrompt] = useState<Record<string, boolean>>({})
  const [regenKey, setRegenKey] = useState<string | null>(null)
  const [pushKey, setPushKey] = useState<string | null>(null)
  const [sectionMsg, setSectionMsg] = useState<Record<string, string>>({})

  async function generate(freshFeel = false, steer?: string) {
    if (busy) return
    setWasRecreate(freshFeel)
    setOpen(true); setBusy(true); setError(null); setResult(null); setEdited(null); setPushedMsg(null); setSectionMsg({})
    // RECREATE 2.0: a full Recreate also kicks off the photo pass (AI order + captions + hero
    // suggestion + image enhancement) in the PhotoOrganizer panel below — one click, whole listing.
    // The photo tool may never have been opened: ask the workspace to mount it, then hand off.
    if (freshFeel) { try { window.dispatchEvent(new CustomEvent('stay:mount-tab', { detail: { id: 'photos' } })); setTimeout(() => { try { window.dispatchEvent(new CustomEvent('stay:recreate-listing')) } catch { /* no-op */ } }, 600) } catch { /* no-op */ } }
    try {
      const base = (steer ?? genPrompt).trim()
      const instruction = freshFeel
        ? `RECREATE THIS LISTING WITH A COMPLETELY FRESH FEEL: write a brand-new title and all six sections from scratch using a different angle and structure than the current copy, so it reads like a fresh, new listing. KEEP THE HOUSE VOICE exactly as specified - a fresh take means new angles and new sentences, never a different voice — while staying 100% honest and accurate to this unit's real features (never invent anything).${base ? ' Also make sure to: ' + base : ''}`
        : (base || undefined)
      const res = await fetch('/api/optimize-listing', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId, instruction }),
      })
      const d = await readJson(res)
      if (!res.ok || d.error) throw new Error(d.error || `HTTP ${res.status}`)
      const r = d as Result
      setResult(r); setEdited({ ...r.proposed })
      const inc: Record<string, boolean> = {}
      for (const f of FIELDS) inc[f.key] = !!(r.proposed as any)[f.key]?.trim()
      setInclude(inc)
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  // Load the CURRENT Guesty content into editable fields (no AI) so you can hand-edit any section and
  // push it without running optimization. Uses the route's currentOnly mode (proposed === current).
  async function loadCurrent() {
    if (busy) return
    setWasRecreate(false)
    setOpen(true); setBusy(true); setError(null); setResult(null); setEdited(null); setPushedMsg(null); setSectionMsg({})
    try {
      const res = await fetch('/api/optimize-listing', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId, currentOnly: true }),
      })
      const d = await readJson(res)
      if (!res.ok || d.error) throw new Error(d.error || `HTTP ${res.status}`)
      const r = d as Result
      setResult(r); setEdited({ ...r.proposed })
      const inc: Record<string, boolean> = {}
      for (const f of FIELDS) inc[f.key] = !!(r.proposed as any)[f.key]?.trim()
      setInclude(inc)
    } catch (e: any) { setError(e?.message || String(e)) } finally { setBusy(false) }
  }

  // A DRAFT ONE CLICK AWAY (Lighthouse revamp PR 5). Properties → Fix next links here with ?draft=<the gap>, and the
  // draft starts on open, steered at that gap. It is only a draft: nothing reaches Guesty until someone pushes it,
  // exactly as with the button. The parameter is removed at once so a refresh does not run (and pay for) it again.
  useEffect(() => {
    try {
      const u = new URL(window.location.href)
      const gap = (u.searchParams.get('draft') || '').trim().slice(0, 120)
      if (!gap) return
      u.searchParams.delete('draft')
      window.history.replaceState(null, '', u.pathname + (u.search || '') + u.hash)
      // Shown in the prompt box too (Security, 12-10), so whoever pushes sees what the draft was asked to do.
      const steer = 'Fix this first, as Fix next found it: ' + gap + '. Change only what that needs; keep everything else as close to the current copy as you can.'
      setGenPrompt(steer)
      generate(false, steer)
    } catch { /* no window */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 2026-09-08: the photo organizer proposes titles from what the photos prove; "Copy" there also
  // drops the title straight into this editor when a draft is open.
  useEffect(() => {
    const h = (e: Event) => { const t = (e as CustomEvent).detail?.title; if (typeof t === 'string' && t.trim()) { setEdited(p => p ? { ...p, title: t.trim() } : p); setOpen(true) } }
    window.addEventListener('stay:suggest-title', h)
    return () => window.removeEventListener('stay:suggest-title', h)
  }, [])
  function setField(k: keyof Content, v: string) { setEdited(p => p ? { ...p, [k]: v } : p); setPushedMsg(null); setSectionMsg(m => ({ ...m, [k]: '' })) }
  function resetField(k: keyof Content) { if (result) setField(k, (result.proposed as any)[k] || '') }
  function toggle(k: string) { setInclude(p => ({ ...p, [k]: !p[k] })); setPushedMsg(null) }
  const approvedCount = FIELDS.filter(f => include[f.key] && (edited as any)?.[f.key]?.trim()).length

  // Regenerate just ONE section, optionally steered by a custom prompt.
  async function regenField(k: keyof Content) {
    if (regenKey) return
    setRegenKey(k); setError(null); setSectionMsg(m => ({ ...m, [k]: '' }))
    try {
      const res = await fetch('/api/optimize-listing', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId, section: k, instruction: (prompts[k] || '').trim(), currentText: (edited as any)?.[k] || '' }),
      })
      const d = await readJson(res)
      if (!res.ok || d.error) throw new Error(d.error || `HTTP ${res.status}`)
      setField(k, String(d.text || ''))
      setInclude(p => ({ ...p, [k]: true }))
      setSectionMsg(m => ({ ...m, [k]: (d.warnings && d.warnings.length) ? d.warnings.join(' ') : 'Regenerated.' }))
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setRegenKey(null)
    }
  }

  // Push just ONE section to Guesty.
  // THE CHANNEL LINT, LIVE (2026-11-02): the same rules the push routes enforce, shown as you type,
  // so a block is fixed here and never discovered as a Guesty 200 that changed nothing on Airbnb.
  const lintByField = useMemo(() => {
    const out: Record<string, ReturnType<typeof lintField>> = {}
    if (!edited) return out
    for (const f of FIELDS) out[f.key] = lintField(f.key as CopyField, (edited as any)[f.key] || '')
    return out
  }, [edited])
  const vrbo = useMemo(() => {
    if (!edited) return null
    const copy: Partial<Record<CopyField, string>> = {}
    for (const f of FIELDS) if (f.key !== 'title' && include[f.key] && (edited as any)[f.key]?.trim()) copy[f.key as CopyField] = (edited as any)[f.key]
    const combined = vrboCombined(copy)
    return combined ? { bytes: vrboBytes(combined), sections: Object.keys(copy).length } : null
  }, [edited, include])
  const approvedBlocks = useMemo(() => {
    if (!edited) return [] as string[]
    const copy: Partial<Record<CopyField, string>> = {}
    for (const f of FIELDS) if (include[f.key] && (edited as any)[f.key]?.trim()) copy[f.key as CopyField] = (edited as any)[f.key].trim()
    return blocks(lintCopy(copy)).map(h => h.message)
  }, [edited, include])

  async function pushField(k: keyof Content) {
    if (!edited || pushKey) return
    const val = ((edited as any)[k] || '').trim()
    if (!val) { setError(`The ${k} field is empty.`); return }
    if (k === 'title' && val.length > (result?.titleMax || 50)) { setError(`Title is over the ${result?.titleMax || 50}-char limit. Trim it first.`); return }
    const stop = blocks(lintField(k as CopyField, val))
    if (stop.length) { setError(stop.map(h => h.message).join(' ')); return }
    if (!window.confirm(`Push just the "${FIELDS.find(f => f.key === k)?.label}" to Guesty for "${name}"? This updates the live listing on every connected channel.`)) return
    setPushKey(k); setError(null); setSectionMsg(m => ({ ...m, [k]: '' }))
    try {
      const payload: any = { listingId }
      if (k === 'title') payload.title = val
      else payload.publicDescription = { [k]: val }
      const res = await fetch('/api/listing-content', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await readJson(res)
      if (!res.ok || d.error) throw new Error(d.error || `HTTP ${res.status}`)
      setSectionMsg(m => ({ ...m, [k]: 'Pushed to Guesty ✓' }))
      try { window.dispatchEvent(new CustomEvent('stay:score-refresh')) } catch { /* no-op */ }
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setPushKey(null)
    }
  }

  async function pushApproved() {
    if (!edited || pushing || approvedCount === 0) return
    const titleApproved = include.title && edited.title.trim()
    if (titleApproved && edited.title.trim().length > (result?.titleMax || 50)) {
      setError(`Title is over the ${result?.titleMax || 50}-char limit. Trim it first.`); return
    }
    if (approvedBlocks.length) { setError(approvedBlocks.join(' ')); return }
    const sections: Record<string, string> = {}
    for (const f of FIELDS) {
      if (f.key === 'title') continue
      if (include[f.key] && (edited as any)[f.key]?.trim()) sections[f.key] = (edited as any)[f.key].trim()
    }
    const confirmMsg = wasRecreate
      ? `RECREATE: this REPLACES the live title and descriptions for "${name}" with the brand-new version on every connected channel (Airbnb, Vrbo, etc.). Are you sure?`
      : `Push ${approvedCount} approved field(s) to Guesty for "${name}"? This updates the live listing on every connected channel.`
    if (!window.confirm(confirmMsg)) return
    setPushing(true); setError(null); setPushedMsg(null)
    try {
      const res = await fetch('/api/listing-content', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId, title: titleApproved ? edited.title.trim() : undefined, publicDescription: sections, recreate: wasRecreate }),
      })
      const d = await readJson(res)
      if (!res.ok || d.error) throw new Error(d.error || `HTTP ${res.status}`)
      const parts = [d.pushed?.title ? 'title' : null, ...(d.pushed?.sections || [])].filter(Boolean)
      setPushedMsg(`Pushed to Guesty: ${parts.join(', ')}. Airbnb and the site update within hours, Vrbo in 24–48h; Booking.com and Expedia write their own descriptions. The score above updates in a moment.`)
      try { window.dispatchEvent(new CustomEvent('stay:score-refresh')) } catch { /* no-op */ }
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setPushing(false)
    }
  }

  return (
    <section className="rounded-2xl border border-brand-200 bg-white overflow-hidden">
      <div className="px-4 py-3 bg-gradient-to-r from-brand-50 to-white flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-ink inline-flex items-center gap-1.5"><Wand2 size={15} className="text-brand-600" /> Optimize with AI</h2>
          <p className="text-[12px] text-muted mt-0.5">Rewrites the title + six Guesty sections from this unit&apos;s data, reviews and settings. Regenerate or push any section on its own — you approve everything before it goes live.</p>
          <input value={genPrompt} onChange={e => setGenPrompt(e.target.value)} placeholder="Optional: make sure something gets included (e.g. “mention the rooftop pool and free garage parking”)"
            className="mt-2 w-full sm:w-[420px] text-[12px] rounded-lg border border-line bg-app px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
        </div>
        <div className="lh-actions flex flex-wrap items-center gap-2 sm:flex-nowrap sm:flex-shrink-0">
          <button onClick={loadCurrent} disabled={busy} title="Load the current Guesty title + descriptions to edit by hand and push \u2014 no AI"
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-white text-ink px-3.5 py-2.5 text-sm font-semibold hover:bg-app disabled:opacity-50">
            <Pencil size={15} /> Edit current
          </button>
          <button onClick={() => generate(true)} disabled={busy} title="Brand-new title + all descriptions with a fresh angle — also runs the photo pass below (order, captions, cover suggestion, image enhancement)"
            className="inline-flex items-center gap-2 rounded-xl border border-brand-300 bg-white text-brand-700 px-3.5 py-2.5 text-sm font-semibold hover:bg-brand-50 disabled:opacity-50">
            <Sparkles size={15} /> Recreate (fresh feel)
          </button>
          <button onClick={() => generate(false)} disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-brand-600 text-white px-4 py-2.5 text-sm font-semibold hover:bg-brand-700 disabled:opacity-50">
            {busy ? <Sparkles size={15} className="animate-pulse" /> : <Wand2 size={15} />}
            {busy ? 'Generating…' : result ? 'Regenerate all' : 'Generate optimized content'}
          </button>
        </div>
      </div>

      {(open && (busy || result || error)) && (
        <div className="px-4 py-4 border-t border-line space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] text-rose-700 flex items-center gap-2">
              <AlertTriangle size={14} /> {error}
            </div>
          )}
          {busy && !result && (
            <div className="rounded-xl border border-line bg-app/40 px-4 py-10 text-center text-sm text-muted">Writing fresh copy from this listing&apos;s real data…</div>
          )}

          {result && edited && (
            <>
              {result.reviewSignal && (
                <p className="text-[12px] text-muted flex items-start gap-1.5">
                  <Info size={13} className="mt-0.5 flex-shrink-0" /> Grounded in {result.reviewSignal.count} guest review{result.reviewSignal.count === 1 ? '' : 's'}{result.reviewSignal.avgRating != null ? ` (avg ${result.reviewSignal.avgRating})` : ''}, this unit&apos;s booking settings, the measured walk/drive times in the Area tab, and Airbnb&apos;s formatting rules.
                </p>
              )}
              {result.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-800">
                  <div className="font-semibold flex items-center gap-1.5 mb-1"><AlertTriangle size={14} /> Before you push</div>
                  <ul className="space-y-0.5">{result.warnings.map((w, i) => <li key={i} className="flex items-start gap-1.5"><span className="mt-0.5">•</span> {w}</li>)}</ul>
                </div>
              )}

              {FIELDS.map(f => {
                const cur = (result.current as any)[f.key] || ''
                const val = (edited as any)[f.key] || ''
                const isTitle = f.key === 'title'
                const over = isTitle && val.length > result.titleMax
                const on = !!include[f.key]
                const regenning = regenKey === f.key
                const pushingThis = pushKey === f.key
                const msg = sectionMsg[f.key]
                return (
                  <div key={f.key} className={`rounded-xl border p-3 ${on ? 'border-brand-200' : 'border-line'}`}>
                    <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
                      <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                        <input type="checkbox" checked={on} onChange={() => toggle(f.key)} className="accent-brand-600 w-4 h-4" />
                        <span className="text-sm font-semibold text-ink">{f.label}</span>
                        <span className="text-[11px] text-muted">{on ? 'will push' : 'skipped'}</span>
                      </label>
                      <div className="flex items-center gap-2 flex-wrap">
                        <button onClick={() => setShowPrompt(p => ({ ...p, [f.key]: !p[f.key] }))} className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-brand-700"><MessageSquarePlus size={12} /> prompt</button>
                        <button onClick={() => regenField(f.key)} disabled={!!regenKey} className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:text-brand-800 disabled:opacity-50"><RefreshCw size={12} className={regenning ? 'animate-spin' : ''} /> {regenning ? 'regenerating…' : 'regenerate'}</button>
                        <button onClick={() => resetField(f.key)} className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-brand-700"><RotateCcw size={11} /> reset</button>
                      </div>
                    </div>

                    {showPrompt[f.key] && (
                      <div className="mb-2 flex items-center gap-2">
                        <input
                          value={prompts[f.key] || ''}
                          onChange={e => setPrompts(p => ({ ...p, [f.key]: e.target.value }))}
                          onKeyDown={e => { if (e.key === 'Enter') regenField(f.key) }}
                          placeholder={`Tell the AI how to change the ${f.label.toLowerCase()}… (e.g. “shorter, lead with the ocean view”)`}
                          className="flex-1 text-[12px] rounded-lg border border-line bg-app px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                        <button onClick={() => regenField(f.key)} disabled={!!regenKey} className="inline-flex items-center gap-1 text-[12px] font-semibold rounded-lg bg-brand-600 text-white px-2.5 py-1.5 hover:bg-brand-700 disabled:opacity-50"><RefreshCw size={12} className={regenning ? 'animate-spin' : ''} /> Apply</button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-muted font-semibold mb-1">Current</div>
                        <div className="text-[13px] text-muted whitespace-pre-wrap leading-relaxed rounded-lg bg-app border border-line px-3 py-2 min-h-[44px] max-h-[180px] overflow-y-auto">{cur || <span className="italic">empty</span>}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-brand-700 font-semibold mb-1 flex items-center gap-1"><Sparkles size={10} /> Proposed (editable)</div>
                        <textarea value={val} onChange={e => setField(f.key, e.target.value)} rows={f.rows}
                          className={`w-full text-[13px] text-ink leading-relaxed rounded-lg border px-3 py-2 focus:outline-none ${over ? 'border-rose-300 focus:border-rose-500' : 'border-line focus:border-brand-500'}`} />
                        {/* WHAT A PHONE SHOWS (2026-10-05): Airbnb's search card cuts the title around 32
                            characters, so the hook has to land before that. */}
                        {isTitle && val ? (
                          <div className="mt-1 text-[11px] text-muted">On a phone card: <span className="text-ink font-semibold">{val.slice(0, 32)}</span>{val.length > 32 ? <span className="text-faint">{val.slice(32)}…</span> : null}</div>
                        ) : null}
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <div className={`text-[11px] ${over ? 'text-rose-600 font-semibold' : 'text-muted'}`}>{val.length}{isTitle ? ` / ${result.titleMax}` : f.key === 'summary' ? ' / 500' : ''} chars{over ? ' · over limit' : ''}</div>
                          <button onClick={() => pushField(f.key)} disabled={!!pushKey || !val.trim() || over || (lintByField[f.key] || []).some(h => h.severity === 'block')} className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 disabled:opacity-40"><UploadCloud size={12} /> {pushingThis ? 'pushing…' : 'push this section'}</button>
                        </div>
                        {(lintByField[f.key] || []).map((h, i) => (
                          <div key={i} className={`text-[11px] mt-1 flex items-start gap-1 ${h.severity === 'block' ? 'text-rose-600' : 'text-amber-700'}`}><AlertTriangle size={11} className="mt-0.5 shrink-0" /> {h.message}</div>
                        ))}
                        <ChannelFateStrip fates={fateOf(f.key as CopyField)} />
                        {msg && <div className={`text-[11px] mt-1 ${/✓|Regenerated/.test(msg) ? 'text-emerald-700' : 'text-amber-700'}`}>{msg}</div>}
                      </div>
                    </div>
                  </div>
                )
              })}

              {result.rationale && (
                <div className="rounded-xl border border-line bg-app/50 px-4 py-3 text-[12px] text-muted"><span className="font-semibold text-ink">Why this is stronger: </span>{result.rationale}</div>
              )}
              {pushedMsg && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-700 flex items-center gap-2"><Check size={14} /> {pushedMsg}</div>
              )}

              <div className="rounded-xl border border-line bg-white px-4 py-3 flex items-center justify-between gap-3 shadow-soft sticky bottom-3 flex-wrap">
                <div className="text-[13px] text-muted">
                  {approvedCount} of {FIELDS.length} field(s) approved
                  {vrbo && vrbo.sections >= 2 && (
                    <span className={`block text-[11px] ${vrbo.bytes > VRBO_MAX_BYTES ? 'text-rose-600 font-semibold' : 'text-muted'}`} title="Vrbo joins every section into one description, counted in bytes with a limit of 10,000">
                      As one Vrbo description: {vrbo.bytes.toLocaleString()} / {VRBO_MAX_BYTES.toLocaleString()} bytes{vrbo.bytes > VRBO_MAX_BYTES ? ' — Vrbo would cut it' : ''}
                    </span>
                  )}
                  {approvedBlocks.length > 0 && <span className="block text-[11px] text-rose-600">Fix the flagged sections before pushing.</span>}
                </div>
                <button onClick={pushApproved} disabled={pushing || approvedCount === 0 || approvedBlocks.length > 0}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 text-white px-4 py-2.5 text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50">
                  {pushing ? <Sparkles size={15} className="animate-pulse" /> : <UploadCloud size={15} />}
                  {pushing ? 'Pushing…' : 'Push all approved to Guesty'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
