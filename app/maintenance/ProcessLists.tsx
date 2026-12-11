// GUS'S PROCESS LISTS ON /maintenance (Jon, 2026-12-11: "Yes, all of it" — the task-process audit). Four short lists
// under the triage, each a decision for the ops managers, never an automatic action:
//   Decide: owner + date   repairs the trip sweep stopped moving (moved twice, or past their type's deadline)
//   Needs close-out        finished reactive tasks missing a photo, time or a cost line; close-out rate per person, 7 days
//   Deleted this week      planned, deep clean, inspection and guest-reported tasks deleted (cancel with a reason instead)
//   Stale 30+ days         open reactive tasks with no update in 30 days, by market: close, merge or date them
import { LeanList, LeanRow, LeanEmpty, Tag } from '@/components/lean'
import type { Lists } from '@/lib/maintenance-lists'
import { TYPE_LABEL } from '@/lib/task-types'

const bz = (id: string) => 'https://app.breezeway.io/task/' + encodeURIComponent(id)
const typeTone = (t: string | null) => (t === 'safety' ? 'rose' : t === 'guest' ? 'amber' : 'slate') as any
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '')

function H({ id, title, sub }: { id: string; title: string; sub: string }) {
  return <div id={id} className="mt-6 px-1"><p className="text-[13.5px] font-semibold">{title}</p><p className="text-[11.5px] text-muted">{sub}</p></div>
}

export function ProcessLists({ lists }: { lists: Lists | null }) {
  if (!lists) return null
  const { escalations, closeOut, rates, deleted, stale } = lists
  return (
    <div className="mt-2">
      <H id="decide" title={`Decide: owner + date (${escalations.length})`} sub="Repairs Lighthouse stopped moving: moved twice, or past their deadline (Safety same day, Guest 24 h, Repair 7 days, Cosmetic 30 days)." />
      {escalations.length ? <LeanList>{escalations.slice(0, 25).map(e => (
        <LeanRow key={e.id} name={<a href={bz(e.id)} target="_blank" rel="noreferrer" className="hover:underline">{e.name}</a>} meta={[e.unit, e.market, e.assignees[0] || 'Unassigned'].join(' · ')}
          tags={<>{e.type ? <Tag tone={typeTone(e.type)}>{TYPE_LABEL[e.type]}</Tag> : null}<Tag tone="rose" title="Why it needs a decision">{e.why}</Tag></>} />
      ))}</LeanList> : <LeanEmpty>Nothing waiting on an owner and a date.</LeanEmpty>}

      <H id="closeout" title={`Needs close-out (${closeOut.length})`} sub="Finished in the last 7 days without a photo, logged time, or a cost line (or a “no cost” note). These feed the Billing Engineer drafts." />
      {closeOut.length ? <LeanList>{closeOut.slice(0, 25).map(c => (
        <LeanRow key={c.id} name={<a href={bz(c.id)} target="_blank" rel="noreferrer" className="hover:underline">{c.name}</a>} meta={[c.unit, c.market, c.assignees[0], 'finished ' + c.finished.slice(5)].join(' · ')}
          tags={<>{c.missing.map(m => <Tag key={m} tone="amber">No {m}</Tag>)}</>} />
      ))}</LeanList> : <LeanEmpty>Every finished repair this week is closed out.</LeanEmpty>}
      {rates.length ? (
        <p className="px-1 pt-2 text-[12px] text-muted">Close-out rate, 7 days: {rates.slice(0, 12).map(r => `${r.person} ${r.rate}% (${r.closed}/${r.finished})`).join(' · ')}</p>
      ) : null}

      <H id="deleted" title={`Deleted this week (${deleted.length})`} sub="Planned, deep clean, inspection and guest-reported tasks deleted in Breezeway in the last 7 days. Cancel with a reason instead of deleting." />
      {deleted.length ? <LeanList>{deleted.slice(0, 25).map(d => (
        <LeanRow key={d.id} name={d.name} meta={[d.unit, d.market, d.deletedAt ? 'deleted ' + day(d.deletedAt) : '', d.by ? 'by ' + d.by : ''].filter(Boolean).join(' · ')} tags={<Tag>Deleted</Tag>} />
      ))}</LeanList> : <LeanEmpty>No planned or guest-reported work was deleted this week.</LeanEmpty>}

      <H id="stale" title={`Stale 30+ days (${stale.length})`} sub="Open repairs with no update in 30 days, by market. Ops managers decide: close, merge or give it a date. Nothing is closed automatically." />
      {stale.length ? <LeanList>{stale.slice(0, 40).map(s => (
        <LeanRow key={s.id} name={<a href={bz(s.id)} target="_blank" rel="noreferrer" className="hover:underline">{s.name}</a>} meta={[s.market, s.unit, s.assignees[0] || 'Unassigned'].join(' · ')}
          tags={<>{s.type ? <Tag tone={typeTone(s.type)}>{TYPE_LABEL[s.type]}</Tag> : null}<Tag tone="amber">{s.days}d</Tag></>} />
      ))}</LeanList> : <LeanEmpty>No repair has sat 30 days without an update.</LeanEmpty>}
    </div>
  )
}
