'use client'
// HANDOFF ALERTS ON SCREEN (Jon, 2026-10-07: "I would prefer it to be a pop-up on their screen versus
// just in the bulletin on the Today page, where they can open and close it. It sits there and has a
// notification bell that shows everyone who saw it, read it, or acknowledged it based on the user …
// they can comment on it and ask questions about that notification in the pop-up").
//
//   POP-UP   mounted once in the Shell, on every page. When an alert for you fires it opens over
//            whatever you are doing. Close it and it waits in the bell; it comes back after an hour
//            if you still haven't tapped "Got it". Opening it counts as SEEN; reading it for a few
//            seconds (or touching it) as READ; "Got it" as ACKNOWLEDGED.
//   BELL     "Alerts" in the sidebar (a bell in the phone header). The badge is what you still have to
//            confirm. It lists the alerts — yours, and for an admin all of them — with how many have
//            confirmed; open one for the full picture: who saw it, read it, confirmed it, and the
//            comments. "New alert" is here too.
//   COMMENTS questions and answers inside the alert; each also goes to the alert's Slack thread.
// Rules: lib/handoff.ts · data: /api/handoff · firing + Slack + nags: lib/handoff-store (cron).
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { BellRing, X, Check, Loader2, Send, Plus, Clock, Hash, Eye, BookOpen, CircleCheck, Circle, ClipboardList } from 'lucide-react'
import { people as peopleOf, stageOf, isQuiet, type Alert, type Audience } from '@/lib/handoff'
import { BriefPanel, useBrief, briefCounts } from '@/components/ShiftBrief'

const URL_ = '/api/handoff'
type Res = { ok: boolean; me: string; leader: boolean; mine: Alert[]; fyi?: string[]; open: Alert[]; team?: { email: string; name: string; role: string | null }[]; roles?: { key: string; label: string }[]; channels?: { id: string; label: string }[] }

// ── one shared copy of the alerts for the bell and the pop-up ─────────────────────────────────────
let state: Res | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach(f => f())
let inflight: Promise<void> | null = null
async function load() {
  if (inflight) return inflight
  inflight = (async () => {
    try { const r = await fetch(URL_, { cache: 'no-store' }); if (r.ok) { state = await r.json(); emit() } } catch { /* offline: keep what we have */ }
  })().finally(() => { inflight = null })
  return inflight
}
async function post(body: any): Promise<Res> {
  const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(j.error || 'Could not save')
  state = { ...(state || {} as any), ...j }; emit()
  return j
}
// THE TEAM, for tagging in a comment. The banner polls every minute and has no use for this list,
// so it is fetched once, the first time somebody opens an alert, and kept.
type Who = { kind: 'person'; email: string; name: string } | { kind: 'group'; key: string; name: string; n: number }
let whoList: Who[] = []
const teamSubs = new Set<() => void>()
let teamAsked = false
async function loadTeam() {
  if (teamAsked) return
  teamAsked = true
  try {
    const r = await fetch(URL_ + '?form=1', { cache: 'no-store' })
    if (!r.ok) { teamAsked = false; return }
    const j = await r.json()
    const team = (j.team || []).map((t: any) => ({ email: String(t.email), name: String(t.name), role: t.role ? String(t.role) : null }))
    // GROUPS FIRST (Jon, 2026-10-07: "tag by groups … @channel, @CCS, @manager"). Channel is the
    // reserved one; the rest are the roles the business already runs on, so nothing new to keep in
    // step. A role nobody holds is left out — a tag that reaches no one is a trap.
    const groups: Who[] = [{ kind: 'group', key: 'everyone', name: 'channel', n: team.length }]
    for (const r0 of (j.roles || [])) {
      const n = team.filter((t: any) => t.role === r0.key).length
      if (n > 0) groups.push({ kind: 'group', key: String(r0.key), name: String(r0.label || r0.key), n })
    }
    whoList = groups.concat(team.map((t: any) => ({ kind: 'person' as const, email: t.email, name: t.name })))
    teamSubs.forEach(f => f())
  } catch { teamAsked = false }
}
function useTeam() {
  return useSyncExternalStore(f => { teamSubs.add(f); return () => { teamSubs.delete(f) } }, () => whoList, () => whoList)
}

// ── TAG SOMEBODY IN A COMMENT (Jon, 2026-10-07) ──────────────────────────────────────────────────
// Type @ and the team appears; pick one and their name goes in the line. What the server needs is
// the email, so the picked people are kept beside the text and matched back out of it on send — a
// name deleted from the box is a tag taken off, which is what deleting it looks like it should do.
// A half-written comment is kept outside React, per alert. The floater re-renders on every poll
// and can be remounted by the page around it; losing what you were typing to that is the whole of
// Jon's "it just closes out" (2026-10-07), and a draft that survives makes it a non-event.
const drafts = new Map<string, { text: string; picked: Who[] }>()

function CommentBox({ alertId, onSend, busy }: { alertId: string; onSend: (text: string, mentions: string[], groups: string[]) => Promise<void>; busy: boolean }) {
  const team = useTeam()
  const [text, setText] = useState(() => drafts.get(alertId)?.text || '')
  const [picked, setPicked] = useState<Who[]>(() => drafts.get(alertId)?.picked || [])
  const [menu, setMenu] = useState<{ q: string; at: number } | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => { loadTeam() }, [])
  useEffect(() => { if (text.trim()) drafts.set(alertId, { text, picked }); else drafts.delete(alertId) }, [alertId, text, picked])

  const onChange = (v: string) => {
    setText(v)
    const upto = v.slice(0, ref.current?.selectionStart ?? v.length)
    const m = upto.match(/(?:^|\s)@([A-Za-zÀ-ÿ .'-]{0,24})$/)
    setMenu(m ? { q: m[1].toLowerCase(), at: upto.length - m[1].length - 1 } : null)
  }
  const keyOf = (w: Who) => w.kind === 'group' ? 'g:' + w.key : 'p:' + w.email
  const hits = menu ? team.filter(t => !picked.some(p => keyOf(p) === keyOf(t)) && (!menu.q || t.name.toLowerCase().includes(menu.q))).slice(0, 7) : []
  const choose = (t: Who) => {
    if (!menu) return
    const before = text.slice(0, menu.at)
    const after = text.slice((ref.current?.selectionStart ?? text.length))
    setText(before + '@' + t.name + ' ' + after)
    setPicked(p => p.concat(t)); setMenu(null)
    setTimeout(() => ref.current?.focus(), 0)
  }
  const send = async () => {
    const t = text.trim()
    if (!t) return
    // Only what is still written in the line is tagged.
    const live = picked.filter(p => t.includes('@' + p.name))
    const mentions = live.filter(p => p.kind === 'person').map(p => (p as any).email as string)
    const groups = live.filter(p => p.kind === 'group').map(p => (p as any).key as string)
    await onSend(t, mentions, groups)
    drafts.delete(alertId)
    setText(''); setPicked([]); setMenu(null)
  }
  // The panel scrolls, so a list floating ABOVE the box can sit off-screen and read as nothing
  // happening. It hangs below instead, and brings itself into view.
  useEffect(() => { if (hits.length) setTimeout(() => listRef.current?.scrollIntoView({ block: 'nearest' }), 0) }, [hits.length])
  return (
    <div className="relative mt-2.5 pb-1">
      <div className="flex gap-2">
        <input ref={ref} value={text} onChange={e => onChange(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape' && menu) { e.stopPropagation(); setMenu(null) } else if (e.key === 'Enter' && hits.length && menu) { e.preventDefault(); choose(hits[0]) } else if (e.key === 'Enter') { send() } }}
          placeholder="Write a comment — @ to tag someone…" className="flex-1 min-w-0 text-[13px] rounded-lg border border-line px-3 py-2 focus:outline-none focus:border-ink/40" />
        <button disabled={!text.trim() || busy} onClick={send} className="rounded-lg bg-ink text-white px-3 h-9 text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40">{busy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send</button>
      </div>
      {hits.length > 0 && (
        <ul ref={listRef} className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-line bg-white shadow-lg py-1">
          {hits.map(t => (
            <li key={keyOf(t)}>
              <button type="button" onPointerDown={e => { e.preventDefault(); choose(t) }} className="w-full text-left px-3 py-2 text-[13px] text-ink hover:bg-app flex items-center gap-2">
                <span className="truncate">@{t.name}</span>
                {t.kind === 'group' ? <span className="ml-auto text-[11px] text-muted shrink-0">{t.n} {t.n === 1 ? 'person' : 'people'}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {picked.some(p => text.includes('@' + p.name)) && (
        <p className="text-[11.5px] text-muted mt-1">Tagging {picked.filter(p => text.includes('@' + p.name)).map(p => p.name + (p.kind === 'group' ? ' (' + p.n + ')' : '')).join(', ')} — it lands in their alerts and tags them in the Slack thread.</p>
      )}
    </div>
  )
}

/** A comment with its @names picked out, so a tag reads as a tag. */
function CommentText({ c }: { c: { text: string; mentionNames?: Record<string, string>; groupLabels?: Record<string, string> } }) {
  const names = Object.values(c.mentionNames || {}).concat(Object.values(c.groupLabels || {}))
  if (!names.length) return <div className="text-ink/85 whitespace-pre-line">{c.text}</div>
  const re = new RegExp('(@(?:' + names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + '))', 'g')
  return (
    <div className="text-ink/85 whitespace-pre-line">
      {c.text.split(re).map((part, i) => re.test(part) || names.some(n => part === '@' + n)
        ? <span key={i} className="font-semibold text-brand-700">{part}</span>
        : <span key={i}>{part}</span>)}
    </div>
  )
}

function useAlerts(): Res | null {
  const v = useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => state, () => null)
  useEffect(() => {
    if (!state) load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60_000)
    const vis = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [])
  return v
}

const when = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); if (isNaN(d.getTime())) return ''; const today = d.toDateString() === new Date().toDateString(); return d.toLocaleString('en-US', today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }
const SEV = {
  urgent: { bar: 'bg-rose-600', chip: 'bg-rose-50 text-rose-700', label: 'Urgent' },
  warn: { bar: 'bg-amber-500', chip: 'bg-amber-50 text-amber-800', label: 'Heads-up' },
  info: { bar: 'bg-ink', chip: 'bg-slate-100 text-slate-700', label: 'Handoff' },
} as const

// ── one alert, in full ────────────────────────────────────────────────────────────────────────────
export function AlertView({ a, me, leader, onClose }: { a: Alert; me: string; leader: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const sev = SEV[a.severity || 'info']
  const quiet = isQuiet(a)
  const reached = a.audience.kind === 'everyone' || (a.recipients || []).some(r => r.email === me)
  const mineToAck = !quiet && !!a.firedAt && !a.closedAt && stageOf(a, me) !== 'ack' && reached
  const canManage = leader || a.byEmail === me
  // RESOLVED FOR EVERYONE (Jon, 2026-10-07): anyone it reached can close it, with a note that goes
  // onto the glitch when it is about one.
  const canResolve = !!a.firedAt && !a.closedAt && (canManage || reached)
  const [resolving, setResolving] = useState(false)
  const [note, setNote] = useState('')
  const [attach, setAttach] = useState(true)
  const ppl = peopleOf(a)
  const acked = Object.keys(a.acks || {}).length
  const total = (a.recipients || []).length
  const run = async (k: string, body: any) => { setBusy(k); setErr(''); try { await post(body) } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy('') } }
  // READ: a few seconds with it open (or touching it) — "seen" is only that it came up.
  const readSent = useRef(false)
  const markRead = useCallback(() => { if (readSent.current || stageOf(a, me) === 'read' || stageOf(a, me) === 'ack') return; readSent.current = true; post({ action: 'read', id: a.id }).catch(() => {}) }, [a, me])
  useEffect(() => { const t = setTimeout(markRead, 3000); return () => clearTimeout(t) }, [markRead])
  const ch = a.channel ? (state?.channels?.find(c => c.id === a.channel)?.label || 'Slack') : null
  return (
    <div onMouseDown={markRead} onKeyDown={markRead}>
      <div className={'h-1.5 rounded-t-2xl ' + sev.bar} />
      <div className="px-5 pt-4 pb-3 border-b border-line">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={'text-[11px] font-semibold rounded-full px-2 py-0.5 ' + sev.chip}>{sev.label}</span>
              {quiet && <span className="text-[11px] font-semibold rounded-full px-2 py-0.5 bg-slate-100 text-slate-600" title="Information only — nobody has to confirm it">FYI</span>}
              <span className="text-[12px] text-muted">from {a.by} · {a.firedAt ? when(a.firedAt) : 'goes out ' + when(a.fireAt)}</span>
              {a.closedAt && <span className="text-[11px] font-semibold rounded-full px-2 py-0.5 bg-emerald-50 text-emerald-700">Closed</span>}
            </div>
            <h2 className="lh-display text-[24px] leading-[1.15] text-ink mt-1.5">{a.title}</h2>
          </div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-ink hover:bg-slate-100 shrink-0"><X size={16} /></button>
        </div>
        {a.body && <p className="text-[14px] text-ink/85 mt-2 whitespace-pre-line leading-relaxed">{a.body}</p>}
        {a.unit && <p className="text-[12.5px] text-muted mt-2">About: <span className="text-ink font-medium">{a.unit}</span></p>}
        <div className="flex flex-wrap items-center gap-2 mt-3">
          {mineToAck && <button disabled={!!busy} onClick={() => run('ack', { action: 'ack', id: a.id })} className="inline-flex items-center gap-1.5 rounded-lg bg-ink text-white px-4 h-9 text-[13px] font-semibold disabled:opacity-50">{busy === 'ack' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Got it</button>}
          {!mineToAck && stageOf(a, me) === 'ack' && <span className="inline-flex items-center gap-1 text-[12.5px] text-emerald-700 font-semibold"><CircleCheck size={14} /> You confirmed {when(a.acks[me])}</span>}
          {canManage && !a.firedAt && <button disabled={!!busy} onClick={() => run('fire', { action: 'fire', id: a.id })} className="rounded-lg border border-line px-3 h-9 text-[12.5px] font-semibold text-ink hover:border-ink/40">Send now</button>}
          {canResolve && !resolving && <button disabled={!!busy} onClick={() => setResolving(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 h-9 text-[12.5px] font-semibold text-emerald-800 hover:bg-emerald-100"><CircleCheck size={14} /> Resolved</button>}
          {canManage && !a.closedAt && !a.firedAt && <button disabled={!!busy} onClick={() => run('close', { action: 'close', id: a.id })} className="rounded-lg border border-line px-3 h-9 text-[12.5px] font-semibold text-muted hover:text-ink hover:border-ink/40">Cancel it</button>}
          <span className="flex-1" />
          {ch && <span className={'text-[11.5px] inline-flex items-center gap-1 ' + (a.slackError ? 'text-rose-700' : 'text-muted')} title={a.slackError ? 'Slack said: ' + a.slackError + (a.slackError === 'not_in_channel' ? ' — invite the Lighthouse bot to that channel' : '') : ''}><Hash size={11} />{a.slackError ? 'Could not post to ' + ch : (a.slackTs ? 'Posted to ' : 'Will post to ') + ch}</span>}
        </div>
        {resolving && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
            <p className="text-[12.5px] font-semibold text-ink">Close this for everyone</p>
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={600} autoFocus placeholder="What was done? (optional — e.g. moved the guest to 1406, tech fixed the lock)" className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px]" />
            <label className="flex items-center gap-2 text-[12.5px] text-ink">
              <input type="checkbox" checked={attach} onChange={e => setAttach(e.target.checked)} className="accent-emerald-600 w-3.5 h-3.5" />
              {a.glitchId ? 'Add this note to the glitch it was filed with' : a.unit ? `Add this note to the open glitch on ${a.unit}, if there is one` : 'Add this note to a matching open glitch, if there is one'}
            </label>
            <div className="flex items-center gap-2">
              <button disabled={!!busy} onClick={async () => { await run('resolve', { action: 'resolve', id: a.id, note, attach }); setResolving(false) }} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 text-white px-3 h-8 text-[12.5px] font-semibold disabled:opacity-50">{busy === 'resolve' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Mark resolved</button>
              <button onClick={() => setResolving(false)} className="text-[12.5px] font-semibold text-muted hover:text-ink px-2">Not yet</button>
            </div>
          </div>
        )}
        {a.closedAt && a.closedBy && a.closedBy !== 'auto' && (
          <p className="mt-3 text-[12.5px] text-emerald-800 inline-flex items-start gap-1.5"><CircleCheck size={14} className="mt-0.5 shrink-0" /><span>Resolved by <b>{a.closedBy}</b> {when(a.closedAt)}{a.resolvedNote ? <> — {a.resolvedNote}</> : null}{a.resolvedGlitchId ? <> · <a href={'/glitches?id=' + a.resolvedGlitchId} className="underline">added to the glitch</a></> : null}</span></p>
        )}
        {err && <p className="text-[12px] text-rose-700 mt-2">{err}</p>}
      </div>

      {/* WHO SAW IT */}
      <div className="px-5 py-3 border-b border-line">
        <div className="flex items-baseline gap-2 mb-1.5">
          <h3 className="text-[13px] font-semibold text-ink">Who&apos;s seen it</h3>
          <span className="text-[12px] text-muted">{quiet ? 'information only — nobody has to confirm' : total ? acked + ' of ' + total + ' confirmed' : acked + ' confirmed'}</span>
        </div>
        {!ppl.length && <p className="text-[12.5px] text-muted">{a.firedAt ? 'Nobody has opened it yet.' : 'It goes out ' + when(a.fireAt) + '.'}</p>}
        <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-1">
          {ppl.map(p => (
            <li key={p.email} className="flex items-center gap-2 text-[12.5px]">
              {p.stage === 'ack' ? <CircleCheck size={14} className="text-emerald-600 shrink-0" /> : p.stage === 'read' ? <BookOpen size={14} className="text-sky-600 shrink-0" /> : p.stage === 'seen' ? <Eye size={14} className="text-amber-600 shrink-0" /> : <Circle size={14} className="text-slate-300 shrink-0" />}
              <span className="text-ink truncate">{p.name}</span>
              <span className="text-[11px] text-muted shrink-0">{p.stage === 'ack' ? 'confirmed' : p.stage === 'read' ? 'read' : p.stage === 'seen' ? 'saw it' : 'not yet'}{p.at ? ' ' + when(p.at) : ''}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* COMMENTS */}
      <div className="px-5 py-3">
        <h3 className="text-[13px] font-semibold text-ink mb-1.5">Questions &amp; comments</h3>
        <div className="space-y-2">
          {(a.comments || []).map(c => (
            <div key={c.id} className="text-[13px]">
              <span className="font-semibold text-ink">{c.by}</span> <span className="text-[11px] text-muted">{when(c.at)}</span>
              <CommentText c={c} />
              {(c.mentions?.length || c.groups?.length) ? (
                <p className="text-[11px] text-muted mt-0.5">
                  tagged {Object.values(c.groupLabels || {}).map(g => '@' + g).concat(Object.values(c.mentionNames || {})).slice(0, 6).join(', ')}
                  {(c.mentions?.length || 0) > 6 ? ' +' + ((c.mentions?.length || 0) - 6) + ' more' : ''}
                </p>
              ) : null}
            </div>
          ))}
          {!(a.comments || []).length && <p className="text-[12.5px] text-muted">Ask a question or add an update — everyone on this alert sees it{a.slackTs ? ', and it goes to the Slack thread' : ''}. Type <b>@</b> to tag someone in.</p>}
        </div>
        <CommentBox alertId={a.id} busy={busy === 'c'} onSend={(t, mentions, groups) => run('c', { action: 'comment', id: a.id, text: t, mentions, groups })} />
      </div>
    </div>
  )
}

// ── THE FLOATER, top right of every page (Jon, 2026-10-07: "want it to function in a way that follows
// you around like a floater, maybe small top right"). One small bell, pinned; under it, a compact card
// for each alert you still have to confirm — title, who, Got it, Open — that you can tuck away (it
// comes back in an hour if still unconfirmed). Open shows the whole alert in a panel hanging off the
// bell, not over the page; the bell itself opens the list and New alert.
const DISMISS_KEY = (id: string) => 'handoff:closed:' + id
const POP_AGAIN_MS = 60 * 60_000
const tucked = (id: string) => { try { return Date.now() - Number(localStorage.getItem(DISMISS_KEY(id)) || 0) < POP_AGAIN_MS } catch { return false } }

function Panel({ onClose, children, label }: { onClose: () => void; children: React.ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Escape closes — unless a field inside has focus, where Escape means "drop what I am doing in
    // this box", not "throw the panel away with my half-written comment in it".
    const inside = () => !!(ref.current && document.activeElement && ref.current.contains(document.activeElement))
    // "Typing" means there is something in the box worth protecting — an empty field never blocks
    // a close, so the panel still shuts on the first click outside when nothing is at stake.
    const typing = () => {
      if (!inside()) return false
      const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null
      return !!el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && !!String(el.value || '').trim()
    }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !typing()) onClose() }
    // pointerdown, not mousedown, so a tap on a phone is read the same way — and never a click
    // that landed inside the panel, on the bell, or while a field in here is being typed into.
    const out = (e: Event) => {
      const t = e.target as Node
      if (ref.current && ref.current.contains(t)) return
      if ((t as Element)?.closest?.('[data-handoff-bell]')) return
      if (typing()) return
      onClose()
    }
    window.addEventListener('keydown', k); document.addEventListener('pointerdown', out)
    return () => { window.removeEventListener('keydown', k); document.removeEventListener('pointerdown', out) }
  }, [onClose])
  return <div ref={ref} role="dialog" aria-label={label} className="mt-2 w-[min(440px,calc(100vw-24px))] max-h-[min(78vh,720px)] overflow-y-auto bg-white rounded-2xl border border-line shadow-2xl">{children}</div>
}

const OPEN_EVENT = 'lh:handoff'
/** Open the Shift brief or the Alerts list in the floater (the menu rows call this). */
export function openHandoff(view: 'brief' | 'list') { window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: view })) }

/** Shift brief + Alerts as two menu rows, with their counts — where the floating pair used to be. */
export function HandoffMenuRows({ onPick }: { onPick?: () => void }) {
  const s = useAlerts()
  const bc = briefCounts(useBrief())
  const n = (s?.mine || []).length
  const fyi = (s?.fyi || []).length
  const row = 'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-muted hover:bg-app hover:text-ink transition-all'
  const pick = (v: 'brief' | 'list') => { onPick?.(); openHandoff(v) }
  return (
    <>
      <button type="button" data-handoff-bell onClick={() => pick('brief')} className={row} title="Shift brief: the running checklist">
        <ClipboardList size={16} />
        Shift brief
        {bc.open > 0 && <span className={'ml-auto text-[10px] font-bold px-1.5 py-0.5 rounded-full tabular-nums ' + (bc.fresh ? 'bg-amber-500 text-white' : 'bg-app text-muted')}>{bc.open}</span>}
      </button>
      <button type="button" data-handoff-bell onClick={() => pick('list')} className={row} title="Handoff alerts">
        <BellRing size={16} />
        Alerts
        {n > 0 ? <span className="ml-auto text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-600 text-white tabular-nums">{n}</span>
          : fyi > 0 ? <span className="ml-auto w-2 h-2 rounded-full bg-amber-400" title={fyi + ' new FYI from Eve'} /> : null}
      </button>
    </>
  )
}

export function HandoffFloater() {
  const s = useAlerts()
  const [view, setView] = useState<null | 'list' | 'new' | 'brief' | string>(null)   // string = an alert id
  const [, force] = useState(0)
  const seenSent = useRef(new Set<string>())
  const mine = s?.mine || []
  const cards = mine.filter(a => !tucked(a.id))
  // SEEN: a card came up on your screen.
  useEffect(() => {
    for (const a of cards) {
      if (seenSent.current.has(a.id) || stageOf(a, s?.me || '') !== 'none') continue
      seenSent.current.add(a.id)
      post({ action: 'seen', id: a.id }).catch(() => {})
    }
  }, [cards, s?.me])
  // a tucked card comes back on its own after an hour
  useEffect(() => { const t = setInterval(() => force(x => x + 1), 5 * 60_000); return () => clearInterval(t) }, [])
  // THE LINK IN SLACK LANDS ON THE ALERT (Jon, 2026-10-07). /command?alert=<id> from any page opens
  // that one alert in the floater — a link that drops you on a dashboard is not a link to an alert.
  const deepLinked = useRef(false)
  useEffect(() => {
    if (deepLinked.current || !s) return
    try {
      const id = new URLSearchParams(window.location.search).get('alert')
      if (!id) { deepLinked.current = true; return }
      deepLinked.current = true
      setView(id)
      const url = new URL(window.location.href)
      url.searchParams.delete('alert')
      window.history.replaceState(null, '', url.toString())
    } catch { deepLinked.current = true }
  }, [s])
  // THE MENU ROWS OPEN IT (2026-12-19): openHandoff('brief' | 'list') from anywhere.
  useEffect(() => {
    const on = (e: Event) => {
      const v = (e as CustomEvent).detail === 'brief' ? 'brief' : 'list'
      if (v === 'list') load()
      setView(cur => cur === v ? null : v)
    }
    window.addEventListener(OPEN_EVENT, on)
    return () => window.removeEventListener(OPEN_EVENT, on)
  }, [])
  if (!s) return null
  const tuck = (id: string) => { try { localStorage.setItem(DISMISS_KEY(id), String(Date.now())) } catch { /* fine */ } force(x => x + 1) }
  const open = typeof view === 'string' && view !== 'list' && view !== 'new' && view !== 'brief' ? (s.open.find(x => x.id === view) || mine.find(x => x.id === view)) : null
  const sevBar = (a: Alert) => a.severity === 'urgent' ? 'bg-rose-600' : a.severity === 'warn' ? 'bg-amber-500' : 'bg-ink'
  // NO FLOATING BUTTONS (Jon, 2026-12-19: "the notification bell and the other thing, let's get rid of it").
  // The Brief and Alerts buttons sat over the phone header (on top of + Add task). They are rows in the
  // menu now (HandoffMenuRows: the sidebar on a desktop, the menu / More drawer on a phone), which call
  // openHandoff(). This mount keeps the pop-up cards for an alert you still have to confirm, and the panel.
  return (
    <div className="fixed z-[65] right-3 top-[calc(env(safe-area-inset-top,0px)+64px)] lg:right-5 lg:top-[52px] flex flex-col items-end pointer-events-none print:hidden">
      {view === null && cards.length > 0 && (
        <div className="pointer-events-auto mt-2 flex flex-col gap-2 w-[min(340px,calc(100vw-24px))]">
          {cards.slice(0, 2).map(a => (
            <div key={a.id} className="lh-fade relative bg-white rounded-xl border border-line shadow-xl overflow-hidden" role="alert">
              <span className={'absolute left-0 top-0 bottom-0 w-1 ' + sevBar(a)} />
              <div className="pl-3.5 pr-2 py-2.5">
                <div className="flex items-start gap-2">
                  <button onClick={() => setView(a.id)} className="flex-1 min-w-0 text-left">
                    <div className="text-[11px] text-muted">{a.source === 'eve' ? 'Eve' : a.by} · {when(a.firedAt)}{a.unit ? ' · ' + a.unit : ''}</div>
                    <div className="text-[13.5px] font-semibold text-ink leading-snug line-clamp-2">{a.title}</div>
                  </button>
                  <button onClick={() => tuck(a.id)} aria-label="Tuck away for an hour" title="Tuck away — it stays under Alerts in the menu" className="w-6 h-6 rounded-md flex items-center justify-center text-muted hover:text-ink hover:bg-slate-100 shrink-0"><X size={13} /></button>
                </div>
                <div className="flex items-center gap-1.5 mt-2">
                  <button onClick={() => post({ action: 'ack', id: a.id }).catch(() => {})} className="inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 h-7 text-[12px] font-semibold"><Check size={12} /> Got it</button>
                  <button onClick={() => setView(a.id)} className="rounded-lg border border-line px-2.5 h-7 text-[12px] font-semibold text-ink hover:border-ink/40">Open{(a.comments || []).length ? ' · ' + a.comments!.length + ' comment' + (a.comments!.length === 1 ? '' : 's') : ''}</button>
                </div>
              </div>
            </div>
          ))}
          {cards.length > 2 && <button onClick={() => setView('list')} className="self-end text-[12px] font-semibold text-ink bg-white border border-line rounded-full px-3 h-7 shadow">+{cards.length - 2} more</button>}
        </div>
      )}

      {view !== null && (
        <div className="pointer-events-auto">
          <Panel onClose={() => setView(null)} label={view === 'brief' ? 'Shift brief' : view === 'new' ? 'New alert' : open ? 'Alert' : 'Alerts'}>
            {view === 'brief' ? <BriefPanel onClose={() => setView(null)} />
              : view === 'new' ? <NewAlert onDone={id => setView(id || 'list')} />
              : open ? <AlertView a={open} me={s.me} leader={s.leader} onClose={() => setView('list')} />
                : <AlertList s={s} onOpen={id => setView(id)} onNew={() => setView('new')} onClose={() => setView(null)} />}
          </Panel>
        </div>
      )}
    </div>
  )
}

function AlertList({ s, onOpen, onNew, onClose }: { s: Res; onOpen: (id: string) => void; onNew: () => void; onClose: () => void }) {
  return (
    <>
      <div className="px-4 pt-3.5 pb-3 border-b border-line flex items-center gap-2">
        <h2 className="lh-display text-[20px] leading-none text-ink flex-1">Alerts</h2>
        <button onClick={onNew} className="inline-flex items-center gap-1.5 rounded-lg bg-ink text-white px-2.5 h-8 text-[12.5px] font-semibold"><Plus size={13} /> New alert</button>
        <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-ink hover:bg-slate-100"><X size={15} /></button>
      </div>
      {!s.open.length && <p className="px-4 py-8 text-center text-[13px] text-muted">No alerts. Use New alert to leave the incoming team a note they have to confirm.</p>}
      <ul className="divide-y divide-line">
        {s.open.map(x => {
          const st = stageOf(x, s.me)
          const forMe = s.mine.some(m => m.id === x.id)
          const acked = Object.keys(x.acks || {}).length, total = (x.recipients || []).length
          return (
            <li key={x.id}>
              <button onClick={() => onOpen(x.id)} className="w-full text-left px-4 py-2.5 hover:bg-slate-50 flex items-start gap-2.5">
                <span className={'mt-1.5 w-2 h-2 rounded-full shrink-0 ' + (x.closedAt ? 'bg-slate-300' : x.severity === 'urgent' ? 'bg-rose-600' : x.severity === 'warn' ? 'bg-amber-500' : 'bg-ink')} />
                <span className="min-w-0 flex-1">
                  <span className={'block text-[13px] leading-snug ' + (forMe ? 'font-semibold text-ink' : 'text-ink')}>{x.title}</span>
                  <span className="block text-[11.5px] text-muted mt-0.5">
                    {x.source === 'eve' ? 'Eve' : x.by} · {x.firedAt ? when(x.firedAt) : <span className="inline-flex items-center gap-0.5"><Clock size={10} /> goes out {when(x.fireAt)}</span>}
                    {isQuiet(x) ? ' · FYI' : ' · ' + (total ? acked + '/' + total + ' confirmed' : acked + ' confirmed')}{(x.comments || []).length ? ' · ' + x.comments!.length + ' comment' + (x.comments!.length === 1 ? '' : 's') : ''}{x.closedAt ? (x.closedBy && x.closedBy !== 'auto' ? ' · resolved by ' + x.closedBy : ' · closed') : ''}
                  </span>
                </span>
                {forMe ? <span className="text-[11px] font-semibold text-rose-700 shrink-0">confirm</span> : (s.fyi || []).includes(x.id) ? <span className="text-[11px] font-semibold text-amber-700 shrink-0">FYI · new</span> : st === 'ack' ? <CircleCheck size={15} className="text-emerald-600 shrink-0" /> : null}
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/** Old mount names, kept so nothing else breaks: the floater is the whole thing now. */
export const HandoffPopup = HandoffFloater
export function HandoffBell(_: { variant: 'sidebar' | 'icon' }) { return null }

// ── a new alert ───────────────────────────────────────────────────────────────────────────────────
export function NewAlert({ onDone }: { onDone: (id: string | null) => void }) {
  const [form, setForm] = useState<Res | null>(null)
  useEffect(() => { fetch(URL_ + '?form=1', { cache: 'no-store' }).then(r => r.json()).then(j => { setForm(j); if (j?.channels) state = { ...(state || j), channels: j.channels } }).catch(() => {}) }, [])
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [unit, setUnit] = useState('')
  const [aud, setAud] = useState<'everyone' | 'roles' | 'people'>('everyone')
  const [roles, setRoles] = useState<string[]>([])
  const [ppl, setPpl] = useState<string[]>([])
  const [whenMode, setWhenMode] = useState<'now' | 'later'>('now')
  const [at, setAt] = useState('')
  const [channel, setChannel] = useState<string>('')   // '' = default (first channel); 'none' = Lighthouse only
  const [sev, setSev] = useState<'info' | 'warn' | 'urgent'>('info')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const field = 'w-full text-[13px] rounded-lg border border-line px-2.5 py-2 bg-white focus:outline-none focus:border-ink/40'
  const chip = (on: boolean) => 'text-[12px] font-medium rounded-lg px-2.5 h-8 border ' + (on ? 'bg-ink text-white border-ink' : 'border-line text-ink hover:border-ink/40')
  const audience: Audience = aud === 'roles' ? { kind: 'roles', roles } : aud === 'people' ? { kind: 'people', emails: ppl } : { kind: 'everyone' }
  const ok = !!title.trim() && (aud !== 'roles' || roles.length > 0) && (aud !== 'people' || ppl.length > 0) && (whenMode === 'now' || !!at)
  const submit = async () => {
    setBusy(true); setErr('')
    try {
      const ch = channel === 'none' ? null : (channel || form?.channels?.[0]?.id || null)
      const j = await post({ action: 'create', alert: { title, body, unit, audience, fireAt: whenMode === 'later' && at ? new Date(at).toISOString() : null, channel: ch, severity: sev, nag: true } })
      const made = j.open?.find(x => x.title === title.trim() && x.byEmail === j.me)
      onDone(made ? made.id : null)
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="px-5 py-4 space-y-3">
      <div className="flex items-center gap-2"><h2 className="lh-display text-[22px] leading-none text-ink flex-1">New alert</h2><button onClick={() => onDone(null)} aria-label="Close" className="w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-ink hover:bg-slate-100"><X size={16} /></button></div>
      <p className="text-[12.5px] text-muted -mt-1">It pops up on their screen until they tap Got it, posts to Slack, and reminds anyone who hasn&apos;t confirmed every hour.</p>
      <label className="block"><span className="text-[12px] text-muted">What they need to know</span><input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="Guest in Arya 1404 moved to 1406 — arriving 4pm" className={field} /></label>
      <label className="block"><span className="text-[12px] text-muted">Details (optional)</span><textarea value={body} onChange={e => setBody(e.target.value)} rows={3} className={field} /></label>
      <label className="block"><span className="text-[12px] text-muted">Unit or reservation (optional)</span><input value={unit} onChange={e => setUnit(e.target.value)} className={field} /></label>
      <div>
        <div className="text-[12px] text-muted mb-1">For</div>
        <div className="flex flex-wrap gap-1.5">
          <button onClick={() => setAud('everyone')} className={chip(aud === 'everyone')}>Everyone on shift</button>
          <button onClick={() => setAud('roles')} className={chip(aud === 'roles')}>A team</button>
          <button onClick={() => setAud('people')} className={chip(aud === 'people')}>Specific people</button>
        </div>
        {aud === 'roles' && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {(form?.roles || []).map(r => <button key={r.key} onClick={() => setRoles(x => x.includes(r.key) ? x.filter(k => k !== r.key) : x.concat(r.key))} className={chip(roles.includes(r.key))}>{r.label}</button>)}
            {!form && <Loader2 size={14} className="animate-spin text-muted" />}
          </div>
        )}
        {aud === 'people' && (
          <div className="flex flex-wrap gap-1.5 mt-2 max-h-[150px] overflow-y-auto">
            {(form?.team || []).map(p => <button key={p.email} onClick={() => setPpl(x => x.includes(p.email) ? x.filter(e => e !== p.email) : x.concat(p.email))} className={chip(ppl.includes(p.email))}>{p.name}</button>)}
            {!form && <Loader2 size={14} className="animate-spin text-muted" />}
          </div>
        )}
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <div className="text-[12px] text-muted mb-1">When</div>
          <div className="flex gap-1.5">
            <button onClick={() => setWhenMode('now')} className={chip(whenMode === 'now')}>Now</button>
            <button onClick={() => setWhenMode('later')} className={chip(whenMode === 'later')}>At a time</button>
          </div>
          {whenMode === 'later' && <input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} className={field + ' mt-2'} />}
        </div>
        <div>
          <div className="text-[12px] text-muted mb-1">Slack</div>
          <select value={channel} onChange={e => setChannel(e.target.value)} className={field}>
            {(form?.channels || []).map((c, i) => <option key={c.id} value={i === 0 ? '' : c.id}>{c.label}</option>)}
            <option value="none">Don&apos;t post to Slack</option>
          </select>
        </div>
      </div>
      <div>
        <div className="text-[12px] text-muted mb-1">How important</div>
        <div className="flex gap-1.5">
          <button onClick={() => setSev('info')} className={chip(sev === 'info')}>Handoff</button>
          <button onClick={() => setSev('warn')} className={chip(sev === 'warn')}>Heads-up</button>
          <button onClick={() => setSev('urgent')} className={chip(sev === 'urgent')}>Urgent</button>
        </div>
      </div>
      {err && <p className="text-[12px] text-rose-700">{err}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button onClick={() => onDone(null)} className="rounded-lg border border-line px-3 h-9 text-[13px] font-semibold text-ink">Cancel</button>
        <button disabled={!ok || busy} onClick={submit} className="rounded-lg bg-ink text-white px-4 h-9 text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40">{busy ? <Loader2 size={14} className="animate-spin" /> : <BellRing size={14} />} {whenMode === 'now' ? 'Send alert' : 'Schedule alert'}</button>
      </div>
    </div>
  )
}
