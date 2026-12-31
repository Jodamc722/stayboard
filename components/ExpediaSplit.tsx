'use client'
// THE EXPEDIA FEE SPLIT (Jon, 2026-12-16: "Build the Expedia fee split into Lighthouse, then let's test and audit").
// Four tabs: To split (paid Expedia bookings whose Service line is not split yet, newest first, before → after,
// the plug, a Split button per row and a bulk split), Audit (every split already made, checked), History (every
// Guesty call Lighthouse made) and Cleaning fees (the Expedia cleaning fee per unit type, editable).
// Nothing is written to Guesty until a person with edit access presses Split and says yes; each booking is then
// re-read live, written and verified on the server (app/api/expedia-split, lib/expedia-split).
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Loader2, Scissors, Check, AlertTriangle, RefreshCw, ExternalLink, ArrowLeft } from 'lucide-react'
import { LeanHead, LeanTabs, Tag, Pill, LeanEmpty } from '@/components/lean'

type Tab = 'queue' | 'audit' | 'history' | 'fees'
const money = (n: number | null | undefined) => n == null ? '—' : (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (s?: string | null) => s ? new Date(s.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—'
const guestyLink = (id: string) => 'https://app.guesty.com/reservations/' + id + '/summary'
const AUDIT_LABEL: Record<string, string> = { service: 'Service not $0', revfee: 'Revenue Fee off', cleaning: 'Cleaning fee off', balance: 'Balance not 0', unpaid: 'Not paid yet', no_fee: 'No table fee' }

function months(): string[] {
  const out: string[] = []
  const d = new Date()
  for (let i = -2; i < 10; i++) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); out.push(x.toISOString().slice(0, 7)) }
  return out
}

export function ExpediaSplit() {
  const [tab, setTab] = useState<Tab>('queue')
  const [month, setMonth] = useState('')
  const [building, setBuilding] = useState('')
  const [d, setD] = useState<any>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState<Record<string, boolean>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, any>>({})

  const load = () => {
    setD(null); setErr('')
    const qs = new URLSearchParams({ view: tab === 'fees' ? 'settings' : tab })
    if (month) qs.set('month', month)
    if (building) qs.set('building', building)
    fetch('/api/expedia-split?' + qs.toString(), { cache: 'no-store' }).then(r => r.json()).then(j => { if (!j.ok) setErr(j.error || j.message || 'Could not load'); setD(j) }).catch(e => setErr(String(e)))
  }
  useEffect(load, [tab, month, building])
  useEffect(() => { setSel({}) }, [tab, month, building])

  const ready = useMemo(() => (tab === 'queue' && d?.rows ? d.rows.filter((r: any) => r.plan) : []), [d, tab])
  const chosen = ready.filter((r: any) => sel[r.id] && !results[r.id]?.ok)

  const splitOne = async (r: any): Promise<any> => {
    setBusy(r.id)
    const j = await fetch('/api/expedia-split', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'split', id: r.id, fingerprint: r.plan.fingerprint }) }).then(x => x.json()).catch(e => ({ ok: false, status: 'refused', reason: String(e) }))
    setResults(m => ({ ...m, [r.id]: j }))
    setBusy(null)
    if (!j.ok) setOpen(r.id)
    return j
  }
  const confirmOne = (r: any) => {
    const p = r.plan
    const lines = p.ops.map((o: any) => '  ' + o.step + '. ' + o.label).join('\n')
    if (!confirm('Split ' + r.code + ' (' + r.unit + ') in Guesty now?\n\n' + lines + '\n\nThe folio will total ' + money(p.expectedTotal) + ' = paid ' + money(p.totalPaid) + ', balance 0. Lighthouse re-reads the booking first and stops if anything changed.')) return
    splitOne(r)
  }
  const splitBulk = async () => {
    if (!chosen.length) return
    if (!confirm('Split ' + chosen.length + ' booking' + (chosen.length === 1 ? '' : 's') + ' in Guesty now, one after another?\n\nEach is re-read live first. The run stops at the first booking that does not verify.')) return
    // A refusal (changed since loaded, not paid any more) wrote nothing: go on. A stop means a folio needs a person: halt.
    for (const r of chosen) { const j = await splitOne(r); if (!j.ok && j.status !== 'refused') break }
  }

  const tabs: { key: Tab; label: string; n?: number | null }[] = [
    { key: 'queue', label: 'To split', n: tab === 'queue' && d?.rows ? d.rows.length : null },
    { key: 'audit', label: 'Audit', n: tab === 'audit' && d?.rows ? d.rows.filter((r: any) => !r.ok).length : null },
    { key: 'history', label: 'History' },
    { key: 'fees', label: 'Cleaning fees' },
  ]
  const filters = tab === 'queue' || tab === 'audit' ? (
    <>
      <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Check-in month" className="h-8 text-[12.5px] border border-line rounded-lg bg-white px-2">
        <option value="">All check-in months</option>
        {months().map(m => <option key={m} value={m}>{new Date(m + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</option>)}
      </select>
      <select value={building} onChange={e => setBuilding(e.target.value)} aria-label="Building" className="h-8 text-[12.5px] border border-line rounded-lg bg-white px-2">
        <option value="">All buildings</option>
        {(d?.buildings || Array.from(new Set((d?.rows || []).map((r: any) => r.building))).sort()).map((b: string) => <option key={b} value={b}>{b}</option>)}
      </select>
      <button onClick={load} className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-line bg-white text-muted hover:text-ink" aria-label="Reload"><RefreshCw size={14} /></button>
    </>
  ) : null

  return (
    <div>
      <LeanHead title="Expedia fee split" icon={<Scissors size={20} />}
        sub={<>Expedia&rsquo;s &ldquo;Service&rdquo; line split into Cleaning fee + Revenue Fee on the guest folio in Guesty, the way accounting does it by hand. Paid bookings only; the folio must still equal what was paid. <Link href="/owner-audit" className="text-brand-700 hover:underline inline-flex items-center gap-1"><ArrowLeft size={12} />Statement review</Link></>}>
        {tab === 'queue' && d?.rows ? <>
          <Pill tone="emerald">{ready.length} ready</Pill>
          <Pill tone="amber">{d.rows.length - ready.length} blocked</Pill>
          {d.unpaid ? <Pill title="Expedia bookings with a Service line that are not fully paid yet: they wait until they are.">{d.unpaid} not paid yet</Pill> : null}
        </> : null}
      </LeanHead>
      <LeanTabs tabs={tabs} value={tab} onChange={setTab} right={filters} />
      {err ? <p className="text-[13px] text-rose-700 mb-3">{err}</p> : null}
      {!d ? <p className="text-[13px] text-muted inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading…</p>
        : tab === 'queue' ? <Queue d={d} sel={sel} setSel={setSel} open={open} setOpen={setOpen} busy={busy} results={results} onSplit={confirmOne} onBulk={splitBulk} chosen={chosen.length} />
        : tab === 'audit' ? <Audit d={d} />
        : tab === 'history' ? <History d={d} />
        : <Fees d={d} onSaved={load} />}
    </div>
  )
}

function Lines({ lines, field }: { lines: any[]; field: 'before' | 'after' }) {
  return (
    <table className="text-[12px] w-full">
      <tbody>{lines.filter(l => l[field] != null).map((l, i) => (
        <tr key={i} className="border-b border-line/50 last:border-0">
          <td className="py-0.5 pr-2 text-ink">{l.title}{l.origin === 'AUTOMATIC' ? <span className="text-muted"> (auto)</span> : l.origin === 'MANUAL' && field === 'after' && l.before == null ? <span className="text-emerald-700"> (new)</span> : null}</td>
          <td className={'py-0.5 text-right tabular-nums ' + (field === 'after' && l.before !== l.after ? 'font-semibold text-brand-700' : '')}>{money(l[field])}</td>
        </tr>))}</tbody>
    </table>
  )
}

function Queue({ d, sel, setSel, open, setOpen, busy, results, onSplit, onBulk, chosen }: any) {
  const rows: any[] = d.rows || []
  if (!rows.length) return <LeanEmpty>No paid Expedia booking is waiting for the split{d.unpaid ? ' (' + d.unpaid + ' are not paid yet)' : ''}.</LeanEmpty>
  const canEdit = !!d.canEdit
  const readyIds = rows.filter(r => r.plan && !results[r.id]?.ok).map(r => r.id)
  const all = readyIds.length > 0 && readyIds.every((id: string) => sel[id])
  const flagged = rows.filter(r => r.fee?.status === 'flag').length, noSheet = rows.filter(r => r.fee?.status === 'no_sheet').length
  return (
    <div>
      {canEdit ? (
        <div className="flex items-center gap-2 mb-2">
          <label className="inline-flex items-center gap-1.5 text-[12.5px] text-muted"><input type="checkbox" checked={all} onChange={() => setSel(all ? {} : Object.fromEntries(readyIds.map((id: string) => [id, true])))} /> Select all ready</label>
          <button onClick={onBulk} disabled={!chosen || !!busy} className="h-8 px-3 rounded-lg bg-ink text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40">
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Scissors size={13} />} Split {chosen || ''} selected
          </button>
          <span className="text-[12px] text-muted">Limit on the tax difference: {money(d.settings?.plugMax)}</span>
        </div>
      ) : <p className="text-[12.5px] text-muted mb-2">View only: splitting needs edit access on Statement review.</p>}
      {flagged || noSheet ? <p className="text-[12.5px] text-muted mb-2">Fee sheet check: {flagged} cleaning fee{flagged === 1 ? '' : 's'} to look at{noSheet ? ', ' + noSheet + ' with no sheet fee for the unit type' : ''}. Flags never block a split.</p> : null}
      <div className="rounded-2xl border border-line bg-white overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-muted"><tr className="border-b border-line">
            {['', 'Booking', 'Unit', 'Check-in', 'Paid', 'Service', 'Revenue Fee', 'Cleaning', 'Tax difference', ''].map((h, i) => <th key={i} className={'px-3 py-2 font-semibold ' + (['Paid', 'Service', 'Revenue Fee', 'Cleaning', 'Tax difference'].includes(h) ? 'text-right' : 'text-left')}>{h}</th>)}
          </tr></thead>
          <tbody>{rows.map(r => {
            const p = r.plan, res = results[r.id]
            return [
              <tr key={r.id} className={'border-b border-line/60 cursor-pointer hover:bg-app/60 ' + (res?.ok ? 'bg-emerald-50/50' : '')} onClick={() => setOpen(open === r.id ? null : r.id)}>
                <td className="px-3 py-2" onClick={e => e.stopPropagation()}>{canEdit && p && !res?.ok ? <input type="checkbox" checked={!!sel[r.id]} onChange={() => setSel((m: any) => ({ ...m, [r.id]: !m[r.id] }))} aria-label={'Select ' + r.code} /> : null}</td>
                <td className="px-3 py-2 font-semibold text-ink whitespace-nowrap">{r.code}<a href={guestyLink(r.id)} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="ml-1.5 text-muted hover:text-ink inline-flex" aria-label="Open in Guesty"><ExternalLink size={12} /></a></td>
                <td className="px-3 py-2 text-muted">{r.unit}</td>
                <td className="px-3 py-2 text-muted whitespace-nowrap">{day(r.checkIn)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(r.paid)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(r.service)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{p ? money(p.revenueFee) : '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{p ? <>{money(p.cleaning)}{p.bookingFee ? <span className="ml-1"><Tag tone="slate" title={p.bookingFeeTitle + ' on its own line'}>+ {money(p.bookingFee)}</Tag></span> : null}{r.fee?.status === 'flag' ? <span className="ml-1"><Tag tone="amber" title={r.fee.text}>check</Tag></span> : r.fee?.status === 'no_sheet' ? <span className="ml-1"><Tag tone="slate" title={r.fee.text}>no sheet fee</Tag></span> : null}</> : '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{p ? money(p.plug) : '—'}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                  {res?.ok ? <Tag tone="emerald">Split · verified</Tag>
                    : res ? <Tag tone="rose" title={res.reason || ''}>{res.status === 'stopped' ? 'Stopped' : 'Refused'}</Tag>
                    : !p ? <Tag tone="amber" title={r.blocked?.reason}>{r.blocked?.code === 'no_remainder' ? 'Nothing left for cleaning' : r.blocked?.code === 'big_plug' ? 'Needs a person' : 'Blocked'}</Tag>
                    : canEdit ? <button onClick={() => onSplit(r)} disabled={!!busy} className="h-7 px-2.5 rounded-lg bg-ink text-white text-[12px] font-semibold inline-flex items-center gap-1 disabled:opacity-40">{busy === r.id ? <Loader2 size={12} className="animate-spin" /> : <Scissors size={12} />} Split</button>
                    : <Tag tone="emerald">Ready</Tag>}
                </td>
              </tr>,
              open === r.id ? (
                <tr key={r.id + ':x'} className="border-b border-line/60 bg-app/40"><td colSpan={10} className="px-4 py-3">
                  {r.blocked ? <p className="text-[12.5px] text-amber-800 mb-2 inline-flex items-center gap-1.5"><AlertTriangle size={13} /> {r.blocked.reason}</p> : null}
                  {res && !res.ok ? <div className="text-[12.5px] text-rose-800 mb-2"><div className="font-semibold">{res.status === 'stopped' ? 'Stopped' : 'Refused'}: {res.reason}</div>
                    {res.folio ? <div className="mt-1">On the folio now (balance {money(res.folio.balanceDue)}, total {money(res.folio.total)}, paid {money(res.folio.totalPaid)}): {res.folio.lines.map((l: any) => l.title + (l.origin === 'AUTOMATIC' ? ' (auto)' : '') + ' ' + money(l.amount)).join(' · ')}</div> : null}</div> : null}
                  {p ? (
                    <div className="grid sm:grid-cols-3 gap-4">
                      <div><div className="text-[10.5px] uppercase tracking-wider text-muted mb-1">Before</div><Lines lines={p.before} field="before" /></div>
                      <div><div className="text-[10.5px] uppercase tracking-wider text-muted mb-1">After</div><Lines lines={p.after} field="after" /></div>
                      <div><div className="text-[10.5px] uppercase tracking-wider text-muted mb-1">Guesty calls, in order</div>
                        <ol className="text-[12px] space-y-0.5">{p.ops.map((o: any, i: number) => <li key={i}><span className="text-muted">{o.step}.</span> {o.label} <span className="text-muted">· POST {o.path.split('/').slice(0, 3).join('/')}</span></li>)}</ol>
                        <p className="text-[12px] text-muted mt-2">Revenue Fee = Service {money(p.service)} − Cleaning fee {money(p.cleaning)}{p.bookingFee ? <> − {p.bookingFeeTitle} {money(p.bookingFee)}</> : null} = {money(p.revenueFee)}. Table {money(p.check?.table)}, Guesty {money(p.check?.guesty)}{p.check?.flag ? <span className="text-amber-800"> · {p.check.flag} (flagged, not blocked)</span> : null}. Lighthouse re-reads the booking and the listing from Guesty when you split.</p>
                        {r.fee ? <p className={'text-[12px] mt-1 ' + (r.fee.status === 'ok' ? 'text-muted' : 'text-amber-800')}>Fee sheet check: {r.fee.text} This is a flag only; it never changes the split.</p> : null}
                        <p className="text-[12px] text-muted mt-1">Total after {money(p.expectedTotal)} = paid {money(p.totalPaid)}. Cleaning fee = Service − {d.settings?.revenuePct}% × net ({money(p.fare)} fare + {money(p.markup)} markup {money(p.hostFee)} host fee = {money(p.net)}), to the whole dollar. Fees realized on {day(p.checkIn)}.</p>
                      </div>
                    </div>) : null}
                </td></tr>) : null,
            ]
          })}</tbody>
        </table>
      </div>
    </div>
  )
}

function Audit({ d }: any) {
  const canEdit = !!d?.canEdit
  const rows: any[] = d.rows || []
  const [only, setOnly] = useState(true)
  const counts: Record<string, number> = {}
  for (const r of rows) for (const i of r.issues) counts[i.kind] = (counts[i.kind] || 0) + 1
  const list = only ? rows.filter(r => !r.ok) : rows
  return (
    <div>
      <div className="flex items-center gap-1.5 flex-wrap mb-2">
        <Pill tone="emerald">{rows.filter(r => r.ok).length} OK</Pill>
        <Pill tone="rose">{rows.filter(r => !r.ok).length} with a mismatch</Pill>
        {Object.keys(counts).map(k => <Pill key={k}>{AUDIT_LABEL[k] || k}: {counts[k]}</Pill>)}
        <label className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] text-muted"><input type="checkbox" checked={only} onChange={() => setOnly(!only)} /> Mismatches only</label>
      </div>
      <p className="text-[12px] text-muted mb-2">Every Expedia booking whose Service line was split, by Bernadette or by Lighthouse: Service $0, Cleaning fee = Service − {d.settings?.revenuePct || 2}% × net (fare + markup + host channel fee) to the whole dollar, Revenue Fee = the rest within $0.02, balance 0. Splits made on the gross before 2026-12-23 show here; Dry-run repair shows what would bring one to the net rule (it changes nothing).</p>
      {!list.length ? <LeanEmpty>{rows.length ? 'Every split checks out.' : 'No split Expedia bookings in this range.'}</LeanEmpty> : (
        <div className="rounded-2xl border border-line bg-white overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-[10.5px] uppercase tracking-wider text-muted"><tr className="border-b border-line">{['Booking', 'Unit', 'Check-in', 'Split by', 'Result'].map(h => <th key={h} className="px-3 py-2 font-semibold text-left">{h}</th>)}</tr></thead>
            <tbody>{list.map(r => (
              <tr key={r.id} className="border-b border-line/60 last:border-0 align-top">
                <td className="px-3 py-2 font-semibold text-ink whitespace-nowrap">{r.code}<a href={guestyLink(r.id)} target="_blank" rel="noopener noreferrer" className="ml-1.5 text-muted hover:text-ink inline-flex" aria-label="Open in Guesty"><ExternalLink size={12} /></a></td>
                <td className="px-3 py-2 text-muted">{r.unit}</td>
                <td className="px-3 py-2 text-muted whitespace-nowrap">{day(r.checkIn)}</td>
                <td className="px-3 py-2 text-muted">{r.splitBy || '—'}</td>
                <td className="px-3 py-2">{r.ok ? <Tag tone="emerald">OK</Tag> : <div className="space-y-0.5">{r.issues.map((i: any, n: number) => <div key={n} className="text-[12.5px]"><Tag tone={i.kind === 'unpaid' || i.kind === 'no_fee' ? 'slate' : 'rose'}>{AUDIT_LABEL[i.kind] || i.kind}</Tag> <span className="text-ink">{i.text}</span></div>)}{r.issues.some((i: any) => i.kind === 'revfee' || i.kind === 'cleaning') ? <RepairDry id={r.id} canEdit={canEdit} /> : null}</div>}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** Dry run only: what would bring this split folio to the net rule, read live from Guesty. Changes nothing. */
function RepairDry({ id, canEdit }: { id: string; canEdit?: boolean }) {
  const [st, setSt] = useState<{ busy: boolean; r: any | null }>({ busy: false, r: null })
  const [arm, setArm] = useState(false)
  const [done, setDone] = useState<any | null>(null)
  const apply = async () => {
    if (!arm) { setArm(true); return }
    setArm(false); setSt(x => ({ ...x, busy: true }))
    try { const r = await fetch('/api/expedia-split', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'repair', id, fingerprint: st.r?.plan?.fingerprint }) }).then(x => x.json()); setDone(r) }
    catch { setDone({ ok: false, reason: 'could not reach Lighthouse' }) }
    setSt(x => ({ ...x, busy: false }))
  }
  const run = async () => {
    setSt({ busy: true, r: null })
    try { const r = await fetch('/api/expedia-split?view=repair&id=' + encodeURIComponent(id)).then(x => x.json()); setSt({ busy: false, r }) }
    catch { setSt({ busy: false, r: { ok: false, reason: 'could not reach Lighthouse' } }) }
  }
  const r = st.r, p = r?.plan
  return (
    <div className="mt-1">
      <button onClick={run} disabled={st.busy} className="text-[12px] font-semibold text-brand-700 underline underline-offset-2 disabled:text-muted">{st.busy ? 'Reading Guesty…' : 'Dry-run repair'}</button>
      {r && !r.ok ? <div className="text-[12px] text-muted mt-0.5">{r.reason || r.error}</div> : null}
      {p ? <div className="text-[12px] mt-1 text-ink">
        {p.clean ? 'Already on the net rule: nothing to change.' : <>
          <div className="text-muted">Net {money(p.net)} · Revenue Fee {money(p.revenueFee)} · Cleaning fee {money(p.cleaning)} · total after {money(p.totalAfter)} = paid {money(p.totalPaid)}</div>
          <ul className="mt-0.5">{p.changes.map((c: any, i: number) => <li key={i}>{c.line} <span className="text-muted">({c.origin.toLowerCase()})</span> {money(c.now)} → {money(c.target)}</li>)}</ul>
          <div className="text-muted">Dry run: nothing was changed in Guesty.</div>
          {canEdit && r.liveAllowed && !done ? <button onClick={apply} disabled={st.busy} className="mt-1 rounded-lg bg-brand-700 text-white px-2.5 py-1 text-[12px] font-semibold disabled:opacity-50">{arm ? 'Click again to write these changes in Guesty' : 'Apply repair in Guesty'}</button> : null}
          {done ? <div className={'mt-1 ' + (done.ok ? 'text-emerald-800' : 'text-rose-800')}>{done.ok ? 'Repaired and read back: on the net rule, balance ' + money(done.folio?.balanceDue) + '.' : 'Not finished (' + (done.status || 'error') + '): ' + (done.reason || done.error)}</div> : null}
        </>}
      </div> : null}
    </div>
  )
}

function History({ d }: any) {
  const es: any[] = d.entries || []
  if (!es.length) return <LeanEmpty>Lighthouse has not split a booking yet. Every split, refusal and stop will be listed here with each Guesty call.</LeanEmpty>
  return (
    <div className="space-y-2">{es.map((e, i) => (
      <details key={i} className="rounded-xl border border-line bg-white px-3 py-2">
        <summary className="cursor-pointer text-[13px] flex items-center gap-2 flex-wrap">
          <Tag tone={e.status === 'done' ? 'emerald' : e.status === 'stopped' ? 'rose' : 'amber'}>{e.status === 'done' ? 'Split' : e.status === 'stopped' ? 'Stopped' : 'Refused'}</Tag>
          <span className="font-semibold text-ink">{e.code || e.reservationId}</span>
          <span className="text-muted">{new Date(e.at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {e.by}</span>
          {e.reason ? <span className="text-[12.5px] text-muted">— {e.reason}</span> : null}
        </summary>
        <div className="mt-2 grid sm:grid-cols-3 gap-3 text-[12px]">
          <div><div className="text-[10.5px] uppercase tracking-wider text-muted mb-1">Before</div>{(e.before || []).map((l: any, n: number) => <div key={n}>{l.title}{l.origin === 'AUTOMATIC' ? ' (auto)' : ''} {money(l.amount)}</div>)}</div>
          <div><div className="text-[10.5px] uppercase tracking-wider text-muted mb-1">After{e.balanceAfter != null ? ' · balance ' + money(e.balanceAfter) : ''}</div>{(e.after || []).map((l: any, n: number) => <div key={n}>{l.title}{l.origin === 'AUTOMATIC' ? ' (auto)' : ''} {money(l.amount)}</div>)}</div>
          <div><div className="text-[10.5px] uppercase tracking-wider text-muted mb-1">Guesty calls</div>{(e.ops || []).map((o: any, n: number) => <div key={n} className={o.ok ? '' : 'text-rose-700'}>{o.ok ? <Check size={11} className="inline" /> : <AlertTriangle size={11} className="inline" />} {o.step}. {o.label} <span className="text-muted">{o.method} {o.path}{o.ok ? '' : ' — ' + o.status}</span></div>)}</div>
        </div>
      </details>))}
    </div>
  )
}

function Fees({ d, onSaved }: any) {
  const s = d.settings || { cleaning: {} }
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(s.cleaning || {}).map(([k, v]) => [k, String(v)])))
  const [plugMax, setPlugMax] = useState(String(s.plugMax ?? 25))
  const [msg, setMsg] = useState('')
  const prop: Record<string, any> = Object.fromEntries((d.proposals || []).map((p: any) => [p.key, p]))
  const types: { key: string; label: string }[] = d.types || []
  const save = async (cleaning: Record<string, string>) => {
    const clean: Record<string, number> = {}
    for (const k of Object.keys(cleaning)) { const n = Number(cleaning[k]); if (cleaning[k] !== '' && Number.isFinite(n) && n > 0) clean[k] = n }
    const j = await fetch('/api/expedia-split', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'settings', cleaning: clean, plugMax: Number(plugMax) }) }).then(r => r.json()).catch(e => ({ ok: false, error: String(e) }))
    setMsg(j.ok ? 'Saved.' : (j.error || 'Could not save'))
    if (j.ok) onSaved()
  }
  const acceptAll = () => { const next = { ...vals }; for (const t of types) if (!next[t.key] && prop[t.key]) next[t.key] = String(prop[t.key].proposed); setVals(next) }
  return (
    <div>
      <p className="text-[12.5px] text-muted mb-2">The cleaning fee on a split is the rest of the Service after the Revenue Fee (Jon, 2026-12-16). This table is only a check: a remainder more than $10 from both the table and the listing&rsquo;s Guesty fee is flagged on the row, never blocked. Proposed = the most common fee in Bernadette&rsquo;s newest 20 splits of that type; the listing&rsquo;s Guesty cleaning fee is shown beside it.</p>
      {d.canEdit ? (
        <div className="flex items-center gap-2 flex-wrap mb-2">
          <button onClick={acceptAll} className="h-8 px-3 rounded-lg border border-line bg-white text-[12.5px] font-semibold">Fill empty ones with the proposal</button>
          <label className="text-[12.5px] text-muted inline-flex items-center gap-1.5">Tax difference limit $<input value={plugMax} onChange={e => setPlugMax(e.target.value)} className="h-8 w-16 rounded-lg border border-line px-2 text-[12.5px]" /></label>
          <button onClick={() => save(vals)} className="h-8 px-3 rounded-lg bg-ink text-white text-[12.5px] font-semibold">Save</button>
          {msg ? <span className="text-[12.5px] text-muted">{msg}</span> : null}
        </div>) : <p className="text-[12.5px] text-muted mb-2">View only: changing the table needs edit access on Statement review.</p>}
      <div className="rounded-2xl border border-line bg-white overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="text-[10.5px] uppercase tracking-wider text-muted"><tr className="border-b border-line">{['Unit type', 'Expedia cleaning fee', 'Proposed', 'Past splits', 'Guesty fee', 'Note'].map(h => <th key={h} className="px-3 py-2 font-semibold text-left">{h}</th>)}</tr></thead>
          <tbody>{types.map(t => { const p = prop[t.key]; return (
            <tr key={t.key} className="border-b border-line/60 last:border-0">
              <td className="px-3 py-2 font-semibold text-ink">{t.label}</td>
              <td className="px-3 py-2">{d.canEdit ? <input value={vals[t.key] || ''} onChange={e => setVals({ ...vals, [t.key]: e.target.value })} placeholder="not set" className="h-8 w-24 rounded-lg border border-line px-2 text-[12.5px] tabular-nums" /> : (s.cleaning[t.key] != null ? money(s.cleaning[t.key]) : <span className="text-muted">not set</span>)}</td>
              <td className="px-3 py-2 tabular-nums">{p ? money(p.proposed) : '—'}</td>
              <td className="px-3 py-2 text-muted text-[12px]">{p ? p.n + ' · ' + p.dist.map((x: any) => '$' + x.fee + '×' + x.n).join(', ') : '—'}</td>
              <td className="px-3 py-2 tabular-nums text-muted">{p?.guestyFee != null ? money(p.guestyFee) : '—'}</td>
              <td className="px-3 py-2 text-muted text-[12px]">{p?.note || ''}</td>
            </tr>) })}</tbody>
        </table>
      </div>
    </div>
  )
}
