'use client'
// THE CARD, OPENED, on the right (full screen on a phone). Every choice is a row of buttons (Jon's standing rule: no
// drop-downs). Title and notes save when you leave the box, press Escape, or close the card, whichever comes first.
// Back on a phone closes it (the page pushes ?card= when it opens). Someone who cannot edit reads plain text.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, X, Plus, Link2, ExternalLink, ArrowRightLeft, Sparkles, Camera, Trash2 } from 'lucide-react'
import { PRIORITIES, type Area, type Media } from '@/lib/boards-rules'
import { cleanLink, linkLabel } from '@/lib/board-rules'
import { type Card, type Board, type Person, type Lane, BTN, BTN_DARK, CHIP, FIELD, LABEL, ICON_BTN, chip, send, rid, cap, first, niceDate, todayET, addDays, lateSince, shortDate, looksFinished, ConfirmButton } from './shared'
import { MediaSection } from './Media'

export function Drawer({ c, team, board, boards, canEdit, canToggle, lanes, areas, people, me, onClose, onSave, onDelete, onMoved, onError, reload, onMedia }: {
  c: Card; team: boolean; board?: Board; boards: Board[]; canEdit: boolean; canToggle: boolean; lanes: Lane[]; areas: Area[]; people: Person[]; me: string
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
      <div ref={panel} tabIndex={-1} className="relative w-full sm:w-[480px] h-full bg-white shadow-xl overflow-y-auto overscroll-contain outline-none">
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-line px-4 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] flex items-start gap-2">
          {ro
            ? <h2 className="flex-1 text-[17px] font-bold text-ink break-words py-1">{c.title}</h2>
            : <textarea value={title} onChange={e => setTitle(e.target.value)} onBlur={flush} rows={2}
                className="flex-1 resize-none text-[17px] font-bold text-ink border-0 focus:ring-0 p-0 py-1 bg-transparent" aria-label="Title" />}
          <button type="button" onClick={close} className={BTN + ' w-9 px-0'} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-5">
          <div className="flex items-center gap-2 flex-wrap">
            {canToggle ? <button type="button" className={c.done ? BTN : BTN_DARK} onClick={() => onSave({ done: !c.done })}><Check className="w-3.5 h-3.5" />{c.done ? 'Reopen' : 'Mark done'}</button>
              : <span className="text-[12.5px] text-muted">{c.done ? 'Done' : 'Open'}</span>}
            {since ? <span className="text-[12px] font-semibold text-rose-700">Late since {shortDate(since)}</span> : null}
          </div>

          {c.summary ? (
            <div className={`rounded-xl border p-3 ${looksFinished(c) ? 'border-emerald-200 bg-emerald-50/60' : 'border-line bg-app'}`}>
              <div className={LABEL + ' mb-1 flex items-center gap-1'}><Sparkles className="w-3 h-3 text-violet-500" />Where it stands</div>
              <p className="text-[13px] text-ink whitespace-pre-line break-words">{c.summary}</p>
              {looksFinished(c) && canToggle ? <button type="button" className={BTN + ' mt-2 border-emerald-300 text-emerald-800'} onClick={() => onSave({ done: true })}><Check className="w-3.5 h-3.5" />Close it</button> : null}
            </div>
          ) : null}

          <Field label={team ? 'Priority' : 'Lane'}>
            {ro ? <Plain>{laneName}</Plain>
              : <div className="flex flex-wrap gap-1.5">{lanes.map(l => <button type="button" key={l.id} className={chip(c.lane === l.id)} aria-pressed={c.lane === l.id} onClick={() => onSave({ lane: l.id })}>{l.name}</button>)}</div>}
          </Field>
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
