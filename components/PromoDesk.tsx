'use client'
// NEW BOOKINGS ON A PROMOTION, on the Listing desk (Jon, 2026-12-22: "promotions that are being applied
// to bookings in the future that are new … to flag it so that we can make sure to capture these
// promotions"). One line per promotion, its bookings inside; "We want it" or "Opt out" on the whole
// promotion or on one booking. This bar opens by itself only while a booking is waiting for an answer.
// Rules: lib/promo-desk-rules.ts. An answer changes nothing in Guesty or on a booking site.
import { useState } from 'react'
import { LeanSection, LeanList, LeanRow, LeanEmpty, Tag } from '@/components/lean'
import { whereToOptOut, type Answer, type PromoGroup, type PromoView } from '@/lib/promo-desk-rules'

export const PROMO_TITLE = 'New bookings on a promotion'
export type PromoAsk = { ids: string[]; v?: Answer | null; done?: boolean }
const main = 'inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1 text-[12px] font-bold hover:opacity-90 shrink-0 disabled:opacity-50'
const ghost = 'lh-quiet inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-1 text-[12px] font-semibold text-ink hover:border-ink/40 shrink-0 disabled:opacity-50'
const link = 'text-[11.5px] font-semibold text-muted hover:text-ink disabled:opacity-50'
const usd0 = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const day = (ymd: string) => /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''
const who = (email: string) => email.split('@')[0]
const bookings = (n: number) => n + (n === 1 ? ' booking' : ' bookings')

function pcts(g: PromoGroup): string {
  const xs = g.lines.map(l => l.pct).filter((p): p is number => p != null)
  if (!xs.length) return ''
  const a = Math.min(...xs), b = Math.max(...xs)
  return a === b ? a + '% off' : a + ' to ' + b + '% off'
}

export function PromoDesk({ view, onAnswer }: { view: PromoView; onAnswer?: (x: PromoAsk) => Promise<string | null> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [last, setLast] = useState<{ ids: string[]; text: string } | null>(null)
  const send = async (x: PromoAsk, text: string, undo = true) => {
    if (!onAnswer || busy) return
    setBusy(true); setErr('')
    const e = await onAnswer(x)
    setBusy(false)
    if (e) { setErr(e); return }
    setLast(undo ? { ids: x.ids, text } : null)
  }
  const keep = (ids: string[], what: string) => send({ ids, v: 'keep' }, 'Kept ' + what + '.')
  const out = (ids: string[], what: string) => send({ ids, v: 'optout' }, 'Moved ' + what + ' to the opt-out list below.')
  const open = view.waiting > 0 || !!last || !!err
  return (
    <LeanSection key={open ? 'open' : 'shut'} fold={open ? 'open' : 'closed'} title={PROMO_TITLE} n={view.waiting} tone={view.waiting ? 'rose' : undefined}
      right={<span className="text-[11px] text-muted">{view.waiting ? (view.off ? usd0(view.off) + ' off · ' : '') + 'not arrived yet, made in the last 30 days' : view.optouts.length ? view.optouts.length + ' to opt out' : 'every one has been looked at'}</span>}>
      {err && <p role="alert" className="mb-1.5 px-1 text-[12px] font-semibold text-rose-700">{err}</p>}
      {last && <p role="status" className="mb-1.5 px-1 text-[12px] text-ink">{last.text} <button className={link} disabled={busy} onClick={() => send({ ids: last.ids, v: null }, '', false)}>Undo</button></p>}
      {view.groups.length === 0 ? <LeanEmpty>No new booking on a promotion is waiting for an answer.</LeanEmpty> : (
        <LeanList>
          {view.groups.map(g => {
            const ids = g.lines.map(l => l.id), what = g.channel + ' ' + g.promo + ' on ' + bookings(ids.length)
            return (
              <LeanRow key={g.key} tint={g.back ? 'rose' : g.isNew ? 'amber' : undefined}
                name={g.channel + ' · ' + g.promo}
                meta={[bookings(ids.length), pcts(g), g.off ? usd0(g.off) + ' off' : ''].filter(Boolean).join(' · ')}
                tags={g.back ? <Tag tone="rose" title="Somebody marked this opted out on these listings, and a booking made after that still has it">still on after opting out</Tag>
                  : g.isNew ? <Tag tone="amber" title="No booking carried this promotion before this week">first time we see it</Tag>
                  : g.said ? <Tag title={'Last answer: ' + who(g.said.by) + ', ' + day(g.said.day)}>{g.said.v === 'keep' ? 'kept before' : 'opted out before'}</Tag> : undefined}
                actions={onAnswer ? <>
                  <button className={ghost} disabled={busy} title={'We do not want it: adds it to the opt-out list, to switch off ' + whereToOptOut(g.channel)} onClick={() => out(ids, what)}>Opt out</button>
                  <button className={main} disabled={busy} title="We want this promotion on these bookings. The next booking on it still shows here." onClick={() => keep(ids, what)}>We want it</button>
                </> : undefined}>
                <ul className="space-y-1.5 px-1 py-1 text-[12px]">
                  {g.lines.map(l => (
                    <li key={l.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <a href={'https://app.guesty.com/reservations/' + l.id + '/summary'} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink hover:underline">{l.unit}</a>
                      <span className="text-muted">booked {day(l.booked)} · arrives {day(l.checkIn)} · {l.nights} {l.nights === 1 ? 'night' : 'nights'}</span>
                      {l.back && <span className="font-semibold text-rose-700">opted out here before</span>}
                      <span className="ml-auto flex items-baseline gap-2.5">
                        {l.off != null && <span className="tabular-nums text-ink">{l.pct != null ? l.pct + '% · ' : ''}−{usd0(l.off)}</span>}
                        {onAnswer && g.lines.length > 1 && <>
                          <button className={link} disabled={busy} title="We want it on this booking" onClick={() => keep([l.id], g.promo + ' on ' + l.unit)}>Keep</button>
                          <button className={link} disabled={busy} title="We do not want it on this listing" onClick={() => out([l.id], g.promo + ' on ' + l.unit)}>Opt out</button>
                        </>}
                      </span>
                    </li>
                  ))}
                </ul>
              </LeanRow>
            )
          })}
        </LeanList>
      )}
      {view.optouts.length > 0 && (
        <div className="mt-2">
          <p className="px-1 pb-1 pt-1.5 text-[12px] font-semibold text-ink">To opt out on the booking site ({view.optouts.length})</p>
          <LeanList>
            {view.optouts.map(o => (
              <LeanRow key={'o:' + o.key} tint="amber" name={o.channel + ' · ' + o.promo}
                meta={o.units.slice(0, 3).join(', ') + (o.units.length > 3 ? ' and ' + (o.units.length - 3) + ' more' : '')}
                actions={onAnswer ? <>
                  <button className={ghost} disabled={busy} title="Take the answer back: these bookings go back on the list above" onClick={() => send({ ids: o.ids, v: null }, '', false)}>Put back</button>
                  <button className={main} disabled={busy} title="It is switched off on the booking site" onClick={() => send({ ids: o.ids, done: true }, '', false)}>Done</button>
                </> : undefined}>
                <p className="text-[12.5px] text-ink/85">Switch it off {whereToOptOut(o.channel)}, then press Done. Lighthouse cannot do it for you. Bookings already made keep their price.</p>
                <p className="text-[12.5px] text-ink/85">{o.units.join(' · ')}</p>
                <p className="text-[11.5px] text-muted">{who(o.by)}, {day(o.day)}</p>
              </LeanRow>
            ))}
          </LeanList>
        </div>
      )}
      <p className="mt-1.5 px-1 text-[11.5px] text-muted">Read every hour off each booking{view.error ? ' (the last read failed, so this is the one before it)' : ''}. Booking.com does not send its promotions, and Expedia sends the name without the amount. Direct bookings and length-of-stay discounts are left out.</p>
    </LeanSection>
  )
}
