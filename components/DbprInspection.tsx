'use client'
// THE DBPR INSPECTION CHECKLIST — /upkeep/dbpr and the DBPR tab on Upkeep (Jon, 2026-12-02: "create
// a DBPR inspection process … they should be individual tasks … its own individual live checklist
// that we assign one task in Breezeway until all the items are checked").
//
// One block per building, ONE checklist in it. Every requirement is its own line with three buttons:
// Completed, Needed (says what is needed) and N/A. Whoever marks a line signs it with their initials
// (typed once at the top, remembered on this device), and the line shows the date. Photos can be
// added to any line and are optional. While anything is open the building has ONE Breezeway task, for
// the people picked under Settings; when every line is marked the page offers Close, which completes
// that task and starts the clock for the next round. "Schedule an inspection" opens a round for a date.
// Edit on the 'dbpr' key marks lines; full changes Settings.
// Rules and wording: lib/dbpr-rules.ts. Reading, saving and the Breezeway task: lib/dbpr.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, ExternalLink, Loader2, Plus, Settings2, X } from 'lucide-react'
import { Tag, LeanEmpty, LeanPick } from '@/components/lean'
import { useCachedFetch } from '@/lib/swr'
import { sectionsOf, cleanInitials, MAX_PHOTOS, type DbprItem, type Mark, type MarkState, type Person, type Photo } from '@/lib/dbpr-rules'
import type { DbprView, PlaceView } from '@/lib/dbpr'

type Data = DbprView & { buildings: { key: string; units: number }[] | null; canMark: boolean; canEdit: boolean; me: string; run?: { lines: string[] } | null }
type Post = (key: string, body: Record<string, any>) => Promise<boolean>
const URL_ALL = '/api/upkeep/dbpr?options=1'
const INITIALS_KEY = 'dbpr.initials'
const btn = 'inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-bold hover:opacity-90 disabled:opacity-50'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'
const input = 'rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink placeholder:text-muted/70 focus:outline-none focus:border-ink/40'
const shortDay = (v?: string | null) => { const s = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '' }
/** The day a line was marked, in Eastern time, with the year: "Dec 2, 2026". */
const signedDay = (iso?: string | null) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : '' }
const who = (email: string) => { const n = String(email || '').split('@')[0].replace(/[._+-]+/g, ' ').trim(); return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'someone' }
const WORD: Record<MarkState, string> = { done: 'Completed', needed: 'Needed', na: 'Not applicable' }

/** A phone photo is 4 to 8 MB; shrink it in the browser to a JPEG no wider than 1600px before sending. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as any)
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
    const g = c.getContext('2d'); if (!g) return file
    g.drawImage(bmp, 0, 0, c.width, c.height)
    const out: Blob | null = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82))
    return out || file
  } catch { return file }   // a format the browser cannot draw: the server re-encodes it
}

export function DbprInspection({ focus }: { focus?: string | null }) {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [adding, setAdding] = useState(false)
  const [initials, setInitials] = useState('')
  const [askInitials, setAskInitials] = useState(false)
  const initialsBox = useRef<HTMLInputElement>(null)
  useEffect(() => { try { setInitials(cleanInitials(window.localStorage.getItem(INITIALS_KEY))) } catch { /* typed again */ } }, [])
  const saveInitials = (v: string) => { const raw = v.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4); setInitials(raw); if (cleanInitials(raw)) { setAskInitials(false); try { window.localStorage.setItem(INITIALS_KEY, raw) } catch { /* this visit only */ } } }
  /** The signature for a mark, or '' after asking for it. */
  const sign = useCallback((): string => {
    const ok = cleanInitials(initials)
    if (!ok) { setAskInitials(true); try { initialsBox.current?.focus(); initialsBox.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) } catch { /* the box is at the top */ } }
    return ok
  }, [initials])

  const load = useCallback(async () => {
    try { const r = await fetch(URL_ALL, { cache: 'no-store' }); const j = await r.json(); if (j && Array.isArray(j.places)) { setData(j); setErr(j.ok === false ? j.error || '' : '') } else setErr(j?.error || 'Could not read the checklist.') }
    catch { setErr('Could not read the checklist.') }
  }, [])
  useEffect(() => { load() }, [load])

  const post: Post = useCallback(async (key, body) => {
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
          One checklist per building. Mark each line and sign it with your initials; photos are optional. One Breezeway task stays open until every line is marked. <a href={data.formUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink hover:underline">DBPR form HR 5024-038</a>
        </p>
        {data.canMark ? (
          <label className={'inline-flex items-center gap-1.5 text-[12.5px] font-semibold ' + (askInitials ? 'text-rose-700' : 'text-ink')}>
            Your initials
            <input ref={initialsBox} value={initials} onChange={e => saveInitials(e.target.value)} maxLength={4} autoCapitalize="characters" autoComplete="off" placeholder="JM" aria-label="Your initials"
              className={input + ' w-16 text-center uppercase font-bold tracking-wider ' + (askInitials ? 'border-rose-400' : '')} />
          </label>
        ) : null}
        {data.canEdit && free.length > 0 && <button className={ghost} onClick={() => setAdding(a => !a)}><Plus size={13} /> Add a building</button>}
      </div>
      {askInitials ? <p className="text-[12px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">Type your initials first. Every line you mark is signed with them.</p> : null}
      {adding && data.canEdit && (
        <div className="rounded-2xl border border-line bg-white p-3 flex items-center gap-1.5 flex-wrap">
          {free.map(b => <button key={b.key} className={ghost} disabled={!!busy} onClick={async () => { if (await post('add', { op: 'place', place_settings: { ref: b.key, label: b.key, on: true } })) setAdding(false) }}>{b.key}</button>)}
        </div>
      )}
      {err ? <p className="text-[12px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{err}</p> : null}
      {data.lastError ? <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">Last run: {data.lastError}</p> : null}
      {!places.length ? <LeanEmpty>No building is on the DBPR list.{data.canEdit ? ' Add one with Add a building.' : ''}</LeanEmpty>
        : places.map(p => <PlaceBlock key={p.id} p={p} items={data.items} today={data.day} canMark={data.canMark} canEdit={data.canEdit} busy={busy} post={post} sign={sign} setErr={setErr} />)}
    </div>
  )
}

/** An inspection is on the calendar: pick the date, and the round opens (or takes the date) with its task. */
function Schedule({ p, today, busy, post }: { p: PlaceView; today: string; busy: string; post: Post }) {
  const [date, setDate] = useState(p.round?.inspectionOn || '')
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      <input type="date" min={today} value={date} onChange={e => setDate(e.target.value)} className={input + ' py-1'} aria-label="Inspection date" />
      <button className={ghost} disabled={!!busy || !date} onClick={() => post('schedule:' + p.id, { op: 'schedule', place: p.id, date })} title="Opens the checklist for this inspection: it must be finished the day before, and the Breezeway task is filed now">
        {busy === 'schedule:' + p.id ? 'Scheduling…' : p.round?.inspectionOn ? 'Change the date' : 'Schedule an inspection'}
      </button>
    </span>
  )
}

function PlaceBlock({ p, items, today, canMark, canEdit, busy, post, sign, setErr }: { p: PlaceView; items: DbprItem[]; today: string; canMark: boolean; canEdit: boolean; busy: string; post: Post; sign: () => string; setErr: (s: string) => void }) {
  const [settings, setSettings] = useState(false)
  const pr = p.progress
  const last = p.history.length ? p.history[p.history.length - 1] : null
  const pct = pr.total ? Math.round(((pr.done + pr.na) / pr.total) * 100) : 0
  const sections = useMemo(() => sectionsOf(items), [items])
  const head = p.round
    ? `${pr.done + pr.na} of ${pr.total} marked${pr.needed ? ' · ' + pr.needed + ' needed' : ''} · started ${shortDay(p.round.startedOn)} · finish by ${shortDay(p.round.dueOn)}`
    : last ? `Last completed ${shortDay(last.completedOn)} by ${who(last.by)}${p.on && p.nextDue ? ' · next round opens ' + shortDay(p.nextDue) : ''}` : 'No round yet'
  return (
    <section className="rounded-2xl border border-line bg-white overflow-hidden">
      <header className="px-3 sm:px-4 py-2.5 border-b border-line">
        <div className="flex items-center gap-2 flex-wrap">
          <h2 className="text-[15px] font-bold text-ink">{p.label}</h2>
          <span className="text-[12px] text-muted">{head}</span>
          {!p.on ? <Tag>off</Tag> : null}
          {p.round?.inspectionOn ? <Tag tone="amber" title="The day DBPR is coming">inspection {shortDay(p.round.inspectionOn)}</Tag> : null}
          {p.late > 0 ? <Tag tone="rose" title={'The round was to be finished by ' + shortDay(p.round?.dueOn)}>{p.late} day{p.late === 1 ? '' : 's'} late</Tag> : null}
          <span className="ml-auto flex items-center gap-1.5 flex-wrap">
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
          <span className="text-[13px] font-semibold text-emerald-800">Every line is marked.</span>
          <span className="text-[12px] text-emerald-800/80">Closing completes the Breezeway task and starts the clock for the next round.</span>
          {canMark ? <button className={btn + ' ml-auto'} disabled={!!busy} onClick={() => post('close:' + p.id, { op: 'close', place: p.id })}>{busy === 'close:' + p.id ? 'Closing…' : 'Close the inspection'}</button> : null}
        </div>
      ) : null}

      {!p.round ? (
        <div className="px-3 sm:px-4 py-3 flex items-center gap-2 flex-wrap">
          <span className="text-[12.5px] text-muted">{p.on ? 'No round is open.' : 'Switched off: no rounds open on their own.'}</span>
          {canEdit ? <button className={ghost} disabled={!!busy} onClick={() => post('start:' + p.id, { op: 'start', place: p.id })}>{busy === 'start:' + p.id ? 'Opening…' : 'Start a round now'}</button> : null}
          {canEdit ? <Schedule p={p} today={today} busy={busy} post={post} /> : null}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line/70">
            {sections.map(s => {
              const left = s.items.filter(it => { const m = p.round!.marks[it.id]; return !m || m.state === 'needed' }).length
              return [
                <li key={'h:' + s.section} className="px-3 sm:px-4 py-1.5 bg-app/60 flex items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted">{s.section}</span>
                  <span className="ml-auto text-[11px] text-muted">{left ? left + ' left' : 'all marked'}</span>
                </li>,
                ...s.items.map(it => <ItemRow key={it.id} place={p.id} it={it} mark={p.round!.marks[it.id]} photos={(p.round!.photos || {})[it.id] || []} canMark={canMark} busy={busy} post={post} sign={sign} setErr={setErr} />),
              ]
            })}
          </ul>
          {canEdit ? <div className="px-3 sm:px-4 py-2.5 border-t border-line flex items-center gap-2 flex-wrap"><span className="text-[12px] text-muted">DBPR gave a date?</span><Schedule p={p} today={today} busy={busy} post={post} /></div> : null}
        </>
      )}
    </section>
  )
}

function ItemRow({ place, it, mark, photos, canMark, busy, post, sign, setErr }: { place: string; it: DbprItem; mark?: Mark; photos: Photo[]; canMark: boolean; busy: string; post: Post; sign: () => string; setErr: (s: string) => void }) {
  // The note box opens for Needed (what is needed) and for N/A on a line that is not "if applicable" (why not).
  const [ask, setAsk] = useState<MarkState | null>(null)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const key = place + ':' + it.id
  const send = (state: MarkState | null, n = '') => {
    if (state == null) return post(key, { op: 'mark', place, item: it.id, state: null })
    const initials = sign()
    if (!initials) return Promise.resolve(false)
    return post(key, { op: 'mark', place, item: it.id, state, note: n, initials })
  }
  const pick = (v: MarkState) => {
    if (v === 'done') { setAsk(null); send('done'); return }
    if (v === 'na' && it.ifApplicable) { setAsk(null); send('na'); return }
    if (!sign()) return
    setNote(mark?.state === v ? mark.note || '' : ''); setAsk(v)
    if (v === 'needed') send('needed', mark?.state === 'needed' ? mark.note || '' : '')
  }
  const saveNote = async () => { if (!ask) return; if (ask === 'na' && !note.trim()) return; if (await send(ask, note.trim())) setAsk(null) }
  const addPhotos = async (list: FileList | null) => {
    const files = Array.from(list || []).slice(0, Math.max(0, MAX_PHOTOS - photos.length))
    if (!files.length) return
    setSending(true)
    try {
      for (const f of files) {
        const fd = new FormData()
        fd.append('file', await shrink(f), 'photo.jpg'); fd.append('place', place); fd.append('item', it.id)
        const r = await fetch('/api/upkeep/dbpr/photo', { method: 'POST', body: fd })
        const j = await r.json().catch(() => null)
        if (!r.ok || !j?.url) { setErr(j?.error || 'The photo did not upload.'); break }
        if (!(await post(key, { op: 'photo', place, item: it.id, url: j.url }))) break
      }
    } catch { setErr('The photo did not upload.') } finally { setSending(false); if (file.current) file.current.value = '' }
  }
  const tint = mark?.state === 'needed' ? 'bg-amber-50/50' : ''
  return (
    <li className={'px-3 sm:px-4 py-2.5 ' + tint}>
      <div className="flex items-start gap-x-3 gap-y-2 flex-wrap sm:flex-nowrap">
        <div className="flex-1 min-w-[60%] sm:min-w-0">
          <p className={'text-[13px] leading-snug ' + (mark && mark.state !== 'needed' ? 'text-muted' : 'text-ink')}>{it.text}</p>
          {mark ? (
            <p className="mt-0.5 text-[11.5px] text-muted">
              {WORD[mark.state]} · <span className="font-bold text-ink/80" title={'Signed by ' + who(mark.by)}>{mark.initials || who(mark.by)}</span>{mark.at ? ' · ' + signedDay(mark.at) : ''}{mark.note ? ' · ' : ''}{mark.note ? <span className="text-ink/80">{mark.note}</span> : null}
              {canMark ? <>{' · '}<button className="font-semibold hover:text-ink disabled:opacity-50" disabled={busy === key} onClick={() => { setAsk(null); send(null) }}>undo</button></> : null}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {busy === key || sending ? <Loader2 size={13} className="animate-spin text-muted" /> : null}
          {canMark && photos.length < MAX_PHOTOS ? (
            <>
              <input ref={file} type="file" accept="image/*" multiple hidden onChange={e => addPhotos(e.target.files)} />
              <button type="button" className="inline-flex items-center justify-center rounded-md border border-line bg-white w-7 h-7 text-muted hover:text-ink disabled:opacity-50" disabled={sending} onClick={() => file.current?.click()} title="Add a photo (optional)" aria-label="Add a photo"><Camera size={14} /></button>
            </>
          ) : null}
          <LeanPick size="sm" disabled={busy === key || !canMark} value={ask || mark?.state || ''} onPick={pick} options={[
            { v: 'done' as MarkState, label: 'Completed', on: 'bg-emerald-600 text-white border-emerald-600' },
            { v: 'needed' as MarkState, label: 'Needed', on: 'bg-amber-500 text-white border-amber-500', title: 'Not in place yet: say what is needed' },
            { v: 'na' as MarkState, label: 'N/A', title: it.ifApplicable ? 'Does not apply to this building' : 'Does not apply here: say why' },
          ]} />
        </div>
      </div>
      {photos.length ? (
        <div className="mt-2 flex items-center gap-1.5 flex-wrap">
          {photos.map(ph => (
            <span key={ph.url} className="relative inline-block">
              <a href={ph.url} target="_blank" rel="noopener noreferrer" title={'Added by ' + who(ph.by) + (ph.at ? ' · ' + signedDay(ph.at) : '')}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={ph.url} alt="Photo for this line" loading="lazy" className="h-14 w-14 rounded-lg object-cover border border-line" />
              </a>
              {canMark ? <button type="button" className="absolute -top-1.5 -right-1.5 rounded-full bg-white border border-line w-5 h-5 inline-flex items-center justify-center text-muted hover:text-rose-700" title="Take this photo off" aria-label="Take this photo off" onClick={() => post(key, { op: 'photo', place, item: it.id, url: ph.url, remove: true })}><X size={11} /></button> : null}
            </span>
          ))}
        </div>
      ) : null}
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

function PlaceSettings({ p, busy, post, onClose }: { p: PlaceView; busy: string; post: Post; onClose: () => void }) {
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
