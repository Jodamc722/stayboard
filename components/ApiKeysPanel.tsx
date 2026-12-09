'use client'
// YOUR API KEYS (Jon, 2026-09-25: "a read API key only, for user, on app").
//
// A key is you, read-only: it can pull what you can see in Lighthouse through /api/v1 and nothing
// else. The plaintext is shown exactly once, here, with a copy button; after that only the first
// twelve characters are ever displayed. Revoking is immediate.
import { useCallback, useEffect, useState } from 'react'
import { KeyRound, Copy, Check, Plus, Loader2, Trash2, AlertTriangle } from 'lucide-react'
import { KEY_FEATURES } from '@/lib/api-key-scope'
import KeyActivity from '@/components/KeyActivity'

type Row = { id: string; email: string; label: string; prefix: string; created_at: string; last_used_at: string | null; use_count: number; revoked_at: string | null; approved_at: string | null; approved_by: string | null; rejected_at: string | null; features?: string[] | null; kind?: 'person' | 'app'; app_name?: string | null }
type Endpoint = { path: string; feature: string; what: string; params?: string }

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : 'never'

export function ApiKeysPanel({ email, base, endpoints }: { email: string; base: string; endpoints: Endpoint[] }) {
  const [keys, setKeys] = useState<Row[]>([])
  const [all, setAll] = useState<Row[]>([])
  const [superuser, setSuperuser] = useState(false)
  const [actFor, setActFor] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState<{ key: string; label: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [err, setErr] = useState('')
  // APP KEYS (Security, 2026-12-09): Jon makes one per outside app, limited to what it reads
  const [appName, setAppName] = useState('')
  const [appFeats, setAppFeats] = useState<string[]>([])
  const makeApp = async () => {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/api-keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'app', appName, features: appFeats }) })
      const j = await r.json()
      if (!r.ok || !j.ok) setErr(j.error || 'Could not create the app key.')
      else { setFresh({ key: j.key, label: appName }); setAppName(''); setAppFeats([]); load() }
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy(false)
  }
  const scopeText = (k: Row) => (k.kind === 'app' ? 'App: ' + (k.app_name || k.label || 'unnamed') + ' · ' : '') + (k.features && k.features.length ? 'reads ' + k.features.map(f => KEY_FEATURES.find(x => x.key === f)?.label || f).join(', ') : 'reads everything')
  const load = useCallback(() => { fetch('/api/api-keys', { cache: 'no-store' }).then(r => r.json()).then(j => { setKeys(j?.keys || []); setAll(j?.all || []); setSuperuser(!!j?.superuser) }).catch(() => {}) }, [])
  useEffect(() => { load() }, [load])
  const copy = async (what: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(c => c === what ? null : c), 1500) } catch { /* ignore */ } }
  const make = async () => {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/api-keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }) })
      const j = await r.json()
      if (!r.ok || !j.ok) setErr(j.error || 'Could not create the key.')
      else { setFresh({ key: j.key, label }); setLabel(''); load() }
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy(false)
  }
  const decide = async (id: string, approve: boolean) => {
    setBusy(true)
    await fetch('/api/api-keys', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, approve }) }).catch(() => {})
    setBusy(false); load()
  }
  const status = (k: Row) => k.revoked_at ? { t: 'Revoked ' + when(k.revoked_at), c: 'text-muted' } : k.rejected_at ? { t: 'Declined ' + when(k.rejected_at), c: 'text-rose-700' } : k.approved_at ? { t: 'Approved ' + when(k.approved_at), c: 'text-emerald-700' } : { t: 'Waiting for Jon\u2019s approval', c: 'text-amber-700' }
  const revoke = async (id: string) => {
    setBusy(true)
    await fetch('/api/api-keys', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => {})
    setBusy(false); load()
  }
  const example = fresh ? fresh.key : 'lh_your_key'
  const curl = `curl -H "Authorization: Bearer ${example}" "${base}/api/v1/arrivals?date=${new Date().toISOString().slice(0, 10)}"`
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold text-ink tracking-tight inline-flex items-center gap-2"><KeyRound size={20} className="text-brand-600" /> API keys</h1>
        <p className="text-[13px] text-muted mt-1">A key is read-only and has to be approved by Jon before it answers. Once approved it can read everything in the read API; it can never change anything.</p>
      </header>

      {fresh && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2">
          <p className="text-[13px] font-bold text-emerald-900 inline-flex items-center gap-1.5"><AlertTriangle size={14} /> Copy this key now — it will not be shown again.{!superuser ? ' It starts working once Jon approves it.' : ''}</p>
          <div className="flex items-center gap-2 flex-wrap">
            <code className="text-[13px] font-mono bg-white border border-emerald-200 rounded-lg px-3 py-2 break-all select-all">{fresh.key}</code>
            <button onClick={() => copy('key', fresh.key)} className="inline-flex items-center gap-1 rounded-lg bg-ink text-white px-3 py-2 text-[12.5px] font-semibold">{copied === 'key' ? <Check size={13} /> : <Copy size={13} />} {copied === 'key' ? 'Copied' : 'Copy key'}</button>
          </div>
          <button onClick={() => setFresh(null)} className="text-[12px] text-muted hover:text-ink">I have saved it</button>
        </div>
      )}

      <section className="rounded-2xl border border-line bg-white">
        <div className="px-4 py-2.5 border-b border-line flex items-center gap-2 flex-wrap">
          <input value={label} onChange={e => setLabel(e.target.value)} placeholder="What is this key for? e.g. Revenue app, Claude, Zapier"
            className="flex-1 min-w-[220px] rounded-lg border border-line bg-white px-3 py-1.5 text-[13px] focus:outline-none focus:border-ink" />
          <button onClick={make} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-ink text-white px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50">{busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} New key</button>
        </div>
        {err && <p className="px-4 py-2 text-[12.5px] text-rose-700">{err}</p>}
        {keys.length === 0 ? <p className="px-4 py-6 text-[13px] text-muted">No keys yet.</p> : (
          <ul className="divide-y divide-line/70">
            {keys.map(k => (
              <li key={k.id} className={'px-4 py-2.5 flex items-center gap-3 flex-wrap ' + (k.revoked_at ? 'opacity-50' : '')}>
                <code className="text-[12.5px] font-mono text-ink">{k.prefix}…</code>
                <span className="text-[13px] font-semibold text-ink">{k.label || 'Untitled key'}</span>
                <span className="text-[12px] text-muted">{scopeText(k)} · made {when(k.created_at)} · last used {when(k.last_used_at)}{k.use_count ? ` · ${k.use_count} calls` : ''}</span>
                <span className="ml-auto inline-flex items-center gap-3">
                  <span className={'text-[11.5px] font-semibold ' + status(k).c}>{status(k).t}</span>
                  {superuser && <button onClick={() => setActFor(a => (a === k.id ? null : k.id))} className="text-[12px] font-semibold text-ink hover:underline">{actFor === k.id ? 'Hide activity' : 'Activity'}</button>}
                  {!k.revoked_at && <button onClick={() => revoke(k.id)} disabled={busy} className="inline-flex items-center gap-1 text-[12px] font-semibold text-rose-700 hover:text-rose-800"><Trash2 size={12} /> Revoke</button>}
                </span>
                {superuser && actFor === k.id && <div className="w-full -mx-4"><KeyActivity id={k.id} /></div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {superuser && (
        <section className="rounded-2xl border border-line bg-white">
          <div className="px-4 py-2.5 border-b border-line"><h2 className="text-[13.5px] font-bold text-ink">Key for an outside app</h2><p className="text-[12px] text-muted mt-0.5">For another company’s app, not a person. It reads only what you tick, 60 calls a minute at most, and works the moment you make it. Revoke it here any time.</p></div>
          <div className="px-4 py-3 space-y-2.5">
            <input value={appName} onChange={e => setAppName(e.target.value)} placeholder="App name, e.g. Eric’s app" className="w-full max-w-sm rounded-lg border border-line bg-white px-3 py-1.5 text-[13px] focus:outline-none focus:border-ink" />
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]">{KEY_FEATURES.map(f => <label key={f.key} className="inline-flex items-center gap-1.5"><input type="checkbox" checked={appFeats.includes(f.key)} onChange={e => setAppFeats(xs => e.target.checked ? [...xs, f.key] : xs.filter(x => x !== f.key))} /> {f.label}</label>)}</div>
            <button onClick={makeApp} disabled={busy || !appName.trim() || !appFeats.length} className="inline-flex items-center gap-1.5 rounded-lg bg-ink text-white px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50">{busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Make app key</button>
          </div>
        </section>
      )}

      {superuser && (() => {
        const pending = all.filter(k => !k.approved_at && !k.rejected_at && !k.revoked_at)
        const others = all.filter(k => k.email !== email && !(pending.some(p => p.id === k.id)))
        return (
          <section className="rounded-2xl border border-line bg-white">
            <div className="px-4 py-2.5 border-b border-line flex items-center gap-2">
              <h2 className="text-[13.5px] font-bold text-ink">Approvals</h2>
              {pending.length > 0 && <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-500 text-white">{pending.length} waiting</span>}
            </div>
            {pending.length === 0 && <p className="px-4 py-3 text-[13px] text-muted">Nothing waiting on you.</p>}
            <ul className="divide-y divide-line/70">
              {pending.map(k => (
                <li key={k.id} className="px-4 py-2.5 flex items-center gap-3 flex-wrap bg-amber-50/40">
                  <span className="text-[13px] font-semibold text-ink">{k.email}</span>
                  <code className="text-[12.5px] font-mono text-ink">{k.prefix}…</code>
                  <span className="text-[12.5px] text-muted">{k.label || 'Untitled key'} · asked {when(k.created_at)}</span>
                  <span className="ml-auto inline-flex items-center gap-1.5">
                    <button onClick={() => decide(k.id, true)} disabled={busy} className="rounded-lg bg-ink text-white px-2.5 py-1 text-[12px] font-bold">Approve</button>
                    <button onClick={() => decide(k.id, false)} disabled={busy} className="rounded-lg border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-rose-700">Decline</button>
                  </span>
                </li>
              ))}
              {others.map(k => (
                <li key={k.id} className={'px-4 py-2 flex items-center gap-3 flex-wrap ' + (k.revoked_at || k.rejected_at ? 'opacity-50' : '')}>
                  <span className="text-[12.5px] font-semibold text-ink">{k.email}</span>
                  <code className="text-[12px] font-mono text-ink">{k.prefix}…</code>
                  <span className="text-[12px] text-muted">{k.label || 'Untitled key'} · {scopeText(k)} · last used {when(k.last_used_at)}{k.use_count ? ` · ${k.use_count} calls` : ''}</span>
                  <span className="ml-auto inline-flex items-center gap-3">
                    <span className={'text-[11.5px] font-semibold ' + status(k).c}>{status(k).t}</span>
                    <button onClick={() => setActFor(a => (a === k.id ? null : k.id))} className="text-[12px] font-semibold text-ink hover:underline">{actFor === k.id ? 'Hide activity' : 'Activity'}</button>
                    {k.approved_at && !k.revoked_at && <button onClick={() => decide(k.id, false)} disabled={busy} className="text-[12px] font-semibold text-rose-700">Pull approval</button>}
                  </span>
                  {actFor === k.id && <div className="w-full -mx-4"><KeyActivity id={k.id} /></div>}
                </li>
              ))}
            </ul>
          </section>
        )
      })()}

      <section className="rounded-2xl border border-line bg-white">
        <div className="px-4 py-2.5 border-b border-line"><h2 className="text-[13.5px] font-bold text-ink">How to use it</h2></div>
        <div className="px-4 py-3 space-y-3 text-[13px] text-ink">
          <p>Send the key on every request as <code className="font-mono text-[12px] bg-app px-1.5 py-0.5 rounded">Authorization: Bearer lh_…</code> (or <code className="font-mono text-[12px] bg-app px-1.5 py-0.5 rounded">X-API-Key</code>). All endpoints are GET and answer JSON: <code className="font-mono text-[12px]">{'{ ok, count, data }'}</code>.</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 text-[12px] font-mono bg-app border border-line rounded-lg px-3 py-2 break-all">{curl}</code>
            <button onClick={() => copy('curl', curl)} className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold">{copied === 'curl' ? <Check size={12} /> : <Copy size={12} />}</button>
          </div>
          <div className="overflow-x-auto"><table className="w-full text-[12.5px] min-w-[560px]">
            <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted"><th className="py-1 pr-3">Endpoint</th><th className="py-1 pr-3">Returns</th><th className="py-1">Parameters</th></tr></thead>
            <tbody className="divide-y divide-line/60">
              {endpoints.map(e => (
                <tr key={e.path}><td className="py-1.5 pr-3 font-mono text-[12px] whitespace-nowrap">{e.path}</td><td className="py-1.5 pr-3 text-ink">{e.what}</td><td className="py-1.5 text-muted">{e.params || '—'}</td></tr>
              ))}
            </tbody>
          </table></div>
          <p className="text-[12px] text-muted">An approved key reads every endpoint above, unless it was made for an outside app with a shorter list. 60 calls a minute per key. Five live keys per person. Revoke one the moment it leaves your hands; Jon can pull an approval at any time.</p>
        </div>
      </section>
    </div>
  )
}
