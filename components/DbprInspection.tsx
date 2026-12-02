'use client'
// THE DBPR INSPECTION CHECKLIST — the DBPR tab on Upkeep (Jon, 2026-12-02: "create a DBPR inspection
// process … they should be individual tasks … its own individual live checklist that we assign one
// task in Breezeway until all the items are checked").
//
// One block per building. Every requirement is its own line with three buttons: Completed, Needed
// (says what is needed) and N/A. Edit on the 'dbpr' key marks lines; full changes Settings. Who marked it and when sits under the line. While anything is open
// the building has ONE Breezeway task, for the people picked under Settings; when every line is
// checked the page offers Close, which completes that task and starts the clock for the next round.
// Rules and wording: lib/dbpr-rules.ts. Reading, saving and the Breezeway task: lib/dbpr.ts.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, Loader2, Plus, Settings2, X } from 'lucide-react'
import { Tag, LeanSection, LeanEmpty, LeanPick } from '@/components/lean'
import { useCachedFetch } from '@/lib/swr'
import { sectionsOf, type DbprItem, type Mark, type MarkState, type Person } from '@/lib/dbpr-rules'
import type { DbprView, PlaceView } from '@/lib/dbpr'

type Data = DbprView & { buildings: { key: string; units: number }[] | null; canMark: boolean; canEdit: boolean; me: string; run?: { lines: string[] } | null }
const URL = '/api/upkeep/dbpr?options=1'
const btn = 'inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-bold hover:opacity-90 disabled:opacity-50'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'
const input = 'rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink placeholder:text-muted/70 focus:outline-none focus:border-ink/40'
const shortDay = (v?: string | null) => { const s = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '' }
const who = (email: string) => { const n = String(email || '').split('@')[0].replace(/[._+-]+/g, ' ').trim(); return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'someone' }
const WORD: Record<MarkState, string> = { done: 'Completed', needed: 'Needed', na: 'Not applicable' }

export function DbprInspection({ focus }: { focus?: string | null }) {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    try { const r = await fetch(URL, { cache: 'no-store' }); const j = await r.json(); if (j && Array.isArray(j.places)) { setData(j); setErr(j.ok === false ? j.error || '' : '') } else setErr(j?.error || 'Could not read the checklist.') }
    catch { setErr('Could not read the checklist.') }
  }, [])
  useEffect(() => { load() }, [load])

  const post = useCallback(async (key: string, body: Record<string, any>): Promise<boolean> => {
    setBusy(key); setErr('')
    try {
      const r = await fetch('/api/upkeep/dbpr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => null)
      if (j && Array.isArray(j.places)) setData(d => ({ ...(d as Data), ...j, buildings: d?.buildings || null }))
      if (!r.ok || !j || j.ok === false) { setErr(j?.error || 'That did not save.'); return false }
      return true
    } catch { setErr('That did not save.'); return false } finally { setBusy('') }
  }, [])

  if (!data) return err ? <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700">{err}</div> : <LeanEmpty><Loader2 size={14} className="animate-spin inline mr-2" /> Reading the checklist…</LeanEmpty>

  const places = focus ? data.places.slice().sort((a, b) => Number(b.id === focus) - Number(a.id === focus)) : data.places
  const taken = new Set(data.places.map(p => p.ref.toLowerCase()))
  const free = (data.buildings || []).filter(b => !taken.has(b.key.toLowerCase()))

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 flex-wrap">
        <p className="text-[12.5px] text-muted flex-1 min-w-[16rem]">
          Each requirement is its own line. One Breezeway task stays open for the building until every line is checked. <a href={data.formUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink hover:underline">DBPR form HR 5024-038</a>
        </p>
        {data.canEdit && free.length > 0 && <button className={ghost} onClick={() => setAdding(a => !a)}><Plus size={13} /> Add a building</button>}
      </div>
      {adding && data.canEdit && (
        <div className="rounded-2xl border border-line bg-white p-3 flex items-center gap-1.5 flex-wrap">
          {free.map(b => <button key={b.key} className={ghost} disabled={!!busy} onClick={async () => { if (await post('add', { op: 'place', place_settings: { ref: b.key, label: b.key, on: true } })) setAdding(false) }}>{b.key}</button>)}
        </div>
      )}
      {err ? <p className="text-[12px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{err}</p> : null}
      {data.lastError ? <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">Last run: {data.lastError}</p> : null}
      {!places.length ? <LeanEmpty>No building is on the DBPR list.{data.canEdit ? ' Add one with Add a building.' : ''}</LeanEmpty>
        : places.map(p => <PlaceBlock key={p.id} p={p} items={data.items} canMark={data.canMark} canEdit={data.canEdit} busy={busy} post={post} />)}
    </div>
  )
}

function PlaceBlock({ p, items, canMark, canEdit, busy, post }: { p: PlaceView; items: DbprItem[]; canMark: boolean; canEdit: boolean; busy: string; post: (key: string, body: Record<string, any>) => Promise<boolean> }) {
  const [settings, setSettings] = useState(false)
  const pr = p.progress
  const last = p.history.length ? p.history[p.history.length - 1] : null
  const pct = pr.total ? Math.round(((pr.done + pr.na) / pr.total) * 100) : 0
  const sections = useMemo(() => sectionsOf(items), [items])
  const head = p.round
    ? `${pr.done + pr.na} of ${pr.total} checked${pr.needed ? ' · ' + pr.needed + ' needed' : ''} · started ${shortDay(p.round.startedOn)} · finish by ${shortDay(p.round.dueOn)}`
    : last ? `Last completed ${shortDay(last.completedOn)} by ${who(last.by)}${p.on && p.nextDue ? ' · next round opens ' + shortDay(p.nextDue) : ''}` : 'No round yet'
  return (
    <section className="rounded-2xl border border-line bg-white overflow-hidden">
      <header className="px-3 sm:px-4 py-2.5 border-b border-line">
        <div className="flex items-center gap-2 flex-wrap">
          <h2 className="text-[15px] font-bold text-ink">{p.label}</h2>
          <span className="text-[12px] text-muted">{head}</span>
          {!p.on ? <Tag>off</Tag> : null}
          {p.late > 0 ? <Tag tone="rose" title={'The round was to be finished by ' + shortDay(p.round?.dueOn)}>{p.late} day{p.late === 1 ? '' : 's'} late</Tag> : null}
          <span className="ml-auto flex items-center gap-1.5">
            {p.taskUrl ? <a href={p.taskUrl} target="_blank" rel="noopener noreferrer" className={ghost} title="The one Breezeway task open for this round">Breezeway task <ExternalLink size={12} /></a> : null}
            {canEdit ? <button className={ghost} onClick={() => setSettings(s => !s)} aria-pressed={settings} title="Who gets the Breezeway task, how often the round repeats"><Settings2 size={13} /> Settings</button> : null}
          </span>
        </div>
        {p.round ? <div className="mt-2 h-1.5 rounded-full bg-app overflow-hidden" aria-hidden><div className="h-full bg-emerald-500" style={{ width: pct + '%' }} /></div> : null}
      </header>

      {settings && canEdit ? <PlaceSettings p={p} busy={busy} post={post} onClose={() => setSettings(false)} /> : null}

      {p.round && p.on && !p.people.length ? (
        <p className="px-3 sm:px-4 py-2 text-[12px] text-amber-800 bg-amber-50 border-b border-amber-200">Nobody is picked for the Breezeway task yet, so none is filed. The checklist below is live.{canEdit ? ' Pick who gets it under Settings.' : ''}</p>
      ) : null}
      {p.round && pr.complete ? (
        <div className="px-3 sm:px-4 py-2.5 bg-emerald-50 border-b border-emerald-200 flex items-center gap-2 flex-wrap">
          <span className="text-[13px] font-semibold text-emerald-800">Every line is checked.</span>
          <span className="text-[12px] text-emerald-800/80">Closing completes the Breezeway task and starts the clock for the next round.</span>
          {canMark ? <button className={btn + ' ml-auto'} disabled={!!busy} onClick={() => post('close:' + p.id, { op: 'close', place: p.id })}>{busy === 'close:' + p.id ? 'Closing…' : 'Close the inspection'}</button> : null}
        </div>
      ) : null}

      {!p.round ? (
        <div className="px-3 sm:px-4 py-3 flex items-center gap-2 flex-wrap">
          <span className="text-[12.5px] text-muted">{p.on ? 'No round is open.' : 'Switched off: no rounds open on their own.'}</span>
          {canEdit ? <button className={ghost} disabled={!!busy} onClick={() => post('start:' + p.id, { op: 'start', place: p.id })}>{busy === 'start:' + p.id ? 'Opening…' : 'Start a round now'}</button> : null}
        </div>
      ) : (
        <div className="px-2 sm:px-3 py-3 space-y-3">
          {sections.map(s => {
            const left = s.items.filter(it => { const m = p.round!.marks[it.id]; return !m || m.state === 'needed' }).length
            return (
              <LeanSection key={s.section} title={s.section} right={<span className="text-[11px] text-muted">{left ? left + ' left' : 'all checked'}</span>}>
                <ul className="rounded-xl border border-line divide-y divide-line/70">
                  {s.items.map(it => <ItemRow key={it.id} place={p.id} it={it} mark={p.round!.marks[it.id]} canMark={canMark} busy={busy} post={post} />)}
                </ul>
              </LeanSection>
            )
          })}
        </div>
      )}
    </section>
  )
}

function ItemRow({ place, it, mark, canMark, busy, post }: { place: string; it: DbprItem; mark?: Mark; canMark: boolean; busy: string; post: (key: string, body: Record<string, any>) => Promise<boolean> }) {
  // The note box opens for Needed (what is needed) and for N/A on a line that is not "if applicable" (why not).
  const [ask, setAsk] = useState<MarkState | null>(null)
  const [note, setNote] = useState('')
  const key = place + ':' + it.id
  const send = (state: MarkState | null, n = '') => post(key, { op: 'mark', place, item: it.id, state, note: n })
  const pick = (v: MarkState) => {
    if (v === 'done') { setAsk(null); send('done'); return }
    if (v === 'na' && it.ifApplicable) { setAsk(null); send('na'); return }
    setNote(mark?.state === v ? mark.note || '' : ''); setAsk(v)
    if (v === 'needed') send('needed', mark?.state === 'needed' ? mark.note || '' : '')
  }
  const saveNote = async () => { if (!ask) return; if (ask === 'na' && !note.trim()) return; if (await send(ask, note.trim())) setAsk(null) }
  const tint = mark?.state === 'needed' ? 'bg-amber-50/50' : ''
  return (
    <li className={'px-3 py-2.5 ' + tint}>
      <div className="flex items-start gap-x-3 gap-y-2 flex-wrap sm:flex-nowrap">
        <div className="flex-1 min-w-[60%] sm:min-w-0">
          <p className={'text-[13px] leading-snug ' + (mark && mark.state !== 'needed' ? 'text-muted' : 'text-ink')}>{it.text}</p>
          {mark ? (
            <p className="mt-0.5 text-[11.5px] text-muted">
              {WORD[mark.state]} by {who(mark.by)}{mark.at ? ' · ' + shortDay(mark.at) : ''}{mark.note ? ' · ' : ''}{mark.note ? <span className="text-ink/80">{mark.note}</span> : null}
              {canMark ? <>{' · '}<button className="font-semibold hover:text-ink disabled:opacity-50" disabled={busy === key} onClick={() => { setAsk(null); send(null) }}>undo</button></> : null}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {busy === key ? <Loader2 size={13} className="animate-spin text-muted" /> : null}
          <LeanPick size="sm" disabled={busy === key || !canMark} value={ask || mark?.state || ''} onPick={pick} options={[
            { v: 'done' as MarkState, label: 'Completed', on: 'bg-emerald-600 text-white border-emerald-600' },
            { v: 'needed' as MarkState, label: 'Needed', on: 'bg-amber-500 text-white border-amber-500', title: 'Not in place yet: say what is needed' },
            { v: 'na' as MarkState, label: 'N/A', title: it.ifApplicable ? 'Does not apply to this building' : 'Does not apply here: say why' },
          ]} />
        </div>
      </div>
      {ask ? (
        <div className="mt-2 flex items-center gap-1.5 flex-wrap">
          <input autoFocus className={input + ' flex-1 min-w-[12rem]'} value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') saveNote() }}
            placeholder={ask === 'needed' ? 'What is needed? e.g. replace the extinguisher on level 2' : 'Why does this not apply here?'} aria-label={ask === 'needed' ? 'What is needed' : 'Why it does not apply'} />
          <button className={btn} disabled={busy === key || (ask === 'na' && !note.trim())} onClick={saveNote}>Save</button>
          <button className={ghost} onClick={() => setAsk(null)} aria-label="Close the note"><X size={13} /></button>
        </div>
      ) : null}
    </li>
  )
}

function PlaceSettings({ p, busy, post, onClose }: { p: PlaceView; busy: string; post: (key: string, body: Record<string, any>) => Promise<boolean>; onClose: () => void }) {
  const roster = useCachedFetch<any>('/api/breezeway/people', { ttl: 10 * 60_000 })
  const [people, setPeople] = useState<Person[]>(p.people)
  const [every, setEvery] = useState(String(p.everyDays))
  const [within, setWithin] = useState(String(p.withinDays))
  const [on, setOn] = useState(p.on)
  const [pq, setPq] = useState('')
  const [sure, setSure] = useState(false)
  const all: Person[] = useMemo(() => {
    const raw: any[] = Array.isArray(roster.data) ? roster.data : roster.data?.people || []
    return raw.map(x => ({ id: Number(x.id), name: String(x.name || '') })).filter(x => x.id > 0 && x.name)
  }, [roster.data])
  const hits = pq.trim() ? all.filter(x => x.name.toLowerCase().includes(pq.trim().toLowerCase()) && !people.some(y => y.id === x.id)).slice(0, 8) : []
  const save = async () => { if (await post('place:' + p.id, { op: 'place', place_settings: { id: p.id, on, everyDays: Number(every), withinDays: Number(within), people } })) onClose() }
  return (
    <div className="px-3 sm:px-4 py-3 border-b border-line bg-app/40 space-y-2.5">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1">Who gets the Breezeway task</p>
        <div className="flex items-center gap-1.5 flex-wrap">
          {people.map(x => <button key={x.id} className={ghost} onClick={() => setPeople(people.filter(y => y.id !== x.id))} title="Take off">{x.name} <X size={12} /></button>)}
          <input className={input + ' w-44'} value={pq} onChange={e => setPq(e.target.value)} placeholder="Add a person…" aria-label="Add a person" />
          {hits.map(x => <button key={x.id} className={ghost} onClick={() => { setPeople(people.concat([x])); setPq('') }}><Plus size={12} /> {x.name}</button>)}
        </div>
      </div>
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap text-[12.5px] text-ink">
        <label className="inline-flex items-center gap-1.5">A new round every <input className={input + ' w-20 text-center'} inputMode="numeric" value={every} onChange={e => setEvery(e.target.value.replace(/\D/g, ''))} aria-label="Days between rounds" /> days after the last one is closed</label>
        <label className="inline-flex items-center gap-1.5">Finish within <input className={input + ' w-16 text-center'} inputMode="numeric" value={within} onChange={e => setWithin(e.target.value.replace(/\D/g, ''))} aria-label="Days to finish a round" /> days</label>
        <button type="button" role="switch" aria-checked={on} className={ghost} onClick={() => setOn(!on)} title="Off: no new rounds open on their own">{on ? 'On' : 'Off'}</button>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <button className={btn} disabled={!!busy} onClick={save}>{busy === 'place:' + p.id ? 'Saving…' : 'Save'}</button>
        <button className={ghost} onClick={onClose}>Cancel</button>
        {sure
          ? <span className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-rose-700">Take {p.label} off the DBPR list? Its open task is cancelled. <button className={ghost} disabled={!!busy} onClick={() => post('remove:' + p.id, { op: 'remove', place: p.id })}>Yes, remove</button><button className={ghost} onClick={() => setSure(false)}>No</button></span>
          : <button className={ghost + ' ml-auto'} onClick={() => setSure(true)}>Remove building</button>}
      </div>
    </div>
  )
}
