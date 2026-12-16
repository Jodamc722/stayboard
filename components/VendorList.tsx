'use client'
// THE VENDOR LIST (Jon, 2026-12-02: "create a vendor list in Lighthouse and have Eve learn. Make sure
// everyone gets access").
//
// One row per vendor: who they are, what they do, where, and the number. Tap the phone to call. The
// search box takes everyday words ("plumber", "a/c fort lauderdale", "roofer") with the same rules Eve
// uses (lib/vendor-find), and the trade buttons narrow the list. Whoever has edit can add a vendor or
// change one in place; "Stop using" hides a vendor without losing its history.
//
// THE TAGS (Jon, 2026-12-02: "our vendors should be tagged", "searched vendors should be flagged as
// new", "favorites and market selection, like a tag system", "new would mean never used", "you can tag
// multiple markets"). Each row says whether the vendor is OURS or NEW (never used by us), which
// MARKETS they work in (one or more of Miami, Broward, Palm Beach) and whether they are a FAVORITE
// (the star: the one we call first, and first in every vendor picker). The buttons above the list
// narrow it by any of the three. The rules are lib/vendor-tags-rules.
//
// TWO VIEWS (Jon, 2026-12-16: "a list of vendors we can contact in the market areas, but separated as
// 'never used / never contacted' vs vendors that are approved and used"). LOCAL VENDOR LIST, the default,
// groups by market and, inside each, Approved & used / Contacted, awaiting reply / Not contacted
// (components/VendorLocalList, rules lib/vendor-status-rules). ALL VENDORS is the one list below, as it
// was. The search box and the trade buttons narrow both.
//
// It is the SAME directory the vendor pickers on projects, glitches and work orders read
// (/api/vendors), so a vendor added here is pickable there and the other way round.
//
// AREA IS NOT "BUILDINGS". The vendors table has a `buildings` list, and a vendor with buildings on it
// is treated as that building's cleaning company by the scheduler and the briefs (lib/app-settings
// getOpsPresets). So where a vendor works is kept in the free-text area line here, never in that list.
import { useMemo, useState, type ReactNode } from 'react'
import { Phone, Mail, Plus, Search, Truck, Star } from 'lucide-react'
import { LeanHead, Tag, LeanSection, LeanList, LeanRow, LeanEmpty, IconBtn, LeanPick, LeanTabs } from '@/components/lean'
import { VendorLocalList } from '@/components/VendorLocalList'
import { useVendorDirectory, saveVendorInline, type VendorHit } from '@/components/VendorCard'
import { findVendors, tradeLabel, dialable, TRADE_LIST } from '@/lib/vendor-find'
import { VendorWork, SeenOnReceipts } from '@/components/VendorWork'
import { MARKETS, marketLabel, USE_LABEL, USE_TITLE, type VendorUse } from '@/lib/vendor-tags-rules'

type Draft = { key: string | null; label: string; contact_name: string; phone: string; email: string; trade: string; address: string; notes: string; regular: boolean; use: VendorUse; markets: string[]; marketsTouched: boolean }
const blank = (): Draft => ({ key: null, label: '', contact_name: '', phone: '', email: '', trade: '', address: '', notes: '', regular: false, use: 'ours', markets: [], marketsTouched: false })
const draftOf = (v: VendorHit): Draft => ({ key: v.key, label: v.label, contact_name: v.contact_name || '', phone: v.phone || '', email: v.email || '', trade: v.trade || '', address: v.address || '', notes: v.notes || '', regular: !!v.regular, use: (v.use || '') as VendorUse, markets: v.markets || [], marketsTouched: false })
const input = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink placeholder:text-muted/70 focus:outline-none focus:border-ink/40'
const btn = 'inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-bold hover:opacity-90 disabled:opacity-50'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'
const chip = (on: boolean) => `inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${on ? 'bg-ink text-white border-ink' : 'bg-white border-line text-muted hover:text-ink hover:border-ink/40'}`
type Show = 'all' | 'fav' | 'ours' | 'new'

const etToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export function VendorList({ canEdit, canRun = false }: { canEdit: boolean; canRun?: boolean }) {
  const { vendors, reload, statusColumns } = useVendorDirectory()
  const [view, setView] = useState<'local' | 'all'>('local')
  const [q, setQ] = useState('')
  const [trade, setTrade] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [market, setMarket] = useState('')
  const [starring, setStarring] = useState('')
  const [adding, setAdding] = useState(false)
  const [openKey, setOpenKey] = useState('')

  // Only the trades somebody on the list has, so no button leads to an empty list.
  const trades = useMemo(() => {
    const have = new Set(vendors.map(v => String(v.trade || '').toLowerCase()).filter(Boolean))
    const known = (TRADE_LIST as readonly string[]).filter(t => have.has(t))
    const extra = Array.from(have).filter(t => (TRADE_LIST as readonly string[]).indexOf(t) < 0).sort()
    return known.concat(extra)
  }, [vendors])
  const found = useMemo(() => findVendors(vendors.filter(v =>
    (!trade || String(v.trade || '').toLowerCase() === trade)
    && (show === 'all' || (show === 'fav' ? !!v.regular : v.use === show))
    && (!market || (v.markets || []).indexOf(market) >= 0)), q), [vendors, q, trade, show, market])
  const shown = found.vendors
  // The Local vendor list is narrowed by the search and the trade only: its own groups are the market and status.
  const local = useMemo(() => findVendors(vendors.filter(v => !trade || String(v.trade || '').toLowerCase() === trade), q).vendors, [vendors, q, trade])
  // A button only when it leads somewhere: no "New" button on a list with nobody new on it.
  const have = useMemo(() => ({
    fav: vendors.some(v => v.regular), ours: vendors.some(v => v.use === 'ours'), isNew: vendors.some(v => v.use === 'new'),
    markets: MARKETS.filter(m => vendors.some(v => (v.markets || []).indexOf(m.key) >= 0)),
  }), [vendors])
  const narrowed = !!(q || trade || market || show !== 'all')
  // The star on a row: one tap makes a favorite, one more takes it back.
  const star = async (v: VendorHit) => {
    if (starring) return
    setStarring(v.key)
    await saveVendorInline({ key: v.key, label: v.label, regular: !v.regular })
    setStarring(''); reload()
  }

  return (
    <div>
      <LeanHead title="Vendors" icon={<Truck size={20} className="text-brand-600" />} sub={vendors.length ? `${vendors.length} vendors · who to call, by trade and area` : 'Who to call, by trade and area'}>
        {canEdit && <button className={btn + ' lh-primary'} onClick={() => { setAdding(a => !a); setOpenKey('') }}><Plus size={14} /> Add vendor</button>}
      </LeanHead>

      <div className="mb-2 flex items-center gap-2 flex-wrap">
        <label className="relative flex-1 min-w-[14rem] max-w-md">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="plumber, a/c, roofer, Fort Lauderdale, a name…" aria-label="Search vendors" className={input + ' pl-8'} />
        </label>
        {view === 'all' && (have.fav || have.ours || have.isNew) && (
          <LeanPick<Show> size="sm" title="Favorites, the vendors we use, or the ones never used" value={show} onPick={setShow}
            options={([{ v: 'all', label: 'Everyone' }] as { v: Show; label: ReactNode; title?: string }[])
              .concat(have.fav ? [{ v: 'fav', label: <><Star size={11} /> Favorites</>, title: 'The ones we call first' }] : [])
              .concat(have.ours ? [{ v: 'ours', label: 'Ours', title: USE_TITLE.ours }] : [])
              .concat(have.isNew ? [{ v: 'new', label: 'New', title: USE_TITLE.new }] : [])} />
        )}
        {view === 'all' && have.markets.length > 0 && (
          <LeanPick size="sm" title="Market" value={market || 'all'} onPick={v => setMarket(v === 'all' ? '' : v)}
            options={[{ v: 'all', label: 'All markets' }].concat(have.markets.map(m => ({ v: m.key as string, label: m.label })))} />
        )}
      </div>
      {trades.length > 1 && (
        <div className="mb-3">
          <LeanPick size="sm" title="What they do" value={trade || 'all'} onPick={v => setTrade(v === 'all' ? '' : v)}
            options={[{ v: 'all', label: 'All trades' }].concat(trades.map(t => ({ v: t, label: tradeLabel(t) })))} />
        </div>
      )}

      {adding && canEdit && (
        <div className="mb-4 rounded-2xl border border-line bg-white p-3 sm:p-4">
          <VendorForm start={blank()} onDone={saved => { setAdding(false); if (saved) reload() }} />
        </div>
      )}

      <LeanTabs<'local' | 'all'> value={view} onChange={setView}
        tabs={[{ key: 'local', label: 'Local vendor list', n: local.length }, { key: 'all', label: 'All vendors', n: shown.length }]} />

      {view === 'local' ? (
        <VendorLocalList vendors={local} total={vendors.length} canEdit={canEdit} statusColumns={statusColumns} reload={reload}
          renderForm={(v, done) => <VendorForm start={draftOf(v)} onDone={done} />} />
      ) : (
        <LeanSection title={narrowed ? 'Matches' : 'Everyone we call'} n={shown.length}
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
                        {v.regular ? <Tag tone="amber" title="A favorite: the one we call first"><Star size={9} className="inline -mt-px" /> Favorite</Tag> : null}
                        {v.use === 'ours' ? <Tag tone="emerald" title={USE_TITLE.ours}>{USE_LABEL.ours}</Tag> : v.use === 'new' ? <Tag tone="sky" title={USE_TITLE.new}>{USE_LABEL.new}</Tag> : null}
                        {v.trade ? <Tag title="What they do">{tradeLabel(v.trade)}</Tag> : null}
                        {(v.markets || []).map(m => <Tag key={m} title="Market">{marketLabel(m)}</Tag>)}
                        {v.coi && v.coi.tone !== 'ok' ? <Tag tone={v.coi.tone === 'bad' ? 'rose' : 'amber'} title="Insurance certificate">{v.coi.label}</Tag> : null}
                      </>}
                      actions={<>
                        {canEdit ? <IconBtn title={v.regular ? 'Remove from favorites' : 'Make a favorite'} onClick={() => star(v)} disabled={starring === v.key}><Star size={14} className={v.regular ? 'fill-amber-400 text-amber-500' : ''} /></IconBtn> : null}
                        {tel ? <IconBtn title={'Call ' + (v.phone || '')} href={'tel:+1' + tel}><Phone size={14} /></IconBtn> : null}
                        {v.email ? <IconBtn title={'Email ' + v.email} href={'mailto:' + v.email.split(/[\s/;,]+/)[0]}><Mail size={14} /></IconBtn> : null}
                      </>}>
                      {/* Everything they have done for us, then the card itself (lib/vendor-work). */}
                      <div className="mb-3"><VendorWork vendorKey={v.key} canEdit={canEdit} today={etToday()} /></div>
                      {canEdit
                        ? <VendorForm start={draftOf(v)} onDone={saved => { setOpenKey(''); if (saved) reload() }} />
                        : (
                          <div className="text-[12.5px] text-ink/85 space-y-1">
                            {v.contact_name ? <p>Contact: {v.contact_name}</p> : null}
                            {v.phone ? <p>Phone: <span className="select-all">{v.phone}</span></p> : null}
                            {v.email ? <p>Email: <span className="select-all break-all">{v.email}</span></p> : null}
                            {v.address ? <p>Area: {v.address}</p> : null}
                            {v.use === 'new' ? <p>New: never used by us yet.</p> : null}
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
      )}
      <SeenOnReceipts canEdit={canEdit} canRun={canRun} onChanged={reload} />
      <p className="px-1 text-[11.5px] text-muted">Open a vendor to see the work on record for them. Ours is a vendor we use; New has never been used by us. Eve reads this list: ask her “who is our plumber in Broward” and she answers from it.</p>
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
    const body: Record<string, any> = { label: d.label.trim(), contact_name: d.contact_name, phone: d.phone, email: d.email, trade: d.trade, address: d.address, notes: d.notes, regular: d.regular, use: d.use, ...(extra || {}) }
    // Markets are saved only when somebody picked them here; until then they follow the area line.
    if (d.marketsTouched) body.markets = d.markets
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
      <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap">
        <LeanPick<VendorUse> size="sm" title="Have we used them" value={d.use} onPick={v => set('use', v)}
          options={[{ v: 'ours', label: 'Ours', title: USE_TITLE.ours }, { v: 'new', label: 'New', title: USE_TITLE.new }]} />
        <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Markets they work in" title="Markets they work in: pick one or more">
          {MARKETS.map(m => {
            const on = d.markets.indexOf(m.key) >= 0
            return <button key={m.key} type="button" aria-pressed={on} className={chip(on)}
              onClick={() => setD(x => ({ ...x, marketsTouched: true, markets: on ? x.markets.filter(k => k !== m.key) : x.markets.concat(m.key) }))}>{m.label}</button>
          })}
        </div>
        <button type="button" role="switch" aria-checked={d.regular} className={chip(d.regular)} onClick={() => set('regular', !d.regular)} title="A favorite is the one we call first, and comes first in every vendor picker"><Star size={11} className={d.regular ? 'fill-current' : ''} /> Favorite</button>
      </div>
      <textarea className={input} rows={2} value={d.notes} onChange={e => set('notes', e.target.value)} placeholder="Notes: what they do for us, a second contact, hours" aria-label="Notes" />
      <div className="flex items-center gap-2 flex-wrap">
        <button className={btn} disabled={busy} onClick={() => save()}>{busy ? 'Saving…' : d.key ? 'Save' : 'Add'}</button>
        <button className={ghost} disabled={busy} onClick={() => onDone(false)}>Cancel</button>
        {d.key ? <button className={ghost + ' ml-auto'} disabled={busy} onClick={() => save({ active: false })} title="Hides the vendor from this list and every picker. Their past work keeps their name.">Stop using</button> : null}
        {err ? <span className="text-[12px] text-rose-700">{err}</span> : null}
      </div>
    </div>
  )
}
