'use client'
// BUILDING LICENSES on the Property FAQ (migration 203; /api/faq/licenses). The licenses the picked unit's
// building holds, with a renewal date; admins add, edit and retire them.
import { useEffect, useState } from 'react'
import { LeanEmpty } from '@/components/lean'

type Lic = { id: string; building: string; license_type: string; issuer: string | null; license_number: string | null; licensee: string | null; units_covered: number | null
  issued_on: string | null; expires_on: string | null; last_inspection_on: string | null; last_inspection_result: string | null; source_link: string | null; notes: string | null
  remind_days: number; status: 'ok' | 'renew' | 'expired' | 'no-expiry'; days: number | null; remind_on: string | null }
const FIELDS: [keyof Lic, string, string?][] = [['license_type', 'Type'], ['issuer', 'Issuer'], ['license_number', 'Number'], ['licensee', 'Licensee'], ['units_covered', 'Units covered', 'number'],
  ['issued_on', 'Issued', 'date'], ['expires_on', 'Expires', 'date'], ['last_inspection_on', 'Last inspection', 'date'], ['last_inspection_result', 'Inspection result'],
  ['source_link', 'Source link (https)'], ['notes', 'Notes'], ['remind_days', 'Remind days before expiry', 'number']]
const TONE: Record<Lic['status'], string> = { ok: 'bg-emerald-50 text-emerald-800 border-emerald-200', renew: 'bg-amber-50 text-amber-800 border-amber-200', expired: 'bg-rose-50 text-rose-700 border-rose-200', 'no-expiry': 'bg-neutral-50 text-muted border-line' }
const label = (l: Lic) => l.status === 'expired' ? `Expired ${-(l.days || 0)} days ago` : l.status === 'renew' ? `Renew: ${l.days} days left` : l.status === 'ok' ? `Valid · ${l.days} days left` : 'No expiry on file'

export function BuildingLicenses({ building }: { building: string }) {
  const [rows, setRows] = useState<Lic[]>([]), [canEdit, setCanEdit] = useState(false), [err, setErr] = useState(''), [loading, setLoading] = useState(true)
  const [edit, setEdit] = useState<Partial<Lic> | null>(null), [busy, setBusy] = useState(false)
  const [isOwner, setIsOwner] = useState(false)
  // GUESTY FILL (owner): the building's active listings, ticked, then one write of the license number each.
  const [fill, setFill] = useState<{ id: string; number: string; listings: { id: string; nickname: string; current: string | null }[]; pick: Set<string>; result?: string } | null>(null)
  async function openFill(l: Lic) {
    setErr('')
    const r = await fetch('/api/faq/licenses?guesty=' + l.id, { cache: 'no-store' }).then(r => r.json()).catch(() => ({}))
    if (!r?.ok) { setErr(r?.error || 'Could not read the Guesty listings.'); return }
    const listings = r.listings || []
    setFill({ id: l.id, number: String(l.license_number || ''), listings, pick: new Set(listings.filter((x: any) => x.current !== l.license_number).map((x: any) => x.id)) })
  }
  async function runFill() {
    if (!fill) return
    setBusy(true)
    try {
      const r = await fetch('/api/faq/licenses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'guesty.fill', id: fill.id, listingIds: Array.from(fill.pick), confirm: true }) }).then(r => r.json()).catch(() => ({}))
      const failed = (r?.failed || []) as { id: string; error: string }[]
      setFill({ ...fill, result: r?.error ? r.error : `Written on ${r.written}, already there on ${r.skipped}. Guesty now shows it on ${r.showing} of the ${fill.pick.size} picked.` + (failed.length ? ' Not done: ' + failed.map(f => (fill.listings.find(x => x.id === f.id)?.nickname || f.id) + ' (' + f.error + ')').join('; ') : '') })
    } finally { setBusy(false) }
  }
  async function load() {
    setLoading(true); setErr('')
    try {
      const r = await fetch('/api/faq/licenses?building=' + encodeURIComponent(building), { cache: 'no-store' })
      const d = await r.json().catch(() => ({}))
      setRows(d.rows || []); setCanEdit(!!d.canEdit); setIsOwner(!!d.isOwner); if (d.error) setErr(d.error)
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setLoading(false) }
  }
  useEffect(() => { if (building) load() }, [building]) // eslint-disable-line react-hooks/exhaustive-deps
  async function post(body: any) {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/faq/licenses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.ok) { setErr(d.error || 'Could not save.'); return false }
      await load(); return true
    } finally { setBusy(false) }
  }
  if (!building) return <LeanEmpty>This unit has no building on file, so no building licenses.</LeanEmpty>
  return (
    <div className="space-y-2">
      {err ? <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">{err}</div> : null}
      {loading ? <LeanEmpty>Loading…</LeanEmpty> : rows.length === 0 ? <LeanEmpty>No licenses saved for {building} yet.</LeanEmpty> : rows.map(l => (
        <div key={l.id} className="rounded-2xl border border-line bg-white p-3 sm:p-4">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[14px] font-bold text-ink">{l.license_type}{l.license_number ? ' · ' + l.license_number : ''}</span>
            <span className={'text-[11.5px] font-semibold rounded-full border px-2 py-0.5 ' + TONE[l.status]}>{label(l)}</span>
            {isOwner && l.license_number ? <button onClick={() => openFill(l)} className="ml-auto text-[12px] font-semibold px-2.5 py-1 rounded-lg border border-line hover:bg-neutral-50">Fill on Guesty</button> : null}
            {canEdit ? <button onClick={() => setEdit(l)} className={(isOwner && l.license_number ? '' : 'ml-auto ') + 'text-[12px] font-semibold px-2.5 py-1 rounded-lg border border-line hover:bg-neutral-50'}>Edit</button> : null}
          </div>
          <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[12.5px]">
            {l.issuer ? <Row k="Issuer" v={l.issuer} /> : null}
            {l.licensee ? <Row k="Licensee" v={l.licensee} /> : null}
            {l.units_covered != null ? <Row k="Units covered" v={String(l.units_covered)} /> : null}
            {l.issued_on ? <Row k="Issued" v={l.issued_on} /> : null}
            {l.expires_on ? <Row k="Expires" v={l.expires_on} /> : null}
            {l.remind_on ? <Row k="Renewal reminder" v={l.remind_on + ' (to the Properties desk)'} /> : null}
            {l.last_inspection_on ? <Row k="Last inspection" v={l.last_inspection_on + (l.last_inspection_result ? ' · ' + l.last_inspection_result : '')} /> : null}
            {l.notes ? <Row k="Notes" v={l.notes} /> : null}
            {l.source_link ? <div className="flex gap-2"><dt className="text-muted w-32 shrink-0">Source</dt><dd><a href={l.source_link} target="_blank" rel="noreferrer noopener" className="text-brand-700 font-semibold hover:underline">Open ↗</a></dd></div> : null}
          </dl>
          {fill && fill.id === l.id ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
              <p className="text-[12.5px] text-ink">Writes <b>{fill.number}</b> into the license number of each ticked listing in Guesty ({fill.listings.length} active in {building}{l.units_covered != null ? `; the license covers ${l.units_covered} units` : ''}). Nothing else changes.</p>
              <div className="max-h-64 overflow-auto grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                {fill.listings.map(x => (
                  <label key={x.id} className="flex items-center gap-2 text-[12.5px] py-0.5">
                    <input type="checkbox" checked={fill.pick.has(x.id)} onChange={e => { const p = new Set(fill.pick); if (e.target.checked) p.add(x.id); else p.delete(x.id); setFill({ ...fill, pick: p }) }} />
                    <span className="text-ink">{x.nickname}</span><span className="text-muted">{x.current ? '· now ' + x.current : '· blank'}</span>
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button disabled={busy || !fill.pick.size} onClick={runFill} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg bg-neutral-900 text-white disabled:opacity-50">{busy ? 'Writing…' : `Write to ${fill.pick.size} listings`}</button>
                <button onClick={() => setFill(null)} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-line">Close</button>
                {fill.result ? <span className="text-[12.5px] text-ink">{fill.result}</span> : null}
              </div>
            </div>
          ) : null}
        </div>
      ))}
      {/* Every building's licenses, with units, inspections and what is due (Jon, 2026-12-16: the Licenses page). */}
      <a href={'/licenses?building=' + encodeURIComponent(building)} className="inline-block mr-2 text-[12px] font-semibold text-brand-700 hover:underline">Open on the Licenses page →</a>
      {canEdit && !edit ? <button onClick={() => setEdit({ building, remind_days: 60 })} className="text-[12px] font-semibold px-2.5 py-1 rounded-lg bg-neutral-900 text-white">Add license</button> : null}
      {canEdit && edit ? (
        <div className="rounded-2xl border border-line bg-white p-3 sm:p-4 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {FIELDS.map(([k, name, type]) => (
              <label key={k} className="text-[12px] text-muted flex flex-col gap-0.5">{name}
                <input type={type || 'text'} value={(edit as any)[k] ?? ''} onChange={e => setEdit({ ...edit, [k]: e.target.value })} className="text-[13px] text-ink rounded-lg border border-line px-2 py-1.5" />
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button disabled={busy} onClick={async () => { if (await post({ action: 'save', ...edit, building })) setEdit(null) }} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg bg-neutral-900 text-white disabled:opacity-50">Save</button>
            <button onClick={() => setEdit(null)} className="text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-line">Cancel</button>
            {edit.id ? <button disabled={busy} onClick={async () => { if (await post({ action: 'retire', id: edit.id })) setEdit(null) }} className="ml-auto text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700">Retire</button> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex gap-2"><dt className="text-muted w-32 shrink-0">{k}</dt><dd className="text-ink min-w-0">{v}</dd></div>
