'use client'
// THE GM DESK (Jon, 2026-12-23): the first tab of the GM dashboard, Jon only. His email sorted into piles; each item
// says what Yes does, shows the reply as the email itself (edit the words in place, or ask Claude for a change, and the
// new words are highlighted), the steps after Yes, who has it and when it is due, and every change with Undo.
// Nothing here sends: Yes marks an item "approved, not sent" while sending is off. The rules are in lib/gm-desk-rules.ts.
// The look follows the desk sample Mia passed (12-23): navy, sand and white, 44px targets, 16px inputs, red only for a
// failure.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  STATUS_LABEL, fieldWord, sortItems, draftTimePassed, deskView, deskTab, deskTitle, deskSentence, mainLabel, mainButton, readLine, groupKey, groupTitle, personKey, personTitle, isArchivedRow, WORTH_MAX,
  isOwnKind, trackerLine, type Item, type Version, type Question,
  foundOf, lookedUp, slackProblem, needsSpanish,
} from '@/lib/gm-desk-rules'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const tomorrowET = () => { const d = new Date(todayET() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }
const dayWord = (d: string | null) => { if (!d) return ''; const t = todayET(); if (d === t) return 'Today'; if (d < t) return 'Overdue'; if (d === tomorrowET()) return 'Tomorrow'; return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }
const when = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso); if (!Number.isFinite(d.getTime())) return ''
  const same = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) === todayET()
  return d.toLocaleString('en-US', same ? { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' } : { month: 'short', day: 'numeric', timeZone: 'America/New_York' })
}
const senderName = (s: string) => (s.replace(/<[^>]*>/, '').replace(/"/g, '').trim() || s).slice(0, 60)
const OPEN = new Set(['open', 'failed'])

/** The words that changed between two drafts, as runs to highlight (a word-level LCS, as in the sample). */
export function diffRuns(a: string, b: string): { t: string; new: boolean }[] {
  const A = a.split(/(\s+)/), B = b.split(/(\s+)/)
  if (A.length * B.length > 400_000) return [{ t: b, new: false }]
  const L = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1))
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const out: { t: string; new: boolean }[] = []
  const add = (t: string, n: boolean) => { const last = out[out.length - 1]; if (last && last.new === n) last.t += t; else out.push({ t, new: n }) }
  let i = 0, j = 0
  while (j < B.length) {
    if (i < A.length && A[i] === B[j]) { add(B[j], false); i++; j++ }
    else if (i >= A.length || L[i][j + 1] >= L[i + 1][j]) { add(B[j], !/^\s+$/.test(B[j])); j++ }
    else i++
  }
  return out
}

const grow = (e: { currentTarget: HTMLTextAreaElement }) => { const t = e.currentTarget; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px' }
const growRef = (t: HTMLTextAreaElement | null) => { if (t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px' } }

type State = { on: boolean; lastRunAt: string | null; lastRun?: { at: string; failed: number; left: number; stopped: string | null } | null; mailbox: string | null; granted: boolean }
type Tab = 'you' | 'agents' | 'done'
const FIRST = 5

// THE SIMPLE DESK (Jon 12-24 10:17 PM ET: "cleaner and easier to understand and do"; gm-desk/simple-spec.md, sample
// simple-v3). Three tabs and one box. For you: one list, soonest first, one item open at a time, five then "Show more".
// Agents: what someone else has or what comes back later (trackers, mail waiting on others, future reminders). Done.
export function GmDesk() {
  const [items, setItems] = useState<Item[] | null>(null)
  const [state, setState] = useState<State | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [notReady, setNotReady] = useState(false)
  const [tab, setTab] = useState<Tab>('you')
  const [openId, setOpenId] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [look, setLook] = useState(false)
  const [arch, setArch] = useState(false)
  const autoOpened = useRef(false)
  const [side, setSide] = useState<'filed' | 'private' | null>(null)
  const [undoIds, setUndoIds] = useState<string[] | null>(null)
  const [sorting, setSorting] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const tt = useRef<any>(null)
  const say = (m: string, ms = 5000) => { clearTimeout(tt.current); setToast(m); tt.current = setTimeout(() => { setToast(null); setUndoIds(null) }, ms) }

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/gm/desk', { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (j?.notReady) { setNotReady(true); setItems([]); return }
      if (!r.ok || !j?.ok) { setErr(j?.error || j?.message || 'The desk could not be read just now.'); return }
      setErr(null); setItems(j.items || []); setState(j.state || null)
    } catch { setErr('The desk could not be read just now.') }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60_000); return () => clearInterval(t) }, [load])

  const lists = useMemo(() => {
    const out = { you: [] as Item[], agents: [] as Item[], worth: [] as Item[], filed: [] as Item[], private: [] as Item[], archived: [] as Item[] }
    const why: Record<string, string> = {}
    const mb = state?.mailbox || ''
    for (const it of (items || []).filter(x => OPEN.has(x.status))) { out[deskTab(it, new Date(), mb)].push(it); const d = deskView(it, new Date(), mb); if (d.why) why[it.id] = d.why }
    // Mail Jon archived in Gmail with no reply seen: one row at the bottom of For you, not one row each.
    out.archived = out.you.filter(isArchivedRow).sort((a, b) => (b.last_msg_at || '').localeCompare(a.last_msg_at || '')); out.you = out.you.filter(it => !isArchivedRow(it))
    // Time card mails are one item; Done on it lists every email it closes.
    const group: Record<string, Item[]> = {}, firstOf: Record<string, string> = {}
    const fold = (list: Item[], pre: string) => list.filter(it => {
      const k = groupKey(it) || personKey(it.sender, mb); if (!k) return true
      const key = pre + k
      if (!firstOf[key]) { firstOf[key] = it.id; group[it.id] = [it]; gkey[it.id] = k; return true }
      group[firstOf[key]].push(it); return false
    })
    const gkey: Record<string, string> = {}
    // Overdue first (oldest first), then today, then later, then no date.
    const dueSort = (a: Item, b: Item) => (a.due || '9999').localeCompare(b.due || '9999')
    out.you = fold(sortItems(out.you).sort(dueSort), 'you:')
    out.worth = fold([...out.worth].sort((a, b) => (b.last_msg_at || '').localeCompare(a.last_msg_at || '')), 'worth:')
    out.filed = [...out.filed, ...out.worth.slice(WORTH_MAX)]; out.worth = out.worth.slice(0, WORTH_MAX)
    out.agents = [...out.agents].sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'))
    return { ...out, why, group, gkey }
  }, [items, state?.mailbox])
  const replace = (it: Item) => setItems(list => { const l = list || []; return l.some(x => x.id === it.id) ? l.map(x => (x.id === it.id ? it : x)) : [it, ...l] })
  // After an item closes, the next one in the same list opens.
  const nextAfter = (id: string, list: Item[]) => { const i = list.findIndex(x => x.id === id); const rest = list.filter(x => x.id !== id); return rest[Math.min(Math.max(i, 0), rest.length - 1)]?.id || null }

  const patchOne = async (it: Item, p: Record<string, unknown>) => {
    const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'patch', id: it.id, patch: p, expect: it.updated_at }) })
    const j = await r.json().catch(() => ({}))
    if (j?.ok && j.item) { replace(j.item); return j.item as Item }
    say(j?.error || 'That did not save.', 6000); return null
  }
  // Done (nothing is sent): closes on the desk only, each its own change so each can be undone.
  const closeMany = async (list: Item[], from: Item[]) => {
    const ok: string[] = []
    const next = openId ? nextAfter(openId, from) : null
    for (const it of list) if (await patchOne(it, { status: 'done' })) ok.push(it.id)
    if (ok.length) { setOpenId(next); setUndoIds(ok); say(ok.length === 1 ? 'Done. Nothing was sent.' : `Done: ${ok.length}. Nothing was sent.`) }
  }
  const undoDone = async () => {
    const ids = undoIds || []; setUndoIds(null); setToast(null)
    for (const id of ids) { const it = (items || []).find(x => x.id === id); if (it) await patchOne(it, { status: 'open' }) }
    say('Brought back.')
  }
  const sortNow = async () => {
    setSorting(true)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'sort' }) })
      const j = await r.json().catch(() => ({}))
      say(j?.ok ? `Read ${j.looked} thread${j.looked === 1 ? '' : 's'}: ${j.made} new, ${j.updated} updated.${j.failed ? ` ${j.failed} could not be read; they are tried again next time.` : ''}${j.stopped ? ' Stopped early; refresh again for the rest.' : ''}` : (j?.why || j?.error || 'The inbox could not be read.'), 8000)
      await load()
    } finally { setSorting(false) }
  }

  if (notReady) return <div className="gd gs"><Style /><SimpleStyle /><p className="gs-empty">The desk is built but its tables are not set up yet.</p></div>

  const read = readLine(state?.lastRunAt || null)
  const unread = (state?.lastRun?.failed || 0) + (state?.lastRun?.left || 0)
  const you = lists.you, shownYou = all ? you : you.slice(0, FIRST)
  // The top item opens when the page first loads.
  useEffect(() => { if (!autoOpened.current && lists.you.length) { autoOpened.current = true; setOpenId(lists.you[0].id) } }, [lists.you])
  const go = (t: Tab) => { setTab(t); setOpenId(null); setSide(null) }
  const card = (it: Item, from: Item[]) => lists.gkey[it.id]?.startsWith('person:') && (lists.group[it.id]?.length || 0) > 1 ? (
    <div key={it.id} className={'gs-card' + (openId === it.id ? ' gs-on' : '')}>
      <button type="button" className="gs-head" aria-expanded={openId === it.id} onClick={() => setOpenId(openId === it.id ? null : it.id)}><span>{personTitle(it.sender, lists.group[it.id].length)}</span>{it.due ? <em className={it.due <= todayET() ? 'gs-now' : ''}>{dayWord(it.due)}</em> : null}</button>
      {openId === it.id ? <div className="gs-body"><Inner list={lists.group[it.id]} render={(m, on, toggle, closed) => (
        <Card key={m.id} it={m} why={lists.why[m.id] || ''} on={on} onOpen={toggle} onChange={replace} say={say}
          onClosed={(msg) => { closed(); if (msg) say(msg, 6000) }} onDone={list => closeMany(list, from)} />
      )} /></div> : null}
    </div>
  ) : (
    <Card key={it.id} it={it} why={lists.why[it.id] || ''} on={openId === it.id} members={lists.group[it.id]} groupOf={lists.gkey[it.id]}
      onOpen={() => setOpenId(openId === it.id ? null : it.id)} onChange={replace} say={say}
      onClosed={(msg) => { setOpenId(nextAfter(it.id, from)); if (msg) say(msg, 6000) }}
      onDone={list => closeMany(list, from)} />
  )

  return (
    <div className="gd gs">
      <Style /><SimpleStyle />
      <header className="gs-top">
        <div className="gs-hin">
          <h1>GM Desk</h1>
          <span className={read.stale ? 'gs-stale' : ''}>{read.text}{unread ? `, ${unread} still to read` : ''}{state && !state.granted ? '. Gmail permission is off' : ''}. <button type="button" onClick={sortNow} disabled={sorting}>{sorting ? 'Reading…' : 'Refresh'}</button></span>
        </div>
        <nav aria-label="Desk">
          <button type="button" aria-current={tab === 'you' ? 'page' : undefined} onClick={() => go('you')}>For you {you.length + (lists.archived.length ? 1 : 0) || ''}</button>
          <button type="button" aria-current={tab === 'agents' ? 'page' : undefined} onClick={() => go('agents')}>In progress {lists.agents.length || ''}</button>
          <button type="button" aria-current={tab === 'done' ? 'page' : undefined} onClick={() => go('done')}>Done</button>
        </nav>
      </header>
      {err ? <p className="gd-alert gd-bad" role="alert">{err} <button type="button" className="gd-text" onClick={load}>Try again</button></p> : null}
      <main className="gs-main"><div className="gs-page">
        {tab === 'you' && !side ? <>
          {!items ? <p className="gs-empty">Loading…</p> : you.length ? <h2>{you.length === 1 ? '1 thing needs you' : `${you.length} things need you`}</h2>
            : <div className="gs-empty"><h2>Nothing needs you</h2><p>{lists.agents.length ? `${lists.agents.length} in progress. They return here when they need you.` : 'New mail lands here when it needs you.'}</p></div>}
          {shownYou.map(it => card(it, you))}
          {!all && you.length > FIRST ? <button type="button" className="gs-fold" onClick={() => setAll(true)}><span>Show {you.length - FIRST} more</span></button> : null}
          {lists.archived.length ? <>
            <button type="button" className="gs-fold" aria-expanded={arch} onClick={() => setArch(x => !x)}><span>{lists.archived.length} you archived in Gmail. Still need any?</span><span>{arch ? 'Hide' : 'Show'}</span></button>
            {arch ? <>
              <p className="gs-small"><button type="button" className="gd-text" onClick={() => closeMany(lists.archived, lists.archived)}>Done all {lists.archived.length}</button> Nothing is sent. Undo brings them back.</p>
              {lists.archived.map(it => card(it, lists.archived))}
            </> : null}
          </> : null}
          {lists.worth.length ? <>
            <button type="button" className="gs-fold" aria-expanded={look} onClick={() => setLook(x => !x)}><span>{lists.worth.length} more worth a look</span><span>{look ? 'Hide' : 'Show'}</span></button>
            {look ? lists.worth.map(it => card(it, lists.worth)) : null}
          </> : null}
          <p className="gs-small">
            <button type="button" className="gd-text" onClick={() => { setSide('filed'); setOpenId(null) }}>Filed mail ({lists.filed.length})</button>
            {lists.private.length ? <button type="button" className="gd-text" onClick={() => { setSide('private'); setOpenId(null) }}>Private mail ({lists.private.length})</button> : null}
          </p>
        </> : null}
        {tab === 'you' && side ? <>
          <p><button type="button" className="gd-text" onClick={() => setSide(null)}>Back to For you</button></p>
          <h2>{side === 'filed' ? 'Filed mail' : 'Private mail'}</h2>
          {side === 'private' ? <>
            <p className="gs-soft">Private mail is never read, summarised or sent to any model.</p>
            {lists.private.map(it => <div key={it.id} className="gs-card gs-line"><span>{senderName(it.sender)} · {when(it.last_msg_at)}</span>{it.link ? <a className="gd-text" href={it.link} target="_blank" rel="noopener noreferrer">Open in Gmail</a> : null}</div>)}
          </> : lists.filed.length ? lists.filed.map(it => card(it, lists.filed)) : <p className="gs-empty">Nothing filed.</p>}
        </> : null}
        {tab === 'agents' ? <>
          <h2>{lists.agents.length ? `${lists.agents.length} in progress` : 'Nothing in progress'}</h2>
          {lists.agents.map(it => <AgentCard key={it.id} it={it} on={openId === it.id} onOpen={() => setOpenId(openId === it.id ? null : it.id)} onChange={replace} say={say}
            onTake={async () => { const done = await patchOne(it, isOwnKind(it.kind) ? { due: todayET() } : { bucket: 'needs_you' }); if (done) { setOpenId(null); say('Moved to For you.') } }}
            onDone={() => closeMany([it], lists.agents)} />)}
        </> : null}
        {tab === 'done' ? <Completed onBack={it => { replace(it); say('Brought back.') }} /> : null}
      </div></main>
      <div className="gs-dock"><ChatBox openId={openId} onMade={(it, line) => { replace(it); setUndoIds(null); setTab('you'); setSide(null); setOpenId(it.id); say(line, 8000) }} /></div>
      {toast ? <div className="gd-toast" role="status"><span>{toast}</span>{undoIds?.length ? <button type="button" onClick={undoDone}>Undo</button> : null}<button type="button" onClick={() => { setToast(null); setUndoIds(null) }}>OK</button></div> : null}
    </div>
  )
}

/** The threads inside one person's row: one open at a time, the first open. */
function Inner({ list, render }: { list: Item[]; render: (it: Item, on: boolean, toggle: () => void, closed: () => void) => ReactNode }) {
  const [open, setOpen] = useState<string | null>(list[0]?.id || null)
  return <>{list.map((m, i) => render(m, open === m.id, () => setOpen(open === m.id ? null : m.id), () => setOpen(list[i + 1]?.id || null)))}</>
}

/** One item: closed it is one line; open it shows one sentence, the real reply, one main button and Done / Later. */
function Card({ it, why, on, members, groupOf, onOpen, onChange, say, onClosed, onDone }: { it: Item; why: string; on: boolean; members?: Item[]; groupOf?: string; onOpen: () => void; onChange: (it: Item) => void; say: (m: string, ms?: number) => void; onClosed: (msg?: string) => void; onDone: (list: Item[]) => void }) {
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [listing, setListing] = useState(false)
  const [keep, setKeep] = useState<Set<string>>(new Set())
  const many = (members?.length || 0) > 1
  const title = many ? groupTitle(groupOf || 'Time cards', members!.length, it.sender) : deskTitle(it)
  const due = it.due ? dayWord(it.due) : when(it.last_msg_at)
  const now = !!it.due && it.due <= todayET()
  const post = async (p: Record<string, unknown>): Promise<Item | null> => {
    setBusy(true)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'patch', id: it.id, patch: p, expect: it.updated_at }) })
      const j = await r.json().catch(() => ({}))
      if (j?.item) onChange(j.item)
      if (j?.ok && j.item) return j.item
      say(j?.error || 'That did not save. Your words are kept.', 6000); return null
    } finally { setBusy(false) }
  }
  const main = mainLabel(it), button = mainButton(it)
  const gap = /\[[^\]\n]{1,80}\]/.test((it.draft?.body || '') + ' ' + (it.draft?.subject || ''))
  const noTo = it.kind === 'email' && !!it.draft && !it.draft.to.length
  const late = it.draft ? draftTimePassed(it.draft.body, it.draft.at) : ''
  const approve = async () => { if (await post({ status: 'ready' })) onClosed(it.kind === 'bill' ? 'Approved. Nothing is paid from here.' : 'Approved, not sent. Sending is off.') }
  const later = async () => { if (await post({ status: 'snoozed', due: tomorrowET() })) onClosed('Moved to tomorrow.') }
  const chosen = many ? members!.filter(m => !keep.has(m.id)) : [it]
  return (
    <div className={'gs-card' + (on ? ' gs-on' : '')}>
      <button type="button" className="gs-head" aria-expanded={on} onClick={onOpen}><span>{title}</span>{due ? <em className={now ? 'gs-now' : ''}>{due}</em> : null}</button>
      {on ? <div className="gs-body">
        {it.private ? <p>Private mail. It is not read, summarised or sent to any model.</p> : <p>{deskSentence(why, it.what) || it.todo}</p>}
        {!it.private ? <Found it={it} onChange={onChange} say={say} /> : null}
        {it.kind === 'slack' && it.draft?.slack ? <SlackPane it={it} onChange={onChange} say={say} post={post} busy={busy} onLater={later} onDone={() => onDone([it])} onSent={() => onClosed('Queued for Slack. It posts within five minutes, and its progress is under In progress.')} /> : null}
        {it.kind !== 'slack' && !it.private && it.draft ? (
          <div className="gs-paper">
            <div className="gs-to"><span>To</span> {(it.draft.to || []).join(', ') || 'nobody yet'}</div>
            {editing ? <textarea className="gs-ta" autoFocus aria-label="Your reply" defaultValue={it.draft.body} onBlur={async e => { setEditing(false); if (e.target.value !== it.draft?.body) await post({ 'draft.body': e.target.value }) }} />
              : <><p className="gs-peek">{it.draft.body.replace(/\n+/g, ' ')}</p><button type="button" className="gd-text gs-ed" onClick={() => setEditing(true)}>Read and edit</button></>}
          </div>
        ) : null}
        {!it.private && it.link ? <Answers id={it.id} label="See the email" /> : it.private && it.link ? <a className="gd-text" href={it.link} target="_blank" rel="noopener noreferrer">Open in Gmail</a> : null}
        {it.kind === 'slack' ? null : listing && many ? (
          <div className="gd-glist" role="group" aria-label="Emails this would close">
            <p>This closes these on the desk (Gmail is not touched):</p>
            {members!.map(m => <label key={m.id}><input type="checkbox" checked={!keep.has(m.id)} onChange={() => setKeep(k => { const n = new Set(k); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n })} /><span>{m.title}<small> · {senderName(m.sender)}</small></span></label>)}
            <div><button type="button" className="gd-main" disabled={!chosen.length} onClick={() => { setListing(false); onDone(chosen) }}>Close {chosen.length}</button><button type="button" className="gd-text" onClick={() => setListing(false)}>Cancel</button></div>
          </div>
        ) : (
          <div className="gs-act">
            {main ? <button type="button" className="gd-main gs-big" disabled={busy || gap || noTo || !!late} onClick={approve}>{gap ? 'Fill in the [blank] first' : noTo ? 'Add who it goes to first' : late ? '"' + late.trim() + '" has passed. Edit the reply' : main}</button>
              : <button type="button" className="gd-main gs-big" disabled={busy} onClick={() => (many ? setListing(true) : onDone([it]))}>{button}</button>}
            <div className="gs-pair">
              {main ? <button type="button" className="gd-text" disabled={busy} onClick={() => onDone([it])}>{it.kind === 'bill' ? 'Done, handled elsewhere' : 'Done, no reply'}</button> : null}
              <button type="button" className="gd-text" disabled={busy} onClick={later}>Later</button>
            </div>
          </div>
        )}
        <History it={it} onChange={onChange} say={say} />
      </div> : null}
    </div>
  )
}

/** The history and Undo, behind a small link in the open item. */
function History({ it, onChange, say }: { it: Item; onChange: (it: Item) => void; say: (m: string, ms?: number) => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const load = async () => { const r = await fetch('/api/gm/desk?id=' + it.id, { cache: 'no-store' }); const j = await r.json().catch(() => ({})); if (j?.ok) setVersions(j.versions || []) }
  const undo = async (v: Version) => {
    const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'undo', version: v.id }) })
    const j = await r.json().catch(() => ({}))
    if (j?.item) onChange(j.item)
    if (j?.ok) { say('Undone.'); load() } else say(j?.error || 'That could not be undone.', 6000)
  }
  return (
    <details className="gs-hist" onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open && !versions) load() }}>
      <summary>History</summary>
      <ul className="gd-log">
        {(versions || []).map(v => <li key={v.id}><span className={v.undone_at ? 'gd-gone' : ''}><b>{v.by}</b> changed the {v.changes.map(c => fieldWord(c.field)).join(', ')} · {when(v.at)}</span>{!v.undone_at ? <button type="button" className="gd-text" onClick={() => undo(v)}>Undo</button> : <span className="gd-meta">undone</span>}</li>)}
        {[...it.receipt].reverse().map((r, i) => <li key={'r' + i} className="gd-meta">{when(r.at)} · {r.by}: {r.what}</li>)}
      </ul>
    </details>
  )
}

/** A thing someone else has, or that comes back later: who, the last thing that happened, what comes next and when. */
function AgentCard({ it, on, onOpen, onChange, say, onTake, onDone }: { it: Item; on: boolean; onOpen: () => void; onChange: (it: Item) => void; say: (m: string, ms?: number) => void; onTake: () => void; onDone: () => void }) {
  const who = it.kind === 'tracker' ? 'Follow-ups' : it.kind === 'reminder' ? 'Reminder' : 'Waiting on ' + (senderName(it.sender) || 'a reply')
  const last = it.kind === 'tracker' ? deskSentence('', trackerLine(it)) : it.receipt.length ? it.receipt[it.receipt.length - 1].what : deskSentence('', it.what)
  const next = it.due ? (isOwnKind(it.kind) ? (it.kind === 'tracker' ? 'Follows up again ' : 'Comes back to you ') : 'Due ') + dayWord(it.due) : it.kind === 'tracker' ? 'Follows up until every question has an answer' : ''
  if (on && isOwnKind(it.kind)) return <div className="gs-card gs-on gs-own"><OwnPane item={it} onChange={onChange} onClose={onOpen} say={say} onDone={onDone} /></div>
  return (
    <div className="gs-card">
      <div className="gs-who"><div className="gs-ava" aria-hidden="true">{(it.kind === 'email' || it.kind === 'bill' ? senderName(it.sender) : who).slice(0, 1).toUpperCase()}</div><div>
        <b>{deskTitle(it)}</b>
        <p className="gs-soft">{who}</p>
        {last ? <p className="gs-step gs-one">{last}</p> : null}
        {next ? <p className="gs-step"><b>Next:</b> {next}</p> : null}
        {it.kind === 'slack' && it.draft?.slack ? <SlackStatus it={it} onChange={onChange} say={say} /> : null}
        <div className="gs-links">
          {isOwnKind(it.kind) ? <button type="button" className="gd-text" onClick={onOpen}>Open</button> : it.link ? <a className="gd-text" href={it.link} target="_blank" rel="noopener noreferrer">See the email</a> : null}
          <button type="button" className="gd-text" onClick={onTake}>Take it back</button>
          <button type="button" className="gd-text" onClick={onDone}>Done</button>
        </div>
      </div></div>
    </div>
  )
}

/** What the desk looked up on its own (urgent items) or before a Slack note, with where each line came from. Read-only. */
function Found({ it, onChange, say }: { it: Item; onChange: (it: Item) => void; say: (m: string, ms?: number) => void }) {
  const [busy, setBusy] = useState(false)
  const lines = foundOf(it)
  const look = async () => {
    setBusy(true)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'look', id: it.id }) })
      const j = await r.json().catch(() => ({}))
      if (j?.ok && j.item) onChange(j.item); else say(j?.error || 'The look-up did not answer. Try again.', 6000)
    } finally { setBusy(false) }
  }
  if (!lines.length) return lookedUp(it) || isOwnKind(it.kind) ? null : <p className="gs-small"><button type="button" className="gd-text" disabled={busy} onClick={look}>{busy ? 'Looking…' : 'Look it up'}</button> Reads the stay, Breezeway, guest issues and Slack. Changes nothing.</p>
  return (
    <div className="gs-found">
      <h3>{it.kind === 'slack' ? 'Checked before writing it' : 'What the desk found on its own'} <small>{when(lines[0].at)}</small></h3>
      {lines.map((l, i) => <p key={i}><b>{l.where}</b>{l.what}</p>)}
      <button type="button" className="gd-text" disabled={busy} onClick={look}>{busy ? 'Looking…' : 'Look again'}</button>
    </div>
  )
}

/** A Slack note from the chat box: the message, the channel, who is tagged, and Send to Slack. Nothing posts before the press. */
function SlackPane({ it, onChange, say, post, busy, onLater, onDone, onSent }: { it: Item; onChange: (it: Item) => void; say: (m: string, ms?: number) => void; post: (p: Record<string, unknown>) => Promise<Item | null>; busy: boolean; onLater: () => void; onDone: () => void; onSent: () => void }) {
  const [editing, setEditing] = useState(false)
  const [working, setWorking] = useState(false)
  const p = it.draft!.slack!
  const problem = slackProblem(it)
  const act = async (action: string): Promise<Item | null> => {
    setWorking(true)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, id: it.id }) })
      const j = await r.json().catch(() => ({}))
      if (j?.item) onChange(j.item)
      if (j?.ok && j.item) return j.item
      say(j?.error || 'That did not go through. Nothing was posted.', 7000); return null
    } finally { setWorking(false) }
  }
  const spanishOld = needsSpanish(p.channel) && p.en.trim() !== (it.draft?.body || '').trim()
  if (p.state === 'queued' || p.state === 'posted' || p.state === 'deleting' || p.state === 'deleted') return <><p className="gs-peek gs-pre">{it.draft!.body}</p><SlackStatus it={it} onChange={onChange} say={say} /></>
  return (
    <>
      <div className="gs-paper gs-slack">
        <div className="gs-to"><span>Channel</span> #{p.channel}{!p.channelId ? <em className="gs-bad"> not found in Slack</em> : null}</div>
        <div className="gs-to"><span>Tags</span> {p.people.map((x, i) => <span key={i} className={x.id ? '' : 'gs-bad'}>{i ? ', ' : ''}@{x.full || x.name}{x.id ? '' : ' (not found)'}</span>)}</div>
        <div className="gs-to"><span>Posts as</span> the Eve bot, labelled Jon&apos;s AI assistant (GM desk)</div>
        {editing ? <textarea className="gs-ta" autoFocus aria-label="The note" defaultValue={it.draft!.body} onBlur={async e => { setEditing(false); if (e.target.value !== it.draft?.body) await post({ 'draft.body': e.target.value }) }} />
          : <><p className="gs-peek gs-pre">{it.draft!.body}</p><button type="button" className="gd-text gs-ed" onClick={() => setEditing(true)}>Edit the note</button></>}
        {needsSpanish(p.channel) ? <div className="gs-es"><span>Spanish under it, for the team</span><p className="gs-pre">{p.es || 'Not written yet.'}</p>
          {spanishOld || !p.es ? <button type="button" className="gd-text" disabled={working} onClick={() => act('slack_es')}>{working ? 'Writing…' : 'Redo Spanish'}</button> : null}</div> : null}
      </div>
      {p.note ? <p className="gs-small gs-bad">{p.note}</p> : null}
      <div className="gs-act">
        <button type="button" className="gd-main gs-big" disabled={busy || working || !!problem} onClick={async () => { if (await act('slack_send')) onSent() }}>{problem || (working ? 'Queuing…' : 'Send to Slack')}</button>
        <div className="gs-pair">
          <button type="button" className="gd-text" disabled={busy || working} onClick={onDone}>Drop it</button>
          <button type="button" className="gd-text" disabled={busy || working} onClick={onLater}>Later</button>
        </div>
      </div>
      <p className="gs-small">Nothing posts until you tap Send to Slack. It goes through the same checks as every agent post, and is held if the work is already done.</p>
    </>
  )
}

/** In progress: where a queued Slack note stands, and Delete from Slack once it is in. */
function SlackStatus({ it, onChange, say }: { it: Item; onChange: (it: Item) => void; say: (m: string, ms?: number) => void }) {
  const [working, setWorking] = useState(false)
  const p = it.draft!.slack!
  const line = p.state === 'queued' ? 'On its way to #' + p.channel + '. Posts within five minutes.' : p.state === 'posted' ? 'Posted in #' + p.channel + '.' : p.state === 'deleting' ? 'Deleting it from Slack.' : p.state === 'deleted' ? 'Deleted from Slack.' : p.note || ''
  const act = async (action: 'slack_delete' | 'refresh') => {
    setWorking(true)
    try {
      const r = action === 'refresh' ? await fetch('/api/gm/desk?id=' + it.id, { cache: 'no-store' }) : await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, id: it.id }) })
      const j = await r.json().catch(() => ({}))
      if (j?.item) onChange(j.item)
      if (!j?.ok) say(j?.error || 'That did not go through.', 6000)
    } finally { setWorking(false) }
  }
  return (
    <p className="gs-step">{line}{' '}
      {p.state === 'queued' || p.state === 'deleting' ? <button type="button" className="gd-text" disabled={working} onClick={() => act('refresh')}>Check again</button> : null}
      {p.state === 'posted' && p.ts ? <button type="button" className="gd-text" disabled={working} onClick={() => act('slack_delete')}>Delete from Slack</button> : null}
    </p>
  )
}

/** "The email it answers": read from Gmail when opened (masked on the server, never stored). */
function Answers({ id, label }: { id: string; label: string }) {
  const [mails, setMails] = useState<{ from: string; at: string; body: string }[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = async () => {
    if (mails) return
    const r = await fetch('/api/gm/desk?thread=1&id=' + id, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (j?.ok) setMails(j.mails || []); else setErr(j?.error || 'Could not read the email just now.')
  }
  return (
    <details className="gd-details" onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open) load() }}>
      <summary>{label}</summary>
      {err ? <p className="gd-meta">{err}</p> : !mails ? <p className="gd-meta">Reading it from Gmail…</p> : !mails.length ? <p className="gd-meta">Nothing to show.</p> : mails.map((m, i) => (
        <div key={i} className="gd-mail"><b>{senderName(m.from)}</b> <span className="gd-meta">{when(m.at)}</span><p>{m.body}</p></div>
      ))}
    </details>
  )
}

/** The chat box: "remind me ...", "follow up on ...", "track ...". Jon's words are saved on the server before Claude reads them. */
function ChatBox({ onMade, openId }: { onMade: (it: Item, line: string) => void; openId?: string | null }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const send = async () => {
    const t = text.trim()
    if (!t || busy) return
    setBusy(true); setErr(null)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'chat', text: t, ...(openId ? { openId } : {}) }) })
      const j = await r.json().catch(() => ({}))
      if (j?.ok && j.item) { setText(''); onMade(j.item, j.line || 'Saved.') } else setErr(j?.error || 'That did not save. Your words are still here.')
    } catch { setErr('That did not save. Your words are still here.') } finally { setBusy(false) }
  }
  return (
    <form className="gd-chat" onSubmit={e => { e.preventDefault(); send() }}>
      {err ? <p role="alert" className="gd-err">{err}</p> : null}
      <div><input value={text} onChange={e => setText(e.target.value)} autoComplete="off" aria-label="Remind me, send a note, or get this done" placeholder={busy ? 'Working on it…' : 'Remind me, send a note to Guillermo in Slack…'} disabled={busy} maxLength={1500} />
        <button type="submit" className="gd-main" aria-label="Save it" disabled={!text.trim() || busy}>&uarr;</button></div>
    </form>
  )
}

type DoneLine = { key: string; at: string; title: string; outcome: string; by: string; itemId: string | null; source: 'desk' | 'agent' | 'board' }
/** Completed: everything finished, newest first, by day. Desk lines can be brought back. */
export function Completed({ onBack }: { onBack: (it: Item) => void }) {
  const [lines, setLines] = useState<DoneLine[] | null>(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async (search: string) => {
    const r = await fetch('/api/gm/desk?view=completed&q=' + encodeURIComponent(search), { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (j?.ok) { setLines(j.lines || []); setErr(null) } else setErr(j?.error || 'Completed could not be read just now.')
  }, [])
  useEffect(() => { const t = setTimeout(() => load(q), q ? 300 : 0); return () => clearTimeout(t) }, [q, load])
  const back = async (l: DoneLine) => {
    if (!l.itemId) return
    const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'patch', id: l.itemId, patch: { status: 'open' } }) })
    const j = await r.json().catch(() => ({}))
    if (j?.ok && j.item) { onBack(j.item); load(q) } else setErr(j?.error || 'That could not be brought back.')
  }
  const days: { day: string; list: DoneLine[] }[] = []
  for (const l of lines || []) {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(l.at))
    const word = d === todayET() ? 'Today' : new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
    if (days[days.length - 1]?.day !== word) days.push({ day: word, list: [] })
    days[days.length - 1].list.push(l)
  }
  return (
    <div className="gd-done-log">
      <input className="gd-search" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search finished work" aria-label="Search finished work" />
      {err ? <p className="gd-meta" role="alert">{err}</p> : null}
      {!lines ? <p className="gd-none">Loading…</p> : !lines.length ? <p className="gd-none">{q ? 'Nothing finished matches that.' : 'Nothing finished yet.'}</p> : days.map(d => (
        <section key={d.day}><h3>{d.day}</h3>
          <div className="gd-rows">{d.list.map(l => (
            <div key={l.key} className="gd-row"><div className="gd-rowtext">
              <span className="gd-r1"><b>{l.title}</b><em>{when(l.at)}</em></span>
              <span className="gd-r2">{l.outcome} {l.source === 'desk' ? 'Closed by ' + (l.by === 'Jon' ? 'you' : l.by) + '.' : 'By ' + l.by + '.'}</span></div>
              {l.itemId ? <button type="button" className="gd-rdone" onClick={() => back(l)}>Bring back</button> : null}
            </div>
          ))}</div>
        </section>
      ))}
    </div>
  )
}

/** A reminder or a tracker Jon made from the chat box: edit it in place; a tracker keeps its questions and answers. */
function OwnPane({ item, onChange, onClose, say, onDone }: { item: Item; onChange: (it: Item) => void; onClose: () => void; say: (m: string, ms?: number) => void; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [nq, setNq] = useState(''); const [nwho, setNwho] = useState('')
  const isT = item.kind === 'tracker'
  const open = item.status === 'open' || item.status === 'snoozed' || item.status === 'failed'
  const loadVersions = useCallback(async () => {
    const r = await fetch('/api/gm/desk?id=' + item.id, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (j?.ok) setVersions(j.versions || [])
  }, [item.id])
  useEffect(() => { loadVersions() }, [loadVersions])
  const post = async (label: string, body: any, quiet = false): Promise<any> => {
    setBusy(label)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (j?.item) onChange(j.item)
      await loadVersions()
      if (!j?.ok) { say(j?.error || 'That did not save. Your words are kept.', 6000); return null }
      if (!quiet) say('Saved. You can undo it.')
      return j
    } finally { setBusy(null) }
  }
  const patch = (label: string, p: Record<string, unknown>, quiet = true) => post(label, { action: 'patch', id: item.id, patch: p, expect: item.updated_at }, quiet)
  const setQs = (qs: Question[], label = 'questions') => patch(label, { questions: qs })
  const chase = async () => { const j = await post('chase', { action: 'chase', id: item.id }, true); if (j?.ok) say((j.drafts?.length || 0) === 1 ? 'One follow-up drafted. It is in Needs you; nothing is sent.' : (j.drafts?.length || 0) + ' follow-ups drafted, one a person. They are in Needs you; nothing is sent.', 8000) }
  const lastUndo = versions?.find(v => !v.undone_at)
  const dayOf = (d: string | null) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '')
  const ago = (iso: string | null) => { if (!iso) return ''; const n = Math.floor((Date.now() - Date.parse(iso)) / 86400_000); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago' }
  const state = (q: Question) => q.answer.trim() ? (q.source ? q.source : 'Answered') + (q.who ? ' · ' + q.who : '')
    : 'Waiting on ' + (q.who || 'someone') + '. ' + (q.asked_at ? 'Last asked ' + ago(q.asked_at) : q.drafted_at ? 'Follow-up drafted ' + ago(q.drafted_at) + ', not sent' : 'Not asked yet')
  return (
    <>
      <div className="gd-scroll"><div className="gd-in">
        <div className="gd-bar">
          <button type="button" className="gd-text gd-back" onClick={onClose}>Back to the list</button>
          <span>{lastUndo ? <button type="button" className="gd-text" disabled={!!busy} onClick={() => post('undo', { action: 'undo', version: lastUndo.id })}>Undo</button> : null}</span>
        </div>
        <div>
          <p className="gd-meta">{isT ? 'Tracker' : 'Reminder'} from your ask</p>
          <textarea rows={1} className="gd-grow gd-h" key={'t' + item.updated_at} defaultValue={item.title} onInput={grow} ref={growRef} aria-label="Title" onBlur={e => { if (e.target.value.trim() && e.target.value !== item.title) patch('title', { title: e.target.value }) }} />
          {isT ? <textarea rows={1} className="gd-grow gd-why" key={'w' + item.updated_at} defaultValue={item.what} placeholder="Why it matters (optional)" onInput={grow} ref={growRef} aria-label="Why it matters" onBlur={e => { if (e.target.value !== item.what) patch('what', { what: e.target.value }) }} /> : null}
          <p className="gd-does">{!open ? STATUS_LABEL[item.status] + '.' : isT ? 'I keep following up until every question has an answer. ' + trackerLine(item) : item.due ? 'This comes back to you on ' + dayOf(item.due) + '.' : 'This stays in Needs you until you mark it done.'}</p>
        </div>
        {isT ? (
          <div>
            <h3>What we need to know</h3>
            <div className="gd-qs">
              {item.questions.map(q => (
                <div key={q.id} className={'gd-q' + (q.answer.trim() ? ' gd-qdone' : '')}>
                  <div className="gd-qhead"><b>{q.q}</b><button type="button" className="gd-x" aria-label={'Remove: ' + q.q} disabled={!!busy || !open} onClick={() => setQs(item.questions.filter(x => x.id !== q.id), 'remove')}>&times;</button></div>
                  <p className="gd-meta">{state(q)}</p>
                  <input key={'a' + q.id + item.updated_at} defaultValue={q.answer} disabled={!open} placeholder="Type the answer when you have it" aria-label={'Answer: ' + q.q}
                    onBlur={e => { const v = e.target.value.trim(); if (v !== q.answer) setQs(item.questions.map(x => (x.id === q.id ? { ...x, answer: v, source: v ? 'You typed it' : '' } : x)), 'answer') }} />
                </div>
              ))}
              {open ? (
                <form className="gd-q" onSubmit={e => { e.preventDefault(); if (!nq.trim()) return; setQs([...item.questions, { id: '', q: nq, who: nwho, drafted_at: null, asked_at: null, answer: '', source: '', answered_at: null }], 'add').then(j => { if (j) { setNq(''); setNwho('') } }) }}>
                  <b>Add a question</b>
                  <input value={nq} onChange={e => setNq(e.target.value)} placeholder="Who holds the garage key?" aria-label="New question" />
                  <input value={nwho} onChange={e => setNwho(e.target.value)} placeholder="Who should answer it?" aria-label="Who should answer it" />
                  <button type="submit" disabled={!nq.trim() || !!busy}>Add it</button>
                </form>
              ) : null}
            </div>
            <p className="gd-meta" style={{ marginTop: 8 }}>A door or lock code is never kept here. It is saved as &ldquo;{'Yes, in the vault'}&rdquo;.</p>
          </div>
        ) : null}
        <div className="gd-set">
          <label>{isT ? 'Next follow-up' : 'Comes back on'}<input type="date" min={todayET()} value={item.due || ''} disabled={!open} onChange={e => { if (e.target.value && e.target.value >= todayET()) patch('due', { due: e.target.value }, false) }} /></label>
          {isT ? <label>Follow up every<select value={item.follow_every} disabled={!open} onChange={e => patch('every', { follow_every: Number(e.target.value) }, false)}>{[1, 2, 3, 5, 7, 14].map(n => <option key={n} value={n}>{n === 1 ? 'day' : n + ' days'}</option>)}</select></label> : null}
          {isT ? <label className="gd-check"><input type="checkbox" checked={item.workdays} disabled={!open} onChange={e => patch('workdays', { workdays: e.target.checked }, false)} /> Working days only (building offices)</label> : null}
        </div>
        <details className="gd-details"><summary>Changes ({versions?.length || 0})</summary>
          <ul className="gd-log">
            {(versions || []).map(v => (
              <li key={v.id}><span className={v.undone_at ? 'gd-gone' : ''}><b>{v.by}</b> changed the {v.changes.map(c => fieldWord(c.field)).join(', ')} · {when(v.at)}</span>
                {!v.undone_at ? <button type="button" className="gd-text" disabled={!!busy} onClick={() => post('undo', { action: 'undo', version: v.id })}>Undo</button> : <span className="gd-meta">undone</span>}</li>
            ))}
          </ul>
        </details>
      </div></div>
      <div className="gd-dock">
        {open ? (
          <div className="gd-go">
            {isT ? <button type="button" className="gd-main" disabled={!!busy || !item.questions.some(q => !q.answer.trim())} onClick={chase}>{busy === 'chase' ? 'Drafting…' : 'Draft follow-up'}</button>
              : <button type="button" className="gd-main" disabled={!!busy} onClick={onDone}>Done</button>}
            {isT ? <button type="button" disabled={!!busy} onClick={onDone}>Close it</button> : null}
            <button type="button" className="gd-text" disabled={!!busy} onClick={() => patch('later', { due: tomorrowET() }, true).then(j => { if (j) say('Moved to tomorrow.') })}>Later</button>
          </div>
        ) : <div className="gd-go"><button type="button" style={{ flex: 1 }} disabled={!!busy} onClick={() => patch('reopen', { status: 'open' }, false)}>Bring it back</button></div>}
      </div>
    </>
  )
}

/** The desk's own styles, scoped under .gd (from the desk sample). */
export function Style() {
  return <style dangerouslySetInnerHTML={{ __html: `
.gd{--navy:#0A175F;--ink:#171D3A;--soft:#565C78;--sand:#F6F2EA;--sand2:#E9E1D3;--line:#DDD4C3;--red:#A3271F;background:var(--sand);color:var(--ink);font:16px/1.5 Montserrat,Helvetica,Arial,sans-serif;border-radius:16px;overflow:hidden;border:1px solid var(--line)}
.gd *{box-sizing:border-box;min-width:0}
.gd button,.gd input,.gd select,.gd textarea{font-family:inherit}
.gd-grow{flex:1;width:100%;resize:none;overflow:hidden;border:0;background:none;font-size:16px;line-height:1.45;padding:10px 4px;color:var(--ink);font-weight:600}
.gd-steps .gd-grow{font-weight:400}
.gd-mail{padding:12px 0;border-bottom:1px solid var(--sand2)}.gd-mail p{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px;font-size:15px}
.gd button{cursor:pointer;min-height:44px;border:1px solid #A9A08D;border-radius:22px;background:#fff;padding:0 16px;font-weight:600;color:var(--ink);font-size:15px}
.gd button:disabled{color:#6D6A62;background:var(--sand2);border-color:var(--line);cursor:default}
.gd h2,.gd h3,.gd p{margin:0}
.gd h2,.gd h3{font-weight:700}
.gd .gd-text{border:0;background:none;color:var(--navy);text-decoration:underline;padding:0 6px;min-height:36px;font-weight:600;font-size:15px}
.gd .gd-text:disabled{background:none}
.gd .gd-main{background:var(--navy);color:#fff;border-color:var(--navy)}
.gd-sample{background:var(--sand2);padding:6px 16px;font-size:13px;text-align:center}
.gd-alert{background:var(--sand2);border-radius:10px;padding:12px 14px;font-size:15px}
.gd-bad{border:2px solid var(--red);background:#fff;margin:12px 16px}
.gd-wrap{display:flex;min-height:620px}
.gd-list{flex:1;padding:16px 16px 40px}
.gd-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}
.gd-head h2{font-size:20px}
.gd-headbtns{display:flex;gap:6px;flex:none}.gd-headbtns button{white-space:nowrap;padding:0 14px}
.gd-plus{font:500 22px/1 Montserrat,sans-serif}
.gd-chips{display:flex;flex-wrap:wrap;gap:8px;scrollbar-width:none;padding:3px;margin-bottom:14px}
.gd-chips button{flex:none;font-weight:500}
.gd-links{display:flex;flex-wrap:wrap;gap:0 14px;margin:-6px 0 8px}
.gd-links .gd-text,.gd-bulk .gd-text{min-height:36px}
.gd-links [aria-pressed=true]{text-decoration:underline;font-weight:700}
.gd-bulk{display:flex;gap:10px;align-items:center;margin:0 0 10px}
.gd-row{display:flex;flex-wrap:wrap;align-items:stretch;gap:6px}
.gd-row>button:first-of-type{flex:1;min-width:0}
.gd-rdone{flex:none;min-width:56px;padding:0 10px}
.gd-glist{flex-basis:100%;padding:8px 12px 10px;border-top:1px solid var(--sand2);font-size:13px}
.gd-glist p{margin:0 0 6px}
.gd-glist label{display:flex;gap:8px;align-items:flex-start;padding:4px 0}
.gd-glist small{color:var(--soft)}
.gd-glist div{display:flex;gap:10px;margin-top:6px}
.gd-tick{width:22px;height:22px;margin:auto 4px;accent-color:var(--navy)}
.gd-prow{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid var(--sand2)}
.gd-chips [aria-pressed=true]{background:var(--navy);color:#fff;border-color:var(--navy)}
.gd-n{margin-left:6px;font-weight:700}
.gd-rows{background:#fff;border-radius:12px;overflow:hidden}
.gd .gd-row{border-bottom:1px solid var(--sand2)}
.gd .gd-row>button:first-of-type{display:block;width:100%;text-align:left;border:0;border-radius:0;padding:14px 16px;font-weight:400;min-height:0;background:transparent}
.gd .gd-row>button[aria-current]{background:var(--sand2)}
.gd .gd-rdone{border:0;border-left:1px solid var(--sand2);border-radius:0;background:transparent;color:var(--navy);font-weight:600}
.gd-r1{display:flex;justify-content:space-between;gap:12px;font-size:16px}
.gd-r1 b{font-weight:600;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.gd-r1 em{flex:none;font-style:normal;font-size:14px;color:var(--soft)}
.gd-r1 .gd-now{color:var(--navy);font-weight:700}
.gd-r2{display:block;font-size:14px;color:var(--soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gd-none{padding:22px 16px;color:var(--soft)}
.gd-done{margin-top:16px}.gd-done summary{cursor:pointer;font-weight:700;min-height:32px}
.gd-item{flex:1;display:none;flex-direction:column;background:#fff}
.gd-scroll{flex:1;padding:8px 16px 28px}
.gd-in{max-width:820px;margin:auto;display:flex;flex-direction:column;gap:18px}
.gd-bar{margin-bottom:-14px;display:flex;align-items:center;justify-content:space-between;gap:8px}
.gd-in h2{font-size:23px;line-height:1.25;text-wrap:balance}
.gd-in h3{font-size:16px;margin-bottom:6px}
.gd-meta{font-size:14px;color:var(--soft)}
.gd-does{margin-top:8px;font-weight:600;color:var(--navy)}
.gd-paper{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 2px 10px #171d3a14}
.gd-field{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--sand2);padding:8px 14px;min-height:52px}
.gd-field>label,.gd-field>span:first-child{flex:none;width:62px;color:var(--soft);font-size:14px}
.gd-field input{flex:1;border:0;background:none;min-height:36px;font-weight:600;font-size:16px;padding:0 4px;border-radius:4px;color:var(--ink)}
.gd-who{display:inline-flex;align-items:center;background:var(--sand);border-radius:18px;padding-left:12px;font-size:15px}
.gd .gd-who button{border:0;background:none;padding:0 12px;min-height:36px;min-width:36px}
.gd-edit{display:block;width:100%;padding:16px 14px;white-space:pre-wrap;overflow-wrap:anywhere;min-height:90px;font-size:16px;line-height:1.55;cursor:text}
.gd-ta{border:0;min-height:240px;font:inherit;font-size:16px;background:#FBF9F5;resize:vertical;outline:none}
.gd mark{background:#F3E9D2;color:inherit;border-bottom:2px solid #B9A36F}
.gd-tf{display:flex;align-items:center;gap:10px;background:#fff;border-top:1px solid var(--line);padding:10px 14px;font-size:14px}.gd-tf span:last-child{margin-left:auto;color:var(--soft)}
.gd-ava{flex:none;width:32px;height:32px;border-radius:50%;background:var(--navy);color:#fff;display:grid;place-items:center;font-weight:700}
.gd-quick{display:flex;flex-wrap:wrap;gap:8px}
.gd .gd-quick button{background:var(--sand2);border-color:var(--sand2);font-weight:500}
.gd-steps{list-style:none;margin:0;padding:0}
.gd-steps li{display:flex;align-items:center;gap:6px;border-bottom:1px solid var(--sand2)}
.gd-steps input{flex:1;border:0;min-height:44px;background:none;border-radius:4px;font-size:16px;color:var(--ink)}
.gd .gd-steps button{border:0;background:none;color:var(--soft);min-width:44px;padding:0}
.gd-set{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.gd-set label{font-size:14px;color:var(--soft)}
.gd-set select,.gd-set input{display:block;width:100%;min-height:46px;border:1px solid #A9A08D;border-radius:8px;background:#fff;padding:0 10px;color:var(--ink);font-size:16px;margin-top:4px}
.gd-details{border-top:1px solid var(--line);padding-top:12px}.gd-details summary{cursor:pointer;font-weight:700;min-height:32px}
.gd-log{list-style:none;margin:0;padding:0}.gd-log li{padding:8px 0;border-bottom:1px solid var(--sand2);font-size:14px;display:flex;justify-content:space-between;gap:8px;align-items:center}
.gd-gone{text-decoration:line-through;color:var(--soft)}
.gd-dock{border-top:1px solid var(--line);background:#fff;padding:10px 16px 12px;position:sticky;bottom:0}
.gd-dock>*{max-width:820px;margin:0 auto 8px}.gd-dock>:last-child{margin-bottom:0}
.gd-ask{position:relative}
.gd .gd-ask button{position:absolute;right:3px;top:3px;min-height:40px;width:40px;padding:0;border:0;background:var(--navy);color:#fff;font-size:20px}
.gd .gd-ask button:disabled{background:var(--sand2);color:#6D6A62}
.gd-ask input,.gd-reason{width:100%;min-height:46px;padding:0 52px 0 16px;border:1px solid #A9A08D;border-radius:24px;font-size:16px;background:#fff;color:var(--ink)}
.gd-reason{padding-right:16px;flex:1}
.gd-go{display:flex;gap:8px;align-items:center}
.gd .gd-go .gd-main{flex:1;min-height:48px;border-radius:26px;font-size:17px}
.gd-chat{position:sticky;bottom:0;background:var(--sand);padding:10px 0 4px;margin-top:12px}
.gd-chat>div{display:flex;gap:8px;align-items:center;background:#fff;border:1px solid #A9A08D;border-radius:28px;padding:4px 4px 4px 16px}
.gd-chat input{flex:1;border:0;background:none;font-size:16px;min-height:44px;outline:none}
.gd .gd-chat .gd-main{width:44px;height:44px;min-height:44px;border-radius:22px;padding:0;font-size:18px}
.gd-chat>div:focus-within{box-shadow:0 0 0 3px rgba(10,23,95,.25)}
.gd-search{width:100%;min-height:46px;border:1px solid #A9A08D;border-radius:24px;padding:0 16px;font-size:16px;background:#fff;margin-bottom:12px}
.gd-done-log h3{margin:14px 0 6px}
.gd-rowtext{flex:1 1 0;padding:12px 16px;display:flex;flex-direction:column}
.gd .gd-done-log .gd-row{flex-wrap:nowrap}.gd .gd-done-log .gd-row>button{flex:none;width:auto;text-align:center;padding:0 14px;border-left:1px solid var(--sand2);font-weight:600;color:var(--navy)}
.gd-h{font-size:24px;font-weight:700;padding:2px 0}
.gd-why{font-weight:400;padding:2px 0}
.gd-qs{border:1px solid var(--line);border-radius:12px;background:#fff;overflow:hidden}
.gd-q{padding:12px 16px;border-top:1px solid var(--sand2);display:flex;flex-direction:column;gap:6px}
.gd-q:first-child{border-top:0}
.gd-qdone{background:#FBF8F2}
.gd-qhead{display:flex;justify-content:space-between;gap:8px}
.gd .gd-x{border:0;background:none;min-height:32px;padding:0 6px;color:var(--soft);font-size:20px}
.gd-q input{width:100%;min-height:46px;border:1px solid #A9A08D;border-radius:8px;padding:0 12px;font-size:16px}
.gd-q button[type=submit]{align-self:flex-start}
.gd-check{display:flex;gap:8px;align-items:center;grid-column:1/-1}
.gd-check input{width:auto;min-height:0;display:inline}
.gd-toast{position:fixed;left:16px;right:16px;bottom:22px;max-width:520px;margin:auto;background:var(--ink);color:#fff;border-radius:14px;padding:10px 10px 10px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;z-index:50}
.gd .gd-toast button{background:#fff;color:var(--navy);border:0}
.gd-modal{position:fixed;inset:0;background:#171d3a99;display:grid;place-items:center;z-index:60;padding:16px}
.gd-dialog{background:#fff;border-radius:16px;padding:20px;width:min(520px,100%)}
.gd-dialog h2{font-size:21px;margin-bottom:8px}
.gd-dialog textarea{width:100%;min-height:110px;border:1px solid #A9A08D;border-radius:10px;padding:12px;font:inherit;font-size:16px;margin:12px 0}
.gd-err{color:var(--red);margin-bottom:8px}
.gd-wide{display:none}
.gd-open .gd-list{display:none}.gd-open .gd-item{display:flex}
@media(min-width:900px){
.gd-wrap{height:calc(100vh - 230px);min-height:560px}.gd-list{flex:0 0 400px;overflow-y:auto}.gd-item{overflow:hidden}.gd-item,.gd-open .gd-item{display:flex}.gd-open .gd-list{display:flex}.gd-list{display:flex;flex-direction:column;overflow:hidden;padding-bottom:0}.gd-lscroll{flex:1;min-height:0;overflow-y:auto;padding-bottom:12px}.gd .gd-chat{position:static;margin-top:0;padding:10px 0 14px;border-top:1px solid var(--line)}
.gd-back{visibility:hidden}.gd-scroll{padding:16px 32px 32px;overflow-y:auto;min-height:0}.gd-wide{display:inline;margin-left:6px}
}
` }} />
}

/** The simple desk's look (sample simple-v3, Mia 12-24): navy header and tabs, sand page, white cards, 46px targets. */
export function SimpleStyle() {
  return <style dangerouslySetInnerHTML={{ __html: `
.gd.gs{border-radius:0;border:0;overflow:visible}
.gs{--navy:#0A175F;--ink:#171D3A;--soft:#565C78;--sand:#F6F2EA;--sand2:#E9E1D3;--line:#DDD4C3;--edge:#A9A08D;display:flex;flex-direction:column;min-height:calc(100dvh - 120px);background:var(--sand);color:var(--ink);font-size:16px;line-height:1.5}
.gs *{box-sizing:border-box;min-width:0}
.gs h1,.gs h2,.gs p{margin:0}
.gs button{font:inherit}
.gs-top{background:var(--navy);color:#fff;position:sticky;top:0;z-index:5}
.gs-hin>span{font-size:13px;opacity:.8}
.gs-one{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.gs .gd-toast{bottom:96px}
.gs .gs-page{padding-bottom:72px}
.gs-hin,.gs-page,.gs-dock form{width:100%;max-width:720px;margin:0 auto;padding:0 16px}
.gs-hin{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding-top:14px;flex-wrap:wrap}
.gs-hin h1{font:400 24px/1.2 "Julius Sans One",Montserrat,sans-serif}
.gs-hin span{font-size:14px;color:#D5DAF3}
.gs-hin .gs-stale{color:#fff;font-weight:600}
.gs-hin button{background:none;border:0;color:#fff;text-decoration:underline;text-underline-offset:3px;padding:0 4px;min-height:44px;cursor:pointer}
.gs nav{display:flex;width:100%;max-width:720px;margin:4px auto 0;padding:0 8px}
.gs nav button{flex:1;border:0;border-radius:0;background:none;color:#D5DAF3;min-height:48px;padding:0 6px;border-bottom:4px solid transparent;white-space:nowrap;font-weight:600;cursor:pointer}
.gs nav [aria-current]{color:#fff;border-color:#fff}
.gs-main{flex:1}
.gs-page{padding-top:20px;padding-bottom:24px}
.gs-page h2{font-size:22px;line-height:1.25;margin-bottom:14px}
.gs-card{background:#fff;border-radius:14px;margin-bottom:10px;overflow:hidden}
.gs-card.gs-on{box-shadow:0 3px 16px #171d3a1f;margin-bottom:18px}
.gs .gs-head{border:0;border-radius:14px;background:none;padding:16px;min-height:60px;align-items:baseline}
.gs .gs-fold{border:0;border-radius:14px;padding:0 16px;min-height:54px}
.gs-links .gd-text{font-size:15px;padding:0 2px}
.gs-head{display:flex;width:100%;gap:14px;align-items:baseline;justify-content:space-between;text-align:left;border:0;background:none;padding:16px;min-height:60px;font-weight:600;color:var(--ink);cursor:pointer}
.gs-head em{flex:none;font-style:normal;font-weight:500;font-size:14px;color:var(--soft)}
.gs-head .gs-now{color:var(--navy);font-weight:700}
.gs-on .gs-head{font-size:19px;line-height:1.35;padding-bottom:6px}
.gs-body{padding:0 16px 16px;display:flex;flex-direction:column;gap:14px}
.gs-paper{border:1px solid var(--line);border-radius:10px}
.gs-to{padding:10px 14px;border-bottom:1px solid var(--sand2);font-size:15px;overflow-wrap:anywhere}
.gs-to span{color:var(--soft)}
.gs-slack .gs-to>span:first-child{display:inline-block;min-width:74px}
.gs-pre{white-space:pre-line}
.gs-es{padding:10px 14px;border-top:1px solid var(--sand2)}.gs-es>span{color:var(--soft);font-size:13px}.gs-es p{margin:4px 0}
.gs-bad{color:#B42318;font-style:normal}
.gs-found{background:#EAF5EE;border-radius:10px;padding:10px 14px;margin:8px 0}.gs-found h3{margin:0 0 4px;font-size:14px;color:#1F6B45}.gs-found h3 small{font-weight:500;color:var(--soft)}
.gs-found p{margin:6px 0;font-size:14px}.gs-found p b{display:block;font-size:12.5px;color:var(--navy)}
.gs-peek{padding:10px 14px 0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.gs-ed{margin:0 10px 4px}
.gs-ta{display:block;width:100%;border:0;background:none;resize:vertical;padding:12px 14px;font-size:16px;line-height:1.55;min-height:180px;font-family:inherit;color:inherit}
.gs-act{display:flex;flex-direction:column;gap:10px}
.gs-big{min-height:52px;font-size:17px;width:100%}
.gs-pair{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.gs-hist summary,.gs .gd-details summary{cursor:pointer;color:var(--navy);text-decoration:underline;text-underline-offset:3px;min-height:32px;font-size:15px}
.gs-fold{width:100%;text-align:left;display:flex;justify-content:space-between;border-radius:14px;border:0;min-height:54px;margin:4px 0 10px;background:var(--sand2);font-weight:500;align-items:center;padding:0 16px;color:var(--ink);cursor:pointer}
.gs-fold span+span{white-space:nowrap;margin-left:12px}
.gs-small{display:flex;gap:16px;flex-wrap:wrap;margin-top:18px;font-size:15px}
.gs-soft{color:var(--soft);font-size:15px}
.gs-empty{background:#fff;border-radius:14px;padding:26px 18px;margin-bottom:14px}
.gs-empty p{margin-top:6px}
.gs-line{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px 16px}
.gs-who{display:flex;gap:12px;align-items:flex-start;padding:16px}
.gs-ava{flex:none;width:42px;height:42px;border-radius:50%;background:var(--navy);color:#fff;display:grid;place-items:center;font-weight:700}
.gs-who>div:last-child{flex:1}.gs-who b{font-weight:600}
.gs-step{margin-top:6px;font-size:15px}
.gs-links{display:flex;gap:8px 16px;margin-top:6px;flex-wrap:wrap;align-items:center}
.gs-links a,.gs-links button,.gs-small button,.gs-pair button{min-height:44px;display:inline-flex;align-items:center}
.gs-own{padding:4px 0}
.gs-dock{position:sticky;bottom:0;border-top:1px solid var(--line);background:#fff;padding:10px 0 calc(10px + env(safe-area-inset-bottom,0px))}
.gs-dock .gd-chat{margin:0 auto;border:0;padding:0 16px;background:none;max-width:720px}
.gs-page h2{font-weight:600}
` }} />
}
