'use client'
// JON'S PRIVATE TAB (app/private). The tracker from app/api/private, and a box to load the plan (a JSON file of
// months). Owner only; nothing here is cached or shared.
import { useEffect, useState } from 'react'
import { Lock, Loader2, Upload } from 'lucide-react'

type Any = any
const usd = (n: number | null | undefined) => n == null ? '—' : (n < 0 ? '−$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US')
const usd2 = (n: number | null | undefined) => n == null ? '—' : '$' + n.toFixed(2)
const mon = (ym: string) => new Date(ym + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })

export function PrivateView() {
  const [d, setD] = useState<Any>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => fetch('/api/private', { cache: 'no-store' }).then(r => r.json()).then(x => x?.ok ? setD(x) : setErr(x?.error || x?.message || 'Could not load.')).catch(() => setErr('Could not load.'))
  useEffect(() => { load() }, [])
  const upload = async (f: File) => {
    setBusy(true); setErr('')
    try {
      const plan = JSON.parse(await f.text())
      const r = await fetch('/api/private', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan }) }).then(x => x.json())
      if (!r?.ok) setErr(r?.error || 'Could not load the plan.'); else await load()
    } catch { setErr('That file is not valid JSON.') } finally { setBusy(false) }
  }
  const t = d?.t
  const tile = (label: string, value: string, sub?: string, tone?: string) => (
    <div className="rounded-xl border border-line bg-white p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p><p className={'text-[22px] font-semibold mt-1 ' + (tone || 'text-ink')}>{value}</p>{sub ? <p className="text-[11.5px] text-muted mt-0.5">{sub}</p> : null}</div>)
  return (
    <div className="max-w-5xl mx-auto p-4 space-y-4">
      <div className="flex items-center gap-2"><Lock size={16} /><h1 className="text-[20px] font-semibold text-ink">Private</h1><span className="text-[12px] text-muted">Only you can see this tab.</span></div>
      {err ? <p className="text-red-700 text-[13px]">{err}</p> : null}
      {!d ? <p className="text-muted text-[13px]"><Loader2 size={14} className="inline animate-spin" /> Loading…</p> : !t ? <p className="text-[13px] text-muted">No plan loaded yet. Load the plan file below.</p> : (<>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {tile(String(t.baseYear), usd(t.base), 'actual where closed, plan after')}
          {tile(String(t.nextYear), usd(t.proj), 'plan, actual as months close')}
          {tile('Growth', usd(t.growth), t.nextYear + ' less ' + t.baseYear, t.growth >= 0 ? 'text-emerald-700' : 'text-red-700')}
          {tile(d.plan.shareLabel, usd(t.share), undefined, 'text-ink')}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {tile('HK labor per clean, ' + t.baseYear, usd2(t.laborBase))}
          {tile('HK labor per clean, ' + t.nextYear + ' plan', usd2(t.laborNext))}
          {tile('Risk case', usd(t.risk), 'if labor per clean stays at ' + t.baseYear + ' levels', 'text-amber-700')}
          {tile('Risk case: ' + d.plan.shareLabel, usd(t.riskShare), undefined, 'text-amber-700')}
        </div>
        <div className="rounded-xl border border-line bg-white overflow-x-auto">
          <table className="w-full text-[12.5px]"><thead><tr className="text-muted text-left">
            <th className="p-2">Month</th><th className="p-2 text-right">{t.baseYear}</th><th className="p-2 text-right">{t.nextYear} plan</th><th className="p-2 text-right">{t.nextYear} actual</th><th className="p-2 text-right">Variance</th><th className="p-2 text-right">HK/clean plan</th><th className="p-2 text-right">HK/clean actual</th></tr></thead>
            <tbody>{t.months.next.map((n: Any, i: number) => { const b = t.months.base[i]; return (
              <tr key={n.ym} className="border-t border-line"><td className="p-2">{mon(n.ym)}</td>
                <td className="p-2 text-right">{usd(b?.used)}{b && b.actual == null ? <span className="text-muted"> *</span> : null}</td>
                <td className="p-2 text-right">{usd(n.plan)}</td><td className="p-2 text-right">{usd(n.actual)}</td>
                <td className={'p-2 text-right ' + (n.variance == null ? '' : n.variance >= 0 ? 'text-emerald-700' : 'text-red-700')}>{usd(n.variance)}</td>
                <td className="p-2 text-right">{usd2(n.laborPlan)}</td><td className="p-2 text-right">{usd2(n.laborActual)}</td></tr>) })}</tbody></table>
          <p className="text-[11px] text-muted p-2">* not closed yet: the plan figure. Actuals are QuickBooks through the revenue app; the plan is {d.plan.source}{d.plan.loadedAt ? ', loaded ' + new Date(d.plan.loadedAt).toLocaleDateString() : ''}.</p>
        </div>
      </>)}
      {t ? <ShareForm rate={d.plan.shareRate} label={d.plan.shareLabel} onSaved={load} onErr={setErr} /> : null}
      <label className="inline-flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-ink cursor-pointer">
        {busy ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} {t ? 'Replace the plan' : 'Load the plan'} (JSON)
        <input type="file" accept=".json,application/json" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f) }} />
      </label>
    </div>
  )
}

function ShareForm({ rate, label, onSaved, onErr }: { rate: number; label: string; onSaved: () => void; onErr: (m: string) => void }) {
  const [r, setR] = useState(String(rate ?? 0))
  const [l, setL] = useState(label || 'Share')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const x = await fetch('/api/private', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shareRate: Number(r), shareLabel: l }) }).then(z => z.json())
      if (!x?.ok) onErr(x?.error || 'Could not save.'); else onSaved()
    } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-end gap-2 text-[12.5px]">
      <label><span className="block text-muted text-[11px]">Share label</span><input value={l} onChange={e => setL(e.target.value)} className="rounded-lg border border-line px-2 py-1 w-56" /></label>
      <label><span className="block text-muted text-[11px]">Share of growth (0 to 1)</span><input value={r} onChange={e => setR(e.target.value)} inputMode="decimal" className="rounded-lg border border-line px-2 py-1 w-28" /></label>
      <button type="button" disabled={busy} onClick={save} className="rounded-lg border border-line px-3 py-1 font-semibold">{busy ? 'Saving…' : 'Save'}</button>
    </div>
  )
}
