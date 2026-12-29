'use client'
// GM BOARD — Jon's one control center, step 1 (Jon 12-26: "very simple board where I can execute tasks ... due date ...
// top priorities ... urgent attention ... things that could be done later"). One list over his email desk, his own
// board cards and the agents' asks (lib/gm-board-rules.ts). Every button says what it does before he presses it.
// Jon only: the page shows this tab for the owner's login and /api/gm/board checks it again.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { GmDesk, Completed, Style, SimpleStyle } from '@/components/GmDesk'
import { SECTIONS, AREAS, OWNER_NOTE, OLD_DAYS, dueChoices, filterBoard, etDay, plusDays, draftBlanks, fillBlanks, type BoardItem, type Act } from '@/lib/gm-board-rules'
import { readLine } from '@/lib/gm-desk-rules'

type Agent = { key: string; name: string; role: string }
type Strip = { forYou: number; archived: number; worth: number }
type View = 'board' | 'email' | 'done'
const SRC_WORD: Record<string, string> = { desk: 'Email desk', card: 'My board card', task: 'Agent ask' }

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?'
function dayWord(d: string, today: string): string {
  if (d === today) return 'Today'
  const t = new Date(today + 'T12:00:00Z'), x = new Date(d + 'T12:00:00Z')
  const diff = Math.round((x.getTime() - t.getTime()) / 86400000)
  if (diff === 1) return 'Tomorrow'
  return x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function GmBoard() {
  const [items, setItems] = useState<BoardItem[] | null>(null)
  const [strip, setStrip] = useState<Strip>({ forYou: 0, archived: 0, worth: 0 })
  const [agents, setAgents] = useState<Agent[]>([])
  const [lastRunAt, setLastRunAt] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [view, setView] = useState<View>('board')
  const [owner, setOwner] = useState('')
  const [area, setArea] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [oldOpen, setOldOpen] = useState(false)
  const [waitOpen, setWaitOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(t => (t === m ? null : t)), 6000) }

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/gm/board', { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j?.ok) { setErr(j?.error || j?.message || 'The board could not be read just now.'); return }
      setErr(null); setItems(j.items || []); setStrip(j.strip || { forYou: 0, archived: 0, worth: 0 }); setAgents(j.agents || []); setLastRunAt(j.state?.lastRunAt || null)
    } catch { setErr('The board could not be read just now.') }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible' && !openKey) load() }, 60_000); return () => clearInterval(t) }, [load, openKey])

  const today = etDay()
  const shown = useMemo(() => filterBoard(items || [], { owner, area }), [items, owner, area])
  const owners = useMemo(() => Array.from(new Map((items || []).map(i => [i.owner, i.ownerName])).entries()).sort((a, b) => (a[0] === 'jon' ? -1 : b[0] === 'jon' ? 1 : a[1].localeCompare(b[1]))), [items])
  const areas = useMemo(() => AREAS.filter(a => (items || []).some(i => i.area === a)), [items])
  const forJon = shown.filter(i => i.section !== 'waiting' && i.section !== 'old').length
  const read = readLine(lastRunAt)
  const rp = { today, openKey, setOpenKey, agents, all: items || [], run: (it: BoardItem, a: Act) => run(it, a), post: (b: Record<string, unknown>) => post(b), reload: load, say }

  const post = async (body: Record<string, unknown>): Promise<boolean> => {
    const r = await fetch('/api/gm/board', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j?.ok) { say(j?.error || j?.message || 'That did not save.'); return false }
    return true
  }
  const deskPatch = async (id: string, patch: Record<string, unknown>): Promise<boolean> => {
    const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'patch', id, patch }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j?.ok) { say(j?.error || 'That did not save.'); return false }
    return true
  }
  const membersOf = (it: BoardItem): { source: string; id: string }[] => it.kids?.length ? it.kids.flatMap(membersOf) : [{ source: it.source, id: it.id }, ...it.also.map(m => ({ source: m.source, id: m.id }))]
  const afterClose = (it: BoardItem, msg: string) => {
    const list = shown.filter(x => x.section === it.section)
    const i = list.findIndex(x => x.key === it.key)
    // A row inside a group closes alone; the group goes when its last row does.
    setItems(l => (l || []).flatMap(x => {
      if (x.key === it.key) return []
      if (!x.kids?.some(k => k.key === it.key)) return [x]
      const kids = x.kids.filter(k => k.key !== it.key)
      return kids.length > 1 ? [{ ...x, kids, main: x.main && { ...x.main, label: `Mark all ${kids.length} done` } }] : kids
    }))
    setOpenKey(list[i + 1]?.key || null)
    say(msg)
  }

  const run = async (it: BoardItem, a: Act) => {
    if (a.id === 'copy_open') {
      try { await navigator.clipboard.writeText((a as Act & { text?: string }).text ?? it.draft?.body ?? '') } catch { say('Could not copy. Select the reply and copy it by hand.'); return }
      if (it.link) window.open(it.link, '_blank', 'noopener,noreferrer')
      say('Reply copied. Paste it in Gmail and send it there.')
      return
    }
    if (a.id === 'open_gmail') { if (it.link) window.open(it.link, '_blank', 'noopener,noreferrer'); return }
    if (a.id === 'use_fresh') { if (await post({ action: 'use_fresh', members: membersOf(it) })) { say('The new draft is in place. Yours is saved: Undo on the item brings it back. Nothing was sent.'); load() } return }
    if (a.id === 'group_done') {
      // The server takes at most 6 members a call: close the group's rows one row at a time.
      for (const k of it.kids || []) { if (!(await post({ action: 'done', members: membersOf(k) }))) { load(); return } }
      afterClose(it, `Done, ${it.kids?.length || 0} closed. Nothing was sent.`); return
    }
    if (a.id === 'desk_done' || a.id === 'card_done' || a.id === 'task_done') { if (await post({ action: 'done', members: membersOf(it) })) afterClose(it, 'Done. Nothing was sent.'); return }
    if (a.id === 'desk_ready') { if (await deskPatch(it.id, { status: 'ready' })) afterClose(it, 'Approved on your desk. Nothing was paid.'); return }
    if (a.id === 'desk_later') { if (await deskPatch(it.id, { status: 'snoozed', due: dueChoices(today)[1].day })) afterClose(it, 'Moved to tomorrow.'); return }
  }

  if (view === 'email') return (
    <div>
      <p className="gb-back"><button type="button" className="gd-text" onClick={() => { setView('board'); load() }}>Back to the board</button></p>
      <GmDesk />
    </div>
  )

  return (
    <div className="gd gs gb">
      <Style /><SimpleStyle /><BoardStyle />
      <header className="gs-top">
        <div className="gs-hin">
          <h1>GM Desk</h1>
          <span className={read.stale ? 'gs-stale' : ''}>{read.text}. <button type="button" onClick={load}>Refresh</button></span>
        </div>
        <nav aria-label="Desk">
          <button type="button" aria-current={view === 'board' ? 'page' : undefined} onClick={() => setView('board')}>Board {forJon || ''}</button>
          <a href="/boards?b=agents" className="gb-navlink">Agents</a>
          <button type="button" aria-current={view === 'done' ? 'page' : undefined} onClick={() => setView('done')}>Done</button>
        </nav>
      </header>
      {err ? <p className="gd-alert gd-bad" role="alert">{err} <button type="button" className="gd-text" onClick={load}>Try again</button></p> : null}
      <main className="gs-main"><div className="gs-page">
        {view === 'done' ? <Completed onBack={() => { load(); say('Brought back.') }} /> : <>
          <div className="gb-bar">
            <button type="button" className="gb-strip" onClick={() => setView('email')}>
              <span><b>Email</b> · {strip.forYou} need you</span>
              <span className="gb-go">Open</span>
            </button>
            {strip.archived ? <button type="button" className="gd-text gb-arch" onClick={() => setView('email')}>{strip.archived} archived email{strip.archived === 1 ? '' : 's'} with no reply</button> : null}
            <button type="button" className="gb-filt" aria-expanded={filterOpen} aria-pressed={!!(owner || area)} onClick={() => setFilterOpen(x => !x)}>Filter{owner || area ? ` (${(owner ? 1 : 0) + (area ? 1 : 0)})` : ''}</button>
          </div>
          {filterOpen ? <div className="gb-fil">
            <label><span>Who</span><select value={owner} onChange={e => setOwner(e.target.value)}><option value="">Everyone</option>{owners.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
            <label><span>Area</span><select value={area} onChange={e => setArea(e.target.value)}><option value="">All areas</option>{areas.map(a => <option key={a} value={a}>{a}</option>)}</select></label>
          </div> : null}
          {!items ? <p className="gs-empty">Loading…</p> : null}
          {items && !shown.length ? <div className="gs-empty"><h2>Nothing here</h2><p>{owner || area ? 'Nothing matches these filters.' : 'New asks land here when they need you.'}</p></div> : null}
          {SECTIONS.map(s => {
            const list = shown.filter(i => i.section === s.id)
            if (!list.length) return null
            const rows = (l: BoardItem[]) => <div className="gb-list">{l.map(it => <Row key={it.key} it={it} {...rp} />)}</div>
            if (s.id === 'waiting') {
              const hot = list.filter(i => i.hot), calm = list.filter(i => !i.hot)
              const ag = calm.filter(i => i.waitKind !== 'people'), pe = calm.filter(i => i.waitKind === 'people')
              return (
                <section key={s.id}>
                  {hot.length ? <><h3>Waiting, with news or past due <span>{hot.length}</span></h3>{rows(hot)}</> : null}
                  {calm.length ? <button type="button" className="gs-fold gb-fold" aria-expanded={waitOpen} onClick={() => setWaitOpen(x => !x)}><span>{hot.length ? 'More waiting' : 'Waiting on others'}: {ag.length} with agents, {pe.length} with people</span><span>{waitOpen ? 'Hide' : 'Show'}</span></button> : null}
                  {waitOpen ? <>
                    {ag.length ? <><h4 className="gb-sub">With agents <span>{ag.length}</span></h4>{rows(ag)}</> : null}
                    {pe.length ? <><h4 className="gb-sub">With people <span>{pe.length}</span></h4>{rows(pe)}</> : null}
                  </> : null}
                </section>
              )
            }
            if (s.id === 'old') return (
              <section key={s.id}>
                <button type="button" className="gs-fold gb-fold" aria-expanded={oldOpen} onClick={() => setOldOpen(x => !x)}><span>{list.length} old item{list.length === 1 ? '' : 's'}</span><span>{oldOpen ? 'Hide' : 'Show'}</span></button>
                {oldOpen ? rows(list) : null}
              </section>
            )
            return (
              <section key={s.id}>
                <h3 className={s.id === 'urgent' ? 'gb-red' : ''}>{s.name} <span>{list.length}</span></h3>
                {rows(list)}
              </section>
            )
          })}
        </>}
      </div></main>
      {toast ? <div className="gd-toast" role="status"><span>{toast}</span><button type="button" onClick={() => setToast(null)}>OK</button></div> : null}
    </div>
  )
}

type RowProps = {
  today: string; openKey: string | null; setOpenKey: (k: string | null) => void; agents: Agent[]; all: BoardItem[]
  run: (it: BoardItem, a: Act) => Promise<void>; post: (b: Record<string, unknown>) => Promise<boolean>; reload: () => Promise<void>; say: (m: string) => void
}
function Row({ it, ...rp }: RowProps & { it: BoardItem }) {
  const { today, openKey, setOpenKey, agents, all, run, post, reload, say } = rp
  const on = openKey === it.key
  const onOpen = () => setOpenKey(on ? null : it.key)
  if (it.kids?.length) return <GroupRow it={it} {...rp} />
  const [busy, setBusy] = useState(false)
  const [replying, setReplying] = useState(false)
  const [reply, setReply] = useState('')
  const [picked, setPicked] = useState<Act | null>(null)
  const [changing, setChanging] = useState(false)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const blanks = it.main?.id === 'fill_blanks' ? draftBlanks((it.draft?.body || '') + ' ' + (it.draft?.subject || '')) : []
  const filled = blanks.length ? fillBlanks(it.draft?.body || '', answers) : null
  const left = blanks.filter(b => !(answers[b] || '').trim()).length
  const red = it.section === 'urgent' || it.overdue
  const sub = it.section === 'waiting' ? `With ${it.waitingOn || it.ownerName} · ${it.area}` : `${it.area} · ${it.ownerName}`
  const members = [{ source: it.source, id: it.id }, ...it.also.map(m => ({ source: m.source, id: m.id }))]
  const act = picked || it.main
  const go = async (a: Act) => {
    if (a.id === 'task_reply') { setReplying(true); setPicked(a); return }
    setBusy(true); try { await run(it, a) } finally { setBusy(false) }
  }
  const sendReply = async () => {
    setBusy(true)
    try { if (await post({ action: 'reply', members, text: reply })) { setReplying(false); setReply(''); say('Sent to the agent desk. Nothing else was sent.'); await reload() } } finally { setBusy(false) }
  }
  const setDue = async (day: string) => { setBusy(true); try { if (await post({ action: 'due', members, day })) { say('Date saved.'); await reload() } } finally { setBusy(false) } }
  const setOwner = async (o: string) => { setBusy(true); try { if (await post({ action: 'owner', members, owner: o })) { say('Owner saved. Nobody was messaged.'); await reload() } } finally { setBusy(false) } }
  const same = async (other: string) => { if (!other) return; setBusy(true); try { if (await post({ action: 'merge', a: it.key, b: other })) { say('Joined into one item.'); await reload() } } finally { setBusy(false) } }
  const others = all.filter(x => x.key !== it.key).slice(0, 200)
  return (
    <div className={'gb-item' + (on ? ' gb-on' : '')}>
      <button type="button" className="gb-row" aria-expanded={on} onClick={onOpen}>
        {it.owner === 'jon' ? null : <span className="gb-ava gb-ag" aria-hidden="true">{initials(it.ownerName)}</span>}
        <span className="gb-t">{it.title}<small>{sub}</small></span>
        <em className={red ? 'gb-red' : ''}>{it.due ? dayWord(it.due, today) : 'No date'}</em>
      </button>
      {on ? <div className="gb-open">
        {it.why ? <p>{it.why}</p> : null}
        {it.draft?.before ? <p className="gb-stale">Written before their last reply{it.draft.fresh ? '. A new draft for it is ready.' : '.'}</p> : null}
        {it.draft ? <div className="gs-paper"><div className="gs-to"><span>To</span> {it.draft.to.join(', ') || 'nobody yet'}</div><p className="gb-draft">{filled ?? it.draft.body}</p></div> : null}
        {blanks.length ? <div className="gb-blanks">{blanks.map(b => <label key={b}><span>{b.slice(1, -1).replace(/^Jon:\s*/i, '')}</span><input type="text" value={answers[b] || ''} onChange={e => setAnswers(x => ({ ...x, [b]: e.target.value }))} /></label>)}</div> : null}
        {replying ? <div className="gs-paper"><textarea className="gs-ta" autoFocus aria-label="Your reply to the agent" value={reply} onChange={e => setReply(e.target.value)} placeholder="What should the agent do?" /></div> : null}
        <div className="gs-act">
          {replying ? <button type="button" className="gd-main gs-big" disabled={busy || !reply.trim()} onClick={sendReply}>Send to the agent</button>
            : blanks.length ? <button type="button" className="gd-main gs-big" disabled={busy || filled === null} onClick={() => go({ id: 'copy_open', label: 'Copy reply and open Gmail', will: '', text: filled || '' } as Act)}>{filled === null ? `Fill in ${left} blank${left === 1 ? '' : 's'}` : 'Copy reply and open Gmail'}</button>
            : it.main ? <button type="button" className="gd-main gs-big" disabled={busy} onClick={() => go(it.main!)}>{it.main.label}</button> : null}
          {act ? <p className="gb-will">{blanks.length && filled !== null && !picked ? 'Copies the reply and opens the thread in Gmail, where you paste and send it. Nothing is sent from here.' : act.will}</p> : null}
          <div className="gs-pair">
            {it.more.map(a => <button key={a.id} type="button" className="gd-text" disabled={busy} onMouseEnter={() => !replying && setPicked(a)} onFocus={() => !replying && setPicked(a)} onMouseLeave={() => !replying && setPicked(null)} onBlur={() => !replying && setPicked(null)} onClick={() => go(a)}>{a.label}</button>)}
            {replying ? <button type="button" className="gd-text" onClick={() => { setReplying(false); setPicked(null) }}>Cancel</button> : null}
            <button type="button" className="gd-text" aria-expanded={changing} onClick={() => setChanging(x => !x)}>Change due or owner</button>
          </div>
        </div>
        {changing ? <div className="gb-meta">
          <div className="gb-chips" role="group" aria-label="Due date">
            <span>Due</span>
            {dueChoices(today).map(c => <button key={c.day} type="button" aria-pressed={it.due === c.day} disabled={busy} onClick={() => setDue(c.day)}>{c.label}</button>)}
            <input type="date" aria-label="Pick a date" value={it.due || ''} disabled={busy} onChange={e => e.target.value && setDue(e.target.value)} />
          </div>
          {it.source !== 'card' || it.also.some(m => m.source === 'task') ? <label className="gb-own"><span>Owner</span>
            <select value={it.owner} disabled={busy} onChange={e => setOwner(e.target.value)}>
              <option value="jon">Jon</option>{agents.map(a => <option key={a.key} value={a.key}>{a.name} · {a.role}</option>)}
            </select><small>{OWNER_NOTE}</small></label> : <p className="gs-soft">To give this card to an agent, use Ask or delegate on My board.</p>}
          {it.also.length ? <p className="gs-soft">Also on: {it.also.map((m, i) => <span key={m.source + m.id}>{i ? ', ' : ''}{m.link ? <a className="gd-text" href={m.link} target="_blank" rel="noopener noreferrer">{SRC_WORD[m.source]}</a> : SRC_WORD[m.source]}</span>)}. One item; Done closes all of them.</p> : null}
          {it.link && !it.draft ? <a className="gd-text" href={it.link} target="_blank" rel="noopener noreferrer">Open the source</a> : null}
          <details className="gd-details"><summary>Same as another item</summary>
            <select defaultValue="" disabled={busy} aria-label="Join with" onChange={e => same(e.target.value)}><option value="">Pick the item this duplicates…</option>{others.map(o => <option key={o.key} value={o.key}>{o.title.slice(0, 70)}</option>)}</select>
          </details>
        </div> : null}
      </div> : null}
    </div>
  )
}

/** A group of rows (one person, time cards, alerts): opens to its rows, each with its own buttons, plus Mark all done. */
function GroupRow({ it, ...rp }: RowProps & { it: BoardItem }) {
  const { today, openKey, setOpenKey, run } = rp
  const on = openKey === it.key || !!it.kids?.some(k => k.key === openKey)
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const red = it.section === 'urgent' || it.overdue
  const sub = it.section === 'waiting' ? `With ${it.waitingOn || it.ownerName} · ${it.area}` : `${it.kids!.length} items · ${it.area}`
  const closeAll = it.main || it.more.find(a => a.id === 'group_done') || null
  const doAll = async () => { if (!closeAll) return; setBusy(true); try { await run(it, closeAll) } finally { setBusy(false) } }
  return (
    <div className={'gb-item' + (on ? ' gb-on' : '')}>
      <button type="button" className="gb-row" aria-expanded={on} onClick={() => setOpenKey(on ? null : it.key)}>
        <span className="gb-ava gb-grp" aria-hidden="true">{it.kids!.length}</span>
        <span className="gb-t">{it.title}<small>{sub}</small></span>
        <em className={red ? 'gb-red' : ''}>{it.due ? dayWord(it.due, today) : 'No date'}</em>
      </button>
      {on ? <div className="gb-open">
        {it.main ? <div className="gs-act"><button type="button" className="gd-main gs-big" disabled={busy} onClick={doAll}>{it.main.label}</button><p className="gb-will">{it.main.will}</p></div> : null}
        <div className="gb-list gb-kids">{it.kids!.map(k => <Row key={k.key} it={k} {...rp} />)}</div>
        {!it.main && closeAll ? <div className="gs-pair">
          {sure ? <><button type="button" className="gd-text gb-warn" disabled={busy} onClick={doAll}>Yes, close all {it.kids!.length}</button><button type="button" className="gd-text" onClick={() => setSure(false)}>Cancel</button></>
            : <button type="button" className="gd-text" onClick={() => setSure(true)}>{closeAll.label}</button>}
          {sure ? <p className="gb-will">{closeAll.will} Unanswered emails in it close too.</p> : null}
        </div> : null}
      </div> : null}
    </div>
  )
}

function BoardStyle() {
  return <style dangerouslySetInnerHTML={{ __html: `
.gb .gb-navlink{flex:1;display:flex;align-items:center;justify-content:center;color:#D5DAF3;min-height:48px;font-weight:600;text-decoration:none;border-bottom:4px solid transparent}
.gb-back{max-width:720px;margin:8px auto;padding:0 16px}
.gb .gb-strip{border:0;border-radius:14px;min-height:56px;padding:0 16px;font-weight:400}
.gb-strip{width:100%;display:flex;justify-content:space-between;align-items:center;gap:12px;background:#fff;border:0;border-radius:14px;min-height:56px;padding:0 16px;text-align:left;color:var(--ink);cursor:pointer;font-size:15px}
.gb-strip b{font-weight:700;margin-right:6px}.gb-go{white-space:nowrap;color:var(--navy);font-weight:600;text-decoration:underline;text-underline-offset:3px}
.gb-fil{display:flex;gap:10px;margin:14px 0 4px}.gb-fil label{flex:1;display:flex;flex-direction:column;font-size:13px;color:var(--soft);gap:2px}
.gb select,.gb input[type=date]{min-height:44px;border:1px solid var(--edge);border-radius:12px;background:#fff;padding:0 10px;font:inherit;color:var(--ink)}
.gb h3{font-size:16px;font-weight:700;margin:24px 0 8px;display:flex;justify-content:space-between;align-items:baseline}
.gb h3 span{font-weight:500;color:var(--soft);font-size:14px}
.gb .gb-red{color:#A3271F!important;font-weight:700!important}
.gb-list{background:#fff;border-radius:14px;overflow:hidden}
.gb-item{border-bottom:1px solid var(--sand2)}.gb-list>:last-child{border-bottom:0}
.gb .gb-row{border:0;border-radius:0;box-shadow:none;padding:16px 16px;min-height:68px;background:none;font-weight:600;font-size:16px}
.gb-row{display:flex;width:100%;gap:12px;align-items:center;text-align:left;border:0;background:none;padding:16px 16px;min-height:68px;font-weight:600;color:var(--ink);cursor:pointer;font-size:16px}
.gb-row:focus-visible{outline:3px solid #7C8BE0;outline-offset:-3px}
.gb-t{flex:1}.gb-t small{display:block;font-weight:400;font-size:14px;color:var(--soft)}
.gb-row em{flex:none;font-style:normal;font-weight:500;font-size:14px;color:var(--soft)}
.gb-ava{flex:none;width:34px;height:34px;border-radius:50%;background:var(--navy);color:#fff;display:grid;place-items:center;font-weight:700;font-size:13px}
.gb-ava.gb-ag{background:var(--sand2);color:var(--ink)}
.gb-ava.gb-grp{background:#fff;color:var(--navy);border:2px solid var(--navy)}
.gb .gb-fold{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;margin-top:20px}
.gb .gb-fold span:first-child{flex:1;min-width:0}.gb .gb-fold span+span{flex:none;white-space:nowrap;margin-left:0}
.gb-sub{font-size:14px;font-weight:600;color:var(--soft);margin:14px 0 6px;display:flex;justify-content:space-between}
.gb-kids{border:1px solid var(--sand2)}
.gb-on .gb-row{padding-bottom:4px}
.gb-open{padding:6px 14px 18px;display:flex;flex-direction:column;gap:14px}
.gb-will{margin:0;color:var(--soft);font-size:14px;line-height:1.4}
.gb-stale{margin:0 0 6px;font-size:13px;color:var(--navy,#0A175F);font-weight:600}.gb-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:stretch}.gb-arch{order:3;flex-basis:100%;text-align:left;color:var(--soft)}.gb-bar .gb-strip{flex:1}
.gb .gb-filt{flex:none;border-radius:14px;min-height:56px;border:0;background:#fff;padding:0 16px}
.gb .gb-filt[aria-pressed=true]{background:var(--navy);color:#fff}
.gb-blanks{display:flex;flex-direction:column;gap:10px}.gb-blanks label{display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--soft)}
.gb-blanks input{min-height:44px;border:1px solid var(--edge);border-radius:12px;padding:0 12px;font:inherit;color:var(--ink);background:#fff}
.gb .gb-warn{color:#A3271F}
.gb-draft{padding:10px 14px;white-space:pre-wrap;font-size:15px}
.gb-meta{display:flex;flex-direction:column;gap:12px;border-top:1px solid var(--sand2);padding-top:12px}
.gb-chips{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.gb-chips>span{font-size:14px;color:var(--soft);margin-right:2px}
.gb-chips button{min-height:40px;border:1px solid var(--edge);border-radius:20px;background:#fff;padding:0 14px;font-size:14px;color:var(--ink);cursor:pointer}
.gb-chips [aria-pressed=true]{background:var(--navy);border-color:var(--navy);color:#fff}
.gb-own{display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--soft)}.gb-own small{font-size:13px}
` }} />
}
