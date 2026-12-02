'use client'
// THE VENDOR LIST (Jon, 2026-12-02: "create a vendor list in Lighthouse and have Eve learn. Make sure
// everyone gets access").
//
// One row per vendor: who they are, what they do, where, and the number. Tap the phone to call. The
// search box takes everyday words ("plumber", "a/c fort lauderdale", "roofer") with the same rules Eve
// uses (lib/vendor-find), and the trade buttons narrow the list. Whoever has edit can add a vendor or
// change one in place; "Stop using" hides a vendor without losing its history.
//
// It is the SAME directory the vendor pickers on projects, glitches and work orders read
// (/api/vendors), so a vendor added here is pickable there and the other way round.
//
// AREA IS NOT "BUILDINGS". The vendors table has a `buildings` list, and a vendor with buildings on it
// is treated as that building's cleaning company by the scheduler and the briefs (lib/app-settings
// getOpsPresets). So where a vendor works is kept in the free-text area line here, never in that list.
import { useMemo, useState } from 'react'
import { Phone, Mail, Plus, Search, Truck } from 'lucide-react'
import { LeanHead, Tag, LeanSection, LeanList, LeanRow, LeanEmpty, IconBtn, LeanPick } from '@/components/lean'
import { useVendorDirectory, saveVendorInline, type VendorHit } from '@/components/VendorCard'
import { findVendors, tradeLabel, dialable, TRADE_LIST } from '@/lib/vendor-find'

type Draft = { key: string | null; label: string; contact_name: string; phone: string; email: string; trade: string; address: string; notes: string; regular: boolean }
const blank = (): Draft => ({ key: null, label: '', contact_name: '', phone: '', email: '', trade: '', address: '', notes: '', regular: false })
const draftOf = (v: VendorHit): Draft => ({ key: v.key, label: v.label, contact_name: v.contact_name || '', phone: v.phone || '', email: v.email || '', trade: v.trade || '', address: v.address || '', notes: v.notes || '', regular: !!v.regular })
const input = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink placeholder:text-muted/70 focus:outline-none focus:border-ink/40'
const btn = 'inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-bold hover:opacity-90 disabled:opacity-50'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'

export function VendorList({ canEdit }: { canEdit: boolean }) {
  const { vendors, reload } = useVendorDirectory()
  const [q, setQ] = useState('')
  const [trade, setTrade] = useState('')
  const [adding, setAdding] = useState(false)
  const [openKey, setOpenKey] = useState('')

  // Only the trades somebody on the list has, so no button leads to an empty list.
  const trades = useMemo(() => {
    const have = new Set(vendors.map(v => String(v.trade || '').toLowerCase()).filter(Boolean))
    const known = (TRADE_LIST as readonly string[]).filter(t => have.has(t))
    const extra = Array.from(have).filter(t => (TRADE_LIST as readonly string[]).indexOf(t) < 0).sort()
    return known.concat(extra)
  }, [vendors])
  const found = useMemo(() => findVendors(trade ? vendors.filter(v => String(v.trade || '').toLowerCase() === trade) : vendors, q), [vendors, q, trade])
  const shown = found.vendors

  return (
    <div>
      <LeanHead title="Vendors" icon={<Truck size={20} className="text-brand-600" />} sub={vendors.length ? `${vendors.length} vendors · who to call, by trade and area` : 'Who to call, by trade and area'}>
        {canEdit && <button className={btn + ' lh-primary'} onClick={() => { setAdding(a => !a); setOpenKey('') }}><Plus size={14} /> Add vendor</button>}
      </LeanHead>

      <div className="mb-3 flex items-center gap-2 flex-wrap">
        <label className="relative flex-1 min-w-[14rem] max-w-md">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="plumber, a/c, roofer, Fort Lauderdale, a name…" aria-label="Search vendors" className={input + ' pl-8'} />
        </label>
        {trades.length > 1 && (
          <LeanPick size="sm" value={trade || 'all'} onPick={v => setTrade(v === 'all' ? '' : v)}
            options={[{ v: 'all', label: 'All' }].concat(trades.map(t => ({ v: t, label: tradeLabel(t) })))} />
        )}
      </div>

      {adding && canEdit && (
        <div className="mb-4 rounded-2xl border border-line bg-white p-3 sm:p-4">
          <VendorForm start={blank()} onDone={saved => { setAdding(false); if (saved) reload() }} />
        </div>
      )}

      <LeanSection title={q || trade ? 'Matches' : 'Everyone we call'} n={shown.length}
        right={found.loose ? <span className="text-[11px] text-muted">nothing fits every word; these fit part of it</span> : undefined}>
        {!vendors.length ? <LeanEmpty>No vendors yet.{canEdit ? ' Add the first one with Add vendor.' : ''}</LeanEmpty>
          : !shown.length ? <LeanEmpty>Nobody on the list fits that.</LeanEmpty> : (
            <LeanList>
              {shown.map(v => {
                const tel = dialable(v.phone)
                const who = [v.contact_name && v.contact_name !== v.label ? v.contact_name : '', v.phone || '', v.address || ''].filter(Boolean).join(' · ')
                return (
                  <LeanRow key={v.key} name={v.label} meta={who || undefined}
                    open={openKey === v.key} onToggle={() => setOpenKey(k => k === v.key ? '' : v.key)}
                    tags={<>
                      {v.trade ? <Tag title="What they do">{tradeLabel(v.trade)}</Tag> : null}
                      {v.regular ? <Tag tone="emerald" title="A vendor we use regularly">regular</Tag> : null}
                      {v.coi && v.coi.tone !== 'ok' ? <Tag tone={v.coi.tone === 'bad' ? 'rose' : 'amber'} title="Insurance certificate">{v.coi.label}</Tag> : null}
                    </>}
                    actions={<>
                      {tel ? <IconBtn title={'Call ' + (v.phone || '')} href={'tel:+1' + tel}><Phone size={14} /></IconBtn> : null}
                      {v.email ? <IconBtn title={'Email ' + v.email} href={'mailto:' + v.email.split(/[\s/;,]+/)[0]}><Mail size={14} /></IconBtn> : null}
                    </>}>
                    {canEdit
                      ? <VendorForm start={draftOf(v)} onDone={saved => { setOpenKey(''); if (saved) reload() }} />
                      : (
                        <div className="text-[12.5px] text-ink/85 space-y-1">
                          {v.contact_name ? <p>Contact: {v.contact_name}</p> : null}
                          {v.phone ? <p>Phone: <span className="select-all">{v.phone}</span></p> : null}
                          {v.email ? <p>Email: <span className="select-all break-all">{v.email}</span></p> : null}
                          {v.address ? <p>Area: {v.address}</p> : null}
                          {v.notes ? <p className="whitespace-pre-wrap">{v.notes}</p> : null}
                          {!v.contact_name && !v.phone && !v.email && !v.address && !v.notes ? <p className="text-muted">No details saved yet.</p> : null}
                        </div>
                      )}
                  </LeanRow>
                )
              })}
            </LeanList>
          )}
      </LeanSection>
      <p className="px-1 text-[11.5px] text-muted">Eve reads this list: ask her “who is our plumber in Fort Lauderdale” and she answers from it.</p>
    </div>
  )
}

function VendorForm({ start, onDone }: { start: Draft; onDone: (saved: boolean) => void }) {
  const [d, setD] = useState<Draft>(start)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k: keyof Draft, v: any) => setD(x => ({ ...x, [k]: v }))
  const save = async (extra?: Record<string, any>) => {
    if (!d.label.trim()) { setErr('The vendor needs a name.'); return }
    setBusy(true); setErr('')
    const body: Record<string, any> = { label: d.label.trim(), contact_name: d.contact_name, phone: d.phone, email: d.email, trade: d.trade, address: d.address, notes: d.notes, regular: d.regular, ...(extra || {}) }
    if (d.key) body.key = d.key
    const saved = await saveVendorInline(body)
    setBusy(false)
    if (!saved) { setErr('That did not save. Try again.'); return }
    onDone(true)
  }
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <input className={input} value={d.label} onChange={e => set('label', e.target.value)} placeholder="Company, or the person if there is no company" aria-label="Vendor name" />
        <input className={input} value={d.contact_name} onChange={e => set('contact_name', e.target.value)} placeholder="Contact name" aria-label="Contact name" />
        <input className={input} value={d.phone} onChange={e => set('phone', e.target.value)} placeholder="Phone" aria-label="Phone" inputMode="tel" />
        <input className={input} value={d.email} onChange={e => set('email', e.target.value)} placeholder="Email" aria-label="Email" inputMode="email" />
        <input className={input + ' sm:col-span-2'} value={d.address} onChange={e => set('address', e.target.value)} placeholder="Area or property: Fort Lauderdale, Miami, Salato…" aria-label="Area or property" />
      </div>
      <LeanPick size="sm" title="What they do" value={d.trade} onPick={v => set('trade', v)} options={(TRADE_LIST as readonly string[]).map(t => ({ v: t, label: tradeLabel(t) }))} />
      <textarea className={input} rows={2} value={d.notes} onChange={e => set('notes', e.target.value)} placeholder="Notes: what they do for us, a second contact, hours" aria-label="Notes" />
      <div className="flex items-center gap-2 flex-wrap">
        <button className={btn} disabled={busy} onClick={() => save()}>{busy ? 'Saving…' : d.key ? 'Save' : 'Add'}</button>
        <button className={ghost} disabled={busy} onClick={() => onDone(false)}>Cancel</button>
        <button type="button" role="switch" aria-checked={d.regular} className={ghost} onClick={() => set('regular', !d.regular)} title="Regular vendors come first in every vendor picker">{d.regular ? 'Regular: yes' : 'Regular: no'}</button>
        {d.key ? <button className={ghost + ' ml-auto'} disabled={busy} onClick={() => save({ active: false })} title="Hides the vendor from this list and every picker. Their past work keeps their name.">Stop using</button> : null}
        {err ? <span className="text-[12px] text-rose-700">{err}</span> : null}
      </div>
    </div>
  )
}
