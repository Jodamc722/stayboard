'use client'
// VENDOR WORK on the Vendors page (Jon, 2026-12-02: "Should track all the work we have done, and have
// all invoices, work completed, and when it was completed and what property. We can see vendors based
// on owner reports."). Two pieces, both one-liners:
//
//   <VendorWork>       inside an opened vendor row: every piece of work on record for them. The day,
//                      the property, what was done, the amount, and a link to the invoice. Someone
//                      who may change the list can log a piece of work by hand.
//   <SeenOnReceipts>   under the list: the names printed on owner statement receipts that match
//                      nobody yet. One tap adds the vendor and gives them their history; another says
//                      it is not a vendor. Also where the reading of the statements is started.
//
// The data is lib/vendor-work (table vendor_work); the rules are lib/vendor-work-rules.
import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, FileText, Plus, X } from 'lucide-react'
import { Tag, LeanSection, LeanList, LeanRow } from '@/components/lean'
import { money, dayWord, type WorkRow, type WorkSummary, type SeenVendor } from '@/lib/vendor-work-rules'

const inp = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12.5px] focus:outline-none focus:ring-2 focus:ring-ink/10'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'
const dark = 'rounded-lg bg-ink px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50'
const post = (body: Record<string, any>) => fetch('/api/vendors/work', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) })).catch(() => ({ ok: false, data: {} as any }))

type Job = { kind: string; id: string; title: string; where: string | null; when: string | null; href: string; done: boolean }
type Loaded = { work: { rows: WorkRow[]; summary: WorkSummary; seen: { phone: string; email: string } }; open: Job[]; recent: Job[] }

export function VendorWork({ vendorKey, canEdit, today }: { vendorKey: string; canEdit: boolean; today: string }) {
  const [d, setD] = useState<Loaded | null>(null)
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => {
    fetch('/api/vendors/' + encodeURIComponent(vendorKey), { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
      .then(j => setD(j ? { work: j.work || { rows: [], summary: { jobs: 0, cents: 0, last: null, first: null, properties: 0 }, seen: { phone: '', email: '' } }, open: j.open || [], recent: j.recent || [] } : null)).catch(() => setD(null))
  }, [vendorKey])
  useEffect(() => { load() }, [load])
  if (!d) return <p className="text-[12px] text-muted">Work on record: loading…</p>
  const { rows, summary } = d.work
  const shown = all ? rows : rows.slice(0, 6)
  const remove = async (id: string) => { await post({ op: 'remove', id }); load() }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Work on record</span>
        {summary.jobs
          ? <span className="text-[12px] text-ink/80">{summary.jobs} {summary.jobs === 1 ? 'job' : 'jobs'} · {money(summary.cents)}{summary.last ? ' · last ' + dayWord(summary.last) : ''}{summary.properties > 1 ? ' · ' + summary.properties + ' properties' : ''}</span>
          : <span className="text-[12px] text-muted">Nothing on record yet.</span>}
        {canEdit && !adding ? <button type="button" className={ghost + ' ml-auto'} onClick={() => setAdding(true)}><Plus size={12} /> Log work</button> : null}
      </div>
      {adding ? <LogWork vendorKey={vendorKey} today={today} onDone={saved => { setAdding(false); if (saved) load() }} /> : null}
      {d.open.length ? (
        <ul className="text-[12.5px] text-ink/85">
          {d.open.slice(0, 5).map(j => (
            <li key={j.kind + j.id} className="flex items-baseline gap-2 py-0.5">
              <Tag tone="amber">open</Tag>
              <a href={j.href} className="hover:underline truncate">{[j.where, j.title].filter(Boolean).join(' · ')}</a>
              {j.when ? <span className="text-muted shrink-0">{dayWord(j.when)}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {shown.length ? (
        <ul className="text-[12.5px] text-ink/85 divide-y divide-line/60">
          {shown.map(r => (
            <li key={r.id} className="flex items-baseline gap-2 py-1">
              <span className="w-[5.6rem] shrink-0 text-muted tabular-nums">{dayWord(r.done_on) || 'No date'}</span>
              <span className="min-w-0 flex-1 truncate" title={[r.property, r.what].filter(Boolean).join(' · ')}>
                {r.property ? <span className="font-semibold">{r.property}</span> : null}{r.property && r.what ? ' · ' : ''}{r.what || ''}
              </span>
              {r.amount_cents != null ? <span className="shrink-0 tabular-nums">{money(r.amount_cents)}</span> : null}
              {r.invoice_url ? <a href={r.invoice_url} target="_blank" rel="noreferrer" className="shrink-0 inline-flex items-center gap-0.5 text-muted hover:text-ink" title={r.invoice_no ? 'Invoice ' + r.invoice_no : 'The receipt or invoice'}><FileText size={12} /><ExternalLink size={10} /></a> : null}
              {canEdit ? <button type="button" className="shrink-0 text-muted hover:text-rose-600" title="Not their work: take it off" onClick={() => remove(r.id)}><X size={12} /></button> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length > shown.length ? <button type="button" className="text-[12px] font-semibold text-ink hover:underline" onClick={() => setAll(true)}>Show all {rows.length}</button> : null}
    </div>
  )
}

function LogWork({ vendorKey, today, onDone }: { vendorKey: string; today: string; onDone: (saved: boolean) => void }) {
  const [f, setF] = useState({ done_on: today, property: '', what: '', amount: '', invoice_no: '', invoice_url: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }))
  const save = async () => {
    if (!f.what.trim()) { setErr('Say what was done.'); return }
    setBusy(true); setErr('')
    const r = await post({ op: 'log', vendor_key: vendorKey, ...f })
    setBusy(false)
    if (!r.ok) { setErr(String(r.data?.error || 'That did not save. Try again.')); return }
    onDone(true)
  }
  return (
    <div className="rounded-lg border border-line bg-paper/60 p-2.5 space-y-2">
      <div className="grid gap-2 sm:grid-cols-[9rem_1fr_7rem]">
        <input type="date" className={inp} value={f.done_on} onChange={e => set('done_on', e.target.value)} aria-label="Day the work was done" />
        <input className={inp} value={f.property} onChange={e => set('property', e.target.value)} placeholder="Property or unit" aria-label="Property or unit" />
        <input className={inp} inputMode="decimal" value={f.amount} onChange={e => set('amount', e.target.value)} placeholder="Amount $" aria-label="Amount" />
      </div>
      <input className={inp} value={f.what} onChange={e => set('what', e.target.value)} placeholder="What was done" aria-label="What was done" autoFocus />
      <div className="grid gap-2 sm:grid-cols-[9rem_1fr]">
        <input className={inp} value={f.invoice_no} onChange={e => set('invoice_no', e.target.value)} placeholder="Invoice number" aria-label="Invoice number" />
        <input className={inp} value={f.invoice_url} onChange={e => set('invoice_url', e.target.value)} placeholder="Link to the invoice (https://…)" aria-label="Link to the invoice" />
      </div>
      {err ? <p className="text-[12px] text-rose-700" role="alert">{err}</p> : null}
      <div className="flex items-center gap-2">
        <button type="button" className={dark} onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className={ghost} onClick={() => onDone(false)} disabled={busy}>Cancel</button>
      </div>
    </div>
  )
}

type Reading = { ready: boolean; on: boolean; total: number; read: number; left: number; lastError: string | null; model: string; costLeft: number; perHour: number; hoursLeft: number }

export function SeenOnReceipts({ canEdit, canRun, onChanged }: { canEdit: boolean; canRun: boolean; onChanged: () => void }) {
  const [seen, setSeen] = useState<SeenVendor[]>([])
  const [reading, setReading] = useState<Reading | null>(null)
  const [busy, setBusy] = useState('')
  const [more, setMore] = useState(false)
  const load = useCallback(() => {
    fetch('/api/vendors/work', { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
      .then(j => { if (j) { setSeen(j.seen || []); setReading(j.reading || null) } }).catch(() => {})
  }, [])
  useEffect(() => { load() }, [load])
  if (!reading || !reading.ready || !reading.total) return null
  const act = async (op: string, name: string) => { setBusy(op + name); await post({ op, name }); setBusy(''); load(); if (op === 'add') onChanged() }
  const flip = async () => { setBusy('reading'); const r = await post({ op: 'reading', on: !reading.on }); setBusy(''); if (r.ok && r.data?.reading) setReading(r.data.reading); else load() }
  const shown = more ? seen : seen.slice(0, 8)
  const state = reading.left === 0 ? `All ${reading.total} receipts on the owner statements are read.`
    : reading.on ? `Reading the owner statement receipts: ${reading.read} of ${reading.total} read, ${reading.perHour} an hour, about ${reading.hoursLeft} ${reading.hoursLeft === 1 ? 'hour' : 'hours'} left.`
      : `${reading.left} of ${reading.total} receipts on the owner statements are not read yet. Reading them costs about ${reading.costLeft < 0.01 ? 'a cent' : '$' + reading.costLeft.toFixed(2)} on ${reading.model}.`
  return (
    <LeanSection title="On receipts, not on the list" n={seen.length} right="Names on owner statement receipts that match no vendor yet">
      <div className="flex items-center gap-2 flex-wrap px-1 pb-2">
        <p className="text-[12px] text-muted">{state}{reading.lastError ? ' Last run stopped: ' + reading.lastError : ''}</p>
        {canRun && reading.left > 0 ? <button type="button" className={ghost + ' ml-auto'} onClick={flip} disabled={busy === 'reading'}>{reading.on ? 'Pause the reading' : 'Start reading'}</button> : null}
      </div>
      {seen.length ? (
        <LeanList>
          {shown.map(g => (
            <LeanRow key={g.nameKey} name={g.name}
              meta={[g.jobs + (g.jobs === 1 ? ' job' : ' jobs'), money(g.cents), g.last ? 'last ' + dayWord(g.last) : '', g.properties.join(', '), g.phone].filter(Boolean).join(' · ')}
              tags={g.what[0] ? <Tag title="What the receipts say">{g.what[0]}</Tag> : undefined}
              actions={canEdit ? <>
                <button type="button" className={ghost} disabled={!!busy} onClick={() => act('add', g.nameKey)} title="Add them to the vendor list, tagged Ours, with this work as their history">{busy === 'add' + g.nameKey ? 'Adding…' : 'Add to list'}</button>
                <button type="button" className={ghost} disabled={!!busy} onClick={() => act('dismiss', g.nameKey)} title="Not a vendor: stop showing this name">Not a vendor</button>
              </> : undefined} />
          ))}
        </LeanList>
      ) : null}
      {seen.length > shown.length ? <button type="button" className="mt-1 px-1 text-[12px] font-semibold text-ink hover:underline" onClick={() => setMore(true)}>Show all {seen.length}</button> : null}
    </LeanSection>
  )
}
