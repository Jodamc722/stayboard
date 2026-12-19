'use client'
import { useEffect, useRef, useState, useCallback } from 'react'
import { SALATO_RULES_INTRO, SALATO_RULES_IMPORTANT } from '@/lib/salato-rules'

type Rule = { id: string; title: string; body: string }
type Load = {
  ok: boolean; guestName?: string; guestFirst?: string; unit?: string; checkIn?: string; checkOut?: string
  nights?: number; guests?: number | null; confirmationCode?: string
  rules?: Rule[]; rulesVersion?: number; status?: string; verifiedAt?: string; error?: string
}

function fmtDate(iso?: string) { if (!iso) return ''; const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) }

// Scale an image File down to <= maxPx on its long edge and return a JPEG data URL.
function compressImage(file: File, maxPx: number, quality: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height
      if (!w || !h) { reject(new Error('bad image')); return }
      const scale = Math.min(1, maxPx / Math.max(w, h))
      w = Math.round(w * scale); h = Math.round(h * scale)
      const c = document.createElement('canvas'); c.width = w; c.height = h
      const ctx = c.getContext('2d'); if (!ctx) { reject(new Error('no canvas')); return }
      ctx.drawImage(img, 0, 0, w, h)
      resolve(c.toDataURL('image/jpeg', quality))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('load failed')) }
    img.src = url
  })
}

// Guest initials from their name, e.g. "Jane Miller" -> "JM". Used to auto-fill the per-rule boxes so
// the guest never has to type "JM" a dozen times.
function deriveInitials(name: string): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return ''
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase()
}

// Shell + Detail MUST live at module scope. Defining them inside SalatoVerify (as before) gave them a
// brand-new function identity on every render, so each keystroke made React remount the entire tree —
// which blurred whatever input the guest was typing in ("it kicks me out of the box"). Hoisting fixes it.
// SALATO LOOK (Jon, 2026-12-18: "rebrand it to look like Salato"). The guest is checking in to
// Salato, so the page wears the building's printed house-rules card: the serif SALATO wordmark,
// the gold wave, POMPANO BEACH, warm sand paper and dark ink. Stay Hospitality stays named in the
// footer, because we are the ones collecting the ID.
const SERIF = { fontFamily: 'Georgia, "Times New Roman", serif' }
const GOLD = '#E4B34C'
function Wordmark({ size = 34 }: { size?: number }) {
  return (
    <div className="text-center">
      <div style={Object.assign({ fontSize: size }, SERIF)} className="font-bold tracking-[0.08em] text-stone-900 leading-none">SALATO</div>
      <svg viewBox="0 0 120 10" width={Math.round(size * 3.2)} height="9" className="mx-auto mt-1" aria-hidden="true"><path d="M2 6 Q 32 0 60 5 T 118 4" fill="none" stroke={GOLD} strokeWidth="3" strokeLinecap="round" /></svg>
      <div className="text-[10px] tracking-[0.38em] text-stone-500 font-medium mt-2">POMPANO BEACH</div>
    </div>
  )
}
function Shell({ children }: { children: React.ReactNode }) {
  return (
    // A guest opens this on their own phone with no app Shell around it, so it pads for the notch
    // and the home indicator itself. px-safe on the outer element — on the same element as px-4 it
    // would replace the gutter rather than add to it.
    <div className="min-h-screen bg-[#F6F1E7] text-stone-900 px-safe">
      <div className="max-w-xl mx-auto px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="pt-2 pb-5">
          <Wordmark size={30} />
          <div className="text-center text-[11px] uppercase tracking-[0.25em] text-stone-500 mt-3">Guest check-in</div>
        </div>
        {children}
        <div className="text-center text-[11px] text-stone-400 mt-6">Check-in managed by Stay Hospitality</div>
      </div>
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 border-b border-neutral-100 last:border-0">
      <span className="text-neutral-500 text-sm">{label}</span><span className="text-sm font-medium text-right">{value}</span>
    </div>
  )
}

export default function SalatoVerify({ params }: { params: { token: string } }) {
  const token = params.token
  const [data, setData] = useState<Load | null>(null)
  const [fullName, setFullName] = useState('')
  const [ruleInitials, setRuleInitials] = useState<Record<string, string>>({})
  const [sig, setSig] = useState('')
  const [idPhoto, setIdPhoto] = useState('')
  const [selfie, setSelfie] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState(false)
  const [step, setStep] = useState(0)

  useEffect(() => {
    fetch('/api/public/salato-verify?token=' + encodeURIComponent(token), { cache: 'no-store' })
      .then(r => r.json()).then((j: Load) => { setData(j); if (j && j.guestName) setFullName(j.guestName) })
      .catch(() => setData({ ok: false, error: 'Could not load. Check your connection.' }))
  }, [token])

  const submit = async () => {
    setBusy(true); setErr('')
    try {
      const res = await fetch('/api/public/salato-verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, fullName: fullName.trim(), ruleInitials, signature: sig, idPhoto, selfie }),
      })
      // A failure in front of the function (too large, timed out) is not JSON — say what happened
      // instead of "network error", which sent guests round in circles.
      let j: any = null
      try { j = await res.json() } catch { j = null }
      if (res.ok && j && j.ok !== false) { setDone(true); return }
      const why = j && j.error ? j.error
        : res.status === 413 ? 'Your photos are too large to send. Please retake them and try again.'
        : res.status === 504 || res.status === 502 ? 'This is taking longer than usual. Please wait a moment and tap Submit again.'
        : 'Something went wrong (' + res.status + '). Please try again, or ask the front desk for help.'
      setErr(why); setBusy(false)
      try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch {}
    } catch { setErr('No connection — check your Wi-Fi or data and tap Submit again.'); setBusy(false); try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch {} }
  }

  if (!data) return <Shell><div className="text-neutral-400 text-sm py-10 text-center">Loading…</div></Shell>
  if (!data.ok) return <Shell><div className="rounded-2xl border border-red-200 bg-red-50 text-red-700 text-sm px-4 py-6 text-center">{data.error || 'This link is not valid.'}</div></Shell>

  if (done || data.status === 'verified') return (
    <Shell>
      <div className="rounded-2xl bg-stone-900 shadow-lg overflow-hidden text-center px-6 py-10 text-[#F6F1E7]">
        <div className="mx-auto w-16 h-16 rounded-full ring-2 flex items-center justify-center text-3xl mb-4" style={{ color: GOLD, borderColor: GOLD, boxShadow: '0 0 0 2px ' + GOLD }}>✓</div>
        <div className="text-[12px] uppercase tracking-[0.2em] font-semibold" style={{ color: GOLD }}>Check-in complete</div>
        <h2 style={SERIF} className="text-[26px] font-bold mt-2 tracking-tight">Welcome to Salato{data.guestFirst ? ', ' + data.guestFirst : ''}!</h2>
        <p className="text-sm text-stone-300 mt-2 max-w-sm mx-auto">You're all checked in. Thanks for verifying — enjoy your stay. Our front desk is here if you need anything.</p>
      </div>
      {(data.unit || data.checkIn || data.checkOut) && (
        <div className="rounded-2xl border border-stone-200 bg-white shadow-sm p-5 mt-4">
          {data.unit ? <Detail label="Unit" value={data.unit} /> : null}
          {data.checkIn ? <Detail label="Check-in" value={fmtDate(data.checkIn)} /> : null}
          {data.checkOut ? <Detail label="Check-out" value={fmtDate(data.checkOut)} /> : null}
        </div>
      )}
    </Shell>
  )

  // ONE STEP PER SCREEN (Jon, 2026-12-18: "make the process a bit cleaner, welcome [the guest], have
  // them go page by page so it's not a scrollable"). Welcome → each house rule → ID → selfie → sign
  // → review. Nothing about what is collected or sent changed: the same fields, the same POST.
  const rules = data.rules || []
  const defaultInitials = deriveInitials(fullName || data.guestName || '')
  const initialedCount = rules.filter(r => !!(ruleInitials[r.id] || '').trim()).length
  const allInitialed = rules.length > 0 && initialedCount === rules.length
  const canSubmit = !!fullName.trim() && allInitialed && !!sig && !!idPhoto && !!selfie && !busy
  type Step = { key: string; label: string }
  const steps: Step[] = [{ key: 'welcome', label: 'Welcome' }]
    .concat(rules.map((r, i) => ({ key: 'rule:' + r.id, label: 'House rule ' + (i + 1) + ' of ' + rules.length })))
    .concat([{ key: 'id', label: 'Photo ID' }, { key: 'selfie', label: 'Selfie' }, { key: 'sign', label: 'Signature' }, { key: 'review', label: 'Review' }])
  const at = Math.min(step, steps.length - 1)
  const cur = steps[at]
  const go = (n: number) => { setErr(''); setStep(Math.max(0, Math.min(steps.length - 1, n))); try { window.scrollTo({ top: 0 }) } catch {} }
  const jumpTo = (key: string) => { const i = steps.findIndex(s => s.key === key); if (i >= 0) go(i) }
  const primaryBtn = 'w-full rounded-full bg-stone-900 text-[#F6F1E7] font-semibold tracking-wide py-3.5 hover:bg-stone-800 transition-colors disabled:opacity-40'
  const backBtn = 'rounded-full border border-stone-300 text-neutral-700 font-semibold py-3.5 px-5 hover:bg-neutral-50 transition-colors'
  const card = 'rounded-2xl border border-stone-200 bg-white shadow-sm p-5'

  // What the Continue button on this step needs before it moves on.
  const rule = cur.key.indexOf('rule:') === 0 ? rules.find(r => 'rule:' + r.id === cur.key) || null : null
  const ruleVal = rule ? (ruleInitials[rule.id] || '') : ''
  const stepReady = cur.key === 'welcome' ? true
    : rule ? !!ruleVal.trim()
    : cur.key === 'id' ? !!idPhoto
    : cur.key === 'selfie' ? !!selfie
    : cur.key === 'sign' ? (!!fullName.trim() && !!sig)
    : canSubmit
  const missing = [
    !allInitialed ? 'house rules (' + initialedCount + '/' + rules.length + ')' : '',
    !idPhoto ? 'ID photo' : '', !selfie ? 'selfie' : '',
    !fullName.trim() ? 'name' : '', !sig ? 'signature' : '',
  ].filter(Boolean)

  let body: React.ReactNode = null
  if (cur.key === 'welcome') {
    body = (
      <div className={card}>
        <div className="text-center pt-1 pb-4">
          <h2 style={SERIF} className="text-[28px] font-bold tracking-tight">Welcome{data.guestFirst ? ', ' + data.guestFirst : ''}!</h2>
          <p className="text-sm text-neutral-500 mt-1.5 max-w-sm mx-auto">We're glad you're here. Check-in takes about two minutes.</p>
        </div>
        <div className="rounded-xl bg-[#F6F1E7] px-4 py-2 mb-4">
          <Detail label="Unit" value={data.unit || '—'} />
          <Detail label="Check-in" value={fmtDate(data.checkIn)} />
          <Detail label="Check-out" value={fmtDate(data.checkOut)} />
          {typeof data.nights === 'number' && <Detail label="Nights" value={String(data.nights)} />}
          {data.confirmationCode ? <Detail label="Confirmation" value={data.confirmationCode} /> : null}
        </div>
        <div className="text-[13px] font-semibold text-neutral-800 mb-2">Here's what we'll ask for</div>
        <ol className="space-y-1.5 text-[13px] text-neutral-600">
          <li className="flex gap-2"><span className="font-bold" style={{ color: GOLD }}>1</span>Read and initial the {rules.length} house rules</li>
          <li className="flex gap-2"><span className="font-bold" style={{ color: GOLD }}>2</span>A photo of your government ID</li>
          <li className="flex gap-2"><span className="font-bold" style={{ color: GOLD }}>3</span>A quick selfie</li>
          <li className="flex gap-2"><span className="font-bold" style={{ color: GOLD }}>4</span>Your signature</li>
        </ol>
      </div>
    )
  } else if (rule) {
    const ri = rules.indexOf(rule)
    const lines = String(rule.body || '').split('\n').map(s => s.trim()).filter(Boolean)
    const ok = !!ruleVal.trim()
    body = (
      <div className={card}>
        {ri === 0 && <p className="text-[12.5px] text-neutral-500 leading-relaxed mb-4">{SALATO_RULES_INTRO}</p>}
        <div className="flex items-center gap-2.5 mb-3">
          <div className={'shrink-0 h-7 w-7 rounded-full flex items-center justify-center text-sm font-bold ' + (ok ? 'bg-emerald-500 text-white' : 'bg-stone-900 text-[#E4B34C]')}>{ok ? '✓' : (ri + 1)}</div>
          <div style={SERIF} className="text-lg font-bold leading-tight">{rule.title}</div>
        </div>
        <ul className="space-y-2 mb-5">
          {lines.map((ln, li) => (
            <li key={li} className="flex gap-2 text-[14px] text-neutral-700 leading-snug"><span className="text-neutral-400 leading-none mt-[4px]">•</span><span>{ln}</span></li>
          ))}
        </ul>
        {ri === rules.length - 1 && (
          <div className="mb-4 rounded-xl bg-amber-400 text-neutral-900 px-4 py-3 text-[12.5px] leading-snug">
            <span className="font-extrabold">IMPORTANT:</span> <span className="font-semibold">{SALATO_RULES_IMPORTANT}</span>
          </div>
        )}
        <div className={'rounded-xl border-2 border-dashed p-3 flex items-center gap-3 ' + (ok ? 'border-emerald-300 bg-emerald-50/50' : 'border-neutral-300')}>
          <div className="flex-1 text-[13px] text-neutral-600 leading-tight">Type your initials to agree</div>
          <input value={ruleVal} aria-label={'Initials for ' + rule.title} placeholder={defaultInitials || '—'} autoCapitalize="characters" autoComplete="off" inputMode="text"
            onChange={e => { const v = e.target.value.toUpperCase().replace(/[^A-Z\s.]/g, '').slice(0, 6); setRuleInitials(prev => Object.assign({}, prev, { [rule.id]: v })) }}
            className={'w-20 h-12 shrink-0 rounded-lg border-2 text-lg font-bold tracking-widest text-center uppercase ' + (ok ? 'border-emerald-400 text-emerald-700 bg-white' : 'border-neutral-300 text-neutral-900')} />
        </div>
        {!ok && defaultInitials && (
          <button type="button" onClick={() => setRuleInitials(prev => Object.assign({}, prev, { [rule.id]: defaultInitials }))}
            className="mt-2 text-[13px] font-semibold text-neutral-700 underline">Use {defaultInitials}</button>
        )}
      </div>
    )
  } else if (cur.key === 'id') {
    body = (
      <div className={card}>
        <div style={SERIF} className="text-xl font-bold mb-1">Photo of your ID</div>
        <p className="text-[13px] text-neutral-500 mb-4">Take a clear photo of your government-issued ID. Make sure all four corners and the text are readable.</p>
        <PhotoCapture facing="environment" maxPx={1600} placeholderClass="aspect-[16/10]"
          takeLabel="Take ID photo" retakeLabel="Retake ID photo" value={idPhoto} onChange={setIdPhoto}
          onError={setErr} primaryBtn={primaryBtn} />
      </div>
    )
  } else if (cur.key === 'selfie') {
    body = (
      <div className={card}>
        <div style={SERIF} className="text-xl font-bold mb-1">Take a selfie</div>
        <p className="text-[13px] text-neutral-500 mb-4">A quick photo of your face so we can match it to your ID.</p>
        <PhotoCapture facing="user" maxPx={1200} placeholderClass="aspect-[3/4] max-h-72 mx-auto"
          takeLabel="Take selfie" retakeLabel="Retake selfie" value={selfie} onChange={setSelfie}
          onError={setErr} primaryBtn={primaryBtn} />
      </div>
    )
  } else if (cur.key === 'sign') {
    body = (
      <div className={card}>
        <div style={SERIF} className="text-xl font-bold mb-1">Sign to agree</div>
        <p className="text-[13px] text-neutral-500 mb-4">Your signature confirms your details and your agreement to the Salato house rules.</p>
        <label className="text-[11px] font-medium text-neutral-500">Full name</label>
        <input value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Full name" className="w-full mt-1 mb-4 rounded-lg border border-neutral-300 px-3 py-2.5 text-base" />
        <label className="text-[11px] font-medium text-neutral-500">Signature</label>
        <SignaturePad value={sig} onChange={setSig} />
      </div>
    )
  } else {
    const Row = ({ label, ok, k }: { label: string; ok: boolean; k: string }) => (
      <button type="button" onClick={() => jumpTo(k)} className="w-full flex items-center justify-between py-2.5 border-b border-neutral-100 last:border-0 text-left">
        <span className="text-sm">{label}</span>
        <span className={'text-sm font-semibold ' + (ok ? 'text-emerald-600' : 'text-amber-600')}>{ok ? '✓ Done' : 'Finish'}</span>
      </button>
    )
    const firstOpenRule = rules.find(r => !(ruleInitials[r.id] || '').trim())
    body = (
      <div className={card}>
        <div style={SERIF} className="text-xl font-bold mb-1">Ready to submit</div>
        <p className="text-[13px] text-neutral-500 mb-3">Check everything is done, then tap Submit. Tap a line to go back to it.</p>
        <Row label={'House rules (' + initialedCount + '/' + rules.length + ')'} ok={allInitialed} k={firstOpenRule ? 'rule:' + firstOpenRule.id : (rules[0] ? 'rule:' + rules[0].id : 'welcome')} />
        <Row label="Photo ID" ok={!!idPhoto} k="id" />
        <Row label="Selfie" ok={!!selfie} k="selfie" />
        <Row label={'Signature' + (fullName.trim() ? ' · ' + fullName.trim() : '')} ok={!!sig && !!fullName.trim()} k="sign" />
        {(idPhoto || selfie || sig) && (
          <div className="grid grid-cols-3 gap-2 mt-4">
            {idPhoto ? <img src={idPhoto} alt="ID" className="w-full h-20 object-cover rounded-lg border border-neutral-200" /> : <div />}
            {selfie ? <img src={selfie} alt="Selfie" className="w-full h-20 object-cover rounded-lg border border-neutral-200" /> : <div />}
            {sig ? <img src={sig} alt="Signature" className="w-full h-20 object-contain rounded-lg border border-neutral-200 bg-white" /> : <div />}
          </div>
        )}
      </div>
    )
  }

  const isLast = at === steps.length - 1
  const pct = Math.round((at / (steps.length - 1)) * 100)
  return (
    <Shell>
      {at > 0 && (
        <div className="mb-3">
          <div className="flex justify-between text-[11px] text-neutral-500 mb-1"><span>{cur.label}</span><span>Step {at} of {steps.length - 1}</span></div>
          <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden"><div className="h-full transition-all" style={{ width: pct + '%', background: GOLD }} /></div>
        </div>
      )}
      {err && <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">{err}</div>}
      {body}
      <div className="flex gap-2 mt-4">
        {at > 0 && <button type="button" onClick={() => go(at - 1)} disabled={busy} className={backBtn}>Back</button>}
        {isLast
          ? <button type="button" className={primaryBtn} disabled={!canSubmit} onClick={submit}>{busy ? 'Submitting…' : (canSubmit ? 'Submit verification' : 'Still needed: ' + missing.join(', '))}</button>
          : <button type="button" className={primaryBtn} disabled={!stepReady} onClick={() => go(at + 1)}>{at === 0 ? "Let's begin" : rule ? 'I agree, continue' : 'Continue'}</button>}
      </div>
      <div className="h-6" />
    </Shell>
  )
}

// ---- Live camera capture (opens the camera in-page; falls back to the native file/camera picker) ----
function PhotoCapture({ facing, maxPx, placeholderClass, takeLabel, retakeLabel, value, onChange, onError, primaryBtn }:
  { facing: 'environment' | 'user'; maxPx: number; placeholderClass: string; takeLabel: string; retakeLabel: string
    value: string; onChange: (s: string) => void; onError: (s: string) => void; primaryBtn: string }) {
  const [streaming, setStreaming] = useState(false)
  const [starting, setStarting] = useState(false)
  const [camFailed, setCamFailed] = useState(false)
  const inputId = 'photo-' + facing
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const stop = useCallback(() => {
    const s = streamRef.current
    if (s) { s.getTracks().forEach(t => t.stop()); streamRef.current = null }
    setStreaming(false)
  }, [])

  // Always release the camera when this component unmounts.
  useEffect(() => () => stop(), [stop])

  // Attach the live stream to the <video> once it's mounted (after streaming flips true).
  useEffect(() => {
    if (streaming && videoRef.current && streamRef.current) {
      const v = videoRef.current
      v.srcObject = streamRef.current
      const p = v.play(); if (p && p.catch) p.catch(() => {})
    }
  }, [streaming])

  const openNativePicker = () => { if (fileRef.current) fileRef.current.click() }

  const openCamera = async () => {
    onError('')
    const md = (typeof navigator !== 'undefined' && navigator.mediaDevices) ? navigator.mediaDevices : null
    if (!md || !md.getUserMedia) { openNativePicker(); return }
    setStarting(true)
    try {
      const stream = await md.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      streamRef.current = stream
      setStreaming(true)
    } catch {
      // Permission denied or no camera. Try the OS picker (works when the tap is still fresh), and
      // show the upload button below, which always works because it is its own tap.
      setCamFailed(true)
      openNativePicker()
    }
    setStarting(false)
  }

  const capture = () => {
    const v = videoRef.current; if (!v) return
    const vw = v.videoWidth, vh = v.videoHeight
    if (!vw || !vh) return
    const scale = Math.min(1, maxPx / Math.max(vw, vh))
    const w = Math.round(vw * scale), h = Math.round(vh * scale)
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const ctx = c.getContext('2d'); if (!ctx) { onError('Could not capture the photo — please try again.'); return }
    // Front camera preview is mirrored; capture it un-mirrored so the saved photo reads correctly.
    ctx.drawImage(v, 0, 0, w, h)
    onChange(c.toDataURL('image/jpeg', 0.72))
    stop()
  }

  const onFile = async (file: File | null) => {
    if (!file) return
    onError('')
    try { onChange(await compressImage(file, maxPx, 0.72)) } catch { onError('That photo could not be read — please try again.') }
  }

  if (streaming) return (
    <div>
      <div className="w-full rounded-xl overflow-hidden border border-neutral-800 bg-black mb-3">
        <video ref={videoRef} playsInline muted autoPlay
          className="w-full max-h-80 object-contain bg-black"
          style={facing === 'user' ? { transform: 'scaleX(-1)' } : undefined} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={capture} className={primaryBtn + ' !py-3'}>Capture photo</button>
        <button type="button" onClick={stop} className="w-full rounded-xl border border-neutral-300 text-neutral-700 font-semibold py-3 hover:bg-neutral-50 transition-colors">Cancel</button>
      </div>
    </div>
  )

  return (
    <div>
      {value
        ? <img src={value} alt="" className="w-full rounded-xl border border-neutral-200 mb-3" />
        : <div className={'w-full rounded-xl border-2 border-dashed border-neutral-300 bg-neutral-50 flex items-center justify-center text-neutral-400 text-sm mb-3 ' + placeholderClass}>No photo yet</div>}
      <button type="button" onClick={openCamera} disabled={starting} className={primaryBtn}>
        {starting ? 'Opening camera…' : (value ? retakeLabel : takeLabel)}
      </button>
      {camFailed && !value && <p className="text-xs text-amber-700 mt-2">The camera did not open. Use the button below to take or choose a photo instead.</p>}
      {/* Always-visible fallback: a <label> for the file input is a direct tap, so the phone's own
          camera / photo picker (or a file chooser on a computer) opens every time. */}
      <label htmlFor={inputId} className={'mt-2 block w-full text-center rounded-xl border font-semibold py-3 cursor-pointer transition-colors ' + (camFailed && !value ? 'border-neutral-900 text-neutral-900 bg-amber-50' : 'border-neutral-300 text-neutral-700 hover:bg-neutral-50')}>
        {facing === 'user' ? 'Use phone camera or upload a photo' : 'Use phone camera or upload a photo of your ID'}
      </label>
      <input id={inputId} ref={fileRef} type="file" accept="image/*" capture={facing === 'user' ? 'user' : 'environment'} className="sr-only"
        onChange={e => { onFile(e.target.files && e.target.files[0]); try { e.target.value = '' } catch {} }} />
    </div>
  )
}

// ---- Signature canvas ----
function SignaturePad({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef(false)
  const last = useRef<{ x: number; y: number } | null>(null)
  const dirty = useRef(false)
  const valueRef = useRef(value)
  valueRef.current = value

  const setup = useCallback(() => {
    const c = canvasRef.current; if (!c) return
    const ratio = window.devicePixelRatio || 1
    const w = c.clientWidth || 300, h = c.clientHeight || 176
    c.width = Math.round(w * ratio); c.height = Math.round(h * ratio)
    const ctx = c.getContext('2d'); if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111827'
    // Resizing the canvas clears its pixels — repaint the saved signature so it doesn't disappear.
    const saved = valueRef.current
    if (saved) { const img = new Image(); img.onload = () => { ctx.drawImage(img, 0, 0, w, h) }; img.src = saved }
  }, [])
  useEffect(() => {
    setup()
    const onResize = () => setup()
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('orientationchange', onResize) }
  }, [setup])

  // Draw with BOTH touch and mouse events (no Pointer Events / setPointerCapture — that path
  // silently drops move events on some iPads, so the signature never registered).
  const point = (clientX: number, clientY: number) => { const c = canvasRef.current!; const r = c.getBoundingClientRect(); return { x: clientX - r.left, y: clientY - r.top } }
  const start = (clientX: number, clientY: number) => { drawing.current = true; last.current = point(clientX, clientY) }
  const draw = (clientX: number, clientY: number) => {
    if (!drawing.current) return
    const c = canvasRef.current!; const ctx = c.getContext('2d'); if (!ctx) return
    const p = point(clientX, clientY); const l = last.current || p
    ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(p.x, p.y); ctx.stroke()
    last.current = p; dirty.current = true
  }
  const end = () => {
    drawing.current = false; last.current = null
    if (dirty.current && canvasRef.current) {
      // Export as JPEG on a white background so it embeds cleanly in the team PDF/email
      // (JPEG has no transparency; compositing white avoids a black signature box).
      const c = canvasRef.current
      const off = document.createElement('canvas'); off.width = c.width; off.height = c.height
      const octx = off.getContext('2d')
      if (octx) { octx.fillStyle = '#ffffff'; octx.fillRect(0, 0, off.width, off.height); octx.drawImage(c, 0, 0); onChange(off.toDataURL('image/jpeg', 0.85)) }
      else onChange(c.toDataURL('image/png'))
    }
  }

  const onMouseDown = (e: React.MouseEvent) => { e.preventDefault(); start(e.clientX, e.clientY) }
  const onMouseMove = (e: React.MouseEvent) => { if (drawing.current) { e.preventDefault(); draw(e.clientX, e.clientY) } }
  const onTouchStart = (e: React.TouchEvent) => { const t = e.touches[0]; if (t) start(t.clientX, t.clientY) }
  const drawRef = useRef(draw); drawRef.current = draw
  useEffect(() => {
    const c = canvasRef.current; if (!c) return
    const move = (e: TouchEvent) => { const t = e.touches[0]; if (t && drawing.current) { if (e.cancelable) e.preventDefault(); drawRef.current(t.clientX, t.clientY) } }
    c.addEventListener('touchmove', move, { passive: false })
    return () => c.removeEventListener('touchmove', move)
  }, [])

  const clear = () => { const c = canvasRef.current; if (!c) return; const ctx = c.getContext('2d'); if (!ctx) return; ctx.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange('') }

  return (
    <div>
      <div className={'mt-1 rounded-xl border bg-white ' + (value ? 'border-emerald-300' : 'border-neutral-300')}>
        <canvas ref={canvasRef}
          onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={end} onMouseLeave={end}
          onTouchStart={onTouchStart} onTouchEnd={end} onTouchCancel={end}
          className="w-full h-44 rounded-xl touch-none select-none" style={{ touchAction: 'none' }} />
      </div>
      <button type="button" onClick={clear} className="text-xs text-neutral-500 underline mt-1.5">Clear signature</button>
      {/* The pad itself keeps the drawing, so a short line confirms it instead of a second copy
          that pushed the step off one screen. */}
      {value ? <div className="text-[11px] font-medium text-emerald-700 mt-1.5">✓ Signature captured</div> : null}
    </div>
  )
}
