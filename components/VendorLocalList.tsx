'use client'
// THE LOCAL VENDOR LIST (Jon, 2026-12-16: "a section in Lighthouse: a list of vendors we can contact in
// the market areas, but separated as 'never used / never contacted' vs vendors that are approved and used,
// to delineate vendors that are approved and used versus vendors we just filled in so our team has people
// to contact").
//
// Grouped by MARKET (Palm Beach, Broward, Miami-Dade, then Unassigned), and inside each market three groups
// that never mix:
//   Approved & used              vendors we have used. Call these first.
//   Contacted, awaiting reply    we reached out; no job with them yet.
//   Not contacted / never used   names filled in so the team has someone to try. Muted on screen, with
//                                "Listed for reference only, not vetted."
// Each row: name, trade, contact, area, the phone (tap to call), the email, and the notes. Open a row to
// change its status or market (one tap each, for anyone with edit on Vendors), see the work on record and
// edit the vendor, the same as on All vendors.
//
// Status and market are columns from migration 241. Until it is run they are worked out from what is
// known (lib/vendor-status-rules: work on record or tagged Ours = approved; notes "Contacted Dec 16" =
// contacted; the area line gives the market) and the row says they cannot be changed yet.
import { useMemo, useState, type ReactNode } from 'react'
import { Phone, Mail, Star, ChevronDown } from 'lucide-react'
import { Tag, LeanPick, LeanEmpty } from '@/components/lean'
import { saveVendorInline, type VendorHit } from '@/components/VendorCard'
import { tradeLabel, dialable } from '@/lib/vendor-find'
import { VendorWork } from '@/components/VendorWork'
import {
  VENDOR_STATUSES, VENDOR_MARKETS, UNASSIGNED, STATUS_LABEL, STATUS_SHORT, STATUS_TITLE, groupByMarket,
  type VendorStatus,
} from '@/lib/vendor-status-rules'

const etToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

const GROUP_STYLE: Record<VendorStatus, { dot: string; head: string; list: string }> = {
  approved: { dot: 'bg-emerald-500', head: 'text-emerald-800', list: 'bg-white border-emerald-200' },
  contacted: { dot: 'bg-amber-400', head: 'text-amber-800', list: 'bg-white border-amber-200' },
  not_contacted: { dot: 'bg-slate-300', head: 'text-slate-500', list: 'bg-slate-50 border-line text-ink/70' },
}

type Props = {
  vendors: VendorHit[]            // already narrowed by the page's search and trade buttons
  total: number                    // how many on the whole list, for the empty line
  canEdit: boolean
  statusColumns: boolean           // migration 241 is run: status and market can be changed
  reload: () => void
  renderForm: (v: VendorHit, done: (saved: boolean) => void) => ReactNode
}

export function VendorLocalList({ vendors, total, canEdit, statusColumns, reload, renderForm }: Props) {
  const [market, setMarket] = useState<string>('all')
  const [openKey, setOpenKey] = useState('')
  const grouped = useMemo(() => groupByMarket(vendors), [vendors])
  const shown = market === 'all' ? grouped : grouped.filter(g => g.market === market)
  const counts = useMemo(() => {
    const c = { approved: 0, contacted: 0, not_contacted: 0 } as Record<VendorStatus, number>
    for (const v of vendors) c[(v.status || 'not_contacted') as VendorStatus]++
    return c
  }, [vendors])

  if (!total) return <LeanEmpty>No vendors yet.{canEdit ? ' Add the first one with Add vendor.' : ''}</LeanEmpty>
  if (!vendors.length) return <LeanEmpty>Nobody on the list fits that.</LeanEmpty>

  return (
    <div>
      <div className="mb-3 flex items-center gap-2 flex-wrap">
        <LeanPick size="sm" title="Market" value={market} onPick={setMarket}
          options={[{ v: 'all', label: 'All markets' }].concat(grouped.map(g => ({ v: g.market, label: `${g.market} ${g.n}` })))} />
        <span className="text-[11.5px] text-muted">
          {counts.approved} approved · {counts.contacted} contacted · {counts.not_contacted} not contacted
        </span>
      </div>

      {shown.map(g => (
        <section key={g.market} className="mb-6">
          <h2 className="text-[15px] font-bold text-ink mb-2 px-1 flex items-baseline gap-2">
            {g.market}<span className="text-[12px] font-semibold text-muted tabular-nums">{g.n}</span>
            {g.market === UNASSIGNED ? <span className="text-[11.5px] font-normal text-muted">no area saved yet: open one to give it a market</span> : null}
          </h2>
          {g.groups.map(sg => {
            const st = GROUP_STYLE[sg.status]
            return (
              <div key={sg.status} className="mb-3">
                <h3 className={`text-[11px] font-bold uppercase tracking-wider mb-1 px-1 flex items-center gap-1.5 ${st.head}`}>
                  <span className={`inline-block w-2 h-2 rounded-full ${st.dot}`} aria-hidden />
                  {STATUS_LABEL[sg.status]}<span className="tabular-nums">{sg.vendors.length}</span>
                  {sg.status === 'not_contacted' ? <span className="normal-case tracking-normal font-medium text-muted">Listed for reference only, not vetted</span> : null}
                </h3>
                {!sg.vendors.length ? (
                  <p className="px-1 text-[12px] text-muted">None{sg.status === 'approved' ? ' yet in this market.' : '.'}</p>
                ) : (
                  <ul className={`rounded-2xl border divide-y divide-line/70 ${st.list}`}>
                    {sg.vendors.map(v => (
                      <LocalRow key={v.key} v={v} muted={sg.status === 'not_contacted'} open={openKey === v.key}
                        onToggle={() => setOpenKey(k => (k === v.key ? '' : v.key))}
                        canEdit={canEdit} statusColumns={statusColumns} reload={reload}
                        form={renderForm(v, saved => { setOpenKey(''); if (saved) reload() })} />
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </section>
      ))}
      <p className="px-1 text-[11.5px] text-muted">
        Approved vendors are ones we have used. Contacted means we reached out and are waiting to hear back. Not contacted
        vendors were filled in so the team has someone to try: check them before sending them to a unit.
      </p>
    </div>
  )
}

function LocalRow({ v, muted, open, onToggle, canEdit, statusColumns, reload, form }: {
  v: VendorHit; muted: boolean; open: boolean; onToggle: () => void
  canEdit: boolean; statusColumns: boolean; reload: () => void; form: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const tel = dialable(v.phone)
  const email = v.email ? v.email.split(/[\s/;,]+/)[0] : ''
  const who = [v.contact_name && v.contact_name !== v.label ? v.contact_name : '', v.address || ''].filter(Boolean).join(' · ')
  // One tap changes the status or the market. Sent with the name so the save never renames anybody.
  const change = async (patch: Record<string, any>) => {
    if (busy) return
    setBusy(true); setErr('')
    const saved = await saveVendorInline({ key: v.key, label: v.label, ...patch })
    setBusy(false)
    if (!saved) { setErr('That did not save. Try again.'); return }
    reload()
  }
  return (
    <li className={muted ? 'opacity-80 hover:opacity-100' : ''}>
      <div className="flex items-start gap-2 px-3 sm:px-4 py-2">
        <div className="flex-1 min-w-0 cursor-pointer" onClick={onToggle}>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[13.5px] font-semibold truncate max-w-[20rem] ${muted ? 'text-ink/75' : 'text-ink'}`}>{v.label}</span>
            {v.trade ? <Tag title="What they do">{tradeLabel(v.trade)}</Tag> : null}
            {v.regular ? <Tag tone="amber" title="A favorite: the one we call first"><Star size={9} className="inline -mt-px" /> Favorite</Tag> : null}
          </div>
          {who ? <p className="text-[12px] text-muted truncate">{who}</p> : null}
          {v.notes ? <p className={`text-[12px] line-clamp-2 ${open ? 'hidden' : ''} ${muted ? 'text-muted' : 'text-ink/80'}`}>{v.notes}</p> : null}
        </div>
        <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
          {tel ? (
            <a href={'tel:+1' + tel} title={'Call ' + v.phone} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-1 text-[12px] font-semibold text-ink hover:border-ink/40 tabular-nums">
              <Phone size={12} /> {v.phone}
            </a>
          ) : null}
          {email ? (
            <a href={'mailto:' + email} title={'Email ' + email} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-1 text-[12px] font-semibold text-ink hover:border-ink/40 max-w-[14rem] truncate">
              <Mail size={12} /> <span className="truncate">{email}</span>
            </a>
          ) : null}
          <button onClick={onToggle} title={open ? 'Close' : 'Open'} className="text-muted hover:text-ink p-1"><ChevronDown size={15} className={open ? 'rotate-180 transition' : 'transition'} /></button>
        </div>
      </div>
      {open && (
        <div className="px-3 sm:px-4 pb-3 space-y-2">
          {canEdit && statusColumns ? (
            <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap">
              <span className="text-[11.5px] font-semibold text-muted">Status</span>
              <LeanPick<VendorStatus> size="sm" disabled={busy} value={(v.status || 'not_contacted') as VendorStatus} onPick={s => change({ status: s })}
                options={VENDOR_STATUSES.map(s => ({ v: s, label: STATUS_SHORT[s], title: STATUS_TITLE[s] }))} />
              <span className="text-[11.5px] font-semibold text-muted">Market</span>
              <LeanPick<string> size="sm" disabled={busy} value={v.market || UNASSIGNED} onPick={m => change({ market: m === UNASSIGNED ? '' : m })}
                options={(VENDOR_MARKETS as readonly string[]).concat(UNASSIGNED).map(m => ({ v: m, label: m }))} />
              {err ? <span className="text-[12px] text-rose-700">{err}</span> : null}
            </div>
          ) : canEdit ? (
            <p className="text-[12px] text-muted">Status and market are worked out from the work on record and the area line. They can be changed here once migration 241 is run.</p>
          ) : null}
          {v.notes ? <p className="text-[12.5px] text-ink/85 whitespace-pre-wrap">{v.notes}</p> : null}
          <VendorWork vendorKey={v.key} canEdit={canEdit} today={etToday()} />
          {canEdit ? form : null}
        </div>
      )}
    </li>
  )
}
