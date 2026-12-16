'use client'
// THE LICENSES PAGE (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in Lighthouse that's
// easily accessible."). /licenses (Properties on the sidebar), the Licenses tab beside the DBPR checklist (/upkeep/dbpr and
// Upkeep), and linked from each building page (?building=). One card per license, expired first; filters by market and
// status; edit on the 'licenses' key adds and changes licenses. Data: /api/licenses (lib/building-licenses licensesBoard).
import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Pencil, Plus, AlertTriangle, Copy } from 'lucide-react'
import { LeanEmpty, Pill } from '@/components/lean'
import { BADGE_LABEL, EXPIRING_DAYS, type Badge } from '@/lib/building-licenses-rules'

type Row = {
  id: string; building: string; license_type: string; issuer: string | null; license_number: string | null; licensee: string | null
  units_covered: number | null; issued_on: string | null; expires_on: string | null; last_inspection_on: string | null; last_inspection_result: string | null
  source_link: string | null; notes: string | null; remind_days: number
  address?: string | null; licensed_units?: string | null; count_by?: string; scope_address?: string | null; last_inspection_type?: string | null
  open_violations?: string | null; correction_due?: string | null; followup_inspection_on?: string | null; balcony_cert_due?: string | null
  license_doc_url?: string | null; inspection_report_url?: string | null; dbpr_url?: string | null; responsible_name?: string | null; responsible_email?: string | null
  status_as_of?: string | null; status_source?: string | null; verified_on?: string | null; force_unverified?: boolean; reminders_on?: boolean
  badge: Badge; days: number | null; market: string; onGuesty: number; dbpr: string; remind_on: string | null; buildingSlug: string
  units: { operated: number; licensed: number | null; state: 'match' | 'over' | 'under' | 'unknown'; mismatch: boolean; notOnLicense: string[] }
  due: { what: string; on: string; days: number }[]
  wouldSend: { to: string[]; title: string; text: string } | null
}
const TONE: Record<Badge, string> = {
  expired: 'bg-rose-50 text-rose-700 border-rose-200', expiring: 'bg-amber-50 text-amber-800 border-amber-200',
  unverified: 'bg-neutral-100 text-neutral-700 border-neutral-300', current: 'bg-emerald-50 text-emerald-800 border-emerald-200',
}
const badgeText = (r: Row) => r.badge === 'expired' ? `Expired ${-(r.days || 0)} days ago`
  : r.badge === 'expiring' ? `Expiring in ${r.days} day${r.days === 1 ? '' : 's'}`
  : r.badge === 'current' ? 'Current'
  : r.days != null && r.days < 0 ? `Unverified (date passed ${-r.days} days ago)` : 'Unverified'
const MARKETS = ['Miami', 'Broward', 'North']
const BADGES: Badge[] = ['expired', 'expiring', 'unverified', 'current']

// The edit form, in the order a person fills it in from a certificate and an inspection report.
type F = [string, string, ('text' | 'number' | 'date' | 'area' | 'check' | 'count')?]
const FORM: { title: string; fields: F[] }[] = [
  { title: 'License', fields: [['license_type', 'Type (Motel, Transient Apartment…)'], ['license_number', 'License number'], ['issuer', 'Issuer'], ['licensee', 'Licensee'],
    ['address', 'Address on the license'], ['market', 'Market (blank = from the building)'], ['issued_on', 'Issued', 'date'], ['expires_on', 'Expires', 'date']] },
  { title: 'Units', fields: [['units_covered', 'Units licensed', 'number'], ['licensed_units', 'Unit list on the license (e.g. 1-6, 8, 9)'], ['count_by', 'Count our listings by', 'count'], ['scope_address', 'Address to count by (e.g. 3204)']] },
  { title: 'Inspection', fields: [['last_inspection_on', 'Last inspection', 'date'], ['last_inspection_type', 'Type (routine, complaint…)'], ['last_inspection_result', 'Result'],
    ['open_violations', 'Open violations', 'area'], ['correction_due', 'Correct by', 'date'], ['followup_inspection_on', 'Follow-up inspection on or after', 'date'], ['balcony_cert_due', 'Balcony re-cert due', 'date']] },
  { title: 'Documents', fields: [['license_doc_url', 'License PDF (https link)'], ['inspection_report_url', 'Inspection report (https link)'], ['source_link', 'Other source (https link)'], ['dbpr_url', 'DBPR license page (https link)']] },
  { title: 'Who and status', fields: [['responsible_name', 'Responsible person'], ['responsible_email', 'Responsible email'], ['status_as_of', 'Status as of', 'date'], ['status_source', 'Status source'],
    ['verified_on', 'Verified on DBPR', 'date'], ['force_unverified', 'Show as Unverified', 'check'], ['reminders_on', 'Renewal reminders on', 'check'], ['remind_days', 'Remind days before expiry', 'number'], ['notes', 'Notes', 'area']] },
]

export function LicensesBoard({ building: initialBuilding = '' }: { building?: string }) {
  const [rows, setRows] = useState<Row[]>([]), [buildings, setBuildings] = useState<string[]>([]), [today, setToday] = useState('')
  const [canEdit, setCanEdit] = useState(false), [loading, setLoading] = useState(true), [err, setErr] = useState('')
  const [market, setMarket] = useState(''), [badge, setBadge] = useState<Badge | ''>(''), [building, setBuilding] = useState(initialBuilding)
  const [edit, setEdit] = useState<Record<string, any> | null>(null), [busy, setBusy] = useState(false), [copied, setCopied] = useState('')

  async function load() {
    setLoading(true); setErr('')
    try {
      const r = await fetch('/api/licenses', { cache: 'no-store' })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(d.message || d.error || 'Could not read the licenses.'); return }
      setRows(d.rows || []); setBuildings(d.buildings || []); setToday(d.today || ''); setCanEdit(!!d.canEdit); if (d.error) setErr(d.error)
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const shown = useMemo(() => rows.filter(r => (!market || r.market === market) && (!badge || r.badge === badge)
    && (!building || r.building.toLowerCase() === building.toLowerCase())), [rows, market, badge, building])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const r of rows) if ((!market || r.market === market) && (!building || r.building.toLowerCase() === building.toLowerCase())) c[r.badge] = (c[r.badge] || 0) + 1
    return c
  }, [rows, market, building])

  async function save() {
    if (!edit) return
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/licenses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', ...edit }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.ok) { setErr(d.error || d.message || 'Could not save.'); return }
      setEdit(null); await load()
    } finally { setBusy(false) }
  }
  async function retire(id: string) {
    if (!confirm('Take this license off the list? (It is kept, marked inactive.)')) return
    setBusy(true)
    try { await fetch('/api/licenses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'retire', id }) }); setEdit(null); await load() } finally { setBusy(false) }
  }
  function copy(n: string) { try { navigator.clipboard.writeText(n); setCopied(n); setTimeout(() => setCopied(''), 1500) } catch { /* the number is on screen anyway */ } }

  return (
    <div className="space-y-3">
      {err ? <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">{err}</div> : null}
      <div className="flex items-center gap-1.5 flex-wrap">
        <select value={market} onChange={e => setMarket(e.target.value)} className="text-[12.5px] rounded-lg border border-line bg-white px-2 py-1.5" aria-label="Market">
          <option value="">All markets</option>{MARKETS.map(m => <option key={m} value={m}>{m === 'North' ? 'North (Palm Beach)' : m}</option>)}
        </select>
        <select value={building} onChange={e => setBuilding(e.target.value)} className="text-[12.5px] rounded-lg border border-line bg-white px-2 py-1.5" aria-label="Building">
          <option value="">All buildings</option>
          {Array.from(new Set([...rows.map(r => r.building), ...(building ? [building] : [])])).sort().map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <button onClick={() => setBadge('')} className={'text-[12px] font-semibold px-2.5 py-1 rounded-full border ' + (!badge ? 'bg-neutral-900 text-white border-neutral-900' : 'border-line')}>All {rows.length ? '· ' + Object.values(counts).reduce((a, b) => a + b, 0) : ''}</button>
        {BADGES.map(b => (
          <button key={b} onClick={() => setBadge(badge === b ? '' : b)} title={b === 'expiring' ? `Expires within ${EXPIRING_DAYS} days` : b === 'unverified' ? 'No expiration on file, or marked unverified' : undefined}
            className={'text-[12px] font-semibold px-2.5 py-1 rounded-full border ' + (badge === b ? TONE[b] + ' ring-1 ring-current' : TONE[b])}>{BADGE_LABEL[b]} · {counts[b] || 0}</button>
        ))}
        {canEdit ? <button onClick={() => setEdit({ building: building || '', remind_days: 60, count_by: 'building', reminders_on: true, force_unverified: false })} className="ml-auto inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-lg bg-neutral-900 text-white"><Plus size={13} /> Add license</button> : null}
      </div>
      <p className="text-[11.5px] text-muted">Status is worked out from the expiration date and today ({today || '…'}, Eastern). Statuses come from the newest document on file unless a row says it was verified on DBPR. “Open on DBPR” opens DBPR’s Verify a Licensee search; the license number is copied for you to paste.</p>

      {edit ? <EditForm edit={edit} setEdit={setEdit} buildings={buildings} busy={busy} onSave={save} onRetire={retire} /> : null}

      {loading ? <LeanEmpty>Loading…</LeanEmpty> : shown.length === 0 ? <LeanEmpty>{rows.length ? 'No license matches these filters.' : 'No licenses saved yet.'}</LeanEmpty> : shown.map(r => (
        <div key={r.id} className={'rounded-2xl border bg-white p-3 sm:p-4 ' + (r.badge === 'expired' ? 'border-rose-200' : 'border-line')}>
          <div className="flex items-start gap-2 flex-wrap">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <a href={'/buildings/' + r.buildingSlug} className="text-[14.5px] font-bold text-ink hover:underline">{r.building}</a>
                <span className={'text-[11.5px] font-semibold rounded-full border px-2 py-0.5 ' + TONE[r.badge]}>{badgeText(r)}</span>
                <Pill>{r.market}</Pill>
              </div>
              <div className="text-[12.5px] text-muted">{r.address || 'No address on file'}</div>
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              {r.license_number ? <a href={r.dbpr} target="_blank" rel="noreferrer noopener" onClick={() => copy(r.license_number || '')} title="Opens DBPR Verify a Licensee and copies the license number" className="inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-lg border border-line hover:bg-neutral-50">{copied === r.license_number ? <><Copy size={12} /> Copied</> : <>Open on DBPR <ExternalLink size={12} /></>}</a> : null}
              {canEdit ? <button onClick={() => setEdit({ ...r })} className="inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-lg border border-line hover:bg-neutral-50"><Pencil size={12} /> Edit</button> : null}
            </div>
          </div>
          <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[12.5px]">
            <Item k="License">{r.license_number || '—'} · {r.license_type}{r.issuer ? <span className="text-muted"> · {r.issuer}</span> : null}</Item>
            <Item k="Licensee">{r.licensee || '—'}</Item>
            <Item k="Expires">{r.expires_on || 'Not on file'}{r.issued_on ? <span className="text-muted"> · issued {r.issued_on}</span> : null}</Item>
            <Item k="Units">
              <span className={r.units.mismatch ? 'text-rose-700 font-semibold' : ''}>
                {r.units.licensed ?? '?'} licensed · {r.units.operated} we operate{r.units.mismatch ? ' · mismatch' : r.units.state === 'match' ? ' · match' : r.units.state === 'under' ? ' · OK' : ''}
              </span>
              {r.units.notOnLicense.length ? <span className="text-rose-700"> · not on the license: {r.units.notOnLicense.join(', ')}</span> : null}
              <span className="text-muted"> ({r.count_by === 'address' ? `listings at ${r.scope_address}` : r.count_by === 'guesty_number' ? 'listings showing this number on Guesty' : 'active Guesty listings in the building'})</span>
            </Item>
            <Item k="Last inspection">{r.last_inspection_on ? <>{r.last_inspection_on}{r.last_inspection_type ? ', ' + r.last_inspection_type : ''}{r.last_inspection_result ? <span className="text-muted"> · {r.last_inspection_result}</span> : null}</> : 'None on file'}</Item>
            <Item k="Open violations">{r.open_violations ? <span className="text-rose-700">{r.open_violations}{r.correction_due ? <b> · correct by {r.correction_due}</b> : null}</span> : 'None on file'}</Item>
            <Item k="Next due">{r.due.filter(d => d.days >= 0).length ? r.due.filter(d => d.days >= 0).map(d => <div key={d.what}>{d.what} {d.on} <span className="text-muted">({d.days} days)</span></div>) : 'Nothing dated ahead'}</Item>
            <Item k="Documents">
              {[[r.license_doc_url, 'License'], [r.inspection_report_url, 'Inspection report'], [r.source_link, 'Source']].filter(([u]) => u).map(([u, n]) => (
                <a key={n as string} href={u as string} target="_blank" rel="noreferrer noopener" className="mr-3 text-brand-700 font-semibold hover:underline">{n} ↗</a>
              ))}
              {!r.license_doc_url && !r.inspection_report_url && !r.source_link ? 'None linked' : null}
            </Item>
            <Item k="Responsible">{r.responsible_name || r.responsible_email || <span className="text-amber-800">Nobody set</span>}</Item>
            <Item k="Status from">{r.verified_on ? `Verified on DBPR ${r.verified_on}` : (r.status_source || 'Not recorded')}{r.status_as_of ? ` (as of ${r.status_as_of})` : ''}</Item>
            {r.license_number ? <Item k="On Guesty">{r.onGuesty} active listing{r.onGuesty === 1 ? '' : 's'} show this number</Item> : null}
            <Item k="Reminders">{r.reminders_on === false ? <span className="text-muted">Off</span> : <>On{r.remind_on ? ` · ${r.remind_on}, then weekly if expired` : ''}</>}</Item>
            {r.notes ? <Item k="Notes">{r.notes}</Item> : null}
          </dl>
          {r.wouldSend ? (
            <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2 text-[12px] text-ink flex gap-2">
              <AlertTriangle size={14} className="text-amber-700 shrink-0 mt-0.5" />
              <div><b>Reminders are off for this license.</b> Turned on, it would send today to {r.wouldSend.to.join(' and ')}: “{r.wouldSend.text}”</div>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function Item({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex gap-2"><dt className="text-muted w-32 shrink-0">{k}</dt><dd className="text-ink min-w-0">{children}</dd></div>
}

function EditForm({ edit, setEdit, buildings, busy, onSave, onRetire }: { edit: Record<string, any>; setEdit: (v: Record<string, any> | null) => void; buildings: string[]; busy: boolean; onSave: () => void; onRetire: (id: string) => void }) {
  const set = (k: string, v: any) => setEdit({ ...edit, [k]: v })
  return (
    <div className="rounded-2xl border border-line bg-white p-3 sm:p-4 space-y-3">
      <div className="text-[13.5px] font-bold text-ink">{edit.id ? `Edit ${edit.building} ${edit.license_number || ''}` : 'Add a license'}</div>
      <label className="text-[12px] text-muted flex flex-col gap-0.5 max-w-xs">Building
        <input list="license-buildings" value={edit.building ?? ''} onChange={e => set('building', e.target.value)} className="text-[13px] text-ink rounded-lg border border-line px-2 py-1.5" />
        <datalist id="license-buildings">{buildings.map(b => <option key={b} value={b} />)}</datalist>
      </label>
      {FORM.map(g => (
        <div key={g.title}>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted mb-1">{g.title}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {g.fields.map(([k, name, type]) => type === 'check' ? (
              <label key={k} className="text-[12.5px] text-ink flex items-center gap-2"><input type="checkbox" checked={!!edit[k]} onChange={e => set(k, e.target.checked)} /> {name}</label>
            ) : type === 'count' ? (
              <label key={k} className="text-[12px] text-muted flex flex-col gap-0.5">{name}
                <select value={edit[k] || 'building'} onChange={e => set(k, e.target.value)} className="text-[13px] text-ink rounded-lg border border-line px-2 py-1.5">
                  <option value="building">Every active listing in the building</option>
                  <option value="address">Listings at one address in the building</option>
                  <option value="guesty_number">Listings showing this license number on Guesty</option>
                </select>
              </label>
            ) : (
              <label key={k} className={'text-[12px] text-muted flex flex-col gap-0.5' + (type === 'area' ? ' sm:col-span-2' : '')}>{name}
                {type === 'area' ? <textarea rows={2} value={edit[k] ?? ''} onChange={e => set(k, e.target.value)} className="text-[13px] text-ink rounded-lg border border-line px-2 py-1.5" />
                  : <input type={type || 'text'} value={edit[k] ?? ''} onChange={e => set(k, e.target.value)} className="text-[13px] text-ink rounded-lg border border-line px-2 py-1.5" />}
              </label>
            ))}
          </div>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <button disabled={busy} onClick={onSave} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg bg-neutral-900 text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
        <button onClick={() => setEdit(null)} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-line">Cancel</button>
        {edit.id ? <button disabled={busy} onClick={() => onRetire(edit.id)} className="ml-auto text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700">Retire</button> : null}
      </div>
    </div>
  )
}
