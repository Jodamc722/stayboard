'use client'
// SUPPLIES ADMIN (Jon 2026-12-15: "make this easy, easy way to count, manage and implement"; "assign properties to
// particular hubs ... assign supply type by property"). Four plain tabs: Kits (what one departure clean uses, by unit type,
// with cost), Buildings (what each building's checkouts used and cost, Jon 12-21), Properties (building or unit → hub +
// supply type), Shelf (par per hub and what we expect is there). Admin only.
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { UNIT_TYPES, UNIT_TYPE_LABEL, CONDITIONS, costEach, kitCost, kitForType, withBuffer, type UnitType, type Condition } from '@/lib/supplies-rules'

type Item = { id: string; name: string; category: string; pack_label: string | null; units_per_pack: number; vendor_sku?: string | null; last_price_usd: number | null; pack_confirmed?: boolean; fast_mover: boolean; active: boolean }
type Hub = { id: string; name: string; market: string; active: boolean }
type Profile = { id: string; name: string; active: boolean }
type Rule = { id: string; item_id: string; profile_id: string | null; building?: string | null; basis: string; qty: number; condition: string | null; active: boolean; note: string | null; qty_studio?: number | null; qty_1br?: number | null; qty_2br?: number | null; qty_3br?: number | null }
type Building = { building: string; units: number; types?: Record<UnitType, number>; setting: { hub_id: string; profile_id: string } | null }
type Unit = { listingId: string; label: string; building: string | null }
type Cfg = { bufferPct: number; items: Item[]; hubs: Hub[]; profiles: Profile[]; rules: Rule[]; buildings: Building[]; unitSettings: (Unit & { listing_id: string; hub_id: string; profile_id: string })[]; unmapped: Unit[] }
type Line = { item: Item; counted: number | null; countedAt: string | null; countedBy: string | null; par: number | null; lowAt: number | null; drawnSince: number; expected: number | null }

const BASIS: Record<string, string> = { per_unit: 'per unit', per_bath: 'per bath', per_bedroom: 'per bedroom', per_guest: 'per guest', by_unit_type: 'by unit type' }
const COND: Record<string, string> = { '': 'always', dishwasher: 'if dishwasher', washer: 'if washer in unit', drip_coffee: 'if coffee maker', nespresso: 'if Nespresso' }
const TABS = [{ k: 'lists', l: 'Property lists', href: '/inventory/lists' }, { k: 'kits', l: 'Placeholder kits', href: '/inventory/kits' }, { k: 'buildings', l: 'Buildings', href: '/inventory/buildings' }, { k: 'properties', l: 'Properties', href: '/inventory/properties' }, { k: 'shelf', l: 'Shelf', href: '/inventory/shelf' }]

async function post(body: any): Promise<string | null> {
  const r = await fetch('/api/supplies', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  return r.ok && j.ok ? null : (j.error || 'Could not save.')
}

export function SuppliesAdmin({ tab }: { tab: 'lists' | 'kits' | 'buildings' | 'properties' | 'shelf' }) {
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
        : tab === 'lists' ? <PropertyLists cfg={cfg} save={save} />
        : tab === 'kits' ? <><KitsByType cfg={cfg} save={save} /><OtherRules cfg={cfg} save={save} /></>
        : tab === 'buildings' ? <Buildings cfg={cfg} onErr={setErr} />
        : tab === 'properties' ? <Properties cfg={cfg} save={save} />
        : <Shelf cfg={cfg} onErr={setErr} />}
    </div>
  )
}

// The older per unit / per bath / per bedroom / per guest rules. They still count; the unit-type table above is the main way.
function OtherRules({ cfg, save }: { cfg: Cfg; save: (b: any) => Promise<void> }) {
  const [draft, setDraft] = useState<any>({ item_id: '', basis: 'per_unit', qty: '1', condition: '', profile_id: '' })
  const [open, setOpen] = useState(false)
  const prof = (id: string | null) => id ? (cfg.profiles.find(p => p.id === id)?.name || id) : 'All supply types'
  const items = cfg.items.filter(i => i.active)
  const others = cfg.rules.filter(r => r.basis !== 'by_unit_type' && !r.building)
  const live = others.filter(r => r.active).length
  if (!open) return (
    <div className="mt-8 text-[13px] text-neutral-500">
      Other rules (per bath, per bedroom, per guest): {live} active, {others.length - live} paused. <button onClick={() => setOpen(true)} className="underline">Show</button>
    </div>
  )
  return (
    <div className="mt-8">
      <h2 className="text-[13px] uppercase tracking-[0.14em] font-semibold text-neutral-500">Other rules <button onClick={() => setOpen(false)} className="ml-2 normal-case tracking-normal font-normal underline">Hide</button></h2>
      <p className="text-[12px] text-neutral-500 mt-1">These add to the unit-type table. Use them only for something that truly scales by bath or guest.</p>
      <div className="rounded-xl border border-neutral-200 p-3 flex flex-wrap gap-2 items-center text-[14px]">
        <select value={draft.item_id} onChange={e => setDraft({ ...draft, item_id: e.target.value })} className="border rounded-lg px-2 py-1.5">
          <option value="">Item…</option>{items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
        <input value={draft.qty} onChange={e => setDraft({ ...draft, qty: e.target.value.replace(/[^0-9.]/g, '') })} className="w-16 border rounded-lg px-2 py-1.5 text-right" />
        <select value={draft.basis} onChange={e => setDraft({ ...draft, basis: e.target.value })} className="border rounded-lg px-2 py-1.5">{Object.entries(BASIS).filter(([k]) => k !== 'by_unit_type').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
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
            const rs = others.filter(r => r.item_id === i.id)
            if (!rs.length) return null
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
  const [newType, setNewType] = useState(''), [copyFrom, setCopyFrom] = useState('')
  const unmappedB = cfg.buildings.filter(b => !b.setting && b.building !== '(no building)')
  return (
    <div className="mt-5">
      <div className="mb-4 flex flex-wrap gap-2 items-center text-[14px]">
        <span className="text-neutral-500">New supply type, for a building with its own list:</span>
        <input value={newType} onChange={e => setNewType(e.target.value)} placeholder="e.g. Salato" className="border rounded-lg px-2 py-1.5 w-44" />
        <select value={copyFrom} onChange={e => setCopyFrom(e.target.value)} className="border rounded-lg px-2 py-1.5"><option value="">Start empty</option>{cfg.profiles.filter(p => p.active).map(p => <option key={p.id} value={p.id}>Copy {p.name}</option>)}</select>
        <button disabled={!newType.trim()} onClick={async () => { await save({ action: 'profile', name: newType, copy_from: copyFrom || null }); setNewType(''); setCopyFrom('') }} className="rounded-lg bg-neutral-900 text-white px-3 py-1.5 disabled:opacity-40">Add type</button>
      </div>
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

// ── KITS BY UNIT TYPE (Jon, 2026-12-21: "decide by unit type how much consumables we use ... a two bedroom might use
// more than a studio or one bedroom ... then every turnover deduct those consumables from our inventory") ───────────
const money = (n: number | null | undefined, dp = 2) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : '$' + n.toFixed(dp))
const QK: Record<UnitType, 'qty_studio' | 'qty_1br' | 'qty_2br' | 'qty_3br'> = { studio: 'qty_studio', '1br': 'qty_1br', '2br': 'qty_2br', '3br': 'qty_3br' }

function KitsByType({ cfg, save }: { cfg: Cfg; save: (b: any) => Promise<void> }) {
  const [prof, setProf] = useState<string>('') // '' = the list every building uses
  const items = cfg.items.filter(i => i.active)
  const typed = cfg.rules.filter(r => r.basis === 'by_unit_type' && !r.building && (r.profile_id || '') === prof)
  const profName = prof ? (cfg.profiles.find(p => p.id === prof)?.name || prof) : 'Every building'
  // What a checkout costs for this list: the every-building rules plus this type's own (all active rules, any basis).
  const forCost = cfg.rules.filter(r => r.active && !r.building && (!r.profile_id || r.profile_id === prof)) as any[]
  const costRow = (has: Condition[]) => UNIT_TYPES.map(t => kitCost(kitForType(t, prof || '__every__', forCost, has), items))
  const full = costRow(['dishwasher', 'washer', 'drip_coffee', 'nespresso'])
  const bare = costRow([])
  const unpriced = Array.from(new Set(full.flatMap(c => c.unpriced))).map(id => items.find(i => i.id === id)?.name).filter(Boolean)
  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center gap-2 text-[14px]">
        <span className="text-neutral-500">List</span>
        <select value={prof} onChange={e => setProf(e.target.value)} className="border rounded-lg px-2 py-1.5">
          <option value="">Every building</option>
          {cfg.profiles.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name} (adds to every building)</option>)}
        </select>
      </div>
      <div className="mt-3 rounded-xl px-3 py-2 text-[13px] bg-amber-50 text-amber-900">These are placeholders from Allure order history, not what any one unit uses. A property uses them only until its own list is in on the Property lists tab.</div>
      <p className="text-[12px] text-neutral-500 mt-2">How many of each item one departure clean uses, by unit type. A building&apos;s checkouts use the Every building list plus its own supply type&apos;s list. A blank is zero, and a fraction is an average (0.36 = about one every three cleans). The starting amounts come from what Allure actually shipped per departure clean in 2026; the weekly count shows where they are off. Pack sizes marked est. still need checking against an Allure invoice. The loss buffer is kept out of these numbers.</p>
      <div className="overflow-x-auto">
        <table className="w-full mt-3 text-[13px] min-w-[860px]">
          <thead>
            <tr className="text-left text-neutral-500 text-[11px] uppercase tracking-wide">
              <th className="py-2">Item</th><th className="text-right">Per pack</th><th className="text-right">Pack price</th><th className="text-right">Each</th>
              {UNIT_TYPES.map(t => <th key={t} className="text-right">{UNIT_TYPE_LABEL[t]}</th>)}<th>Only if</th><th />
            </tr>
          </thead>
          <tbody>
            {items.map(i => <TypeRow key={i.id + prof} item={i} rule={typed.find(r => r.item_id === i.id) || null} prof={prof} save={save} />)}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-neutral-300 font-semibold">
              <td className="py-2" colSpan={4}>Cost per checkout, {profName}<div className="text-[11px] font-normal text-neutral-500">with dishwasher and washer</div></td>
              {full.map((c, n) => <td key={n} className="text-right tabular-nums">{money(c.cost)}</td>)}<td colSpan={2} />
            </tr>
            <tr className="text-neutral-600">
              <td className="py-1" colSpan={4}><span className="text-[11px]">without dishwasher or washer</span></td>
              {bare.map((c, n) => <td key={n} className="text-right tabular-nums">{money(c.cost)}</td>)}<td colSpan={2} />
            </tr>
            <tr className="text-neutral-500 border-t border-neutral-200">
              <td className="py-1" colSpan={4}><span className="text-[11px]">Loss buffer, {cfg.bufferPct}%, kept separate (set it on the Buildings tab)</span></td>
              {full.map((c, n) => <td key={n} className="text-right tabular-nums text-[12px]">+{money(withBuffer(c.cost, cfg.bufferPct).buffer)}</td>)}<td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
      {unpriced.length ? <div className="mt-2 text-[12px] text-amber-800">No price yet, so not in the cost: {unpriced.join(', ')}.</div> : null}
    </div>
  )
}

function TypeRow({ item, rule, prof, save }: { item: Item; rule: Rule | null; prof: string; save: (b: any) => Promise<void> }) {
  const init = () => ({
    upp: String(item.units_per_pack || 1), price: item.last_price_usd === null || item.last_price_usd === undefined ? '' : String(item.last_price_usd),
    q: Object.fromEntries(UNIT_TYPES.map(t => [t, rule && rule[QK[t]] ? String(rule[QK[t]]) : ''])) as Record<UnitType, string>,
    cond: rule?.condition || '',
  })
  const [v, setV] = useState(init)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setV(init()) }, [item.units_per_pack, item.last_price_usd, rule?.id, rule?.qty_studio, rule?.qty_1br, rule?.qty_2br, rule?.qty_3br, rule?.condition]) // eslint-disable-line react-hooks/exhaustive-deps
  const base = init()
  const itemDirty = v.upp !== base.upp || v.price !== base.price
  const ruleDirty = v.cond !== base.cond || UNIT_TYPES.some(t => v.q[t] !== base.q[t])
  const each = costEach({ last_price_usd: v.price === '' ? null : Number(v.price), units_per_pack: Number(v.upp) || 1 })
  const num = (s: string) => s.replace(/[^0-9.]/g, '')
  const go = async () => {
    setBusy(true)
    if (itemDirty) await save({ action: 'item', id: item.id, units_per_pack: Number(v.upp) || 1, last_price_usd: v.price })
    if (ruleDirty) await save({ action: 'rule', id: rule?.id, item_id: item.id, profile_id: prof || null, basis: 'by_unit_type', condition: v.cond || null, active: true, ...Object.fromEntries(UNIT_TYPES.map(t => [QK[t], v.q[t]])) })
    setBusy(false)
  }
  const inp = 'border rounded px-1.5 py-0.5 text-right tabular-nums'
  return (
    <tr className={'border-t border-neutral-100 ' + (rule && !rule.active ? 'text-neutral-400' : '')}>
      <td className="py-1.5 pr-2">{item.name}<div className="text-[11px] text-neutral-400">{item.vendor_sku || ''}{item.pack_label ? ' · ' + item.pack_label : ''}{rule?.note ? ' · ' + rule.note : ''}</div></td>
      <td className="text-right whitespace-nowrap">
        <input value={v.upp} onChange={e => setV({ ...v, upp: num(e.target.value) })} className={inp + ' w-16'} />
        <button title="Mark the pack size as checked" onClick={() => save({ action: 'item', id: item.id, pack_confirmed: !item.pack_confirmed })} className={'ml-1 text-[11px] ' + (item.pack_confirmed ? 'text-emerald-700' : 'text-amber-700')}>{item.pack_confirmed ? 'checked' : 'est.'}</button>
      </td>
      <td className="text-right"><input value={v.price} onChange={e => setV({ ...v, price: num(e.target.value) })} className={inp + ' w-20'} /></td>
      <td className="text-right tabular-nums text-neutral-600">{money(each, each !== null && each < 1 ? 3 : 2)}</td>
      {UNIT_TYPES.map(t => <td key={t} className="text-right"><input value={v.q[t]} onChange={e => setV({ ...v, q: { ...v.q, [t]: num(e.target.value) } })} className={inp + ' w-12'} /></td>)}
      <td><select value={v.cond} onChange={e => setV({ ...v, cond: e.target.value })} className="border rounded px-1 py-0.5 text-[12px]">{Object.entries(COND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
      <td className="text-right whitespace-nowrap">
        {itemDirty || ruleDirty ? <button disabled={busy} onClick={go} className="rounded bg-neutral-900 text-white px-2 py-0.5 text-[12px] disabled:opacity-40">Save</button>
          : rule ? <button onClick={() => save({ action: 'delete_rule', id: rule.id })} className="text-[11px] text-rose-700">Clear</button> : null}
      </td>
    </tr>
  )
}

// ── BUILDINGS: what each building's checkouts used and what it cost ─────────────────────────────────────────────────
type BuildingUse = {
  building: string; hubId: string | null; profileId: string | null; listSource: 'team' | 'placeholder'
  units: Record<UnitType, number>; checkouts: Record<UnitType, number>; totalCheckouts: number
  cost: number; costPerCheckout: number | null; costByType: Record<UnitType, number | null>
  items: { itemId: string; name: string; used: number; cost: number | null }[]; unpricedItems: string[]
  unitRows: { listingId: string; label: string; type: UnitType; kitCost: number | null; checkouts: number; cost: number; unpriced: number }[]
}

function Buildings({ cfg, onErr }: { cfg: Cfg; onErr: (e: string) => void }) {
  const [days, setDays] = useState(28)
  const [data, setData] = useState<{ buildings: BuildingUse[]; unmappedUnits: number; truncated: boolean; bufferPct: number } | null>(null)
  const [open, setOpen] = useState<string>('')
  const [pct, setPct] = useState<string>(String(cfg.bufferPct))
  const [savedPct, setSavedPct] = useState<number>(cfg.bufferPct)
  const savePct = async () => {
    const e = await post({ action: 'loss_buffer', pct })
    if (e) onErr(e); else setSavedPct(Number(pct))
  }
  useEffect(() => {
    let off = false
    setData(null)
    fetch('/api/supplies?report=buildings&days=' + days).then(r => r.json()).then(j => {
      if (off) return
      if (!j.ok) { onErr(j.error || 'Could not load buildings.'); return }
      setData(j)
    }).catch(() => !off && onErr('Could not load buildings.'))
    return () => { off = true }
  }, [days, onErr])
  const hub = (id: string | null) => id ? (cfg.hubs.find(h => h.id === id)?.name || id) : null
  const prof = (id: string | null) => id ? (cfg.profiles.find(p => p.id === id)?.name || id) : null
  const rows = data?.buildings || []
  const tot = rows.reduce((a, b) => ({ c: a.c + b.totalCheckouts, cost: a.cost + b.cost }), { c: 0, cost: 0 })
  const buf = (n: number) => withBuffer(n, savedPct)
  return (
    <div className="mt-5">
      <div className="flex items-center gap-2 text-[14px]">
        <span className="text-neutral-500">Checkouts in the last</span>
        <select value={days} onChange={e => setDays(Number(e.target.value))} className="border rounded-lg px-2 py-1.5">{[7, 14, 28, 60, 90].map(d => <option key={d} value={d}>{d} days</option>)}</select>
        <span className="ml-4 text-neutral-500">Loss buffer</span>
        <input value={pct} onChange={e => setPct(e.target.value.replace(/[^0-9.]/g, ''))} className="w-14 border rounded-lg px-2 py-1.5 text-right" /><span className="text-neutral-500">%</span>
        {Number(pct) !== savedPct && pct !== '' ? <button onClick={savePct} className="rounded-lg bg-neutral-900 text-white px-2.5 py-1 text-[13px]">Save</button> : null}
      </div>
      <p className="text-[12px] text-neutral-500 mt-2">Each finished departure clean uses its own unit&apos;s kit: its property&apos;s list for its unit type once the team has entered it, otherwise the placeholder from Allure order history. Kit cost is that kit at Allure&apos;s pack price and pack size (Kits tab). The loss buffer is its own column on top, never inside the kit cost. Open a building to see each unit. Vendor-cleaned buildings use the vendor&apos;s supplies and are left out.</p>
      {data?.unmappedUnits ? <div className="mt-3 rounded-xl px-3 py-2 text-[13px] bg-amber-50 text-amber-900">{data.unmappedUnits} units with checkouts have no supply room, so their checkouts used nothing here. Set their building on the Properties tab.</div> : null}
      {data?.truncated ? <div className="mt-2 text-[12px] text-amber-800">Too many cleans to read at once; the oldest days may be short. Pick fewer days.</div> : null}
      {!data ? <div className="mt-4 text-neutral-500 text-[14px]">Loading…</div> : (
        <div className="overflow-x-auto">
          <table className="w-full mt-4 text-[13px] min-w-[980px]">
            <thead><tr className="text-left text-neutral-500 text-[11px] uppercase tracking-wide">
              <th className="py-2">Building</th><th>List</th><th>Supply room · type</th><th className="text-right">Units S/1/2/3+</th><th className="text-right">Checkouts</th><th className="text-right">Kit cost</th><th className="text-right">Loss buffer {savedPct}%</th><th className="text-right">With buffer</th><th className="text-right">Kit per checkout</th>
              {UNIT_TYPES.map(t => <th key={t} className="text-right">{UNIT_TYPE_LABEL[t]}</th>)}
            </tr></thead>
            <tbody>
              {rows.map(b => (
                <Fragment key={b.building}>
                  <tr onClick={() => setOpen(open === b.building ? '' : b.building)} className="border-t border-neutral-100 cursor-pointer hover:bg-neutral-50">
                    <td className="py-1.5 font-medium">{b.building}</td>
                    <td className={b.listSource === 'team' ? 'text-emerald-700' : 'text-amber-700'}>{b.listSource === 'team' ? 'team list' : 'placeholder'}</td>
                    <td className={b.hubId ? 'text-neutral-600' : 'text-amber-800'}>{b.hubId ? `${hub(b.hubId)} · ${prof(b.profileId)}` : 'no supply room'}</td>
                    <td className="text-right tabular-nums text-neutral-600">{UNIT_TYPES.map(t => b.units[t]).join(' / ')}</td>
                    <td className="text-right tabular-nums">{b.totalCheckouts}</td>
                    <td className="text-right tabular-nums">{money(b.cost, 0)}</td>
                    <td className="text-right tabular-nums text-neutral-500">{money(buf(b.cost).buffer, 0)}</td>
                    <td className="text-right tabular-nums">{money(buf(b.cost).total, 0)}</td>
                    <td className="text-right tabular-nums">{money(b.costPerCheckout)}</td>
                    {UNIT_TYPES.map(t => <td key={t} className="text-right tabular-nums text-neutral-600">{b.checkouts[t] ? money(b.costByType[t]) : ''}</td>)}
                  </tr>
                  {open === b.building ? (
                    <tr className="bg-neutral-50">
                      <td colSpan={9 + UNIT_TYPES.length} className="px-3 py-2">
                        <div className="text-[11px] uppercase tracking-wide text-neutral-500 mb-1">Each unit</div>
                        <table className="w-full text-[12px] mb-3"><thead><tr className="text-left text-neutral-500"><th className="py-0.5">Unit</th><th>Type</th><th className="text-right">Kit per checkout</th><th className="text-right">Checkouts</th><th className="text-right">Kit cost</th><th className="text-right">With buffer</th></tr></thead><tbody>
                          {b.unitRows.map(u => <tr key={u.listingId}><td className="py-0.5">{u.label}</td><td>{UNIT_TYPE_LABEL[u.type]}</td><td className="text-right tabular-nums">{u.kitCost === null ? 'no supply room' : money(u.kitCost)}{u.unpriced ? ' *' : ''}</td><td className="text-right tabular-nums">{u.checkouts}</td><td className="text-right tabular-nums">{money(u.cost)}</td><td className="text-right tabular-nums">{money(buf(u.cost).total)}</td></tr>)}
                        </tbody></table>
                        <div className="text-[11px] uppercase tracking-wide text-neutral-500 mb-1">What the checkouts used</div>
                        {b.items.length ? (
                          <table className="w-full text-[12px]"><tbody>
                            {b.items.map(i => <tr key={i.itemId}><td className="py-0.5">{i.name}</td><td className="text-right tabular-nums w-24">{i.used} used</td><td className="text-right tabular-nums w-24">{money(i.cost)}</td></tr>)}
                          </tbody></table>
                        ) : <div className="text-[12px] text-neutral-500">No checkouts drew anything here in this window.</div>}
                        {b.unpricedItems.length ? <div className="text-[11px] text-amber-800 mt-1">* No price yet, so not in the cost: {b.unpricedItems.join(', ')}</div> : null}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
            <tfoot><tr className="border-t-2 border-neutral-300 font-semibold">
              <td className="py-2">All buildings</td><td /><td /><td /><td className="text-right tabular-nums">{tot.c}</td><td className="text-right tabular-nums">{money(tot.cost, 0)}</td><td className="text-right tabular-nums text-neutral-500">{money(buf(tot.cost).buffer, 0)}</td><td className="text-right tabular-nums">{money(buf(tot.cost).total, 0)}</td><td className="text-right tabular-nums">{tot.c ? money(tot.cost / tot.c) : '—'}</td><td colSpan={UNIT_TYPES.length} />
            </tr></tfoot>
          </table>
        </div>
      )}
    </div>
  )
}

// ── PROPERTY LISTS (Jon, 2026-12-21: "we need to be able to share that information with you, what a Rustic one bedroom
// uses versus a Rustic two bedroom. The team and I will put together a consumable list ... by unit and by property").
// One table per property: the items down the side, the unit types across. Once any line is saved, that property's
// checkouts use only this list; until then they use the placeholder kits from order history.
type Draft = Record<string, { q: Record<UnitType, string>; cond: string }>

function PropertyLists({ cfg, save }: { cfg: Cfg; save: (b: any) => Promise<void> }) {
  const props = cfg.buildings.filter(b => b.setting && b.building !== '(no building)')
  const [bName, setBName] = useState(props[0]?.building || '')
  const [draft, setDraft] = useState<Draft>({})
  const [busy, setBusy] = useState(false)
  const b = props.find(x => x.building === bName) || null
  const items = cfg.items.filter(i => i.active)
  const low = (s: string | null | undefined) => String(s || '').trim().toLowerCase()
  const own = cfg.rules.filter(r => r.building && low(r.building) === low(bName) && r.basis === 'by_unit_type')
  const hasList = own.some(r => r.active)
  const prof = b?.setting?.profile_id || ''
  const placeholderRules = cfg.rules.filter(r => r.active && !r.building) as any[]
  const ph = useMemo(() => {
    const out: Record<string, Record<UnitType, number>> = {}
    for (const t of UNIT_TYPES) for (const l of kitForType(t, prof, placeholderRules, [...CONDITIONS])) {
      out[l.itemId] = out[l.itemId] || { studio: 0, '1br': 0, '2br': 0, '3br': 0 }
      out[l.itemId][t] = l.qty
    }
    return out
  }, [prof, cfg.rules]) // eslint-disable-line react-hooks/exhaustive-deps
  const saved = useMemo(() => {
    const d: Draft = {}
    for (const i of items) {
      const r = own.find(x => x.item_id === i.id)
      d[i.id] = { q: Object.fromEntries(UNIT_TYPES.map(t => [t, r && r[QK[t]] ? String(r[QK[t]]) : ''])) as Record<UnitType, string>, cond: r?.condition || '' }
    }
    return d
  }, [bName, cfg.rules, cfg.items]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(saved) }, [saved])
  const dirty = items.filter(i => draft[i.id] && (draft[i.id].cond !== saved[i.id]?.cond || UNIT_TYPES.some(t => draft[i.id].q[t] !== saved[i.id]?.q[t])))
  const num = (s: string) => s.replace(/[^0-9.]/g, '')
  const set = (id: string, t: UnitType, v: string) => setDraft({ ...draft, [id]: { ...draft[id], q: { ...draft[id].q, [t]: num(v) } } })
  const fromPlaceholder = () => {
    const d: Draft = { ...draft }
    for (const i of items) {
      const p = ph[i.id]; if (!p) continue
      const cond = placeholderRules.find(r => r.item_id === i.id && r.condition)?.condition || ''
      d[i.id] = { q: Object.fromEntries(UNIT_TYPES.map(t => [t, p[t] ? String(p[t]) : ''])) as Record<UnitType, string>, cond }
    }
    setDraft(d)
  }
  const saveAll = async () => {
    setBusy(true)
    for (const i of dirty) {
      const r = own.find(x => x.item_id === i.id)
      const v = draft[i.id]
      const empty = UNIT_TYPES.every(t => !v.q[t] || Number(v.q[t]) === 0)
      if (empty && !r) continue
      if (empty && r) { await save({ action: 'delete_rule', id: r.id }); continue }
      await save({ action: 'rule', id: r?.id, item_id: i.id, building: bName, basis: 'by_unit_type', condition: v.cond || null, active: true, ...Object.fromEntries(UNIT_TYPES.map(t => [QK[t], v.q[t]])) })
    }
    setBusy(false)
  }
  // Cost per checkout from what is typed now (the property's own list), the buffer on its own line.
  const cost = UNIT_TYPES.map(t => {
    let c = 0
    for (const i of items) { const q = Number(draft[i.id]?.q[t]) || 0; const e = costEach(i); if (q && e !== null) c += q * e }
    return Math.round(c * 100) / 100
  })
  const types = b?.types || { studio: 0, '1br': 0, '2br': 0, '3br': 0 }
  const inp = 'border rounded px-1.5 py-0.5 text-right tabular-nums w-14'
  if (!props.length) return <div className="mt-6 text-[14px] text-neutral-500">No property has a supply room yet. Set one on the Properties tab.</div>
  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center gap-2 text-[14px]">
        <span className="text-neutral-500">Property</span>
        <select value={bName} onChange={e => setBName(e.target.value)} className="border rounded-lg px-2 py-1.5">{props.map(p => <option key={p.building} value={p.building}>{p.building}</option>)}</select>
        <span className={'rounded-full px-2 py-0.5 text-[12px] ' + (hasList ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>{hasList ? 'Team list in use' : 'No list yet: checkouts use the placeholder'}</span>
      </div>
      <p className="text-[12px] text-neutral-500 mt-2">Enter how many of each item one departure clean uses in this property, for each unit type it has. Leave an item blank if this property doesn&apos;t use it. Grey numbers are the placeholder from Allure order history, for reference only. Cost per checkout uses Allure&apos;s pack price and pack size; the loss buffer stays on its own line.</p>
      <div className="mt-3 flex gap-2">
        <button onClick={fromPlaceholder} className="rounded-lg border px-3 py-1.5 text-[13px]">Start from the placeholder</button>
        <button disabled={!dirty.length || busy} onClick={saveAll} className="rounded-lg bg-neutral-900 text-white px-3 py-1.5 text-[13px] disabled:opacity-40">{busy ? 'Saving…' : dirty.length ? `Save ${dirty.length} line${dirty.length === 1 ? '' : 's'}` : 'Saved'}</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full mt-3 text-[13px] min-w-[760px]">
          <thead><tr className="text-left text-neutral-500 text-[11px] uppercase tracking-wide">
            <th className="py-2">Item</th><th className="text-right">Each</th>
            {UNIT_TYPES.map(t => <th key={t} className={'text-right ' + (types[t] ? '' : 'opacity-40')}>{UNIT_TYPE_LABEL[t]}<div className="normal-case tracking-normal font-normal">{types[t]} unit{types[t] === 1 ? '' : 's'}</div></th>)}
            <th>Only if</th>
          </tr></thead>
          <tbody>
            {items.map(i => {
              const v = draft[i.id]; if (!v) return null
              const each = costEach(i)
              return (
                <tr key={i.id} className="border-t border-neutral-100">
                  <td className="py-1.5 pr-2">{i.name}<div className="text-[11px] text-neutral-400">{i.vendor_sku || ''}</div></td>
                  <td className="text-right tabular-nums text-neutral-600">{money(each, each !== null && each < 1 ? 3 : 2)}</td>
                  {UNIT_TYPES.map(t => (
                    <td key={t} className={'text-right ' + (types[t] ? '' : 'opacity-40')}>
                      <input value={v.q[t]} placeholder={ph[i.id]?.[t] ? String(ph[i.id][t]) : ''} onChange={e => set(i.id, t, e.target.value)} className={inp + ' placeholder:text-neutral-300'} />
                    </td>
                  ))}
                  <td><select value={v.cond} onChange={e => setDraft({ ...draft, [i.id]: { ...v, cond: e.target.value } })} className="border rounded px-1 py-0.5 text-[12px]">{Object.entries(COND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-neutral-300 font-semibold">
              <td className="py-2" colSpan={2}>Cost per checkout<div className="text-[11px] font-normal text-neutral-500">items marked &quot;only if&quot; counted as present</div></td>
              {cost.map((c, n) => <td key={n} className="text-right tabular-nums">{money(c)}</td>)}<td />
            </tr>
            <tr className="text-neutral-500">
              <td className="py-1" colSpan={2}><span className="text-[11px]">Loss buffer, {cfg.bufferPct}%, kept separate</span></td>
              {cost.map((c, n) => <td key={n} className="text-right tabular-nums text-[12px]">+{money(withBuffer(c, cfg.bufferPct).buffer)}</td>)}<td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}
