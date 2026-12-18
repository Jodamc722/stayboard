'use client'
// THE CARD, OPENED, on the right (full screen on a phone). Every choice is a row of buttons (Jon's standing rule: no
// drop-downs). Title and notes save when you leave the box, press Escape, or close the card, whichever comes first.
// Back on a phone closes it (the page pushes ?card= when it opens). Someone who cannot edit reads plain text.
// YOUR AGENTS (Jon, 2026-12-12; lib/boards-agents): on the agent desk owner's board, a card not with an agent has "Give to
// an agent" (agent chips, Eve first, an optional instruction, Send); a card with one has "Reply to <agent>". An approvals
// card lists what waits on a yes, each with Approve / Decline (Eve's proposals) or a link to Eve's chat (agent actions).
// ASK OR DELEGATE (Jon, 2026-12-12; lib/board-prompt): at the top of the desk owner's card, one box. A question gets
// Eve's answer right here; a job goes to the agent for its work type ("Sent to Hank · Properties: unit or building")
// with Change chips to move it in one tap. The card's chat (your lines, Eve's answers, agent updates) is listed under it.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, X, Plus, Link2, ExternalLink, ArrowRightLeft, Sparkles, Camera, Trash2, Bot, Send, Loader2, ShieldCheck } from 'lucide-react'
import { PRIORITIES, HANDOFF_AGENTS, agentBadge, type Area, type Media, type AgentLink } from '@/lib/boards-rules'
import { cleanLink, linkLabel } from '@/lib/board-rules'
import { type Card, type Board, type Person, type Lane, BTN, BTN_DARK, CHIP, FIELD, LABEL, ICON_BTN, chip, send, rid, cap, first, niceDate, todayET, addDays, lateSince, shortDate, looksFinished, ConfirmButton } from './shared'
import { MediaSection } from './Media'

/** A card as the board API sends it to the desk's owner: linked to a desk task, or an approvals card. */
export type AgentCard = Card & { agent?: AgentLink | null; approvals?: boolean }

export function Drawer({ c, team, board, boards, canEdit, canToggle, lanes, areas, people, me, desk, askFocus, hideLane, onClose, onSave, onDelete, onMoved, onError, reload, onMedia }: {
  c: AgentCard; team: boolean; board?: Board; boards: Board[]; canEdit: boolean; canToggle: boolean; lanes: Lane[]; areas: Area[]; people: Person[]; me: string; desk?: boolean; askFocus?: boolean; hideLane?: boolean
  onClose: () => void; onSave: (p: Partial<Card>) => void; onDelete: () => void; onMoved: () => void; onError: (s: string) => void; reload: () => void
  onMedia: (m: Media[] | ((prev: Media[]) => Media[])) => void
}) {
  const [title, setTitle] = useState(c.title)
  const [notes, setNotes] = useState(c.notes)
  const [sub, setSub] = useState('')
  const [url, setUrl] = useState('')
  const [who, setWho] = useState('')
  const panel = useRef<HTMLDivElement | null>(null)
  const shared = team || board?.kind === 'shared'
  const pool = team ? people : people.filter(p => board && [board.owner_email, ...board.members].includes(p.email))
  const matches = who.trim() ? pool.filter(p => !c.assignees.includes(p.email) && (p.name + ' ' + p.email).toLowerCase().includes(who.trim().toLowerCase())).slice(0, 6) : []
  const ro = !canEdit
  const t = todayET()
  const nameOf = (e: string) => people.find(p => p.email === e)?.name || cap(first(e))

  // ── title and notes: saved on blur, and on any way out ──────────────────────────────────────
  const [property, setProperty] = useState(c.property || '')
  const live = useRef({ title, notes, property, savedTitle: c.title, savedNotes: c.notes, savedProperty: c.property || '', gone: false, onSave })
  live.current.title = title; live.current.notes = notes; live.current.property = property; live.current.onSave = onSave
  /** What was typed and not saved yet, marked saved. */
  const unsaved = (): Partial<Card> => {
    const l = live.current
    if (l.gone || ro) return {}
    const p: Partial<Card> = {}
    if (l.title.trim() && l.title.trim() !== l.savedTitle) { p.title = l.title.trim(); l.savedTitle = p.title }
    if (l.notes !== l.savedNotes) { p.notes = l.notes; l.savedNotes = l.notes }
    if (team && l.property !== l.savedProperty) { p.property = l.property; l.savedProperty = l.property }
    return p
  }
  const flush = () => { const p = unsaved(); if (Object.keys(p).length) live.current.onSave(p) }
  // Closing by Back, by the shade, by Escape: the drawer unmounts, and what was typed is saved on the way out.
  useEffect(() => () => flush(), []) // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { flush(); onClose() }
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { flush(); onClose() } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })
  // On a phone (Jon, 2026-12-12: "it auto scrolls a little bit down… I have to push it up to get the X"): focusing the
  // panel scrolled the page, and the page kept scrolling behind the card. Focus without scrolling, start the card at
  // its top, and hold the page still while the card is open.
  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
    if (panel.current) panel.current.scrollTop = 0
    const html = document.documentElement, body = document.body
    const was = [html.style.overflow, body.style.overflow, body.style.overscrollBehavior]
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden'; body.style.overscrollBehavior = 'none'
    return () => { html.style.overflow = was[0]; body.style.overflow = was[1]; body.style.overscrollBehavior = was[2] }
  }, [])

  const addLink = async () => {
    const l = cleanLink(url)
    if (!l) { onError('That is not a link.'); return }
    setUrl('')
    if (team) { const r = await send('/api/leadership', { action: 'link', id: c.id, url: l.url }); if (!r.ok) onError(r.error || 'Could not attach.'); reload() }
    else onSave({ links: [...c.links, { id: rid(), label: linkLabel(l.url), url: l.url }] })
  }
  const dropLink = async (id: string) => {
    if (team) { const r = await send('/api/leadership', { action: 'unattach', attachment: id }); if (!r.ok) onError(r.error || 'Could not remove.'); reload() }
    else onSave({ links: c.links.filter(l => l.id !== id) })
  }
  const move = async (to: string) => {
    // The unsaved title and notes ride with the move, in one request: two would race and the edit could be lost.
    const r = await send('/api/boards/cards', { action: 'set', board: board!.id, id: c.id, ...unsaved(), moveTo: to })
    live.current.gone = true
    if (!r.ok) onError(r.error || 'Could not move.')
    onMoved()
  }
  const since = lateSince(c, t)
  const laneName = lanes.find(l => l.id === c.lane)?.name || c.lane
  const areaName = areas.find(a => a.id === c.area)?.name || null
  const prioName = PRIORITIES.find(p => p.id === c.priority)?.name || 'None'

  return (
    <div className="fixed inset-0 z-[55] flex justify-end h-[100dvh]" role="dialog" aria-modal="true" aria-label={c.title}>
      <button type="button" className="absolute inset-0 bg-black/25" onClick={close} aria-label="Close" tabIndex={-1} />
      <div ref={panel} tabIndex={-1} className="relative w-full sm:w-[480px] h-full bg-white shadow-xl overflow-y-auto overscroll-contain outline-none text-[#0A175F]" style={{ fontFamily: "Montserrat, system-ui, sans-serif" }}>
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-line px-4 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] flex items-start gap-2">
          {ro
            ? <h2 className="flex-1 text-[17px] font-bold text-ink break-words py-1">{c.title}</h2>
            : <textarea value={title} onChange={e => setTitle(e.target.value)} onBlur={flush} rows={2}
                className="flex-1 resize-none text-[17px] font-bold text-ink border-0 focus:ring-0 p-0 py-1 bg-transparent" aria-label="Title" />}
          <button type="button" onClick={close} className={BTN + ' w-9 px-0'} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-5">
          {!team && board && desk && canEdit && !c.approvals ? <PromptSection c={c} board={board} flush={flush} onError={onError} reload={reload} focus={!!askFocus} /> : null}

          <div className="flex items-center gap-2 flex-wrap">
            {canToggle ? <button type="button" className={c.done ? BTN : BTN_DARK} onClick={() => onSave({ done: !c.done })}><Check className="w-3.5 h-3.5" />{c.done ? 'Reopen' : 'Mark done'}</button>
              : <span className="text-[12.5px] text-muted">{c.done ? 'Done' : 'Open'}</span>}
            {since ? <span className="text-[12px] font-semibold text-rose-700">Late since {shortDate(since)}</span> : null}
          </div>

          {c.summary ? (
            <div className={`rounded-xl border p-3 ${looksFinished(c) ? 'border-emerald-200 bg-emerald-50/60' : 'border-line bg-app'}`}>
              <div className={LABEL + ' mb-1 flex items-center gap-1'}><Sparkles className="w-3 h-3 text-[#0A175F]" />Where it stands</div>
              <p className="text-[13px] text-ink whitespace-pre-line break-words">{c.summary}</p>
              {looksFinished(c) && canToggle ? <button type="button" className={BTN + ' mt-2 border-emerald-300 text-emerald-800'} onClick={() => onSave({ done: true })}><Check className="w-3.5 h-3.5" />Close it</button> : null}
            </div>
          ) : null}

          {!team && board && desk && canEdit && !c.approvals ? <AgentSection c={c} board={board} flush={flush} onError={onError} reload={reload} /> : null}
          {!team && c.approvals ? <ApprovalsSection onError={onError} reload={reload} /> : null}

          {!hideLane ? (
          <Field label={team ? 'Priority' : 'Lane'}>
              {ro ? <Plain>{laneName}</Plain>
                : <div className="flex flex-wrap gap-1.5">{lanes.map(l => <button type="button" key={l.id} className={chip(c.lane === l.id)} aria-pressed={c.lane === l.id} onClick={() => onSave({ lane: l.id })}>{l.name}</button>)}</div>}
            </Field>
          ) : null}
          {!team ? (
            <Field label="Priority">
              {ro ? <Plain>{prioName}</Plain> : (
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className={chip(!c.priority)} aria-pressed={!c.priority} onClick={() => onSave({ priority: null })}>None</button>
                  {PRIORITIES.map(p => <button type="button" key={p.id} className={chip(c.priority === p.id)} aria-pressed={c.priority === p.id} onClick={() => onSave({ priority: p.id })}>{p.name}</button>)}
                </div>
              )}
            </Field>
          ) : null}
          {areas.length ? (
            <Field label={team ? 'Kind' : 'Area'}>
              {ro || c.auto ? <Plain>{areaName || 'None'}</Plain> : (
                <div className="flex flex-wrap gap-1.5">
                  {!team ? <button type="button" className={chip(!c.area)} onClick={() => onSave({ area: null })}>None</button> : null}
                  {areas.filter(a => !team || a.id !== 'Offline listings' || c.area === a.id).map(a => <button type="button" key={a.id} className={chip(c.area === a.id)} aria-pressed={c.area === a.id} onClick={() => onSave({ area: a.id })}>{a.name}</button>)}
                </div>
              )}
            </Field>
          ) : null}

          <Field label="Due">
            {ro ? <Plain>{c.due ? niceDate(c.due) : 'No date'}</Plain> : (
              <div className="flex flex-wrap gap-1.5 items-center">
                {[['Today', t], ['Tomorrow', addDays(t, 1)], ['Next week', addDays(t, 7)]].map(([l, d]) => <button type="button" key={l} className={chip(c.due === d)} onClick={() => onSave({ due: d })}>{l}</button>)}
                <input type="date" value={c.due || ''} onChange={e => onSave({ due: e.target.value || null })} className={FIELD + ' h-8 w-auto'} aria-label="Due date" />
                {c.due ? <button type="button" className={CHIP} onClick={() => onSave({ due: null })}>No date</button> : null}
              </div>
            )}
            {c.due0 && c.due && c.due0 !== c.due ? <p className="text-[11.5px] text-muted mt-1">First due {niceDate(c.due0)}</p> : null}
          </Field>

          {shared ? (
            <Field label="Who">
              {ro ? <Plain>{c.assignees.length ? c.assignees.map(nameOf).join(', ') : 'Nobody yet'}</Plain> : (
                <>
                  {c.assignees.length ? <div className="flex flex-wrap gap-1.5 mb-1.5">{c.assignees.map(e => <span key={e} className={CHIP + ' pr-0'}>{e === me ? 'You' : nameOf(e)}<button type="button" className="w-8 h-8 -mr-1 inline-flex items-center justify-center rounded-md text-muted hover:text-ink" onClick={() => onSave({ assignees: c.assignees.filter(x => x !== e) })} aria-label={'Remove ' + e}><X className="w-3.5 h-3.5" /></button></span>)}</div> : null}
                  <div className="flex gap-1.5 flex-wrap">
                    {!c.assignees.includes(me) && pool.some(p => p.email === me) ? <button type="button" className={CHIP} onClick={() => onSave({ assignees: [...c.assignees, me] })}><Plus className="w-3 h-3" />Me</button> : null}
                  </div>
                  <input value={who} onChange={e => setWho(e.target.value)} placeholder="Type a name to add someone" className={FIELD + ' mt-1.5'} aria-label="Add a person" />
                  {matches.length ? <div className="flex flex-wrap gap-1.5 mt-1.5">{matches.map(p => <button type="button" key={p.email} className={CHIP} onClick={() => { setWho(''); onSave({ assignees: [...c.assignees, p.email] }) }}><Plus className="w-3 h-3" />{p.name}</button>)}</div> : null}
                </>
              )}
            </Field>
          ) : null}

          {team ? (
            <Field label="Property">
              {ro ? <Plain>{c.property || 'None'}</Plain>
                : <input value={property} onChange={e => setProperty(e.target.value)} onBlur={flush} className={FIELD} aria-label="Property" />}
            </Field>
          ) : null}

          <Field label="Notes">
            {ro ? <p className="text-[13px] text-ink whitespace-pre-line break-words">{c.notes || <span className="text-muted">No notes.</span>}</p>
              : <textarea value={notes} onChange={e => setNotes(e.target.value)} onBlur={flush} rows={4} className={FIELD} aria-label="Notes" placeholder="Anything worth knowing" />}
          </Field>

          {!team && board ? <MediaSection board={board.id} card={c.id} media={c.media} canEdit={canEdit} onMedia={onMedia} /> : null}
          {team && (c.comments || c.photos) ? (
            <Link href={'/tasks?classic=1&item=' + c.id} className="inline-flex items-center gap-1.5 text-[12.5px] underline text-ink"><Camera className="w-3.5 h-3.5" />{c.photos || 0} photos, {c.comments || 0} comments: open in Classic view</Link>
          ) : null}

          {!team ? (
            <Field label={'Subtasks' + (c.subs.length ? ' · ' + c.subs.filter(s => s.done).length + '/' + c.subs.length : '')}>
              <div>
                {c.subs.map(s => (
                  <div key={s.id} className="flex items-center gap-1 -ml-1.5">
                    <button type="button" disabled={ro} onClick={() => onSave({ subs: c.subs.map(x => (x.id === s.id ? { ...x, done: !x.done } : x)) })} aria-label={s.done ? 'Reopen subtask' : 'Finish subtask'}
                      className="w-8 h-8 shrink-0 inline-flex items-center justify-center disabled:opacity-60">
                      <span className={`w-4 h-4 rounded border flex items-center justify-center ${s.done ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-strong bg-white'}`}>{s.done ? <Check className="w-3 h-3" /> : null}</span>
                    </button>
                    <span className={`flex-1 min-w-0 break-words text-[13px] ${s.done ? 'line-through text-muted' : 'text-ink'}`}>{s.title}</span>
                    {s.due ? <span className="text-[11px] text-muted">{niceDate(s.due)}</span> : null}
                    {!ro ? <button type="button" onClick={() => onSave({ subs: c.subs.filter(x => x.id !== s.id) })} aria-label="Remove subtask" title="Remove subtask" className={ICON_BTN}><X className="w-3.5 h-3.5" /></button> : null}
                  </div>
                ))}
              </div>
              {!ro ? (
                <form onSubmit={e => { e.preventDefault(); if (sub.trim()) { onSave({ subs: [...c.subs, { id: rid(), title: sub.trim(), done: false, due: null }] }); setSub('') } }} className="flex gap-2 mt-1.5">
                  <input value={sub} onChange={e => setSub(e.target.value)} placeholder="Add a subtask" className={FIELD} aria-label="New subtask" />
                  <button className={BTN + ' w-9 px-0'} disabled={!sub.trim()} aria-label="Add subtask"><Plus className="w-3.5 h-3.5" /></button>
                </form>
              ) : null}
            </Field>
          ) : null}

          <Field label="Links">
            {c.links.length ? (
              <div>
                {c.links.map(l => (
                  <div key={l.id} className="flex items-center gap-1 text-[13px]">
                    <a href={l.url} target={l.url.startsWith('/') ? undefined : '_blank'} rel="noreferrer" className="flex-1 min-w-0 truncate text-ink underline decoration-line inline-flex items-center gap-1 py-1.5">{l.url.startsWith('/') ? <Link2 className="w-3.5 h-3.5 shrink-0" /> : <ExternalLink className="w-3.5 h-3.5 shrink-0" />}{l.label}</a>
                    {!ro ? <button type="button" onClick={() => dropLink(l.id)} aria-label="Remove link" title="Remove link" className={ICON_BTN}><X className="w-3.5 h-3.5" /></button> : null}
                  </div>
                ))}
              </div>
            ) : ro ? <Plain>None</Plain> : null}
            {!ro ? (
              <form onSubmit={e => { e.preventDefault(); addLink() }} className="flex gap-2 mt-1.5">
                <input value={url} onChange={e => setUrl(e.target.value)} placeholder="Paste a link (a Lighthouse page or any web address)" className={FIELD} aria-label="New link" />
                <button className={BTN + ' w-9 px-0'} disabled={!url.trim()} aria-label="Add link"><Plus className="w-3.5 h-3.5" /></button>
              </form>
            ) : null}
          </Field>

          {!team && boards.length > 1 && canEdit && !c.source ? (
            <Field label={<span className="inline-flex items-center gap-1"><ArrowRightLeft className="w-3 h-3" />Move to another board</span>}>
              <div className="flex flex-wrap gap-1.5">{boards.filter(b => b.id !== board?.id).map(b => <button type="button" key={b.id} className={CHIP} onClick={() => move(b.id)}>{b.kind === 'personal' ? 'My board' : b.name}</button>)}</div>
            </Field>
          ) : null}

          <div className="pt-3 border-t border-line flex items-center gap-2 flex-wrap">
            {canEdit && !c.auto ? <ConfirmButton label={c.fromEmail ? 'Remove (closes it; the email stays)' : 'Delete card'} yes={c.fromEmail ? 'Yes, close it' : 'Yes, delete it'}
              icon={<Trash2 className="w-3.5 h-3.5" />} onYes={() => { live.current.gone = true; onDelete() }} /> : null}
            {c.src ? <span className="text-[11.5px] text-muted ml-auto">Added by {c.src.includes('@') ? nameOf(c.src) : c.src}</span> : null}
          </div>
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div><div className={LABEL + ' mb-1.5'}>{label}</div>{children}</div>
}
function Plain({ children }: { children: ReactNode }) {
  return <p className="text-[13.5px] text-ink">{children}</p>
}

/** Hand the card off, or answer the agent it is with. Jon 12-14: "you shouldn't have to select it". Hand it off routes
 *  like the Ask box (the work type from the card's words, else Eve, who passes it on); Change moves it afterwards. */
function AgentSection({ c, board, flush, onError, reload }: { c: AgentCard; board: Board; flush: () => void; onError: (s: string) => void; reload: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState('')
  const [moving, setMoving] = useState(false)
  const a = c.agent && c.agent.state !== 'done' ? c.agent : null
  if (c.done && !a) return null
  const badge = agentBadge(a)
  const go = async () => {
    if (busy || (a && !text.trim())) return
    flush() // the title and notes typed so far go with it
    setBusy(true)
    const r = await send('/api/boards/cards', a ? { action: 'reply', board: board.id, id: c.id, text } : { action: 'handoff', board: board.id, id: c.id, agent: 'auto', text })
    setBusy(false)
    if (!r.ok) { onError(r.error || 'That did not reach the agent desk.'); return }
    const to = a ? a.name : (HANDOFF_AGENTS.find(x => x.key === r.agent)?.name || 'Eve')
    setText(''); setSent(a ? 'Sent to ' + to + '.' : 'Given to ' + to + (r.why ? ' (' + String(r.why) + ')' : '') + '. It shows here as "With ' + to + '" while they work on it.')
    reload()
  }
  const move = async (agent: string) => {
    if (busy) return
    setBusy(true)
    const r = await send('/api/boards/cards', { action: 'reroute', board: board.id, id: c.id, agent })
    setBusy(false)
    if (!r.ok) { onError(r.error || 'That could not be moved.'); return }
    setSent(String(r.line || '')); setMoving(false); reload()
  }
  return (
    <div className="rounded-xl border border-line bg-[#FAF6EF] p-3">
      <div className={LABEL + ' mb-1.5 flex items-center gap-1'}><Bot className="w-3.5 h-3.5 text-[#0A175F]" />{a ? 'Reply to ' + a.name : 'Hand it off'}
        {badge ? <span className={`ml-auto rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold ${badge.tone === 'amber' ? 'bg-amber-100 text-amber-800' : 'bg-[#F3EADB] text-[#0A175F]'}`}>{badge.label}</span> : null}
      </div>
      <p className="text-[12px] text-muted mb-1.5">{a
        ? (a.state === 'needs' ? a.name + ' is waiting on you. Your answer goes to the agent desk; the card stays here, with them, until they ask again.' : a.name + ' is on it. Their updates land on this card. Anything you add goes to them on the agent desk.')
        : 'It goes to the right agent for the work, or to Eve, who passes it on.'}
        {a ? <button type="button" className="ml-1.5 underline text-[#0A175F]" aria-expanded={moving} onClick={() => setMoving(!moving)}>Change</button> : null}
      </p>
      {a && moving ? (
        <div className="flex flex-wrap gap-1.5 mb-1.5" role="group" aria-label="Move to">
          {HANDOFF_AGENTS.map(x => <button type="button" key={x.key} title={x.role} className={chip(a.key === x.key)} aria-pressed={a.key === x.key} disabled={busy} onClick={() => move(x.key)}>{x.name}</button>)}
        </div>
      ) : null}
      <form onSubmit={e => { e.preventDefault(); go() }} className="space-y-1.5">
        <textarea value={text} onChange={e => setText(e.target.value)} rows={a ? 3 : 2} maxLength={2000} className={FIELD} aria-label={a ? 'Reply' : 'Instruction (optional)'}
          placeholder={a ? 'Your answer for ' + a.name : 'Anything to add? (optional: the card and its notes go with it)'} />
        <button className={BTN_DARK} disabled={busy || (a ? !text.trim() : false)}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}{a ? 'Reply to ' + a.name : 'Hand it off'}</button>
      </form>
      {sent ? <p role="status" className="mt-1.5 text-[12px] text-emerald-800">{sent}</p> : null}
    </div>
  )
}

type ChatLine = { at: string; who: string; kind: string; text: string }
function PromptSection({ c, board, flush, onError, reload, focus }: { c: AgentCard; board: Board; flush: () => void; onError: (s: string) => void; reload: () => void; focus: boolean }) {
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement | null>(null)
  // Opened from a row's Ask button or the board's Ask bar: the box takes the focus (after the panel's own focus).
  useEffect(() => { if (!focus) return; const i = window.setTimeout(() => box.current?.focus({ preventScroll: true }), 60); return () => window.clearTimeout(i) }, [focus])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [lines, setLines] = useState<ChatLine[]>([])
  const [routed, setRouted] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  useEffect(() => {
    let off = false
    send('/api/boards/cards', { action: 'chat', board: board.id, id: c.id }).then(r => { if (!off && r.ok) setLines((r.lines as ChatLine[]) || []) })
    return () => { off = true }
  }, [board.id, c.id])
  const go = async () => {
    const t = text.trim()
    if (busy || !t) return
    flush()
    setBusy(true); setStatus('')
    const r = await send('/api/boards/cards', { action: 'prompt', board: board.id, id: c.id, text: t })
    setBusy(false)
    if (!r.ok) { onError(r.error || 'That did not reach the agents.'); return }
    setText(''); setStatus(String(r.line || '')); setLines((r.lines as ChatLine[]) || [])
    setRouted(r.kind === 'sent' || r.kind === 'added' ? String(r.agent || '') : null)
    if (r.kind !== 'answer') reload()
  }
  const move = async (agent: string) => {
    if (busy) return
    setBusy(true)
    const r = await send('/api/boards/cards', { action: 'reroute', board: board.id, id: c.id, agent })
    setBusy(false)
    if (!r.ok) { onError(r.error || 'That could not be moved.'); return }
    setStatus(String(r.line || '')); setRouted(agent); setMoving(false); reload()
  }
  return (
    <div className="rounded-xl border-[1.5px] border-[#0A175F] bg-white p-3">
      <div className={LABEL + ' mb-1.5 flex items-center gap-1 text-[#0A175F]'}><Sparkles className="w-3 h-3" />Ask or delegate</div>
      <form onSubmit={e => { e.preventDefault(); go() }} className="flex items-end gap-1.5">
        <textarea ref={box} value={text} onChange={e => setText(e.target.value)} rows={2} maxLength={2000} className={FIELD + ' flex-1'} aria-label="Ask or delegate"
          placeholder="Ask a question or hand off a job…"
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go() } }} />
        <button className={BTN_DARK} disabled={busy || !text.trim()} aria-label="Send">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}</button>
      </form>
      <p className="mt-1 text-[11.5px] text-muted">A question gets an answer here; a job goes to the right agent.</p>
      {status ? (
        <p role="status" className="mt-1.5 text-[12px] text-emerald-800">{status}
          {routed ? <button type="button" className="ml-2 underline text-[#0A175F]" onClick={() => setMoving(!moving)}>Change</button> : null}
        </p>
      ) : null}
      {moving && routed ? (
        <div className="flex flex-wrap gap-1.5 mt-1.5" role="group" aria-label="Move to">
          {HANDOFF_AGENTS.map(x => <button type="button" key={x.key} title={x.role} className={chip(routed === x.key)} aria-pressed={routed === x.key} disabled={busy} onClick={() => move(x.key)}>{x.name}</button>)}
        </div>
      ) : null}
      {lines.length ? (
        <ul className="mt-2 space-y-1.5 max-h-72 overflow-y-auto" aria-label="Card chat">
          {lines.map((l, i) => (
            <li key={i} className={`rounded-lg px-2 py-1.5 text-[12.5px] whitespace-pre-line break-words ${l.who === 'Jon' || l.who === 'You' ? 'bg-app' : 'bg-[#F3EADB]'}`}>
              <span className="font-semibold text-ink">{l.who}</span> <span className="text-muted text-[11.5px]">{shortDate(l.at.slice(0, 10))}</span>
              <div className="text-ink">{l.text}</div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

type EveItem = { id: string; kind: string; action: string; summary: string; why: string; at: string }
type OpsItem = { id: string; op: string; status: string; why: string; at: string; by: string }
/** What an approvals card stands for, each with a yes and a no. Eve's go through her own approval path, as you. */
function ApprovalsSection({ onError, reload }: { onError: (s: string) => void; reload: () => void }) {
  const [d, setD] = useState<{ eve: EveItem[]; ops: OpsItem[] | null; chat: string } | null>(null)
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState('')
  const [said, setSaid] = useState('')
  const load = async () => {
    try {
      const r = await fetch('/api/boards/approvals', { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) { setWhy(r.status === 403 ? 'Only admins approve Eve\'s proposals.' : String(j?.error || 'The approvals could not be read.')); return }
      setWhy(''); setD({ eve: j.eve || [], ops: j.ops ?? null, chat: String(j.chat || '') })
    } catch { setWhy('No connection. Try again.') }
  }
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (kind: 'eve' | 'ops', id: string, op: 'approve' | 'decline') => {
    setBusy(kind + id + op); setSaid('')
    const r = await send('/api/boards/approvals', { kind, id, op })
    setBusy('')
    if (!r.ok) onError(r.error || 'That did not go through.')
    else setSaid(op === 'approve' ? (r.done ? 'Done: ' + r.done : 'Approved.') : 'Declined.')
    await load(); reload()
  }
  const when = (iso: string) => { const t = new Date(iso); return Number.isFinite(t.getTime()) ? t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '' }
  return (
    <div className="rounded-xl border border-line bg-white p-3">
      <div className={LABEL + ' mb-1.5 flex items-center gap-1'}><ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />Waiting for your yes</div>
      {why ? <p className="text-[12.5px] text-rose-700">{why}</p> : !d ? <p className="text-[12.5px] text-muted flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />Loading…</p> : (
        <div className="space-y-3">
          {d.eve.length ? (
            <ul className="divide-y divide-line/70">
              {d.eve.map(x => (
                <li key={x.id} className="py-2">
                  <p className="text-[13px] font-semibold text-ink break-words">{x.summary}</p>
                  <p className="text-[11.5px] text-muted break-words">{[x.kind === 'draft' ? 'Draft' : 'Eve proposes', x.action.replace(/_/g, ' '), when(x.at)].filter(Boolean).join(' · ')}{x.why ? ' · ' + x.why : ''}</p>
                  <div className="mt-1.5 flex gap-1.5">
                    <button type="button" className={BTN_DARK} disabled={!!busy} onClick={() => act('eve', x.id, 'approve')}>{busy === 'eve' + x.id + 'approve' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}Approve</button>
                    <button type="button" className={BTN} disabled={!!busy} onClick={() => act('eve', x.id, 'decline')}>{busy === 'eve' + x.id + 'decline' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}Decline</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : d.ops === null || !d.ops.length ? <p className="text-[12.5px] text-muted">Nothing waiting from Eve.</p> : null}
          {d.ops && d.ops.length ? (
            <div>
              <p className="text-[12px] text-muted mb-1">Agent actions run only with your yes in Eve&apos;s chat: that message is the approval on record, so they are approved there, not here. You can decline one here.</p>
              <ul className="divide-y divide-line/70">
                {d.ops.map(x => (
                  <li key={x.id} className="py-2">
                    <p className="text-[13px] font-semibold text-ink break-words">#{x.id} · {x.op.replace(/_/g, ' ')}</p>
                    <p className="text-[11.5px] text-muted break-words">{[x.by ? 'Asked by ' + x.by : '', when(x.at), x.why].filter(Boolean).join(' · ')}</p>
                    <div className="mt-1.5 flex gap-1.5 flex-wrap">
                      {d.chat ? <a href={d.chat} target="_blank" rel="noreferrer" className={BTN}><ExternalLink className="w-3.5 h-3.5" />Approve in Eve&apos;s chat</a> : null}
                      <button type="button" className={BTN} disabled={!!busy} onClick={() => act('ops', x.id, 'decline')}>{busy === 'ops' + x.id + 'decline' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}Decline</button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {said ? <p role="status" className="text-[12px] text-emerald-800 break-words">{said}</p> : null}
        </div>
      )}
    </div>
  )
}
