'use client'
// THE WEEKLY MEETING (app/weekly; Jon, 2026-12-21: "the weekly meeting should operate a lot like the owner reports,
// where you generate a new meeting and then from there you're able to update and edit the slides or add slides. We
// should have an overview GM update and [one] from Yoslenis and Guillermo, so market updates where they get to fill in
// the data, but it should start with their last week's KPIs… and then below is where they can add stuff and build
// their own custom slides… AI generated slides… track completion [by] team members, and then future and upcoming
// things to discuss. Definitely have onboarding as a big topic.")
//
//   The list      every meeting, newest week first. New meeting generates one for the last full Sunday to Saturday.
//   A meeting     its sections in order. Each section shows the slides it draws by itself from live data, then the
//                 slides people added. A section's lead adds slides to their own section: built by the AI from what
//                 they want to say, or written by hand. Present opens the same slides full screen, EN or ES.
//   Running lists bills, standing topics, action items and things coming up are edited inside their sections and
//                 carry from meeting to meeting by themselves.
// The slides themselves: components/WeeklyDeck.tsx. Rules: lib/weekly-meeting-rules.ts. Data: app/api/weekly.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronLeft, Loader2, Plus, RefreshCw, Trash2, Check, Undo2, Presentation, Sparkles, Pencil, Settings2, X, ImagePlus } from 'lucide-react'
import { WeeklyDeck, Stage, CustomBody, LangSwitch, buildSlides, useDeckLang, factsOf, type DeckModel, type SlideDef } from '@/components/WeeklyDeck'
import { tr, type DeckLang } from '@/lib/weekly-meeting-words'
import {
  meetingWeek, weekFrom, billView, hoursFlags, completionRows, parseBillLines, parseAmount, parseDue, mkId, dayWords, isYmd, mayEditSection, marketWords,
  deskScope, missingAddons, withAddons,
  MARKET_KEYS, SLIDE_LAYOUTS, MAX_SLIDES_PER_SECTION,
  type MeetingDoc, type Meeting, type MeetingIndexRow, type Section, type CustomSlide, type Bill, type Action, type Topic, type Upcoming, type WeekTask,
} from '@/lib/weekly-meeting-rules'

type Any = any
type Me = { email: string; admin: boolean }
type Base = { today: string; canEdit: boolean; me: Me; pending: Any; meetings: MeetingIndexRow[] }

const usd = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const card = 'rounded-xl border border-line bg-white'
const h2 = 'text-[15px] font-semibold text-ink'
const sub = 'text-[12px] text-muted'
const inp = 'rounded-md border border-line bg-white px-2 py-1 text-[13px] text-ink placeholder:text-muted/70 focus:outline-none focus:ring-1 focus:ring-ink/30'
const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12.5px] font-semibold text-ink hover:bg-app disabled:opacity-50'
const btnPrimary = 'inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-brand-800 disabled:opacity-50'
const iconBtn = 'inline-flex items-center justify-center rounded-md p-1 text-muted hover:text-ink hover:bg-app print:hidden'
const mini = 'inline-flex items-center gap-1 rounded-md border border-line bg-white px-1.5 py-0.5 text-[11.5px] font-semibold text-ink hover:bg-app disabled:opacity-40'
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

async function getJson(url: string): Promise<Any> {
  const r = await fetch(url, { cache: 'no-store' })
  const j = await r.json().catch(() => null)
  if (!r.ok || !j || j.ok === false) throw new Error((j && (j.message || j.error)) || `HTTP ${r.status}`)
  return j
}

/** Many reads at once, each on its own: one that fails says so and the rest still draw. Keyed by name. */
function useBlocks(urls: Record<string, string>, tick: number): Record<string, { d: Any | null; err: string | null }> {
  const [res, setRes] = useState<Record<string, { d: Any | null; err: string | null }>>({})
  const sig = Object.keys(urls).sort().map(k => k + '=' + urls[k]).join('|')
  useEffect(() => {
    let dead = false
    for (const k of Object.keys(urls)) {
      const id = urls[k] + '#' + tick
      getJson(urls[k]).then(d => { if (!dead) setRes(p => ({ ...p, [id]: { d, err: null } })) }, e => { if (!dead) setRes(p => ({ ...p, [id]: { d: null, err: String(e?.message || e).slice(0, 160) } })) })
    }
    return () => { dead = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, tick])
  const out: Record<string, { d: Any | null; err: string | null }> = {}
  for (const k of Object.keys(urls)) out[k] = res[urls[k] + '#' + tick] || { d: null, err: null }
  return out
}

/**
 * A saved thing with a revision (the running lists, a meeting): paint a change now, then save in order. A save the
 * server refuses because someone else saved first shows their copy and says so.
 */
function useSaved<T extends { rev: number }>(url: string, field: 'doc' | 'meeting') {
  const [value, setValue] = useState<T | null>(null)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const rev = useRef(0)
  const latest = useRef<T | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const show = useCallback((v: T) => { latest.current = v; rev.current = v.rev; setValue(v) }, [])
  const commit = useCallback((fn: (v: T) => T) => {
    const base = latest.current
    if (!base) return
    const next = fn(base)
    latest.current = next; setValue(next); setErr(''); setSaving(true)
    queue.current = queue.current.then(async () => {
      try {
        const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rev: rev.current, [field]: next }) })
        const j = await r.json().catch(() => null)
        if (r.status === 409 && j?.[field]) { show(j[field]); setErr('Someone else changed this first. Their version is shown now; make your change again.'); return }
        if (!r.ok || !j?.ok) { setErr(j?.message || j?.error || 'Could not save. Your last change is not saved.'); return }
        rev.current = j[field].rev
        // What the server kept is the truth (it may have kept less than was sent, by the editing rules).
        if (latest.current === next) { latest.current = j[field]; setValue(j[field]) }
      } catch { setErr('Could not save. Your last change is not saved.') }
    }).finally(() => setSaving(false))
  }, [url, field, show])
  return { value, show, commit, err, setErr, saving }
}

async function uploadPhoto(f: File): Promise<string> {
  const fd = new FormData(); fd.append('file', f)
  const r = await fetch('/api/guidebook/upload', { method: 'POST', body: fd })
  const j = await r.json().catch(() => null)
  if (!r.ok || !j?.url) throw new Error((j && (j.message || j.error)) || 'The photo did not upload.')
  return String(j.url)
}

const readId = () => { try { return new URLSearchParams(window.location.search).get('m') || '' } catch { return '' } }

export function WeeklyMeeting() {
  const [base, setBase] = useState<Base | null>(null)
  const [err, setErr] = useState('')
  const [id, setId] = useState('')
  const lists = useSaved<MeetingDoc>('/api/weekly', 'doc')
  const load = useCallback(() => getJson('/api/weekly').then(x => {
    lists.show(x.doc); setBase({ today: x.today, canEdit: !!x.canEdit, me: x.me || { email: '', admin: false }, pending: x.pending, meetings: x.meetings || [] })
  }, e => setErr(String(e?.message || 'Could not load the weekly meeting.'))), [lists.show]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); setId(readId()); const pop = () => setId(readId()); window.addEventListener('popstate', pop); return () => window.removeEventListener('popstate', pop) }, [load])
  const open = (m: string) => { try { window.history.pushState(null, '', m ? '/weekly?m=' + encodeURIComponent(m) : '/weekly') } catch { /* fine */ } setId(m); if (!m) load() }

  if (!base || !lists.value) return <div className="max-w-6xl mx-auto p-4">{err ? <p className="text-red-700 text-[13px]">{err}</p> : <p className={sub}><Loader2 size={14} className="inline animate-spin" /> Loading the weekly meeting…</p>}</div>
  return id
    ? <MeetingEditor key={id} id={id} base={base} lists={lists} back={() => open('')} />
    : <MeetingList base={base} open={open} reload={load} />
}

// ---- The list ------------------------------------------------------------------------------------------------------

function MeetingList({ base, open, reload }: { base: Base; open: (id: string) => void; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [back, setBack] = useState(0)
  const weeks = useMemo(() => [0, 1, 2, 3].map(b => meetingWeek(base.today, b)), [base.today])
  const wk = weeks[back]
  const have = base.meetings.find(m => m.from === wk.from)
  const make = async () => {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/weekly/meetings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: wk.from }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) throw new Error((j && (j.message || j.error)) || 'Could not create the meeting.')
      open(j.meeting.id)
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy(false) }
  }
  const remove = async (m: MeetingIndexRow) => {
    if (!window.confirm(`Delete the meeting for ${dayWords(m.from)} to ${dayWords(m.to)}? The ${m.added} slide${m.added === 1 ? '' : 's'} people added to it go with it. Bills, topics and action items are not touched.`)) return
    const r = await fetch('/api/weekly/meetings/' + encodeURIComponent(m.id), { method: 'DELETE' })
    if (!r.ok) setErr('Could not delete that meeting.'); else reload()
  }
  return (
    <div className="max-w-4xl mx-auto p-4 space-y-4">
      <div>
        <h1 className="text-[22px] font-semibold text-ink">Weekly meeting</h1>
        <p className="text-[13px] text-muted">Generate the meeting for a week, then each lead adds slides to their own section. The week runs Sunday to Saturday.</p>
      </div>
      {err ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{err}</p> : null}
      {base.me.admin ? (
        <div className={card + ' p-3 flex flex-wrap items-center gap-2'}>
          <span className="text-[13px] text-ink font-semibold">Week of</span>
          <select className={inp} value={back} onChange={e => setBack(Number(e.target.value))} aria-label="Which week">
            {weeks.map((w, k) => <option key={w.from} value={k}>{w.label}{k === 0 ? ' (last week)' : ''}</option>)}
          </select>
          {have
            ? <button className={btnPrimary} onClick={() => open(have.id)}>Open this week's meeting</button>
            : <button className={btnPrimary} onClick={make} disabled={busy}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={14} />} New meeting</button>}
          <span className={sub}>{have ? 'This week already has a meeting.' : 'Starts with last week\'s numbers for the GM and each market, then the sections from the meeting before.'}</span>
        </div>
      ) : <p className={sub}>An admin generates each week's meeting. Open one below to add slides to your section.</p>}
      <div className={card + ' overflow-x-auto'}>
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-muted"><th className="p-2.5 font-semibold">Week</th><th className="p-2.5 font-semibold">Generated</th><th className="p-2.5 font-semibold text-right">Slides added</th><th className="p-2.5 font-semibold">Last change</th><th className="p-2.5" /></tr></thead>
          <tbody>
            {base.meetings.map(m => (
              <tr key={m.id} className="border-t border-line">
                <td className="p-2.5"><button className="text-ink font-semibold underline decoration-line underline-offset-2 hover:decoration-ink" onClick={() => open(m.id)}>{dayWords(m.from)} to {dayWords(m.to)}</button></td>
                <td className="p-2.5 text-muted">{when(m.createdAt)}{m.createdBy ? ' · ' + m.createdBy : ''}</td>
                <td className="p-2.5 text-right tabular-nums">{m.added}</td>
                <td className="p-2.5 text-muted">{when(m.updatedAt) || '—'}</td>
                <td className="p-2.5 text-right whitespace-nowrap"><button className={btn} onClick={() => open(m.id)}>Open</button>{base.me.admin ? <> <button className={iconBtn} onClick={() => remove(m)} title="Delete this meeting"><Trash2 size={14} /></button></> : null}</td>
              </tr>
            ))}
            {!base.meetings.length ? <tr><td className="p-3 text-muted" colSpan={5}>No meetings yet.{base.me.admin ? ' Pick the week above and press New meeting.' : ''}</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---- One meeting ---------------------------------------------------------------------------------------------------

type Lists = ReturnType<typeof useSaved<MeetingDoc>>

function MeetingEditor({ id, base, lists, back }: { id: string; base: Base; lists: Lists; back: () => void }) {
  const url = '/api/weekly/meetings/' + encodeURIComponent(id)
  const saved = useSaved<Meeting>(url, 'meeting')
  const [loadErr, setLoadErr] = useState('')
  const [tick, setTick] = useState(0)
  const [lang, pickLang] = useDeckLang()
  const [present, setPresent] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ sec: string; slide: CustomSlide; isNew: boolean } | null>(null)
  const [ai, setAi] = useState<{ sec: string; current: CustomSlide | null } | null>(null)
  const [setup, setSetup] = useState('')
  const [width, setWidth] = useState(380)
  const grid = useRef<HTMLDivElement>(null)
  useEffect(() => { getJson(url).then(x => saved.show(x.meeting), e => setLoadErr(String(e?.message || 'Could not load that meeting.'))) }, [url]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const fit = () => { const w = grid.current?.clientWidth || 0; if (w) setWidth(w < 520 ? w : w < 900 ? Math.floor((w - 12) / 2) : Math.floor((w - 24) / 3)) }
    fit(); window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit)
  }, [saved.value == null])

  const meeting = saved.value, doc = lists.value as MeetingDoc
  const week = useMemo(() => (meeting ? weekFrom(meeting.from) : null), [meeting])
  const markets = useMemo(() => Array.from(new Set((meeting?.sections || []).flatMap(s => s.markets))).filter(m => MARKET_KEYS.indexOf(m) >= 0), [meeting])
  const urls = useMemo(() => {
    const u: Record<string, string> = {}
    if (!week) return u
    const q = `from=${week.from}&to=${week.to}`
    u['kpi:all'] = `/api/kpi?${q}`; u['rev:all'] = `/api/reviews/kpi?part=head&${q}`
    for (const m of markets) { u['kpi:' + m] = `/api/kpi?${q}&market=${encodeURIComponent(m)}`; u['rev:' + m] = `/api/reviews/kpi?part=head&${q}&market=${encodeURIComponent(m)}` }
    u.labor = `/api/labor/report?${q}`; u.team = `/api/weekly/team?${q}`; u.day = '/api/command/day'; u.blocked = '/api/blocked-units?cached=1'
    // The pre-built market slides read the Ops desk over the meeting's week (one set per market update).
    for (const sec of meeting?.sections || []) {
      if (sec.kind !== 'market') continue
      const sc = deskScope(sec.markets)
      u['ops:dash:' + sc] = `/api/one-page/dash?market=${sc}&preset=custom&${q}&noDrr=1`
      u['ops:maint:' + sc] = `/api/one-page/maint?market=${sc}&preset=custom&${q}`
      u['ops:props:' + sc] = `/api/one-page/newprops?market=${sc}`
      for (const m of sec.markets.length ? sec.markets : ['all']) u['ops:upkeep:' + m] = `/api/upkeep?market=${encodeURIComponent(m)}`
    }
    u.photos = '/api/weekly/photos'
    if ((meeting?.sections || []).some(s => s.kind === 'staffing')) u.staffing = `/api/weekly/staffing?markets=${MARKET_KEYS.join(',')}`
    return u
  }, [week, markets, meeting])
  const blocks = useBlocks(urls, tick)

  const model: DeckModel | null = useMemo(() => {
    if (!meeting || !week) return null
    const kpi: Record<string, Any> = {}, rev: Record<string, Any> = {}
    for (const k of Object.keys(blocks)) { if (k.startsWith('kpi:')) kpi[k.slice(4)] = blocks[k].d; if (k.startsWith('rev:')) rev[k.slice(4)] = blocks[k].d }
    const people = ((blocks.labor?.d?.people || []) as Any[]).map(p => ({ name: p.name, dept: p.dept, hours: p.hours, tasks: p.tasks, taskHours: p.taskHours, cleans: p.cleans }))
    const tasks = blocks.team?.d ? (blocks.team.d.tasks as WeekTask[]) : null
    return {
      today: base.today, week, meeting, doc, kpi, rev, day: blocks.day?.d || null,
      labor: blocks.labor?.d || null, laborErr: blocks.labor?.err || null, flags: hoursFlags(people),
      team: tasks ? completionRows(tasks, blocks.labor?.d ? people : null) : null, teamErr: blocks.team?.err || null,
      bills: billView(doc.bills, base.today), onboarding: base.pending?.onboarding || null, queue: base.pending?.queue || null, blocked: blocks.blocked?.d || null,
      ops: Object.fromEntries(meeting.sections.filter(s => s.kind === 'market').map(sec => {
        const sc = deskScope(sec.markets)
        const ups = (sec.markets.length ? sec.markets : ['all']).map(m => blocks['ops:upkeep:' + m])
        const b = (k: string) => blocks['ops:' + k + ':' + sc]
        const err = [['dash', 'Housekeeping'], ['maint', 'Maintenance'], ['props', 'New properties']].filter(([k]) => b(k)?.err).map(([k, w]) => w + ': ' + b(k).err)
          .concat(ups.filter(x => x?.err).map(x => 'Upkeep: ' + x.err))
        return [sc, { dash: b('dash')?.d || null, maint: b('maint')?.d || null, props: b('props')?.d || null, upkeep: ups.every(x => x?.d) ? ups.map(x => x.d) : null, err }]
      })),
      staffing: blocks.staffing?.d || null, staffingErr: blocks.staffing?.err || null,
      photos: blocks.photos?.d?.byMarket || null,
    }
  }, [meeting, week, doc, blocks, base])
  const slides = useMemo(() => (model ? buildSlides(model, lang) : []), [model, lang])

  if (!meeting || !model || !week) return <div className="max-w-6xl mx-auto p-4 space-y-2"><button className={btn} onClick={back}><ChevronLeft size={14} /> All meetings</button>{loadErr ? <p className="text-red-700 text-[13px]">{loadErr}</p> : <p className={sub}><Loader2 size={14} className="inline animate-spin" /> Loading the meeting…</p>}</div>

  const me = base.me, canEdit = base.canEdit
  const setSec = (sid: string, fn: (s: Section) => Section) => saved.commit(m => ({ ...m, sections: m.sections.map(s => (s.id === sid ? fn(s) : s)) }))
  const moveSlide = (sid: string, slideId: string, d: number) => setSec(sid, s => { const k = s.slides.findIndex(x => x.id === slideId), j = k + d; if (k < 0 || j < 0 || j >= s.slides.length) return s; const a = s.slides.slice(); const [x] = a.splice(k, 1); a.splice(j, 0, x); return { ...s, slides: a } })
  const dropSlide = (sid: string, slideId: string) => { if (window.confirm('Delete this slide?')) setSec(sid, s => ({ ...s, slides: s.slides.filter(x => x.id !== slideId) })) }
  const putSlide = (sid: string, slide: CustomSlide) => setSec(sid, s => (s.slides.some(x => x.id === slide.id) ? { ...s, slides: s.slides.map(x => (x.id === slide.id ? slide : x)) } : { ...s, slides: [...s.slides, slide] }))
  const blank = (sid: string) => setEditing({ sec: sid, isNew: true, slide: { id: mkId('s'), kind: 'composed', layout: 'list', eyebrow: '', title: '', body: '', bullets: [''], stats: [], quote: '', by: '', photos: [], caps: [], prompt: '', details: '', addedBy: me.email, addedAt: new Date().toISOString() } })
  const moveSec = (sid: string, d: number) => saved.commit(m => { const k = m.sections.findIndex(s => s.id === sid), j = k + d; if (k < 0 || j < 0 || j >= m.sections.length) return m; const a = m.sections.slice(); const [x] = a.splice(k, 1); a.splice(j, 0, x); return { ...m, sections: a } })
  const addSection = () => saved.commit(m => ({ ...m, sections: [...m.sections, { id: mkId('sec'), kind: 'market', title: 'New update', lead: '', editors: [], markets: [], slides: [] }] }))
  const titleSlide = slides[0]
  const errs = [saved.err, lists.err].filter(Boolean)
  const failed = Object.keys(blocks).filter(k => blocks[k].err).map(k => k + ': ' + blocks[k].err)

  return (
    <div className="max-w-6xl mx-auto p-4 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <button className="text-[12.5px] text-muted hover:text-ink inline-flex items-center gap-1" onClick={back}><ChevronLeft size={13} /> All meetings</button>
          <h1 className="text-[22px] font-semibold text-ink">Weekly meeting · {week.label}</h1>
          <p className="text-[13px] text-muted">{slides.length} slides. Numbers are for Sunday {dayWords(week.from)} to Saturday {dayWords(week.to)}, against the week before.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <LangSwitch lang={lang} pick={pickLang} />
          <button className={btn} onClick={() => setTick(t => t + 1)} title="Read every number again"><RefreshCw size={13} /> Refresh</button>
          <button className={btnPrimary} onClick={() => setPresent('title')} title="Open the meeting as slides, full screen"><Presentation size={14} /> Present</button>
        </div>
      </div>
      {errs.map((e, k) => <p key={k} className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{e}</p>)}
      {failed.length ? <p className="text-[12px] text-amber-700">Some numbers could not be read, so their slides are blank: {failed.join(' · ')}</p> : null}
      {!canEdit ? <p className={sub}>You can read this meeting. Adding slides needs edit access on Weekly meeting.</p> : null}
      {me.admin && canEdit && missingAddons(meeting).length ? (
        <div className={card + ' p-3 flex flex-wrap items-center gap-2 border-brand-600/40'}>
          <span className="text-[13px] text-ink mr-auto"><b>Pre-built sections this meeting does not have yet:</b> {missingAddons(meeting).map(a => a.title).join(', ')}. They go in right after the market updates.</span>
          <button className={btnPrimary} onClick={() => saved.commit(m => withAddons(m, k => mkId('sec') + k))}><Plus size={13} /> Add them</button>
        </div>
      ) : null}
      {canEdit && meeting.sections.some(s => mayEditSection(s, me)) ? <AskPanel model={model} lang={lang} me={me} sections={meeting.sections.filter(s => mayEditSection(s, me))}
        onAdd={(sid, sl) => putSlide(sid, sl)} /> : null}

      <div ref={grid} />
      {meeting.sections.map((sec, si) => {
        const mine = canEdit && mayEditSection(sec, me)
        const own = slides.filter(s => s.section?.id === sec.id)
        const full = sec.slides.length >= MAX_SLIDES_PER_SECTION
        return (
          <section key={sec.id} className={card + ' p-3 space-y-3'}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <h2 className="text-[16px] font-semibold text-ink">{si + 1}. {tr(lang, sec.title)}</h2>
              {sec.lead ? <span className="text-[12.5px] text-ink">{sec.lead}</span> : null}
              {sec.markets.length ? <span className={sub}>{sec.markets.map(marketWords).join(' + ')}</span> : null}
              <span className={sub + ' mr-auto'}>{mine && !me.admin ? 'Your section' : !sec.editors.length ? 'Admins add slides here' : 'Slides by ' + sec.editors.join(', ')}</span>
              {mine ? <>
                <button className={btn} disabled={full} onClick={() => setAi({ sec: sec.id, current: null })} title="Say what you want to talk about and the AI builds the slide"><Sparkles size={13} /> Build a slide</button>
                <button className={btn} disabled={full} onClick={() => blank(sec.id)} title="Write a slide by hand"><Plus size={13} /> Blank slide</button>
              </> : null}
              {me.admin && canEdit ? <button className={iconBtn} onClick={() => setSetup(setup === sec.id ? '' : sec.id)} title="Set up this section: its name, who presents it, who may add slides"><Settings2 size={15} /></button> : null}
            </div>
            {setup === sec.id ? <SectionSetup sec={sec} first={si === 0} last={si === meeting.sections.length - 1} set={fn => setSec(sec.id, fn)} move={d => moveSec(sec.id, d)}
              remove={() => { if (window.confirm(`Take "${sec.title}" off this meeting?${sec.slides.length ? ` Its ${sec.slides.length} added slide${sec.slides.length === 1 ? '' : 's'} go with it.` : ''}`)) { saved.commit(m => ({ ...m, sections: m.sections.filter(s => s.id !== sec.id) })); setSetup('') } }} /> : null}
            <div className="flex flex-wrap gap-3">
              {own.map(s => (
                <div key={s.key} style={{ width }} className="space-y-1">
                  <button className="block rounded-lg overflow-hidden border border-line hover:border-ink/40 text-left" onClick={() => setPresent(s.key)} title="Present from this slide">
                    <Stage slide={s} width={width - 2} lang={lang} model={model} />
                  </button>
                  <div className="flex items-center gap-1 min-h-[22px]">
                    {s.custom ? <>
                      <span className="text-[11.5px] text-muted truncate mr-auto">{s.custom.prompt ? 'Built with AI' : 'Written by hand'}{s.custom.addedBy ? ' · ' + s.custom.addedBy.split('@')[0] : ''}</span>
                      {mine ? <>
                        <button className={mini} onClick={() => setEditing({ sec: sec.id, slide: s.custom as CustomSlide, isNew: false })}><Pencil size={11} /> Edit</button>
                        <button className={mini} onClick={() => setAi({ sec: sec.id, current: s.custom as CustomSlide })} title="Give the AI a new instruction for this slide"><Sparkles size={11} /> Rebuild</button>
                        <button className={mini} onClick={() => moveSlide(sec.id, (s.custom as CustomSlide).id, -1)} disabled={sec.slides[0]?.id === s.custom.id} title="Earlier"><ArrowLeft size={11} /></button>
                        <button className={mini} onClick={() => moveSlide(sec.id, (s.custom as CustomSlide).id, 1)} disabled={sec.slides[sec.slides.length - 1]?.id === s.custom.id} title="Later"><ArrowRight size={11} /></button>
                        <button className={mini} onClick={() => dropSlide(sec.id, (s.custom as CustomSlide).id)} title="Delete this slide"><Trash2 size={11} /></button>
                      </> : null}
                    </> : <span className="text-[11.5px] text-muted">Automatic · {s.title}</span>}
                  </div>
                </div>
              ))}
              {!own.length ? <p className={sub}>No slides in this section yet.</p> : null}
            </div>
            {sec.kind === 'bills' ? <BillsSection can={canEdit && me.admin} today={base.today} view={model.bills} commit={lists.commit} /> : null}
            {sec.kind === 'topics' ? <TopicsSection can={canEdit && me.admin} topics={doc.topics} commit={lists.commit} /> : null}
            {sec.kind === 'upcoming' ? <UpcomingSection can={canEdit} me={me} items={doc.upcoming} commit={lists.commit} /> : null}
            {sec.kind === 'actions' ? <ActionsSection can={canEdit} today={base.today} actions={doc.actions} commit={lists.commit} /> : null}
          </section>
        )
      })}
      {me.admin && canEdit ? <button className={btn} onClick={addSection}><Plus size={13} /> Add an update section</button> : null}
      <p className={sub}>
        {saved.saving || lists.saving ? <><Loader2 size={11} className="inline animate-spin" /> Saving…</> : meeting.updatedAt ? `Slides last saved ${when(meeting.updatedAt)}${meeting.updatedBy ? ' by ' + meeting.updatedBy : ''}.` : 'No slides added yet.'}
        {' '}Bills, topics, action items and the coming-up list carry to the next meeting by themselves.
      </p>

      {present != null ? <WeeklyDeck model={model} startKey={present === 'title' ? titleSlide?.key : present} onClose={() => setPresent(null)} /> : null}
      {editing ? <SlideEditor model={model} lang={lang} section={meeting.sections.find(s => s.id === editing.sec) as Section} slide={editing.slide} isNew={editing.isNew}
        onClose={() => setEditing(null)} onSave={sl => { putSlide(editing.sec, sl); setEditing(null) }} /> : null}
      {ai ? <AiForm lang={lang} section={meeting.sections.find(s => s.id === ai.sec) as Section} current={ai.current} me={me}
        onClose={() => setAi(null)} onBuilt={sl => { putSlide(ai.sec, sl); setAi(null) }} /> : null}
    </div>
  )
}

function SectionSetup({ sec, first, last, set, move, remove }: { sec: Section; first: boolean; last: boolean; set: (fn: (s: Section) => Section) => void; move: (d: number) => void; remove: () => void }) {
  const [title, setTitle] = useState(sec.title), [lead, setLead] = useState(sec.lead), [eds, setEds] = useState(sec.editors.join(', '))
  const save = () => set(s => ({ ...s, title: title.trim() || s.title, lead: lead.trim(), editors: eds.split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) }))
  return (
    <div className="rounded-lg border border-line bg-app p-2.5 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <label className={sub}>Name <input className={inp + ' w-52 ml-1'} value={title} onChange={e => setTitle(e.target.value)} onBlur={save} /></label>
        <label className={sub}>Presented by <input className={inp + ' w-36 ml-1'} value={lead} onChange={e => setLead(e.target.value)} onBlur={save} placeholder="First name" /></label>
        <label className={sub + ' flex-1 min-w-[16rem]'}>Who may add slides (their Lighthouse email) <input className={inp + ' w-full mt-0.5'} value={eds} onChange={e => setEds(e.target.value)} onBlur={save} placeholder="name@example.com, another@example.com" /></label>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {sec.kind === 'market' ? <>
          <span className={sub}>Opens with last week's numbers for</span>
          {MARKET_KEYS.map(m => { const on = sec.markets.indexOf(m) >= 0; return <button key={m} className={mini + (on ? ' !bg-brand-600 !text-white !border-brand-600' : '')} aria-pressed={on} onClick={() => set(s => ({ ...s, markets: on ? s.markets.filter(x => x !== m) : [...s.markets, m] }))}>{marketWords(m)}</button> })}
          <span className={sub}>{sec.markets.length ? '' : '(none picked: the whole portfolio)'}</span>
        </> : null}
        <span className="mr-auto" />
        <button className={mini} disabled={first} onClick={() => move(-1)}><ArrowLeft size={11} /> Earlier</button>
        <button className={mini} disabled={last} onClick={() => move(1)}>Later <ArrowRight size={11} /></button>
        <button className={mini} onClick={remove}><Trash2 size={11} /> Remove section</button>
      </div>
      <p className={sub}>Admins can always add slides. The next meeting you generate copies these sections.</p>
    </div>
  )
}

// ---- Editing one added slide -----------------------------------------------------------------------------------------

/** Set one field by path: 'title', 'bullets.2', 'stats.0.value', 'photos.1' (components/report/ComposedSlide's `set`). */
function setPath(obj: Any, path: string, v: Any): Any {
  const keys = path.split('.')
  const walk = (o: Any, i: number): Any => {
    const k = keys[i], isIdx = /^\d+$/.test(k)
    const base = isIdx ? (Array.isArray(o) ? o.slice() : []) : { ...(o || {}) }
    if (i === keys.length - 1) { base[isIdx ? Number(k) : k] = v; return base }
    base[isIdx ? Number(k) : k] = walk(base[isIdx ? Number(k) : k], i + 1)
    return base
  }
  return walk(obj, 0)
}
const LAYOUT_WORDS: Record<string, string> = { text: 'Words', list: 'Points', stats: 'Figures', feature: 'Photo + words', gallery: 'Photos', quote: 'Quote' }

function SlideEditor({ model, lang, section, slide, isNew, onSave, onClose }: { model: DeckModel; lang: DeckLang; section: Section; slide: CustomSlide; isNew: boolean; onSave: (s: CustomSlide) => void; onClose: () => void }) {
  const [cs, setCs] = useState<CustomSlide>(slide)
  const [w, setW] = useState(900)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const slot = useRef(0)
  useEffect(() => { const fit = () => setW(Math.max(300, Math.min(1040, window.innerWidth - 48, Math.floor((window.innerHeight - 190) * (16 / 9))))); fit(); window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit) }, [])
  const pick = (j: number) => { slot.current = j; file.current?.click() }
  const onFile = async (f: File | undefined) => {
    if (!f) return
    setBusy(true); setMsg('')
    try { const u = await uploadPhoto(f); setCs(c => setPath(c, 'photos.' + slot.current, u)) } catch (e: any) { setMsg(String(e?.message || e)) } finally { setBusy(false) }
  }
  const def: SlideDef = { key: 'edit', title: cs.title, section, custom: cs, body: <CustomBody cs={cs} edit set={(f, v) => setCs(c => setPath(c, f, v))} pick={pick} /> }
  return (
    <div className="fixed inset-0 z-[150] bg-ink/60 flex flex-col items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Edit slide">
      <div className="bg-white rounded-xl p-3 space-y-2.5 max-h-full overflow-auto" style={{ width: w + 24 }}>
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="text-[14px] font-semibold text-ink mr-auto">{isNew ? 'New slide' : 'Edit slide'} · {section.title}</p>
          <span className={sub}>Layout</span>
          {SLIDE_LAYOUTS.map(l => <button key={l} className={mini + (cs.layout === l ? ' !bg-brand-600 !text-white !border-brand-600' : '')} aria-pressed={cs.layout === l} onClick={() => setCs(c => ({ ...c, layout: l }))}>{LAYOUT_WORDS[l]}</button>)}
        </div>
        <div className="rounded-lg overflow-hidden border border-line"><Stage slide={def} width={w} lang={lang} model={model} /></div>
        <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; onFile(f) }} />
        <div className="flex flex-wrap items-center gap-2">
          <span className={sub + ' mr-auto'}>{busy ? 'Uploading the photo…' : msg || 'Click any text on the slide to change it. Photo layouts show where a photo goes.'}</span>
          <button className={btn} onClick={onClose}>Cancel</button>
          <button className={btnPrimary} onClick={() => onSave({ ...cs, bullets: cs.bullets.map(b => b.trim()).filter(Boolean), title: cs.title.trim() || 'Untitled slide' })} disabled={busy}><Check size={13} /> {isNew ? 'Add slide' : 'Save slide'}</button>
        </div>
      </div>
    </div>
  )
}

function AiForm({ lang, section, current, me, onBuilt, onClose }: { lang: DeckLang; section: Section; current: CustomSlide | null; me: Me; onBuilt: (s: CustomSlide) => void; onClose: () => void }) {
  const [prompt, setPrompt] = useState(current ? '' : ''), [details, setDetails] = useState(current?.details || '')
  const [photos, setPhotos] = useState<string[]>(current?.photos || [])
  const [write, setWrite] = useState<DeckLang>(lang)
  const [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const addPhotos = async (files: FileList | null) => {
    if (!files || !files.length) return
    setBusy('Uploading…'); setErr('')
    try { const urls: string[] = []; for (const f of Array.from(files).slice(0, 8 - photos.length)) urls.push(await uploadPhoto(f)); setPhotos(p => [...p, ...urls].slice(0, 8)) } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy('') }
  }
  const build = async () => {
    if (!prompt.trim() && !details.trim() && !photos.length) { setErr('Say what the slide is about, add details, or add photos.'); return }
    setBusy('Building the slide…'); setErr('')
    try {
      const r = await fetch('/api/weekly/compose-slide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt.trim() || (current ? current.prompt : ''), details, photos, lang: write, section: section.title, current: current && prompt.trim() ? current : null }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok || !j.slide) throw new Error((j && (j.message || j.error)) || 'Could not build that slide.')
      onBuilt({ ...j.slide, id: current ? current.id : mkId('s'), addedBy: current?.addedBy || me.email, addedAt: current?.addedAt || new Date().toISOString() })
    } catch (e: any) { setErr(String(e?.message || e)); setBusy('') }
  }
  return (
    <div className="fixed inset-0 z-[150] bg-ink/60 flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Build a slide">
      <div className="bg-white rounded-xl p-4 space-y-3 w-full max-w-xl max-h-full overflow-auto">
        <div className="flex items-center gap-2"><Sparkles size={16} className="text-brand-600" /><p className="text-[15px] font-semibold text-ink mr-auto">{current ? 'Rebuild this slide' : 'Build a slide'} · {section.title}</p><button className={iconBtn} onClick={onClose} title="Close"><X size={16} /></button></div>
        <label className="block space-y-1"><span className="text-[12.5px] font-semibold text-ink">{current ? 'What should change?' : 'What do you want to talk about?'}</span>
          <input className={inp + ' w-full'} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder={current ? 'Make it shorter and lead with the cost' : 'The Rustic 17 roof leak and what we need from the vendor'} autoFocus /></label>
        <label className="block space-y-1"><span className="text-[12.5px] font-semibold text-ink">Details: the facts, figures and names to use</span>
          <textarea className={inp + ' w-full h-32'} value={details} onChange={e => setDetails(e.target.value)} placeholder={'Leak found Dec 18 in the first bedroom.\nRoofer quoted $2,481 for Unit 15 in November.\nNeed a quote for Unit 17 by Wednesday. Owner: Guillermo.'} />
          <span className={sub}>The AI uses only what you type here. A number you did not give it will not appear.</span></label>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <label className={btn + ' cursor-pointer'}><ImagePlus size={13} /> Add photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={e => { const f = e.target.files; addPhotos(f); e.target.value = '' }} /></label>
            <span className={sub}>{photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'}` : 'Optional, up to 8.'}</span>
            <span className="mr-auto" />
            <span className={sub}>Write it in</span><LangSwitch lang={write} pick={setWrite} />
          </div>
          {photos.length ? <div className="flex flex-wrap gap-1.5">{photos.map((u, k) => (
            // eslint-disable-next-line @next/next/no-img-element
            <span key={u} className="relative"><img src={u} alt="" className="h-14 w-20 object-cover rounded-md border border-line" /><button className="absolute -top-1.5 -right-1.5 bg-white border border-line rounded-full p-0.5" onClick={() => setPhotos(p => p.filter((_, i) => i !== k))} title="Remove this photo"><X size={11} /></button></span>
          ))}</div> : null}
        </div>
        {err ? <p className="text-[12.5px] text-red-700">{err}</p> : null}
        <div className="flex items-center gap-2">
          <span className={sub + ' mr-auto'}>{busy || 'You can change every word on the slide after it is built.'}</span>
          <button className={btn} onClick={onClose}>Cancel</button>
          <button className={btnPrimary} onClick={build} disabled={!!busy}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} {current ? 'Rebuild' : 'Build slide'}</button>
        </div>
      </div>
    </div>
  )
}

// ---- Ask AI: prompt the meeting like a chat (Jon, 2026-12-21: "I need the same abilities to prompt like this in there") --

type AskTurn = { q: string; a: string; drafts: { section: string; slide: CustomSlide; added: boolean }[] }

function AskPanel({ model, lang, me, sections, onAdd }: { model: DeckModel; lang: DeckLang; me: Me; sections: Section[]; onAdd: (sid: string, s: CustomSlide) => void }) {
  const [q, setQ] = useState('')
  const [turns, setTurns] = useState<AskTurn[]>([])
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const [write, setWrite] = useState<DeckLang>(lang)
  const [w, setW] = useState(300)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const fit = () => { const x = box.current?.clientWidth || 0; if (x) setW(x < 560 ? x - 4 : Math.floor((x - 24) / 3)) }; fit(); window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit) }, [])
  const ask = async () => {
    const prompt = q.trim(); if (!prompt || busy) return
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/weekly/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        prompt, lang: write, facts: factsOf(model), history: turns.slice(-4).map(t => ({ q: t.q, a: t.a })),
        sections: sections.map(s => ({ id: s.id, title: s.title, kind: s.kind, lead: s.lead })),
      }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) throw new Error((j && (j.message || j.error)) || 'The AI did not answer.')
      const now = new Date().toISOString()
      setTurns(ts => [...ts, { q: prompt, a: String(j.reply || ''), drafts: (j.slides || []).map((x: Any) => ({ section: x.section, added: false, slide: { ...x.slide, id: mkId('s'), addedBy: me.email, addedAt: now } as CustomSlide })) }])
      setQ('')
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy(false) }
  }
  const add = (ti: number, di: number) => {
    const d = turns[ti]?.drafts[di]
    if (!d || d.added) return
    onAdd(d.section, d.slide)
    setTurns(ts => ts.map((t, i) => i !== ti ? t : { ...t, drafts: t.drafts.map((x, k) => (k === di ? { ...x, added: true } : x)) }))
  }
  const move = (ti: number, di: number, sid: string) => setTurns(ts => ts.map((t, i) => i !== ti ? t : { ...t, drafts: t.drafts.map((d, k) => (k === di ? { ...d, section: sid } : d)) }))
  const secTitle = (id: string) => sections.find(s => s.id === id)?.title || ''
  return (
    <section ref={box} className={card + ' p-3 space-y-3'}>
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={16} className="text-brand-600" />
        <h2 className="text-[15px] font-semibold text-ink mr-auto">Ask AI</h2>
        <span className={sub}>Answers and slides in</span><LangSwitch lang={write} pick={setWrite} />
      </div>
      {turns.map((t, ti) => (
        <div key={ti} className="space-y-2">
          <p className="text-[13px] text-ink"><span className="font-semibold">You:</span> {t.q}</p>
          {t.a ? <p className="text-[13px] text-ink rounded-lg bg-app px-3 py-2">{t.a}</p> : null}
          {t.drafts.length ? <div className="flex flex-wrap gap-3">{t.drafts.map((d, di) => {
            const def: SlideDef = { key: 'ask' + ti + '-' + di, title: d.slide.title, section: sections.find(s => s.id === d.section), custom: d.slide, body: <CustomBody cs={d.slide} /> }
            return (
              <div key={di} style={{ width: w }} className="space-y-1">
                <div className="rounded-lg overflow-hidden border border-line"><Stage slide={def} width={w - 2} lang={lang} model={model} /></div>
                <div className="flex items-center gap-1.5">
                  <select className={inp + ' !py-0.5 !text-[12px] min-w-0 flex-1'} value={d.section} disabled={d.added} onChange={e => move(ti, di, e.target.value)} aria-label="Section">
                    {sections.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
                  </select>
                  {d.added ? <span className="text-[12px] text-emerald-700 font-semibold whitespace-nowrap"><Check size={12} className="inline" /> Added to {secTitle(d.section)}</span>
                    : <button className={mini} onClick={() => add(ti, di)}><Plus size={11} /> Add</button>}
                </div>
              </div>
            )
          })}</div> : null}
          {t.drafts.filter(d => !d.added).length > 1 ? <button className={btn} onClick={() => t.drafts.forEach((d, di) => { if (!d.added) add(ti, di) })}><Plus size={13} /> Add all {t.drafts.filter(d => !d.added).length}</button> : null}
        </div>
      ))}
      <div className="flex items-end gap-2">
        <textarea className={inp + ' flex-1 min-h-[64px]'} value={q} onChange={e => setQ(e.target.value)} disabled={busy}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ask() } }}
          placeholder={'Ask like a chat. "Build me 3 slides on Miami: what went well, what didn\'t, and our focus this week." "Which housekeepers were under KPI?" "A slide on deep cleans that are late, by market."'} />
        <button className={btnPrimary + ' self-stretch'} onClick={ask} disabled={busy || !q.trim()}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Ask</button>
      </div>
      {err ? <p className="text-[12.5px] text-red-700">{err}</p> : null}
      <p className={sub}>It uses last week&apos;s numbers on this page and what you type, nothing else. Slides it drafts are only added when you press Add, and every word can be edited after.</p>
    </section>
  )
}

function UpcomingSection({ can, me, items, commit }: { can: boolean; me: Me; items: Upcoming[]; commit: Commit }) {
  const [text, setText] = useState('')
  const add = () => { const t = text.trim(); if (!t) return; commit(d => ({ ...d, upcoming: [...d.upcoming, { id: mkId('u'), text: t, by: me.email.split('@')[0], addedAt: new Date().toISOString() }] })); setText('') }
  return (
    <div className="space-y-2">
      <p className={sub}>Things to bring to a future meeting. They stay on the list until someone takes them off.</p>
      <ul className={card + ' px-3 py-1'}>
        {items.map(u => (
          <li key={u.id} className="flex items-start gap-2 py-1.5 border-t border-line first:border-t-0">
            <span className="text-[13px] text-ink mr-auto">{u.text}</span>
            {u.by ? <span className="text-[12px] text-muted whitespace-nowrap">{u.by}</span> : null}
            {can ? <button className={iconBtn} onClick={() => commit(d => ({ ...d, upcoming: d.upcoming.filter(x => x.id !== u.id) }))} title="Take this off the list"><Trash2 size={13} /></button> : null}
          </li>
        ))}
        {!items.length ? <li className="py-2 text-[13px] text-muted">Nothing on the list yet.</li> : null}
      </ul>
      {can ? <div className="flex items-center gap-1.5"><input className={inp + ' flex-1'} placeholder="Something to discuss at a future meeting" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} /><button className={btn} onClick={add}><Plus size={13} /> Add</button></div> : null}
    </div>
  )
}

type Commit = (fn: (d: MeetingDoc) => MeetingDoc) => void

function BillsSection({ can, today, view, commit }: { can: boolean; today: string; view: ReturnType<typeof billView>; commit: Commit }) {
  const [f, setF] = useState({ vendor: '', invoice: '', amount: '', due: '', note: '' })
  const [paste, setPaste] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const add = () => {
    const vendor = f.vendor.trim()
    if (!vendor) { setMsg('A bill needs a vendor.'); return }
    const b: Bill = { id: mkId('b'), vendor, invoice: f.invoice.trim(), amount: parseAmount(f.amount), due: parseDue(f.due, today), note: f.note.trim(), paidAt: null, addedAt: new Date().toISOString() }
    commit(d => ({ ...d, bills: [...d.bills, b] }))
    setF({ vendor: '', invoice: '', amount: '', due: '', note: '' })
    setMsg(f.amount.trim() && b.amount == null ? 'Added, but the amount was not a number so it is blank.' : f.due.trim() && !b.due ? 'Added, but the due date was not a date so it is blank.' : '')
  }
  const addPasted = () => {
    const r = parseBillLines(paste || '', today, new Date().toISOString())
    if (!r.bills.length) { setMsg('No bills found in what was pasted. One bill a line: Vendor | Invoice | Amount | Due | Note.'); return }
    commit(d => ({ ...d, bills: [...d.bills, ...r.bills] }))
    setPaste(null); setMsg(`Added ${r.bills.length} bill${r.bills.length === 1 ? '' : 's'}${r.skipped ? `, skipped ${r.skipped} line${r.skipped === 1 ? '' : 's'} with no vendor` : ''}.`)
  }
  const setPaid = (id: string, paid: boolean) => commit(d => ({ ...d, bills: d.bills.map(b => (b.id === id ? { ...b, paidAt: paid ? new Date().toISOString() : null } : b)) }))
  const remove = (id: string) => commit(d => ({ ...d, bills: d.bills.filter(b => b.id !== id) }))
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className={h2}>Bills</h2>
        <span className="text-[13px] text-ink tabular-nums"><b>{view.openCount}</b> open · <b>{usd(view.openTotal)}</b></span>
        {view.overdueCount ? <span className="text-[13px] text-rose-700 font-semibold tabular-nums">{view.overdueCount} past due · {usd(view.overdueTotal)}</span> : null}
        {view.noAmount ? <span className={sub}>{view.noAmount} with no amount, not in the total</span> : null}
      </div>
      <div className={card + ' overflow-x-auto'}>
        <table className="w-full text-[12.5px]">
          <thead><tr className="text-left text-muted"><th className="p-2 font-semibold">Vendor</th><th className="p-2 font-semibold">Invoice</th><th className="p-2 font-semibold text-right">Amount</th><th className="p-2 font-semibold">Due</th><th className="p-2 font-semibold">Note</th><th className="p-2 print:hidden" /></tr></thead>
          <tbody>
            {view.open.map(b => (
              <tr key={b.id} className="border-t border-line align-top">
                <td className="p-2 text-ink font-semibold">{b.vendor}</td>
                <td className="p-2">{b.invoice || '—'}</td>
                <td className="p-2 text-right tabular-nums">{usd(b.amount)}</td>
                <td className={'p-2 whitespace-nowrap ' + (b.overdue ? 'text-rose-700 font-semibold' : '')}>{b.due ? dayWords(b.due) + (b.daysLate ? ` · ${b.daysLate} day${b.daysLate === 1 ? '' : 's'} late` : '') : '—'}</td>
                <td className="p-2 text-muted">{b.note || '—'}</td>
                <td className="p-2 whitespace-nowrap text-right print:hidden">{can ? <>
                  <button className={btn + ' !py-1'} onClick={() => setPaid(b.id, true)} title="Mark this bill paid"><Check size={12} /> Paid</button>{' '}
                  <button className={iconBtn} onClick={() => remove(b.id)} title="Take this bill off the list"><Trash2 size={13} /></button>
                </> : null}</td>
              </tr>
            ))}
            {!view.open.length ? <tr className="border-t border-line"><td className="p-2 text-muted" colSpan={6}>No open bills on the list.</td></tr> : null}
            {view.paid.map(b => (
              <tr key={b.id} className="border-t border-line align-top text-muted">
                <td className="p-2 line-through">{b.vendor}</td><td className="p-2">{b.invoice || '—'}</td><td className="p-2 text-right tabular-nums">{usd(b.amount)}</td>
                <td className="p-2 text-emerald-700 whitespace-nowrap">paid {dayWords(String(b.paidAt).slice(0, 10))}</td><td className="p-2">{b.note || '—'}</td>
                <td className="p-2 text-right print:hidden">{can ? <button className={iconBtn} onClick={() => setPaid(b.id, false)} title="Not paid after all: back to open"><Undo2 size={13} /></button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {can ? (
        <div className="space-y-2 print:hidden">
          <div className="flex flex-wrap items-center gap-1.5">
            <input className={inp + ' w-44'} placeholder="Vendor" value={f.vendor} onChange={e => setF({ ...f, vendor: e.target.value })} />
            <input className={inp + ' w-32'} placeholder="Invoice" value={f.invoice} onChange={e => setF({ ...f, invoice: e.target.value })} />
            <input className={inp + ' w-28'} placeholder="Amount" inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} />
            <input className={inp + ' w-28'} placeholder="Due, 12/19" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} />
            <input className={inp + ' flex-1 min-w-[10rem]'} placeholder="Note" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} />
            <button className={btn} onClick={add}><Plus size={13} /> Add bill</button>
            <button className={btn} onClick={() => { setPaste(p => (p == null ? '' : null)); setMsg('') }}>{paste == null ? 'Paste several' : 'Close'}</button>
          </div>
          {paste != null ? (
            <div className="space-y-1.5">
              <textarea className={inp + ' w-full h-28 font-mono text-[12px]'} placeholder={'One bill a line:\nVendor | Invoice | Amount | Due | Note\nOpal Works | #339 | 5150.94 | 12/19 | vendor says unpaid'} value={paste} onChange={e => setPaste(e.target.value)} />
              <button className={btn} onClick={addPasted}><Plus size={13} /> Add these bills</button>
            </div>
          ) : null}
          {msg ? <p className={sub}>{msg}</p> : null}
        </div>
      ) : null}
    </section>
  )
}

function TopicsSection({ can, topics, commit }: { can: boolean; topics: Topic[]; commit: Commit }) {
  const [title, setTitle] = useState('')
  const add = () => { const t = title.trim(); if (!t) return; commit(d => ({ ...d, topics: [...d.topics, { id: mkId('t'), title: t, note: '' }] })); setTitle('') }
  return (
    <section className="space-y-2">
      <div className="flex items-baseline gap-2"><h2 className={h2}>Topics</h2><span className={sub}>they stay week to week until you take one off</span></div>
      <div className="grid md:grid-cols-2 gap-2.5">
        {topics.map(t => (
          <div key={t.id} className={card + ' p-3 space-y-1.5'}>
            <div className="flex items-center gap-2">
              <p className="text-[13.5px] font-semibold text-ink mr-auto">{t.title}</p>
              {can ? <button className={iconBtn} onClick={() => commit(d => ({ ...d, topics: d.topics.filter(x => x.id !== t.id) }))} title="Take this topic off the meeting"><Trash2 size={13} /></button> : null}
            </div>
            <NoteBox key={t.id + ':' + t.note} value={t.note} can={can} onSave={note => commit(d => ({ ...d, topics: d.topics.map(x => (x.id === t.id ? { ...x, note } : x)) }))} />
          </div>
        ))}
        {!topics.length ? <p className={card + ' p-3 text-[13px] text-muted'}>No topics on the meeting.</p> : null}
      </div>
      {can ? (
        <div className="flex items-center gap-1.5 print:hidden">
          <input className={inp + ' w-72'} placeholder="Add a topic" value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <button className={btn} onClick={add}><Plus size={13} /> Add topic</button>
        </div>
      ) : null}
    </section>
  )
}

/** A note that saves when you click away, so typing never fights a save. */
function NoteBox({ value, can, onSave }: { value: string; can: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  if (!can) return value ? <p className="text-[13px] text-ink whitespace-pre-wrap">{value}</p> : <p className={sub}>No notes.</p>
  return <>
    <textarea className={inp + ' w-full min-h-[3.5rem] print:hidden'} placeholder="Notes and decisions" value={v} onChange={e => setV(e.target.value)} onBlur={() => { if (v.trim() !== value) onSave(v.trim()) }} />
    <p className="hidden print:block text-[13px] text-ink whitespace-pre-wrap">{v}</p>
  </>
}

function ActionsSection({ can, today, actions, commit }: { can: boolean; today: string; actions: Action[]; commit: Commit }) {
  const [f, setF] = useState({ text: '', owner: '', due: '' })
  const add = () => {
    const text = f.text.trim(); if (!text) return
    commit(d => ({ ...d, actions: [...d.actions, { id: mkId('a'), text, owner: f.owner.trim(), due: parseDue(f.due, today), doneAt: null, addedAt: new Date().toISOString() }] }))
    setF({ text: '', owner: '', due: '' })
  }
  const open = actions.filter(a => !a.doneAt).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'))
  const done = actions.filter(a => !!a.doneAt).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)))
  const toggle = (id: string, on: boolean) => commit(d => ({ ...d, actions: d.actions.map(a => (a.id === id ? { ...a, doneAt: on ? new Date().toISOString() : null } : a)) }))
  const row = (a: Action) => {
    const late = !a.doneAt && isYmd(a.due) && a.due < today
    return (
      <li key={a.id} className="flex items-start gap-2 py-1.5 border-t border-line first:border-t-0">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-emerald-700" checked={!!a.doneAt} disabled={!can} onChange={e => toggle(a.id, e.target.checked)} aria-label={'Done: ' + a.text} />
        <span className={'text-[13px] mr-auto ' + (a.doneAt ? 'text-muted line-through' : 'text-ink')}>{a.text}</span>
        {a.owner ? <span className="text-[12px] text-ink font-semibold whitespace-nowrap">{a.owner}</span> : <span className="text-[12px] text-amber-700 whitespace-nowrap">no owner</span>}
        <span className={'text-[12px] whitespace-nowrap w-24 text-right ' + (late ? 'text-rose-700 font-semibold' : 'text-muted')}>{a.doneAt ? 'done ' + dayWords(String(a.doneAt).slice(0, 10)) : a.due ? (late ? 'was due ' : 'due ') + dayWords(a.due) : 'no date'}</span>
        {can ? <button className={iconBtn} onClick={() => commit(d => ({ ...d, actions: d.actions.filter(x => x.id !== a.id) }))} title="Remove this action item"><Trash2 size={13} /></button> : null}
      </li>
    )
  }
  return (
    <section className="space-y-2">
      <div className="flex items-baseline gap-2"><h2 className={h2}>Action items</h2><span className={sub}>{open.length} open · open ones carry to next Monday</span></div>
      <ul className={card + ' px-3 py-1'}>
        {open.map(row)}{done.map(row)}
        {!actions.length ? <li className="py-2 text-[13px] text-muted">No action items yet.</li> : null}
      </ul>
      {can ? (
        <div className="flex flex-wrap items-center gap-1.5 print:hidden">
          <input className={inp + ' flex-1 min-w-[14rem]'} placeholder="What needs to happen" value={f.text} onChange={e => setF({ ...f, text: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <input className={inp + ' w-36'} placeholder="Owner" value={f.owner} onChange={e => setF({ ...f, owner: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <input className={inp + ' w-28'} placeholder="Due, 12/28" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <button className={btn} onClick={add}><Plus size={13} /> Add</button>
        </div>
      ) : null}
    </section>
  )
}
