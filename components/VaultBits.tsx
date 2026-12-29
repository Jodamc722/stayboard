'use client'
// Small pieces the vault's screens share: how they talk to the server, how a copy works, and the buttons.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'

/** One vault request. Throws with a readable message; the board locks itself when the server says the window closed. */
export type VaultCall = (path: string, body?: any, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE') => Promise<any>
export type Group = { id: string; name: string; roles?: string[] }
export type Login = {
  id: string; kind: 'secret' | 'file' | 'note'; category: string; title: string
  property_id?: string | null; unit_no?: string | null; username?: string | null; url?: string | null
  hasSecret: boolean; hasNotes: boolean; hasFile: boolean; doc_name?: string | null
  collection_id?: string | null; expires_on?: string | null; tags: string[]; owner_email: string; updated_at: string
  level: 'view' | 'manage' | null
}

export const TYPES = [
  { id: 'bank', label: 'Bank details' },
  { id: 'channel', label: 'Channel logins' },
  { id: 'building', label: 'Building & access' },
  { id: 'utility', label: 'Utilities & internet' },
  { id: 'apps', label: 'Apps, vendors & tools' },
  { id: 'email', label: 'Email accounts' },
  { id: 'revenue', label: 'Revenue & finance' },
  { id: 'owner', label: 'Owner & payouts' },
  { id: 'company', label: 'Company & legal' },
  { id: 'guest', label: 'Guest documents' },
  { id: 'archive', label: 'Old / unused' },
]
export const typeLabel = (id: string) => TYPES.find(t => t.id === id)?.label || 'Other'

// 16px on a phone so the browser does not zoom into the box.
export const input = 'w-full rounded-lg border border-line bg-white px-3 py-2 text-[16px] sm:text-[13px] text-ink outline-none focus:border-brand-400'
export const label = 'block text-[12px] font-semibold text-muted mb-1'
export const primary = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-600 text-white px-3.5 min-h-[40px] sm:min-h-[34px] text-[13px] font-semibold hover:bg-brand-700 disabled:opacity-40'
export const quiet = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-white px-3 min-h-[40px] sm:min-h-[34px] text-[13px] font-semibold text-ink hover:bg-app disabled:opacity-40'
export const small = 'inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-white px-2.5 h-9 sm:h-7 text-[12px] font-semibold text-ink hover:bg-app disabled:opacity-40'

/**
 * Put a value on the clipboard that the server is still fetching. Safari only allows a copy inside the tap itself,
 * so the clipboard is handed a promise there; other browsers get the plain write.
 */
export async function copyFrom(get: Promise<string>): Promise<void> {
  const C = (window as any).ClipboardItem
  if (C && navigator.clipboard?.write) {
    try { await navigator.clipboard.write([new C({ 'text/plain': get.then(v => new Blob([v], { type: 'text/plain' })) })]); return } catch { await get }
  }
  await navigator.clipboard.writeText(await get)
}

/** A copy button that says so when it has worked. `get` asks the server, which writes the log line first. */
export function CopyButton({ what, get, onError, children }: { what: string; get: () => Promise<string>; onError: (m: string) => void; children?: ReactNode }) {
  const [state, setState] = useState<'' | 'busy' | 'done'>('')
  const timer = useRef<any>(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const go = async () => {
    setState('busy')
    try { await copyFrom(get()); setState('done'); timer.current = setTimeout(() => setState(''), 1800) }
    catch (e: any) { setState(''); onError(e?.name === 'NotAllowedError' ? 'This browser blocked the copy. Press Show and copy it by hand.' : String(e?.message || e)) }
  }
  return (
    <button type="button" onClick={go} disabled={state === 'busy'} aria-label={'Copy ' + what} className={small + (state === 'done' ? ' !border-emerald-300 !bg-emerald-50 !text-emerald-800' : '')}>
      {state === 'busy' ? <Loader2 size={13} className="animate-spin" /> : state === 'done' ? <Check size={13} /> : <Copy size={13} />}
      {state === 'done' ? 'Copied' : children || 'Copy'}
    </button>
  )
}

export function Note({ tone, children, onClose }: { tone: 'bad' | 'good' | 'warn'; children: ReactNode; onClose?: () => void }) {
  const c = tone === 'bad' ? 'border-rose-200 bg-rose-50 text-rose-800' : tone === 'good' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={'rounded-xl border px-3.5 py-2.5 text-[13px] flex items-start gap-3 ' + c}>
      <div className="min-w-0 flex-1">{children}</div>
      {onClose && <button type="button" onClick={onClose} className="font-semibold shrink-0">Close</button>}
    </div>
  )
}

/** Run something once at a time, with its error on screen. */
export function useBusy(): [string, (key: string, fn: () => Promise<void>) => Promise<void>, string, (s: string) => void] {
  const [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const run = useCallback(async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setErr('')
    try { await fn() } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy('') }
  }, [])
  return [busy, run, err, setErr]
}

export const when = (s?: string | null) => s ? new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
export const personName = (p: { email: string; name?: string }) => p.name || (p.email ? p.email.split('@')[0].replace(/^\w/, c => c.toUpperCase()) : 'Someone')
