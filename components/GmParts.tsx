'use client'
// The GM dashboard's building blocks (components/GmHome.tsx draws the page with them): a KPI tile, the
// KPI table with its target column, a table that sorts on a header click, the fact rows, and the
// listing and onboarding tables. Presentation only: every number arrives already read (lib/gm-kpis.ts).
import { useState, type ReactNode } from 'react'
import { Tag } from '@/components/lean'
import { fmtValue, fmtDelta, type KpiRow } from '@/lib/gm-kpis'
import { daysText, type ListingRow, type OnboardRow } from '@/lib/gm-home-core'

export const fmtDay = (iso: string | null): string => {
  if (!iso) return '—'
  const t = Date.parse(iso.length === 10 ? iso + 'T12:00:00Z' : iso)
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '—'
}
export const chip = (on: boolean) => 'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12.5px] font-semibold whitespace-nowrap disabled:opacity-40 ' + (on ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-line hover:text-ink hover:border-ink/40')
const trendCls = (t: KpiRow['trend']) => (t === 1 ? 'text-emerald-700' : t === -1 ? 'text-rose-700' : 'text-muted')

/** The change beside a value: green when it moved the good way, rose the bad way, grey when there is no good way. */
export function Change({ row, words }: { row: KpiRow; words?: string }) {
  if (row.delta == null) return null
  return <span className="whitespace-nowrap"><span className={'font-semibold ' + trendCls(row.trend)}>{fmtDelta(row, row.delta)}</span>{words ? <span className="text-muted"> {words}</span> : null}</span>
}

/** On target / off target, as a dot and words. Nothing when there is no target. */
export function TargetMark({ row }: { row: KpiRow }) {
  if (row.target == null) return null
  const t = fmtValue(row.fmt, row.target)
  if (row.status === 'none') return <span className="text-muted whitespace-nowrap" title="A guide: shown, not scored">target {t}</span>
  const on = row.status === 'on'
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={on ? 'On target' : 'Off target'}>
      <span className={'inline-block w-2 h-2 rounded-full ' + (on ? 'bg-emerald-500' : 'bg-rose-500')} />
      <span className={on ? 'text-muted' : 'text-rose-700 font-semibold'}>target {t}</span>
    </span>
  )
}

/** One headline KPI. The whole tile opens the page the number comes from. */
export function Tile({ row, loading, words }: { row: KpiRow; loading: boolean; words: string }) {
  const wait = row.value == null ? (row.hidden ? 'hidden' : loading ? '…' : '—') : null
  return (
    <a href={row.href} title={row.hint + (row.hidden ? ' (amounts are hidden for you)' : '')} className="block min-w-0 rounded-2xl border border-line bg-white px-3.5 py-3 hover:border-ink/30">
      <div className="text-[10.5px] uppercase tracking-wider text-muted font-semibold truncate">{row.label}</div>
      <div className={'leading-tight font-bold tabular-nums text-ink mt-1 whitespace-nowrap ' + (wait === 'hidden' ? 'text-[15px] text-muted font-semibold' : 'text-[24px]')}>{wait ?? fmtValue(row.fmt, row.value)}</div>
      <div className="text-[11.5px] mt-0.5 min-h-[17px] truncate">{wait ? null : <Change row={row} words={row.ranged ? words : undefined} />}</div>
      <div className="text-[11.5px] min-h-[17px] truncate">{wait ? null : <TargetMark row={row} />}</div>
    </a>
  )
}

export function Th({ children, right, onClick, on, title }: { children?: ReactNode; right?: boolean; onClick?: () => void; on?: boolean; title?: string }) {
  return (
    <th className={'px-3.5 py-2 font-semibold whitespace-nowrap' + (right ? ' text-right' : '')} title={title}>
      {onClick ? <button type="button" onClick={onClick} className={'uppercase tracking-wider hover:text-ink ' + (on ? 'text-ink' : '')}>{children}{on ? ' ↓' : ''}</button> : children}
    </th>
  )
}
export const BOX = 'rounded-2xl border border-line bg-white overflow-x-auto'
export const TABLE = 'w-full text-[13px]'
export const THEAD = 'text-left text-[10.5px] uppercase tracking-wider text-muted border-b border-line'
export const TR = 'border-b border-line/60 last:border-0'

/**
 * THE KPI TABLE: one KPI per line — what it is, the value, the change against the previous period,
 * the target, and the page behind it. With `editing` on, the target column is a box to type in; a
 * target saves when the box is left or Enter is pressed, and an empty box clears it.
 */
export function KpiTable({ rows, loading, words, editing, onTarget, saving }: {
  rows: KpiRow[]; loading: boolean; words: string; editing: boolean
  onTarget: (key: string, value: string) => void; saving: string | null
}) {
  return (
    <div className={BOX}>
      <table className={TABLE}>
        <thead><tr className={THEAD}><Th>KPI</Th><Th right>Value</Th><Th right title={'The change ' + words}>Change</Th><Th right title="Your target for this KPI">Target</Th><Th /></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.key} className={TR}>
              <td className="px-3.5 py-2">
                <div className="font-semibold text-ink">{r.label}{!r.ranged ? <span className="ml-2 text-[11px] font-normal text-muted" title="A count as of now: it does not follow the date range">now</span> : null}</div>
                <div className="text-[12px] text-muted">{r.hint}</div>
              </td>
              <td className="px-3.5 py-2 text-right tabular-nums font-semibold text-ink whitespace-nowrap text-[15px]">{r.hidden ? <span className="text-[12px] font-normal text-muted">hidden</span> : r.value == null ? (loading ? '…' : '—') : fmtValue(r.fmt, r.value)}</td>
              <td className="px-3.5 py-2 text-right tabular-nums whitespace-nowrap" title={r.prev != null ? 'Previous period: ' + fmtValue(r.fmt, r.prev) : r.ranged ? 'This board does not give a previous period for this number' : 'A count as of now has no previous period'}>
                {r.delta != null ? <Change row={r} /> : <span className="text-muted">—</span>}
              </td>
              <td className="px-3.5 py-2 text-right whitespace-nowrap text-[12.5px]">
                {editing && !r.hidden
                  ? <input key={r.key + ':' + (r.target ?? '')} defaultValue={r.target ?? ''} inputMode="decimal" disabled={saving === r.key} placeholder={r.fmt === 'pct' ? '%' : r.fmt === 'money' ? '$' : 'target'}
                      aria-label={'Target for ' + r.label} title={r.better === 'down' ? 'On target when the value is at or under this' : r.better === 'up' ? 'On target when the value is at or above this' : 'Shown beside the value; not scored'}
                      onBlur={e => { const v = e.currentTarget.value.trim(); if (v !== String(r.target ?? '')) onTarget(r.key, v) }}
                      onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur() }}
                      className="w-24 rounded-lg border border-line bg-white px-2 py-1 text-right text-[13px] tabular-nums text-ink" />
                  : r.target != null ? <TargetMark row={r} /> : <span className="text-muted">—</span>}
              </td>
              <td className="px-3.5 py-2 text-right"><a href={r.href} title="Open the page this number comes from" className="text-[12.5px] font-semibold text-brand-700 hover:underline whitespace-nowrap">Open →</a></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export type Col<T> = { key: string; label: string; right?: boolean; title?: string; sort?: (r: T) => number | string; cell: (r: T) => ReactNode }

/** A plain table that sorts on a header click (largest first; click again for the reverse). */
export function SortTable<T>({ cols, rows, rowKey, initial, empty }: { cols: Col<T>[]; rows: T[]; rowKey: (r: T) => string; initial?: string; empty?: string }) {
  const [by, setBy] = useState<string>(initial || '')
  const [up, setUp] = useState(false)
  const col = cols.find(c => c.key === by && c.sort)
  const sorted = col ? rows.slice().sort((a, b) => {
    const x = col.sort!(a), y = col.sort!(b)
    const c = typeof x === 'number' && typeof y === 'number' ? y - x : String(x).localeCompare(String(y))
    return up ? -c : c
  }) : rows
  if (!rows.length) return <div className="rounded-2xl border border-line bg-white px-4 py-3 text-[13px] text-muted">{empty || 'Nothing to show for this range.'}</div>
  return (
    <div className={BOX}>
      <table className={TABLE}>
        <thead><tr className={THEAD}>{cols.map(c => <Th key={c.key} right={c.right} title={c.title} on={by === c.key} onClick={c.sort ? () => { if (by === c.key) setUp(!up); else { setBy(c.key); setUp(false) } } : undefined}>{c.label}</Th>)}</tr></thead>
        <tbody>{sorted.map(r => <tr key={rowKey(r)} className={TR}>{cols.map(c => <td key={c.key} className={'px-3.5 py-2 ' + (c.right ? 'text-right tabular-nums whitespace-nowrap' : '')}>{c.cell(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

/** A fact inside a line: the number in ink, its words in grey. */
export function Fact({ v, children, rose }: { v: ReactNode; children: ReactNode; rose?: boolean }) {
  return <span className="whitespace-nowrap"><span className={'font-semibold tabular-nums ' + (rose ? 'text-rose-700' : 'text-ink')}>{v}</span> <span className="text-muted">{children}</span></span>
}
/** One line: a name, its facts (they wrap, nothing is cut off), and the one link. */
export function Row({ name, lead, href, hint, wide, children }: { name: ReactNode; lead?: ReactNode; href: string; hint: string; wide?: boolean; children?: ReactNode }) {
  return (
    <li className="flex items-baseline gap-x-3 gap-y-1 px-3.5 sm:px-4 py-2.5">
      {lead}
      <span className={'shrink-0 text-[13.5px] font-semibold text-ink ' + (wide ? 'w-[11rem] sm:w-52' : 'w-[7.5rem] sm:w-36')}>{name}</span>
      <span className="flex-1 min-w-0 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px]">{children}</span>
      <a href={href} title={hint} className="shrink-0 text-[12.5px] font-semibold text-brand-700 hover:underline whitespace-nowrap">Open →</a>
    </li>
  )
}
export const LIST = 'rounded-2xl border border-line bg-white divide-y divide-line/70'

export function ListingsTable({ rows }: { rows: ListingRow[] }) {
  return (
    <div className={BOX}>
      <table className={TABLE}>
        <thead><tr className={THEAD}><Th>Listing</Th><Th>Building</Th><Th>Created</Th><Th>Status</Th><Th right>First booking</Th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id} className={TR}>
              <td className="px-3.5 py-2 font-semibold whitespace-nowrap"><a href={'/listings/' + r.id} title="Open the unit page" className="text-ink hover:text-brand-700 hover:underline">{r.name}</a></td>
              <td className="px-3.5 py-2 text-muted whitespace-nowrap">{r.building}{r.market ? ' · ' + r.market : ''}</td>
              <td className="px-3.5 py-2 whitespace-nowrap"><span className="tabular-nums">{daysText(r.age)}</span> <span className="text-muted">· {fmtDay(r.createdAt)}</span></td>
              <td className="px-3.5 py-2">
                {r.state === 'live'
                  ? <span><span className="font-semibold text-ink">Live</span> <span className="text-muted">{r.why.replace(/^On /, 'on ')}</span></span>
                  : <span><Tag tone="rose" title={r.why}>Not live</Tag> <span className="text-muted">{r.why}</span></span>}
              </td>
              <td className="px-3.5 py-2 text-right tabular-nums whitespace-nowrap" title={r.firstBookingAt ? 'First confirmed booking made ' + fmtDay(r.firstBookingAt) : 'No confirmed booking yet'}>
                {r.toFirstBooking == null ? <span className="text-muted">none yet</span> : r.toFirstBooking === 0 ? 'same day' : 'after ' + daysText(r.toFirstBooking)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function OnboardTable({ rows }: { rows: OnboardRow[] }) {
  return (
    <div className={BOX}>
      <table className={TABLE}>
        <thead><tr className={THEAD}><Th>Owner</Th><Th>Home</Th><Th>Stage</Th><Th>Live date</Th><Th>Still needed</Th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.code} className={TR}>
              <td className="px-3.5 py-2 font-semibold whitespace-nowrap">{r.owner}</td>
              <td className="px-3.5 py-2 text-muted whitespace-nowrap">{r.property || '—'}{r.units > 1 ? ` · ${r.units} units` : ''}</td>
              <td className="px-3.5 py-2 whitespace-nowrap" title={r.daysOpen != null ? `Open ${daysText(r.daysOpen)}` + (r.quietDays ? `, last touched ${daysText(r.quietDays)} ago` : '') : undefined}>{r.stage} <span className="text-muted">· {daysText(r.daysOpen)}</span></td>
              <td className="px-3.5 py-2 whitespace-nowrap">
                {r.liveDate
                  ? r.late
                    ? <span>{fmtDay(r.liveDate)} <Tag tone="rose" title="The live date has passed and the home is not live">{daysText(Math.abs(r.daysToLive || 0))} past</Tag></span>
                    : <span>{fmtDay(r.liveDate)} <span className="text-muted">· {r.daysToLive === 0 ? 'today' : 'in ' + daysText(r.daysToLive)}</span></span>
                  : <span className="text-muted">not set</span>}
              </td>
              <td className="px-3.5 py-2 text-muted">{r.missing.length ? r.missing.join(', ') : 'Nothing'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
