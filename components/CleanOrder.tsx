'use client'
// CLEAN ORDER PER CLEANER (Jon 12-30: "by default shouldn't have an order, but you should be able to order cleans if you
// want"). One market, one day, each cleaner's cleans as Breezeway has them. No numbers until a supervisor presses
// "Set an order" for a cleaner: it starts from the suggested order (Hazel's rules, lib/clean-order-rules), each clean
// can move up or down, and every change is saved at once. "Turn off" goes back to no order.
// ?date=YYYY-MM-DD&market=Miami|Broward|North.
import { useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronUp, ChevronDown } from 'lucide-react'
import { suggestOrder, applyOrder, reasonOf, moveIn, tierOf, entryKey, type OrderClean } from '@/lib/clean-order-rules'

const NAVY = '#0A175F', SAND = '#F3EADB', SLATE = '#6D7480'
const MARKETS = ['Miami', 'Broward', 'North']
const mkLabel = (m: string) => (m === 'North' ? 'Palm Beach' : m)
type C = OrderClean & { assignedNames?: string[]; vendor?: string | null; movedTo?: string | null; market: string }
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const dayLabel = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })
const tidy = (n: string) => String(n || '').trim().replace(/\s+/g, ' ')

export function CleanOrder() {
  const sp = useSearchParams(), router = useRouter()
  const qd = sp.get('date') || '', qm = sp.get('market') || ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : todayET()
  const market = MARKETS.includes(qm) ? qm : 'Miami'
  const [cleans, setCleans] = useState<C[] | null>(null)
  const [orders, setOrders] = useState<Record<string, string[]>>({})
  const [mine, setMine] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    let dead = false
    setCleans(null); setErr(null); setMsg(null)
    Promise.all([
      fetch(`/api/schedule?view=day&date=${date}`, { cache: 'no-store' }).then(r => r.json()),
      fetch(`/api/schedule/clean-order?date=${date}`, { cache: 'no-store' }).then(r => r.json()),
    ]).then(([s, o]) => {
      if (dead) return
      if (!o?.ok) { setErr(o?.error === 'not allowed' ? 'Setting an order needs Scheduler edit access.' : o?.error || 'Could not load.'); return }
      const day = (s?.days || []).find((d: any) => d.date === date) || (s?.days || [])[0]
      setCleans(((day?.markets?.[market] || []) as C[]).filter(c => !c.vendor && !c.movedTo))
      setOrders(o.orders || {}); setMine(o.markets || [])
    }).catch(() => { if (!dead) setErr('Could not load.') })
    return () => { dead = true }
  }, [date, market])
  const go = (dt: string, mk: string) => router.replace(`/schedule/clean-order?date=${dt}&market=${mk}`)
  const byCleaner = useMemo(() => {
    const m = new Map<string, C[]>()
    for (const c of cleans || []) { const n = tidy((c.assignedNames || [])[0] || ''); if (!n) continue; if (!m.has(n)) m.set(n, []); (m.get(n) as C[]).push(c) }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [cleans])
  const canEdit = mine.includes(market)

  async function save(cleaner: string, ids: string[] | null) {
    const key = entryKey(market, cleaner)
    setSaving(key); setMsg(null)
    try {
      const j = await fetch('/api/schedule/clean-order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date, market, cleaner, ids }) }).then(r => r.json())
      if (!j?.ok) { setMsg(j?.error || 'Could not save.'); return }
      setOrders(prev => { const n = { ...prev }; if (ids) n[key] = ids; else delete n[key]; return n })
    } catch { setMsg('Could not save.') } finally { setSaving(null) }
  }

  return (
    <div className="max-w-3xl">
      <header className="mb-4">
        <p className="text-[11px] uppercase tracking-[0.18em] text-muted font-semibold">Scheduler</p>
        <h1 className="text-2xl font-bold text-ink mt-1 tracking-tight">Clean order · {mkLabel(market)} · {dayLabel(date)}</h1>
        <p className="text-[13px] text-muted mt-1">No order is set unless you set one. Press &ldquo;Set an order&rdquo; on a cleaner to start from the suggested order: anything in progress, then empty units with a guest arriving, other empty units, same-day turns, cleans with no arrival today, and late checkouts last. Move any clean up or down; it saves as you go.</p>
      </header>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button onClick={() => go(addDays(date, -1), market)} className="h-8 rounded-lg border border-line bg-white px-2.5 text-[12.5px]">Previous day</button>
        <input type="date" value={date} onChange={e => e.target.value && go(e.target.value, market)} className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px]" />
        <button onClick={() => go(addDays(date, 1), market)} className="h-8 rounded-lg border border-line bg-white px-2.5 text-[12.5px]">Next day</button>
        <div className="ml-auto flex gap-1">{MARKETS.map(m => <button key={m} onClick={() => go(date, m)} className="h-8 rounded-lg px-3 text-[12.5px] font-semibold" style={m === market ? { background: NAVY, color: '#fff' } : { background: SAND, color: NAVY }}>{mkLabel(m)}</button>)}</div>
      </div>
      {msg && <p role="status" className="mb-3 rounded-xl p-2.5 text-[12.5px]" style={{ background: SAND, color: NAVY }}>{msg}</p>}
      {err ? <p className="text-[13px]" style={{ color: SLATE }}>{err}</p> : !cleans ? <p className="text-[13px] text-muted">Loading…</p> : !byCleaner.length ? <p className="text-[13px] text-muted">No cleans with a cleaner on them yet for this day.</p> : (
        <div className="flex flex-col gap-3">
          {!canEdit && <p className="rounded-xl p-3 text-[12.5px]" style={{ background: SAND, color: NAVY }}>You can see this market, but only its own supervisors can set an order here.</p>}
          {byCleaner.map(([name, list]) => {
            const key = entryKey(market, name)
            const saved = orders[key]
            const { list: shown, byHand } = applyOrder(list, saved)
            const busy = saving === key
            const ids = shown.map(c => c.listingId)
            return (
              <section key={name} className="rounded-2xl border border-line bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[14px] font-semibold text-ink">{name} <span className="font-normal text-muted">· {list.length} clean{list.length === 1 ? '' : 's'}</span>{byHand ? <span className="ml-2 text-[11px] font-semibold" style={{ color: NAVY }}>Order set</span> : null}</h3>
                  {canEdit && (byHand
                    ? <div className="flex gap-1.5">
                        <button disabled={busy} onClick={() => save(name, suggestOrder(list).map(c => c.listingId))} className="h-7 rounded-lg border border-line bg-white px-2.5 text-[12px]">Use suggested order</button>
                        <button disabled={busy} onClick={() => save(name, null)} className="h-7 rounded-lg border border-line bg-white px-2.5 text-[12px]">Turn off</button>
                      </div>
                    : <button disabled={busy} onClick={() => save(name, suggestOrder(list).map(c => c.listingId))} className="h-7 rounded-lg px-2.5 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Set an order</button>)}
                </div>
                <ul className="mt-2 divide-y divide-[#EEF0F4]">
                  {shown.map((c, i) => {
                    const done = tierOf(c) === 9
                    return (
                      <li key={c.listingId} className={'flex items-center gap-2 py-1.5 text-[13px]' + (done ? ' opacity-50' : '')}>
                        {byHand ? <span className="w-6 shrink-0 text-right font-bold tabular-nums" style={{ color: NAVY }}>{i + 1}</span> : null}
                        <span className="min-w-0 flex-1 text-ink">{c.unit}{byHand ? <span className="text-muted"> · {reasonOf(c).en}</span> : null}</span>
                        {byHand && canEdit ? <span className="flex shrink-0 gap-0.5">
                          <button aria-label={`Move ${c.unit} up`} disabled={busy || i === 0} onClick={() => save(name, moveIn(ids, c.listingId, -1))} className="h-7 w-7 rounded-md border border-line bg-white inline-flex items-center justify-center disabled:opacity-30"><ChevronUp size={14} /></button>
                          <button aria-label={`Move ${c.unit} down`} disabled={busy || i === shown.length - 1} onClick={() => save(name, moveIn(ids, c.listingId, 1))} className="h-7 w-7 rounded-md border border-line bg-white inline-flex items-center justify-center disabled:opacity-30"><ChevronDown size={14} /></button>
                        </span> : null}
                      </li>)
                  })}
                </ul>
              </section>)
          })}
        </div>)}
    </div>
  )
}
