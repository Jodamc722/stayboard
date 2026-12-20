'use client'
// THE OWNER'S OVERVIEW TAB on /join/<code>, once the home is live (Jon, 2026-12-20: "keep that portal active … a more
// complete place for owners"; "Don't put the Owner statements at all"). Reads /api/join/<code>/overview:
//   · their units
//   · work coming up at their units, and what was lately finished (plain labels only)
//   · their calendar, only once Jon switches it on for owners; Jon sees it as a marked preview
// Who to call is the card under every tab (OwnerJoin). No statements, payouts or money anywhere here.
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

type Any = any
const KIND: Record<string, { label: string; cls: string }> = {
  booked: { label: 'Booked', cls: 'ov-booked' }, owner: { label: 'Your stay', cls: 'ov-owner' },
  maintenance: { label: 'Maintenance', cls: 'ov-maint' }, blocked: { label: 'Blocked', cls: 'ov-blocked' }, open: { label: 'Open', cls: 'ov-open' },
}
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const shiftMonth = (d: string, n: number) => { const x = new Date(d.slice(0, 7) + '-01T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10) }
const monthDays = (d: string) => { const x = new Date(d.slice(0, 7) + '-01T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return x.getUTCDate() }
const monthName = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayName = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

/** Whether this owner's home is live, so the page can open on the overview. */
export async function fetchOverview(code: string, month?: string): Promise<Any | null> {
  const m = month || todayET().slice(0, 8) + '01'
  const d = await fetch('/api/join/' + code + '/overview?from=' + m + '&days=' + monthDays(m), { cache: 'no-store' }).then(r => r.json()).catch(() => null)
  return d && d.ok ? d : null
}

export function OwnerOverview({ code, first, initial }: { code: string; first: string; initial: Any }) {
  const [d, setD] = useState<Any>(initial)
  const [month, setMonth] = useState(todayET().slice(0, 8) + '01')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setD(initial) }, [initial])
  const moveMonth = async (n: number) => {
    const m = shiftMonth(month, n); setMonth(m); setBusy(true)
    try { const x = await fetchOverview(code, m); if (x) setD(x) } finally { setBusy(false) }
  }
  if (!d) return <p className="oj-p">Opening your overview…</p>
  const today = todayET()
  const work = d.work || { upcoming: [], recent: [] }
  const many = (d.units || []).length > 1
  const cal = d.calendar

  return (
    <section className="ov">
      <style>{CSS}</style>
      {d.preview ? <p className="oj-small" style={{ background: 'var(--soft)', borderRadius: 10, padding: '8px 12px' }}>Preview for you only. Owners don’t see this tab until it is switched on in Owner calendars.</p> : null}
      <p className="oj-kick">Your home with Stay</p>
      <h1>{first ? <>Welcome back, <em>{first}.</em></> : <>Welcome <em>back.</em></>}</h1>
      <p className="oj-p">{many ? 'Your ' + d.units.length + ' homes are live and taking bookings.' : 'Your home is live and taking bookings.'} This page shows the work we have planned at {many ? 'your homes' : 'your home'}, and your onboarding is still here in the other tabs.</p>

      {cal ? (
        <div className="oj-card ov-card">
          <div className="ov-head">
            <p className="oj-lab">Calendar{cal.preview ? ' · preview, owners can’t see this yet' : ''}</p>
            <div className="ov-nav">
              <button type="button" onClick={() => moveMonth(-1)} aria-label="Previous month" disabled={busy}><ChevronLeft size={16} /></button>
              <b>{monthName(month)}</b>
              <button type="button" onClick={() => moveMonth(1)} aria-label="Next month" disabled={busy}><ChevronRight size={16} /></button>
            </div>
          </div>
          <div className={'ov-scroll' + (busy ? ' ov-busy' : '')}>
            <table className="ov-cal">
              <thead><tr><th />{cal.days.map((x: string) => { const dt = new Date(x + 'T12:00:00Z'); return <th key={x} className={x === today ? 'ov-today' : ''}><span>{'SMTWTFS'[dt.getUTCDay()]}</span>{dt.getUTCDate()}</th> })}</tr></thead>
              <tbody>{cal.rows.map((r: Any) => (
                <tr key={r.label + r.listingId}>
                  <th>{r.label}</th>
                  {r.nights.map((n: Any) => <td key={n.date} title={dayName(n.date) + ' · ' + KIND[n.kind].label + (n.kind === 'booked' && n.channel ? ' · ' + n.channel : '')}><i className={KIND[n.kind].cls + (n.arrive ? ' ov-in' : '')} /></td>)}
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="ov-legend">{(['booked', 'owner', 'maintenance', 'blocked', 'open'] as const).map(k => <span key={k}><i className={KIND[k].cls} />{KIND[k].label}</span>)}</p>
          {!cal.blocksOk ? <p className="oj-small">Some blocked nights may be missing right now. Bookings are up to date.</p> : null}
        </div>
      ) : null}

      <div className="oj-card ov-card">
        <p className="oj-lab">Coming up at {many ? 'your homes' : 'your home'}</p>
        {work.upcoming.length ? (
          <ul className="ov-list">{work.upcoming.map((j: Any, i: number) => <li key={i}><b>{dayName(j.date)}</b><span>{j.what}{many && j.unit ? ' · ' + j.unit : ''}</span></li>)}</ul>
        ) : <p className="oj-p">Nothing is on the schedule yet.</p>}
        {work.recent.length ? <>
          <p className="oj-lab ov-sub">Done lately</p>
          <ul className="ov-list ov-done">{work.recent.map((j: Any, i: number) => <li key={i}><b>{dayName(j.date)}</b><span>{j.what}{many && j.unit ? ' · ' + j.unit : ''}</span></li>)}</ul>
        </> : null}
      </div>
    </section>
  )
}

const CSS = `
.ov h1{margin-bottom:10px}
.ov-card{margin-top:18px}
.ov-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.ov-head .oj-lab{margin:0}
.ov-nav{display:flex;align-items:center;gap:8px;font:600 13px Inter,sans-serif;color:var(--ink)}
.ov-nav button{border:1px solid var(--rule);background:#fff;border-radius:99px;width:30px;height:30px;display:grid;place-items:center;cursor:pointer;color:var(--ink)}
.ov-nav b{min-width:8.5rem;text-align:center}
.ov-scroll{overflow-x:auto;margin-top:12px}
.ov-busy{opacity:.55}
.ov-cal{border-collapse:separate;border-spacing:2px;font:500 11px Inter,sans-serif;color:var(--mut)}
.ov-cal thead th{font-weight:500;text-align:center;min-width:22px}
.ov-cal thead th span{display:block;font-size:10px}
.ov-cal thead th.ov-today{color:var(--ink);font-weight:700}
.ov-cal tbody th{text-align:left;white-space:nowrap;padding-right:10px;font:600 12.5px Inter,sans-serif;color:var(--ink);position:sticky;left:0;background:#fff}
.ov-cal td{padding:0}
.ov-cal td i,.ov-legend i{display:block;width:22px;height:26px;border-radius:4px;position:relative}
.ov-legend{display:flex;flex-wrap:wrap;gap:14px;margin:12px 0 0;font:500 12px Inter,sans-serif;color:var(--mut)}
.ov-legend span{display:inline-flex;align-items:center;gap:6px}
.ov-legend i{width:12px;height:12px;border-radius:3px}
.ov-booked{background:#2F5D8A}
.ov-owner{background:#8C6D3A}
.ov-maint{background:#D9A441}
.ov-blocked{background:#B9B6AE}
.ov-open{background:var(--soft);box-shadow:inset 0 0 0 1px var(--rule)}
.ov-in::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;border-radius:4px 0 0 4px;background:var(--navy)}
.ov-list{list-style:none;margin:6px 0 0;padding:0}
.ov-list li{display:flex;gap:14px;padding:9px 0;border-top:1px solid var(--rule);font:500 14px Inter,sans-serif;color:var(--body)}
.ov-list li:first-child{border-top:0}
.ov-list b{flex:0 0 7.5rem;color:var(--ink);font-weight:600}
.ov-done li{color:var(--mut)}
.ov-sub{margin-top:18px}
`
