'use client'
// SUPPLIES ADMIN (Jon 2026-12-15: "make this easy, easy way to count, manage and implement"; "assign properties to
// particular hubs ... assign supply type by property"). Three plain tabs: Kits (what one departure clean uses),
// Properties (building or unit → hub + supply type), Shelf (par per hub and what we expect is there). Admin only.
import { useCallback, useEffect, useMemo, useState } from 'react'

type Item = { id: string; name: string; category: string; pack_label: string | null; units_per_pack: number; fast_mover: boolean; active: boolean }
type Hub = { id: string; name: string; market: string; active: boolean }
type Profile = { id: string; name: string; active: boolean }
type Rule = { id: string; item_id: string; profile_id: string | null; basis: string; qty: number; condition: string | null; active: boolean; note: string | null }
type Building = { building: string; units: number; setting: { hub_id: string; profile_id: string } | null }
type Unit = { listingId: string; label: string; building: string | null }
type Cfg = { items: Item[]; hubs: Hub[]; profiles: Profile[]; rules: Rule[]; buildings: Building[]; unitSettings: (Unit & { listing_id: string; hub_id: string; profile_id: string })[]; unmapped: Unit[] }
type Line = { item: Item; counted: number | null; countedAt: string | null; countedBy: string | null; par: number | null; lowAt: number | null; drawnSince: number; expected: number | null }

const BASIS: Record<string, string> = { per_unit: 'per unit', per_bath: 'per bath', per_bedroom: 'per bedroom', per_guest: 'per guest' }
const COND: Record<string, string> = { '': 'always', dishwasher: 'if dishwasher', washer: 'if washer in unit', drip_coffee: 'if coffee maker', nespresso: 'if Nespresso' }
const TABS = [{ k: 'kits', l: 'Kits', href: '/inventory/kits' }, { k: 'properties', l: 'Properties', href: '/inventory/properties' }, { k: 'shelf', l: 'Shelf', href: '/inventory/shelf' }]

async function post(body: any): Promise<string | null> {
  const r = await fetch('/api/supplies', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  return r.ok && j.ok ? null : (j.error || 'Could not save.')
}

export function SuppliesAdmin({ tab }: { tab: 'kits' | 'properties' | 'shelf' }) {
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const r = await fetch('/api/supplies'); const j = await r.json().catch(() => ({}))
    if (!r.ok || !j.ok) { setErr(j.error || j.message || 'Could not load.'); return }
    setErr(''); setCfg(j)
  }, [])
  useEffect(() => { load() }, [load])
  const save = async (body: any) => { const e = await post(body); if (e) setErr(e); else await load() }

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <h1 className="text-[22px] font-semibold">Supplies</h1>
      <p className="text-[13px] text-neutral-500 mt-1">Each finished departure clean draws its unit's kit from the unit's hub. The weekly count on the stock-count link sets the shelf to the truth.</p>
      <div className="flex gap-2 mt-4 border-b border-neutral-200">
        {TABS.map(t => <a key={t.k} href={t.href} className={'px-3 py-2 text-[14px] -mb-px border-b-2 ' + (t.k === tab ? 'border-neutral-900 font-semibold' : 'border-transparent text-neutral-500')}>{t.l}</a>)}
      </div>
      {err ? <div className="mt-3 rounded-lg bg-rose-50 text-rose-800 text-[13px] px-3 py-2">{err}</div> : null}
      {!cfg ? (!err ? <div className="mt-6 text-neutral-500 text-[14px]">Loading…</div> : null)
        : tab === 'kits' ? <Kits cfg={cfg} save={save} />
        : tab === 'properties' ? <Properties cfg={cfg} save={save} />
        : <Shelf cfg={cfg} onErr={setErr} />}
    </div>
  )
}

function Kits({ cfg, save }: { cfg: Cfg; save: (b: any) => Promise<void> }) {
  const [draft, setDraft] = useState<any>({ item_id: '', basis: 'per_unit', qty: '1', condition: '', profile_id: '' })
  const prof = (id: string | null) => id ? (cfg.profiles.find(p => p.id === id)?.name || id) : 'All supply types'
  const items = cfg.items.filter(i => i.active)
  return (
    <div className="mt-5">
      <div className="rounded-xl border border-neutral-200 p-3 flex flex-wrap gap-2 items-center text-[14px]">
        <select value={draft.item_id} onChange={e => setDraft({ ...draft, item_id: e.target.value })} className="border rounded-lg px-2 py-1.5">
          <option value="">Item…</option>{items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
        <input value={draft.qty} onChange={e => setDraft({ ...draft, qty: e.target.value.replace(/[^0-9.]/g, '') })} className="w-16 border rounded-lg px-2 py-1.5 text-right" />
        <select value={draft.basis} onChange={e => setDraft({ ...draft, basis: e.target.value })} className="border rounded-lg px-2 py-1.5">{Object.entries(BASIS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select value={draft.condition} onChange={e => setDraft({ ...draft, condition: e.target.value })} className="border rounded-lg px-2 py-1.5">{Object.entries(COND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select value={draft.profile_id} onChange={e => setDraft({ ...draft, profile_id: e.target.value })} className="border rounded-lg px-2 py-1.5">
          <option value="">All supply types</option>{cfg.profiles.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button onClick={async () => { await save({ action: 'rule', ...draft }); setDraft({ ...draft, item_id: '' }) }} disabled={!draft.item_id} className="rounded-lg bg-neutral-900 text-white px-3 py-1.5 disabled:opacity-40">Add to kit</button>
      </div>
      <table className="w-full mt-4 text-[14px]">
        <thead><tr className="text-left text-neutral-500 text-[12px] uppercase tracking-wide"><th className="py-2">Item</th><th>Per clean</th><th>When</th><th>Supply type</th><th /></tr></thead>
        <tbody>
          {items.map(i => {
            const rs = cfg.rules.filter(r => r.item_id === i.id)
            if (!rs.length) return <tr key={i.id} className="border-t border-neutral-100 text-neutral-400"><td className="py-2">{i.name}</td><td colSpan={4}>not in any kit</td></tr>
            return rs.map((r, n) => (
              <tr key={r.id} className={'border-t border-neutral-100 ' + (r.active ? '' : 'text-neutral-400')}>
                <td className="py-2">{n === 0 ? i.name : ''}</td>
                <td>{r.qty} {BASIS[r.basis] || r.basis}</td>
                <td>{COND[r.condition || ''] || r.condition}</td>
                <td>{prof(r.profile_id)}</td>
                <td className="text-right whitespace-nowrap">
                  <button onClick={() => save({ action: 'rule', ...r, active: !r.active })} className="text-[12px] text-neutral-500 mr-3">{r.active ? 'Pause' : 'Resume'}</button>
                  <button onClick={() => save({ action: 'delete_rule', id: r.id })} className="text-[12px] text-rose-700">Remove</button>
                </td>
              </tr>
            ))
          })}
        </tbody>
      </table>
      {!items.length ? <div className="mt-4 text-[14px] text-neutral-500">No items yet. They come from the Stay Standard list once it is loaded.</div> : null}
    </div>
  )
}

function Pick({ hubs, profiles, value, onSave }: { hubs: Hub[]; profiles: Profile[]; value: { hub_id: string; profile_id: string } | null; onSave: (hub: string, prof: string) => void }) {
  const [h, setH] = useState(value?.hub_id || ''), [p, setP] = useState(value?.profile_id || '')
  useEffect(() => { setH(value?.hub_id || ''); setP(value?.profile_id || '') }, [value?.hub_id, value?.profile_id])
  const dirty = h !== (value?.hub_id || '') || p !== (value?.profile_id || '')
  return (
    <span className="inline-flex gap-2 items-center">
      <select value={h} onChange={e => setH(e.target.value)} className="border rounded-lg px-2 py-1"><option value="">Hub…</option>{hubs.filter(x => x.active).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <select value={p} onChange={e => setP(e.target.value)} className="border rounded-lg px-2 py-1"><option value="">Supply type…</option>{profiles.filter(x => x.active).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      {dirty && h && p ? <button onClick={() => onSave(h, p)} className="rounded-lg bg-neutral-900 text-white px-2.5 py-1 text-[13px]">Save</button> : null}
    </span>
  )
}

function Properties({ cfg, save }: { cfg: Cfg; save: (b: any) => Promise<void> }) {
  const [unitPick, setUnitPick] = useState('')
  const unmappedB = cfg.buildings.filter(b => !b.setting && b.building !== '(no building)')
  return (
    <div className="mt-5">
      <div className={'rounded-xl px-3 py-2 text-[13px] ' + (cfg.unmapped.length ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900')}>
        {cfg.unmapped.length ? `${cfg.unmapped.length} units have no hub yet, so their cleans draw nothing. Set their building below.` : 'Every unit has a hub and a supply type.'}
      </div>
      <h2 className="mt-5 text-[13px] uppercase tracking-[0.14em] font-semibold text-neutral-500">Buildings</h2>
      <table className="w-full mt-2 text-[14px]">
        <tbody>
          {[...unmappedB, ...cfg.buildings.filter(b => b.setting)].map(b => (
            <tr key={b.building} className="border-t border-neutral-100">
              <td className="py-2">{b.building} <span className="text-neutral-400 text-[12px]">{b.units} units</span></td>
              <td className="text-right"><Pick hubs={cfg.hubs} profiles={cfg.profiles} value={b.setting} onSave={(h, p) => save({ action: 'property', building: b.building, hub_id: h, profile_id: p })} /></td>
              <td className="text-right w-16">{b.setting ? <button onClick={() => save({ action: 'property', building: b.building, clear: true })} className="text-[12px] text-neutral-500">Clear</button> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2 className="mt-7 text-[13px] uppercase tracking-[0.14em] font-semibold text-neutral-500">Units that differ from their building</h2>
      <table className="w-full mt-2 text-[14px]">
        <tbody>
          {cfg.unitSettings.map(u => (
            <tr key={u.listing_id} className="border-t border-neutral-100">
              <td className="py-2">{u.label}</td>
              <td className="text-right"><Pick hubs={cfg.hubs} profiles={cfg.profiles} value={u} onSave={(h, p) => save({ action: 'property', listing_id: u.listing_id, hub_id: h, profile_id: p })} /></td>
              <td className="text-right w-16"><button onClick={() => save({ action: 'property', listing_id: u.listing_id, clear: true })} className="text-[12px] text-neutral-500">Clear</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex gap-2 items-center text-[14px]">
        <select value={unitPick} onChange={e => setUnitPick(e.target.value)} className="border rounded-lg px-2 py-1.5 max-w-[320px]">
          <option value="">Add a unit…</option>
          {cfg.unmapped.concat([]).map(u => <option key={u.listingId} value={u.listingId}>{u.label}</option>)}
        </select>
        {unitPick ? <Pick hubs={cfg.hubs} profiles={cfg.profiles} value={null} onSave={async (h, p) => { await save({ action: 'property', listing_id: unitPick, hub_id: h, profile_id: p }); setUnitPick('') }} /> : null}
      </div>
    </div>
  )
}

function Shelf({ cfg, onErr }: { cfg: Cfg; onErr: (e: string) => void }) {
  const hubs = cfg.hubs.filter(h => h.active)
  const [hub, setHub] = useState(hubs[0]?.id || '')
  const [lines, setLines] = useState<Line[] | null>(null)
  const [note, setNote] = useState('')
  const load = useCallback(async () => {
    if (!hub) return
    setLines(null)
    const r = await fetch('/api/supplies?hub=' + encodeURIComponent(hub)); const j = await r.json().catch(() => ({}))
    if (!r.ok || !j.ok) { onErr(j.error || 'Could not load the shelf.'); return }
    setLines(j.lines); setNote(j.unmappedCleans ? `${j.unmappedCleans} units with cleans since the last count have no hub, so they drew nothing.` : '')
  }, [hub, onErr])
  useEffect(() => { load() }, [load])
  const savePar = async (l: Line, field: 'par' | 'low_at', v: string) => {
    const e = await post({ action: 'par', hub_id: hub, item_id: l.item.id, par: field === 'par' ? v : l.par, low_at: field === 'low_at' ? v : l.lowAt })
    if (e) onErr(e); else load()
  }
  const sorted = useMemo(() => (lines || []).slice().sort((a, b) => a.item.name.localeCompare(b.item.name)), [lines])
  if (!hubs.length) return <div className="mt-6 text-[14px] text-neutral-500">No hubs yet.</div>
  return (
    <div className="mt-5">
      <select value={hub} onChange={e => setHub(e.target.value)} className="border rounded-lg px-2 py-1.5 text-[14px]">{hubs.map(h => <option key={h.id} value={h.id}>{h.name} · {h.market}</option>)}</select>
      {note ? <div className="mt-3 rounded-xl px-3 py-2 text-[13px] bg-amber-50 text-amber-900">{note}</div> : null}
      {!lines ? <div className="mt-4 text-neutral-500 text-[14px]">Loading…</div> : (
        <table className="w-full mt-4 text-[14px]">
          <thead><tr className="text-left text-neutral-500 text-[12px] uppercase tracking-wide"><th className="py-2">Item</th><th className="text-right">Counted</th><th className="text-right">Used since</th><th className="text-right">Expected now</th><th className="text-right">Par</th><th className="text-right">Low at</th></tr></thead>
          <tbody>
            {sorted.map(l => {
              const low = l.expected !== null && l.lowAt !== null && l.expected <= l.lowAt
              return (
                <tr key={l.item.id} className="border-t border-neutral-100">
                  <td className="py-2">{l.item.name}<div className="text-[11px] text-neutral-400">{l.countedAt ? 'counted ' + l.countedAt.slice(0, 10) + (l.countedBy ? ' by ' + l.countedBy : '') : 'never counted'}</div></td>
                  <td className="text-right tabular-nums">{l.counted ?? '—'}</td>
                  <td className="text-right tabular-nums">{l.countedAt ? l.drawnSince : '—'}</td>
                  <td className={'text-right tabular-nums ' + (low ? 'text-rose-700 font-semibold' : '')}>{l.expected === null ? '—' : Math.round(l.expected)}</td>
                  <td className="text-right"><input defaultValue={l.par ?? ''} onBlur={e => e.target.value !== String(l.par ?? '') && savePar(l, 'par', e.target.value)} className="w-16 border rounded px-1.5 py-0.5 text-right" /></td>
                  <td className="text-right"><input defaultValue={l.lowAt ?? ''} onBlur={e => e.target.value !== String(l.lowAt ?? '') && savePar(l, 'low_at', e.target.value)} className="w-16 border rounded px-1.5 py-0.5 text-right" /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
