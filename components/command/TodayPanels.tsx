'use client'
// TODAY = THE GUEST TEAM'S HOME (Jon 2026-12-17, board 8 on the rebrand canvas). Three pieces the Today tiles use:
//   · CsStrip      "How we're doing today": first reply time, messages answered, missed calls returned, glitches
//                  closed + avg close, unpaid balance, welcome calls done. White tiles on sand, one KPI style.
//   · ReviewDesk   the Reviews panel: list on the left, the review and its drafted reply on the right. Send reply
//                  posts through /api/reviews/reply (the Reviews page's path). Always a person's press of Send.
//   · ThreadDesk   the Messages and Missed calls panels: list on the left, the live thread on the right with the
//                  inbox's own reply box (MessageThread / PhoneThread), so the team answers without leaving Today.
// Real data only: a number with no source says "Not tracked yet". Pillar: Absolute clarity (and Better guest experience).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Loader2, X, Send, Scissors, SkipForward, Sparkles, Phone } from 'lucide-react'
import { MessageThread } from '@/components/MessageThread'
import { PhoneThread } from '@/components/PhoneThread'
import { useCachedFetch, invalidateCache } from '@/lib/swr'
import type { CsKpis } from '@/lib/today-cs-kpis'
import { unitLabel } from '@/lib/segments'

export const LABEL = 'text-[11px] font-semibold uppercase tracking-[0.14em] text-muted'
const PRIMARY = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-4 rounded-full bg-brand-800 text-white text-[12.5px] font-semibold hover:bg-brand-700 disabled:opacity-50'
const OUTLINE = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 rounded-full border border-line bg-white text-ink text-[12.5px] font-semibold hover:border-ink/40 disabled:opacity-50'

// ── "How we're doing today" ───────────────────────────────────────────────────────────────────────
type CsTile = { key: string; label: string; value: string | null; sub: string; alert?: boolean }
// ONE KPI STYLE (Mia 12-17): number 28/700 navy (red only for "now", slate when there is nothing), label sentence
// case 14/600 slate that wraps, one meta line. Used by the strip, the main board tiles and the small tiles.
export const KPI_NUM = 'text-[28px] font-bold leading-none tabular-nums '
export const KPI_LABEL = 'mt-1.5 text-[14px] font-semibold text-slate-600 leading-snug'
export const KPI_META = 'mt-0.5 text-[12px] text-muted leading-snug'

export function CsStrip({ unpaid, welcome }: { unpaid: { owed: number; n: number; arrivingToday: number } | null; welcome: { done: number; total: number } | null }) {
  const q = useCachedFetch<{ ok?: boolean; kpis?: CsKpis; error?: string }>('/api/kpis/today', { ttl: 120_000 })
  const k = q.data?.ok ? q.data.kpis : null
  const reading = !q.data && !q.error
  const tiles: CsTile[] = []
  const nt = 'Not tracked yet'
  if (!k || k.answered) {
    tiles.push({ key: 'first', label: 'First reply time', value: k ? (k.firstReplyMin == null ? null : k.firstReplyMin < 60 ? k.firstReplyMin + ' min' : (Math.round(k.firstReplyMin / 6) / 10) + ' h') : null, sub: k ? (k.firstReplyMin == null ? 'no replies yet today' : 'median today · a person replying') : '' })
    tiles.push({ key: 'answered', label: 'Messages answered', value: k?.answered ? k.answered.done + ' / ' + k.answered.total : null, sub: k?.answered ? (k.answered.total - k.answered.done > 0 ? (k.answered.total - k.answered.done) + ' still waiting' : 'all answered') : '' })
  }
  if (!k || k.missedReturned) {
    const m = k?.missedReturned
    tiles.push({ key: 'missed', label: 'Missed calls returned', value: m ? m.done + ' of ' + m.total : null, sub: m ? (m.total - m.done > 0 ? (m.total - m.done) + ' not called back' : m.total ? 'all called back' : 'no missed calls') : '', alert: !!m && m.total - m.done > 0 })
  }
  if (!k || k.glitchesClosed) {
    const g = k?.glitchesClosed
    tiles.push({ key: 'glitches', label: 'Glitches closed', value: g ? String(g.n) : null, sub: g ? (g.avgHours == null ? (g.n ? 'avg close not tracked yet' : 'none closed yet today') : 'avg ' + (g.avgHours < 1 ? Math.round(g.avgHours * 60) + 'm' : g.avgHours + 'h') + ' to close') : '' })
  }
  if (unpaid) tiles.push({ key: 'unpaid', label: 'Unpaid balance', value: '$' + Math.round(unpaid.owed).toLocaleString('en-US'), sub: unpaid.n ? unpaid.n + (unpaid.n === 1 ? ' reservation' : ' reservations') + (unpaid.arrivingToday ? ' · ' + unpaid.arrivingToday + ' to collect today' : '') : 'nothing owed', alert: unpaid.arrivingToday > 0 })
  if (welcome) tiles.push({ key: 'welcome', label: 'Welcome calls done', value: welcome.done + ' of ' + welcome.total, sub: welcome.total - welcome.done > 0 ? (welcome.total - welcome.done) + ' still to call today' : welcome.total ? 'all called' : 'none due today' })
  if (!tiles.length) return null
  return (
    <section aria-label="How we're doing today" className="mb-5">
      <h3 className={LABEL + ' px-1 mb-2'}>How we&rsquo;re doing today</h3>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
        {tiles.map(t => (
          <div key={t.key} className="bg-white border border-line rounded-2xl px-3.5 py-3 min-w-0">
            <div className={KPI_NUM + (t.alert ? 'text-rose-700' : 'text-brand-800')}>{reading ? '…' : t.value ?? '—'}</div>
            <div className={KPI_LABEL}>{t.label}</div>
            <div className={KPI_META}>{reading ? ' ' : t.value == null && !t.sub ? nt : t.sub || ' '}</div>
          </div>
        ))}
      </div>
      {q.error && !q.data ? <p className="mt-1 px-1 text-[12px] text-muted">Could not read today&rsquo;s numbers.</p> : null}
    </section>
  )
}

// ── a small always-visible tile (IDs & deposits, Recovery calls, Departure cleans…) ──────────────────────
export function SmallTile({ label, sub, value, on, onClick, now, quiet, title }: { label: string; sub: string; value: string; on: boolean; onClick: () => void; now?: boolean; quiet?: boolean; title?: string }) {
  return (
    <button onClick={onClick} aria-pressed={on} title={title}
      className={'text-left rounded-2xl border bg-white px-3.5 py-3 min-w-0 transition ' + (on ? 'border-brand-800 ring-1 ring-brand-800' : 'border-line hover:border-ink/30')}>
      <span className={'block ' + KPI_NUM + (now ? 'text-rose-700' : quiet ? 'text-slate-400' : 'text-brand-800')}>{value.split(' / ')[0]}{value.includes(' / ') ? <span className="text-[16px] font-semibold text-slate-400"> / {value.split(' / ')[1]}</span> : null}</span>
      <span className={'block ' + KPI_LABEL}>{label}</span>
      <span className={'block ' + KPI_META}>{sub}</span>
    </button>
  )
}

// ── the panel frame: navy header, title + count, a line of numbers, "Open <page>", close X ──────────────
export function PanelFrame({ title, count, line, link, extra, onClose, children }: { title: string; count?: string; line?: string; link?: { href: string; label: string } | null; extra?: ReactNode; onClose: () => void; children: ReactNode }) {
  return (
    <>
    {/* PHONE: a bottom sheet over the board (Mia 12-17: the panel opened ~1,500px below the tapped tile). */}
    <div aria-hidden onClick={onClose} className="sm:hidden fixed inset-0 z-40 bg-ink/30" />
    <section className="fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl sm:static sm:z-auto sm:max-h-none sm:overflow-hidden sm:mt-6 sm:rounded-2xl border border-brand-800 bg-white shadow-xl sm:shadow-none" aria-label={title}>
      <header className="sticky top-0 z-10 sm:static bg-brand-800 text-white px-4 sm:px-5 py-3 flex items-center gap-3 flex-wrap">
        <h3 className="text-[15px] font-semibold">{title}{count ? <span className="font-normal text-white/80"> · {count}</span> : null}</h3>
        {line ? <span className="text-[12.5px] text-white/80">{line}</span> : null}
        <span className="ml-auto flex items-center gap-3">
          {extra}
          {link ? <Link href={link.href} prefetch={false} className="text-[12.5px] font-semibold text-white underline underline-offset-2 hover:text-white/85">{link.label}</Link> : null}
          <button onClick={onClose} aria-label={'Close ' + title} className="w-8 h-8 rounded-full border border-white/50 inline-flex items-center justify-center hover:bg-white/10"><X size={14} /></button>
        </span>
      </header>
      {children}
    </section>
    </>
  )
}

// ── Reviews: answer from Today ─────────────────────────────────────────────────────────────────────────
export type DeskReview = { id: string; rating: number | null; channel: string; guest: string; created_at: string; hasReply: boolean; listing_name: string; dismissed?: boolean; content?: string; listingId?: string }
const chName = (c: string) => String(c || '').replace(/airbnb2?/i, 'Airbnb').replace(/bookingcom|booking\.com/i, 'Booking.com').replace(/homeaway|vrbo/i, 'Vrbo') || 'the channel'
const stars = (r: number | null, ch: string) => r == null ? null : /booking/i.test(ch) && r > 5 ? Math.round((r / 2) * 10) / 10 : r
const shortDate = (iso: string) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) } catch { return '' } }

export function ReviewDesk({ reviews, canSend, onPosted }: { reviews: DeskReview[]; canSend: boolean; onPosted: () => void }) {
  const waiting = useMemo(() => reviews.filter(r => !r.hasReply && !r.dismissed)
    .sort((a, b) => (stars(a.rating, a.channel) ?? 9) - (stars(b.rating, b.channel) ?? 9) || Date.parse(a.created_at) - Date.parse(b.created_at)), [reviews])
  const [gone, setGone] = useState<Record<string, true>>({})
  const [skipped, setSkipped] = useState<string[]>([])
  const list = waiting.filter(r => !gone[r.id]).sort((a, b) => skipped.indexOf(a.id) - skipped.indexOf(b.id))
  const [sel, setSel] = useState<string>('')
  const cur = list.find(r => r.id === sel) || list[0] || null
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const ai = useRef<Record<string, string>>({})
  const [busy, setBusy] = useState<'' | 'send' | 'draft' | 'short'>('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  // The drafts written as the review arrived (lib/review-autodraft) fill the box; a person's edits are never replaced.
  useEffect(() => {
    let off = false
    fetch('/api/reviews/drafts').then(r => (r.ok ? r.json() : null)).then(j => {
      if (off || !j?.drafts) return
      for (const id of Object.keys(j.drafts)) ai.current[id] = String(j.drafts[id])
      setDrafts(d => { const n = { ...d }; for (const id of Object.keys(j.drafts)) if (!(n[id] || '').trim()) n[id] = String(j.drafts[id]); return n })
    }).catch(() => { /* Draft button still works */ })
    return () => { off = true }
  }, [])
  useEffect(() => { setErr('') }, [cur?.id])
  const text = cur ? drafts[cur.id] || '' : ''
  const draft = async (instruction?: string) => {
    if (!cur) return
    setBusy(instruction ? 'short' : 'draft'); setErr('')
    try {
      const res = await fetch('/api/reviews/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewId: cur.id, content: cur.content || '', rating: cur.rating, listing_name: cur.listing_name, guest: cur.guest, channel: cur.channel, listingId: cur.listingId, instruction, currentDraft: text }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.draft) throw new Error(d.error || 'Could not draft a reply.')
      ai.current[cur.id] = String(d.draft)
      setDrafts(x => ({ ...x, [cur.id]: String(d.draft) }))
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy('')
  }
  const send = async () => {
    if (!cur || !text.trim()) return
    setBusy('send'); setErr(''); setNote('')
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 30000)
    try {
      const res = await fetch('/api/reviews/reply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ reviewId: cur.id, reviewReply: text.trim(), aiDraft: ai.current[cur.id] || null }) })
      const d = await res.json().catch(() => ({}))
      if (d.closed) { setGone(g => ({ ...g, [cur.id]: true })); setNote(d.message || 'Listing is no longer active, so the review was closed.'); onPosted(); return }
      if (!res.ok || d.error) throw new Error(d.message || d.error || 'The reply did not post.')
      setGone(g => ({ ...g, [cur.id]: true })); setNote('Posted on ' + chName(cur.channel) + '.'); setSel(''); onPosted()
    } catch (e: any) {
      setErr(e?.name === 'AbortError' ? 'Posting took over 30 seconds, so it was stopped. Check the Reviews page before trying again.' : String(e?.message || e))
    } finally { clearTimeout(timer); setBusy('') }
  }
  if (!list.length) return <p className="px-5 py-5 text-[13px] text-muted">{note ? note + ' ' : ''}No reviews waiting on a reply.</p>
  const f = cur ? stars(cur.rating, cur.channel) : null
  return (
    <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 p-4 sm:p-5">
      <ul className="space-y-2 max-h-[560px] overflow-y-auto pr-1" aria-label="Reviews waiting">
        {list.map(r => { const s = stars(r.rating, r.channel); const on = cur?.id === r.id; return (
          <li key={r.id}>
            <button onClick={() => setSel(r.id)} aria-pressed={on} className={'w-full text-left rounded-xl border px-3.5 py-2.5 ' + (on ? 'border-brand-800 bg-app' : 'border-line bg-white hover:border-ink/30')}>
              <span className="flex items-baseline gap-2"><span className="text-[13px] font-semibold text-brand-800 truncate flex-1">{unitLabel(r.listing_name) || 'Unit'}</span>{s != null ? <span className={'text-[12px] tabular-nums text-brand-800 ' + (s < 4 ? 'font-bold' : 'font-semibold')}>{s}★</span> : null}</span>
              <span className="block text-[12px] text-muted truncate">{(r.guest || 'Guest') + ' · ' + chName(r.channel) + ' · ' + shortDate(r.created_at)}</span>
              {r.content ? <span className="block text-[12.5px] text-ink/85 truncate mt-0.5">{r.content}</span> : null}
            </button>
          </li>) })}
      </ul>
      {cur && (
        <div className="min-w-0">
          <div className="flex items-baseline gap-2 flex-wrap">
            <h4 className="text-[16px] font-semibold text-brand-800">{(unitLabel(cur.listing_name) || 'Unit') + ' · ' + (cur.guest || 'Guest')}</h4>
            {f != null ? <span className={'ml-auto text-[11.5px] font-semibold rounded-full px-2 py-0.5 ' + (f < 4 ? 'bg-brand-800 text-white font-bold' : 'border border-line text-muted')}>{f}★{f < 4 ? ' · answer today' : ''}</span> : null}
          </div>
          <p className="text-[12.5px] text-muted">{chName(cur.channel)} · review came in {shortDate(cur.created_at)}</p>
          <blockquote className="mt-3 rounded-xl bg-app px-4 py-3 text-[13.5px] text-ink whitespace-pre-line">{cur.content ? '“' + cur.content + '”' : 'This review has no written text, only a score.'}</blockquote>
          <label htmlFor={'rv-reply-' + cur.id} className="block mt-4 mb-1 text-[12.5px] text-muted">Your reply{ai.current[cur.id] ? ' (drafted for you, edit anything)' : ''}</label>
          <textarea id={'rv-reply-' + cur.id} value={text} onChange={e => setDrafts(x => ({ ...x, [cur.id]: e.target.value }))} rows={6}
            className="w-full rounded-xl border border-line bg-white px-3.5 py-3 text-[13.5px] text-ink outline-none focus:border-brand-700" placeholder={busy === 'draft' ? 'Drafting…' : 'Write the reply, or press Draft a reply.'} />
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            {canSend ? <button onClick={send} disabled={!!busy || !text.trim()} className={PRIMARY}>{busy === 'send' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send reply on {chName(cur.channel)}</button> : <span className="text-[12.5px] text-muted">Your role can read reviews but not post replies.</span>}
            {!text.trim()
              ? <button onClick={() => draft()} disabled={!!busy} className={OUTLINE}>{busy === 'draft' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Draft a reply</button>
              : <button onClick={() => draft('Make it shorter. Keep every fact, cut the rest.')} disabled={!!busy} className={OUTLINE}>{busy === 'short' ? <Loader2 size={13} className="animate-spin" /> : <Scissors size={13} />} Make it shorter</button>}
            <button onClick={() => { setSkipped(s => s.filter(x => x !== cur.id).concat(cur.id)); setSel(list.find(r => r.id !== cur.id)?.id || '') }} disabled={!!busy || list.length < 2} className={OUTLINE}><SkipForward size={13} /> Skip for now</button>
            {f != null && f < 4 && cur.listingId ? <Link href={'/glitches?new=1&unit=' + encodeURIComponent(cur.listingId)} prefetch={false} className="text-[12.5px] font-semibold text-brand-800 underline underline-offset-2">Log as a glitch</Link> : null}
          </div>
          {err ? <p className="mt-2 text-[12.5px] text-rose-700">{err}</p> : null}
          {note ? <p className="mt-2 text-[12.5px] text-muted">{note}</p> : null}
          <p className="mt-2 text-[12px] text-muted">Nothing posts until you press Send. After it posts, the next review opens here.</p>
        </div>
      )}
    </div>
  )
}

// ── Messages and missed calls: answer from Today ───────────────────────────────────────────────────────
export type DeskThread = { key: string; title: string; sub: string; when: string; late?: boolean; href: string; call?: string }
const FIT = '520px'
export function ThreadDesk({ rows, empty }: { rows: DeskThread[]; empty: string }) {
  const [sel, setSel] = useState('')
  const cur = rows.find(r => r.key === sel) || rows[0] || null
  const [thread, setThread] = useState<any>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!cur) { setThread(null); return }
    let live = true
    const k = cur.key
    const q = k.startsWith('p:') ? 'phone=' + encodeURIComponent(k.slice(2)) : 'id=' + encodeURIComponent(k.slice(2))
    setThread(null); setErr('')
    const get = (pull: boolean) => fetch('/api/messages/thread?' + q + (pull && !k.startsWith('p:') ? '&live=1' : ''), { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (!live) return
      if (j?.ok && j.thread) setThread(j.thread)
      else if (!j?.ok) setErr('Couldn’t load this conversation.')
    }).catch(() => live && setErr('Couldn’t load this conversation.'))
    get(false).then(() => get(true))
    return () => { live = false }
  }, [cur?.key])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return <p className="px-5 py-5 text-[13px] text-muted">{empty}</p>
  return (
    <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 p-4 sm:p-5">
      <ul className="space-y-2 max-h-[600px] overflow-y-auto pr-1" aria-label="Waiting">
        {rows.map(r => { const on = cur?.key === r.key; return (
          <li key={r.key}>
            <button onClick={() => setSel(r.key)} aria-pressed={on} className={'w-full text-left rounded-xl border px-3.5 py-2.5 ' + (on ? 'border-brand-800 bg-app' : 'border-line bg-white hover:border-ink/30')}>
              <span className="flex items-baseline gap-2"><span className="text-[13px] font-semibold text-brand-800 truncate flex-1">{r.title}</span><span className={'text-[12px] font-semibold whitespace-nowrap ' + (r.late ? 'text-rose-700' : 'text-muted')}>{r.when}</span></span>
              <span className="block text-[12px] text-muted truncate">{r.sub}</span>
            </button>
          </li>) })}
      </ul>
      <div className="min-w-0">
        {cur?.call ? <div className="mb-3 flex items-center gap-2 flex-wrap"><a href={'tel:+1' + cur.call} className={PRIMARY}><Phone size={13} /> Call back</a><span className="text-[12px] text-muted">Or text them below. The call shows as returned once Talkroute logs it.</span></div> : null}
        {err ? <p className="rounded-xl border border-line bg-app px-3 py-2 text-[12.5px] text-ink">{err} <Link href={cur?.href || '/inbox'} className="font-semibold underline">Open in the inbox</Link></p> : null}
        {!thread && !err ? <p className="py-6 text-[12.5px] text-muted inline-flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Opening…</p> : null}
        {thread && thread.kind === 'guesty' ? (
          <MessageThread key={thread.conversationId} conversationId={thread.conversationId} channel={thread.channel} guest={thread.guest} unit={thread.unit}
            initialMessages={thread.messages} reservation={thread.reservation} guestyUrl={thread.guestyUrl} canReply={thread.canReply}
            signOff={thread.signOff} door={thread.door} listingId={thread.listingId} listingName={thread.listingName} fit={FIT}
            onSent={() => { invalidateCache('/api/command/waiting') }} />
        ) : null}
        {thread && thread.kind === 'phone' ? (
          <PhoneThread key={thread.number} number={thread.number} display={thread.display} guest={thread.guest} unit={thread.unit} events={thread.events}
            reservation={thread.reservation} conversationId={thread.conversationId} fromNumber={thread.fromNumber} connected={thread.connected} fit={FIT} />
        ) : null}
        {cur ? <p className="mt-2 text-[12px] text-muted">Nothing goes to the guest until you press Send. <Link href={cur.href} prefetch={false} className="underline">Open the full thread</Link></p> : null}
      </div>
    </div>
  )
}
