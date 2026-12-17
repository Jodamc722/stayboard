'use client'
// TRAINING (Jon, 2026-10-26): "a training tab — how-to videos for the team, a video + FAQ library
// we can assign to team."
//
// Three views. LIBRARY is the list (one row per video / FAQ / doc, English and Spanish sides, play
// or read in place, Done). PEOPLE is who has what: one row per person with done / pending / overdue,
// their personal link to copy, and the language they get. ASSIGN is the sheet that puts items on
// people — Lighthouse users get a bell item; field staff with no login get a /learn/<code> link the
// manager sends by text or WhatsApp. No drop-downs: every choice is a row of buttons.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Loader2, RefreshCw, Plus, Play, Check, Copy, Link2, Pencil, Archive, RotateCcw, Users, Search, X, Upload, BookOpen, FileText, Video, Languages, ArrowUp, ArrowDown, ArrowRight, ExternalLink, ChevronDown, ClipboardCheck } from 'lucide-react'
import { LeanHead, Pill, Tag, IconBtn, LeanList, LeanRow, LeanEmpty, LeanTabs, LeanPick, Tip } from '@/components/lean'
import { Sheet } from '@/components/Sheet'
import { TeamManagerView } from '@/components/TeamManagerView'
import { TeamScorecards } from '@/components/TeamScorecards'
import { ProfileSheet, OnboardSheet, BulkSheet, PushSheet, QuizEditor, TRACKS as TRACK_OPTS } from '@/components/TeamOnboarding'
import { HireRequests } from '@/components/HireRequests'
import { CourseView } from '@/components/TrainingModules'
import { RolePaths, TeamLog, ShirtsKeys } from '@/components/TeamAdmin'
import { NoticesDesk } from '@/components/NoticesDesk'

type Lang = 'en' | 'es'
type Item = {
  id: string; kind: 'video' | 'faq' | 'doc'; status: 'active' | 'archived'
  title: { en: string; es: string | null }; summary: { en: string | null; es: string | null }; body: { en: string | null; es: string | null }
  videoPath: { en: string | null; es: string | null }; videoUrl: { en: string | null; es: string | null }
  durationSec: number | null; tags: string[]; audience: string[]; required: boolean; sortOrder: number; createdAt: string
}
type Person = { key: string; name: string; email: string | null; lang: Lang; code: string; dept: string | null; market: string | null }
type Assignment = { id: string; itemId: string; personKey: string; assignedBy: string | null; assignedAt: string; dueOn: string | null; completedAt: string | null; completedLang: string | null; completedVia: string | null }
type Candidate = { key: string; name: string; email: string | null; dept: string | null; market: string | null; source: 'user' | 'staff' }
type OnbSum = { track: string | null; startDate: string | null; invitedAt: string | null; onboardedAt: string | null; apps: number; ack: boolean; openIssues: number; title?: string | null; agency?: string | null }
type Bundle = { items: Item[]; urls: Record<string, { en: string | null; es: string | null }>; people: Person[]; assignments: Assignment[]; candidates: Candidate[]; onboarding?: Record<string, OnbSum>; can: { edit: boolean; full: boolean }; me: string }
type TabKey = 'manager' | 'course' | 'library' | 'people' | 'mine' | 'inspections' | 'scores' | 'log' | 'shirts' | 'notices'

const TAGS = ['breezeway', 'housekeeping', 'maintenance', 'inspection', 'ccs', 'office', 'safety', 'lighthouse']
const AUDIENCES = ['housekeeping', 'maintenance', 'inspection', 'supervision', 'ccs', 'office']
const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s
const KIND_LABEL: Record<Item['kind'], string> = { video: 'Video', faq: 'FAQ', doc: 'Doc' }
const KIND_ICON: Record<Item['kind'], ReactNode> = { video: <Video size={13} />, faq: <BookOpen size={13} />, doc: <FileText size={13} /> }
const mmss = (s: number | null) => s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const dayShort = (ymd: string | null) => ymd ? new Date(ymd + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''
const t = (item: Item, lang: Lang) => ({
  title: lang === 'es' && item.title.es ? item.title.es : item.title.en,
  summary: lang === 'es' && item.summary.es ? item.summary.es : item.summary.en,
  body: lang === 'es' && item.body.es ? item.body.es : item.body.en,
})
const field = 'w-full rounded-xl border border-line px-3 py-2 text-[13px] bg-white focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = (tone: 'ink' | 'ghost' | 'ok' = 'ink') => `inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-semibold disabled:opacity-50 ${tone === 'ink' ? 'bg-ink text-white hover:opacity-90' : tone === 'ok' ? 'bg-emerald-600 text-white hover:opacity-90' : 'border border-line bg-white text-ink hover:bg-app'}`
const Label = ({ children, hint }: { children: ReactNode; hint?: string }) => <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">{children}{hint ? <span className="normal-case tracking-normal font-normal"> · {hint}</span> : null}</span>

async function post(body: Record<string, any>) {
  const r = await fetch('/api/training', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
  return j
}
const learnUrl = (code: string) => (typeof window !== 'undefined' ? window.location.origin : '') + '/learn/' + code
const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); return true } catch { return false } }

/** Duration of a chosen file, read from its metadata before it is uploaded. */
function probeDuration(file: File): Promise<number | null> {
  return new Promise(res => {
    try {
      const v = document.createElement('video')
      v.preload = 'metadata'
      v.onloadedmetadata = () => { const d = v.duration; URL.revokeObjectURL(v.src); res(Number.isFinite(d) ? Math.round(d) : null) }
      v.onerror = () => res(null)
      v.src = URL.createObjectURL(file)
    } catch { res(null) }
  })
}

export function TrainingDesk() {
  const [data, setData] = useState<Bundle | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [tab, setTab] = useState<TabKey>('library')
  const opened = useRef(false)
  const [lang, setLang] = useState<Lang>('en')
  const [tag, setTag] = useState<string>('all')
  const [q, setQ] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [assigning, setAssigning] = useState<{ itemIds: string[]; personKey?: string } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [profileKey, setProfileKey] = useState<string | null>(null)
  const [onboarding, setOnboarding] = useState<{ key?: string; name?: string; email?: string | null; market?: string | null } | null>(null)
  const [bulk, setBulk] = useState(false)
  const fillDetails = async () => {
    say('Reading the roster and Homebase…')
    try {
      const r = await fetch('/api/training/member', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'details.fill' }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
      const bits = Object.keys(j.filled || {}).map(k => `${j.filled[k]} ${k}`)
      say(bits.length ? `Filled: ${bits.join(', ')}.` : 'Nothing new to fill.'); load(true)
    } catch (e: any) { say(e?.message || String(e)) }
  }
  const inviteAll = async (keys: string[]) => {
    try {
      const r = await fetch('/api/training/member', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'invite.bulk', keys }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
      say(`${j.sent.length} invited${j.failed?.length ? `. Failed: ${j.failed.map((f: any) => f.name).join(', ')}` : ''}.`); load(true)
    } catch (e: any) { say(e?.message || String(e)) }
  }
  const [pushing, setPushing] = useState(false)
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(null), 6000) }

  useEffect(() => { try { const l = localStorage.getItem('training-lang'); if (l === 'es' || l === 'en') setLang(l) } catch {} }, [])
  const pickLang = (l: Lang) => { setLang(l); try { localStorage.setItem('training-lang', l) } catch {} }

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    setErr(null)
    try {
      const r = await fetch(`/api/training${showArchived ? '?all=1' : ''}`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`)
      setData(j)
      // A manager comes here for the people; open on them the first time the page loads.
      if (!opened.current) { opened.current = true; if (j?.can?.edit && (j.people || []).length) setTab('manager') }
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setLoading(false) }
  }, [showArchived])
  useEffect(() => { load() }, [load])

  const can = data?.can || { edit: false, full: false }
  const items = data?.items || []
  const people = data?.people || []
  const assignments = data?.assignments || []
  const today = todayET()
  const byItem = useMemo(() => {
    const m: Record<string, Assignment[]> = {}
    for (const a of assignments) { (m[a.itemId] = m[a.itemId] || []).push(a) }
    return m
  }, [assignments])
  const byPerson = useMemo(() => {
    const m: Record<string, Assignment[]> = {}
    for (const a of assignments) { (m[a.personKey] = m[a.personKey] || []).push(a) }
    return m
  }, [assignments])
  const personByKey = useMemo(() => { const m: Record<string, Person> = {}; for (const p of people) m[p.key] = p; return m }, [people])
  const itemById = useMemo(() => { const m: Record<string, Item> = {}; for (const i of items) m[i.id] = i; return m }, [items])
  const overdue = assignments.filter(a => !a.completedAt && a.dueOn && a.dueOn < today && itemById[a.itemId])
  const pending = assignments.filter(a => !a.completedAt && itemById[a.itemId])
  const mine = assignments.filter(a => a.personKey === data?.me && itemById[a.itemId])

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return items.filter(i => (tag === 'all' || i.tags.indexOf(tag) >= 0 || i.audience.indexOf(tag) >= 0)
      && (!needle || [i.title.en, i.title.es, i.summary.en, i.summary.es, i.body.en, i.body.es, i.tags.join(' ')].join(' ').toLowerCase().indexOf(needle) >= 0))
  }, [items, tag, q])

  const markDone = async (item: Item, personKey?: string) => {
    try {
      await post({ action: 'complete', itemId: item.id, personKey, lang })
      say(personKey ? 'Marked done.' : 'Done — nice work.')
      load(true)
    } catch (e: any) { say(e?.message || String(e)) }
  }
  const archive = async (item: Item, restore = false) => {
    try { await post({ action: restore ? 'item.restore' : 'item.archive', itemId: item.id }); say(restore ? 'Back in the library.' : 'Archived.'); load(true) } catch (e: any) { say(e?.message || String(e)) }
  }
  const unassign = async (itemId: string, personKey: string) => {
    try { await post({ action: 'unassign', itemId, personKey }); load(true) } catch (e: any) { say(e?.message || String(e)) }
  }
  const reopen = async (itemId: string, personKey: string) => {
    try { await post({ action: 'reopen', itemId, personKey }); load(true) } catch (e: any) { say(e?.message || String(e)) }
  }
  const setPersonLang = async (p: Person, l: Lang) => {
    try { await post({ action: 'person.update', personKey: p.key, lang: l }); load(true) } catch (e: any) { say(e?.message || String(e)) }
  }
  const copyLink = async (p: Person) => { say((await copy(learnUrl(p.code))) ? `Link copied for ${p.name}.` : learnUrl(p.code)) }

  const counts = { video: items.filter(i => i.kind === 'video').length, faq: items.filter(i => i.kind === 'faq').length, doc: items.filter(i => i.kind === 'doc').length }

  return (
    <div>
      <LeanHead title={lang === 'es' ? 'Portales del equipo' : 'Team portals'} sub={lang === 'es' ? 'Cada persona: su portal, sus números, su capacitación y sus documentos.' : 'Every person: their portal, their numbers, their training and their documents.'}>
        {/* The library's counts belong to the library; the team tabs keep a quiet header. */}
        {tab === 'library' || tab === 'course' ? <>
          <Pill title="Videos">{counts.video} {lang === 'es' ? 'videos' : 'videos'}</Pill>
          {counts.faq ? <Pill title="FAQs">{counts.faq} FAQ</Pill> : null}
          {counts.doc ? <Pill title="Docs">{counts.doc} docs</Pill> : null}
        </> : null}
        {can.edit && tab === 'people' ? <Pill tone={pending.length ? 'amber' : 'slate'} title="Lessons assigned and not finished, across everyone">{pending.length} {lang === 'es' ? 'lecciones pendientes' : 'lessons pending'}</Pill> : null}
        {can.edit && tab === 'people' && overdue.length ? <Pill tone="rose" title="Past the due date">{overdue.length} {lang === 'es' ? 'vencidos' : 'overdue'}</Pill> : null}
        <LeanPick<Lang> value={lang} size="sm" title="Language of titles and players" options={[{ v: 'en', label: 'EN' }, { v: 'es', label: 'ES' }]} onPick={pickLang} />
        <IconBtn title="Reload" onClick={() => load(true)}><RefreshCw size={14} /></IconBtn>
        {can.edit && (tab === 'library' || tab === 'course') ? <button onClick={() => setEditing('new')} className={btn()}><Plus size={14} /> {lang === 'es' ? 'Agregar lección' : 'Add lesson'}</button> : null}
      </LeanHead>

      <LeanTabs<TabKey>
        value={tab} onChange={setTab}
        tabs={[
          ...(can.edit ? [{ key: 'manager' as TabKey, label: lang === 'es' ? 'Equipo' : 'Team' }, { key: 'people' as TabKey, label: lang === 'es' ? 'Incorporación' : 'Onboarding' }] : []),
          ...(can.edit ? [{ key: 'course' as TabKey, label: lang === 'es' ? 'Curso' : 'Course' }, { key: 'notices' as TabKey, label: lang === 'es' ? 'Avisos' : 'Notices' }] : []),
          { key: 'library', label: lang === 'es' ? 'Biblioteca' : 'Library' },
          // "Mine" is for someone with lessons of their own; a manager with none does not need the tab.
          ...(!can.edit || mine.length ? [{ key: 'mine' as TabKey, label: lang === 'es' ? 'Lo mío' : 'Mine', n: mine.filter(a => !a.completedAt).length }] : []),
          // THE TEAM SCORECARD (2026-12-08) — monthly, per person, with history and the data check. The old
          // tab here was the inspection-scores-to-training view; it keeps its place under a name that says that.
          ...(can.edit ? [{ key: 'scores' as TabKey, label: lang === 'es' ? 'Puntajes' : 'Scorecards' }, { key: 'inspections' as TabKey, label: lang === 'es' ? 'Inspecciones' : 'Inspection scores' }, { key: 'shirts' as TabKey, label: lang === 'es' ? 'Camisas + llaves' : 'Shirts + keys' }, { key: 'log' as TabKey, label: lang === 'es' ? 'Registro' : 'Log' }] : []),
        ]}
        right={tab === 'library' ? (
          <div className="flex items-center gap-2 flex-wrap">
            <label className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder={lang === 'es' ? 'Buscar…' : 'Search…'} className="rounded-lg border border-line pl-7 pr-2 py-1 text-[12.5px] w-40 focus:outline-none focus:ring-2 focus:ring-brand-200" />
            </label>
            {can.edit ? <button onClick={() => setShowArchived(s => !s)} className={`text-[11.5px] font-semibold ${showArchived ? 'text-ink' : 'text-muted hover:text-ink'}`}>{showArchived ? (lang === 'es' ? 'Ocultar archivados' : 'Hide archived') : (lang === 'es' ? 'Ver archivados' : 'Show archived')}</button> : null}
          </div>
        ) : null}
      />

      {err ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px] mb-3">{err}</div> : null}
      {loading && !data ? <div className="flex items-center gap-2 text-muted text-[13px] py-10 justify-center"><Loader2 size={15} className="animate-spin" /> Loading…</div> : null}

      {tab === 'manager' && data && can.edit ? <TeamManagerView onProfile={setProfileKey} /> : null}
      {tab === 'course' && data && can.edit ? <RolePaths say={say} /> : null}
      {tab === 'log' && can.edit ? <TeamLog /> : null}
      {tab === 'notices' && data && can.edit ? <NoticesDesk items={items} say={say} /> : null}
      {tab === 'shirts' && can.edit ? <ShirtsKeys /> : null}
      {tab === 'course' && data && can.edit ? <CourseView items={items} lang={lang} can={can} say={say} onEditItem={(id) => { const it = itemById[id]; if (it) setEditing(it) }} onChanged={() => load(true)} /> : null}

      {tab === 'library' && data ? (
        <>
          <div className="mb-3">
            <LeanPick<string> value={tag} size="sm" onPick={setTag} options={[{ v: 'all', label: lang === 'es' ? 'Todo' : 'All' }].concat(TAGS.map(x => ({ v: x, label: cap(x) })))} />
          </div>
          {!shown.length ? <LeanEmpty>{items.length ? (lang === 'es' ? 'Nada con ese filtro.' : 'Nothing matches that filter.') : (lang === 'es' ? 'Aún no hay videos. Agrega el primero.' : 'No training yet. Add the first video.')}</LeanEmpty> : (
            <LeanList>
              {shown.map(item => (
                <ItemRow key={item.id} item={item} lang={lang} url={data.urls[item.id] || { en: null, es: null }} can={can}
                  assigned={byItem[item.id] || []} people={personByKey} me={data.me} today={today}
                  onDone={(pk) => markDone(item, pk)} onAssign={() => setAssigning({ itemIds: [item.id] })} onEdit={() => setEditing(item)}
                  onArchive={() => archive(item, item.status === 'archived')} onUnassign={(pk) => unassign(item.id, pk)} onReopen={(pk) => reopen(item.id, pk)} />
              ))}
            </LeanList>
          )}
        </>
      ) : null}

      {/* New hires send their own details through a link; they wait here until someone approves (lib/hire). */}
      {tab === 'people' && data && can.edit ? <HireRequests say={say} onChanged={() => load(true)} onOpen={setProfileKey} /> : null}
      {tab === 'people' && data && can.edit ? (
        <PeopleView people={people} byPerson={byPerson} itemById={itemById} today={today} lang={lang} onb={data.onboarding || {}}
          onProfile={setProfileKey} onOnboard={(p) => setOnboarding(p ? { key: p.key, name: p.name, email: p.email, market: p.market } : {})} onPush={() => setPushing(true)} onBulk={() => setBulk(true)} onInviteAll={inviteAll} onFill={fillDetails}
          onAssign={(pk) => setAssigning({ itemIds: [], personKey: pk })} onCopy={copyLink} onLang={setPersonLang}
          onDone={(itemId, pk) => markDone(itemById[itemId], pk)} onUnassign={unassign} onReopen={reopen} onNewPerson={() => setAssigning({ itemIds: [] })} />
      ) : null}

      {tab === 'mine' && data ? (
        !mine.length ? <LeanEmpty>{lang === 'es' ? 'No tienes capacitación asignada.' : 'Nothing is assigned to you right now.'}</LeanEmpty> : (
          <LeanList>
            {mine.map(a => {
              const item = itemById[a.itemId]
              return (
                <ItemRow key={a.id} item={item} lang={lang} url={data.urls[item.id] || { en: null, es: null }} can={{ edit: false, full: false }}
                  assigned={[a]} people={personByKey} me={data.me} today={today} onDone={() => markDone(item)} />
              )
            })}
          </LeanList>
        )
      ) : null}

      {tab === 'scores' && can.edit ? <TeamScorecards /> : null}
      {tab === 'inspections' && data && can.edit ? <InspectionsView can={can} say={say} onAssigned={() => load(true)} /> : null}

      {editing ? <EditSheet item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(m) => { setEditing(null); say(m); load(true) }} /> : null}
      {assigning ? <AssignSheet items={items} candidates={data?.candidates || []} people={people} preset={assigning} lang={lang} onClose={() => setAssigning(null)} onDone={(m) => { setAssigning(null); say(m); load(true) }} /> : null}
      {profileKey ? <ProfileSheet personKey={profileKey} items={items} onClose={() => { setProfileKey(null); load(true) }} say={say} /> : null}
      {onboarding ? <OnboardSheet preset={onboarding} candidates={data?.candidates || []} onClose={() => setOnboarding(null)} onDone={(m, key) => { setOnboarding(null); say(m); load(true); setProfileKey(key) }} /> : null}
      {pushing ? <PushSheet onClose={() => setPushing(false)} say={say} /> : null}
      {bulk ? <BulkSheet candidates={data?.candidates || []} haveKeys={people.filter(p => (data?.onboarding || {})[p.key]?.track).map(p => p.key)} onClose={() => setBulk(false)} onDone={(m) => { setBulk(false); say(m); load(true) }} /> : null}
      {toast ? <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[80] rounded-xl bg-ink text-white text-[12.5px] px-4 py-2 shadow-lg max-w-[90vw]">{toast}</div> : null}
    </div>
  )
}

// ---------------------------------------------------------------- one item
function ItemRow({ item, lang, url, can, assigned, people, me, today, onDone, onAssign, onEdit, onArchive, onUnassign, onReopen }: {
  item: Item; lang: Lang; url: { en: string | null; es: string | null }; can: { edit: boolean; full: boolean }; assigned: Assignment[]
  people: Record<string, Person>; me: string; today: string
  onDone: (personKey?: string) => void; onAssign?: () => void; onEdit?: () => void; onArchive?: () => void; onUnassign?: (pk: string) => void; onReopen?: (pk: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [playLang, setPlayLang] = useState<Lang>(lang)
  useEffect(() => { setPlayLang(url[lang] ? lang : url.en ? 'en' : 'es') }, [lang, url])
  const tx = t(item, lang)
  const mineA = assigned.find(a => a.personKey === me)
  const done = assigned.filter(a => a.completedAt).length
  const late = assigned.filter(a => !a.completedAt && a.dueOn && a.dueOn < today).length
  const hasEn = !!url.en, hasEs = !!url.es
  const src = url[playLang]
  const isExternal = !!src && !/supabase\.co\/storage/.test(src) && !/\.(mp4|m4v|mov|webm)(\?|$)/i.test(src)
  const logView = () => { fetch('/api/training', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'view', itemId: item.id, lang: playLang }) }).catch(() => {}) }
  return (
    <LeanRow
      open={open} onToggle={() => setOpen(o => !o)}
      lead={item.kind === 'video'
        ? <button onClick={() => setOpen(o => !o)} className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-semibold"><Play size={12} /> {lang === 'es' ? 'Ver' : 'Watch'}</button>
        : <button onClick={() => setOpen(o => !o)} className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink">{KIND_ICON[item.kind]} {lang === 'es' ? 'Leer' : 'Read'}</button>}
      name={tx.title}
      meta={[item.kind === 'video' && item.durationSec ? mmss(item.durationSec) : null, tx.summary].filter(Boolean).join(' · ')}
      tags={<>
        {item.status === 'archived' ? <Tag tone="slate">{lang === 'es' ? 'Archivado' : 'Archived'}</Tag> : null}
        {item.required ? <Tag tone="violet" title="Everyone with a link sees this one">{lang === 'es' ? 'Requerido' : 'Required'}</Tag> : null}
        {item.kind === 'video' ? <Tag tone={hasEn && hasEs ? 'emerald' : 'amber'} title="Which languages the video exists in">{[hasEn ? 'EN' : null, hasEs ? 'ES' : null].filter(Boolean).join(' · ') || (lang === 'es' ? 'sin video' : 'no video yet')}</Tag> : null}
        {item.tags.slice(0, 3).map(x => <Tag key={x}>{cap(x)}</Tag>)}
        {mineA ? (mineA.completedAt ? <Tag tone="emerald">{lang === 'es' ? 'Hecho' : 'Done'}</Tag> : <Tag tone="amber">{lang === 'es' ? 'Asignado a ti' : 'Assigned to you'}{mineA.dueOn ? ` · ${dayShort(mineA.dueOn)}` : ''}</Tag>) : null}
        {can.edit && assigned.length ? <Tag tone={late ? 'rose' : done === assigned.length ? 'emerald' : 'slate'} title="Done of assigned">{done}/{assigned.length}{late ? ` · ${late} ${lang === 'es' ? 'vencidos' : 'late'}` : ''}</Tag> : null}
      </>}
      actions={<>
        {onAssign && can.edit ? <IconBtn title={lang === 'es' ? 'Asignar a personas' : 'Assign to people'} onClick={onAssign}><Users size={14} /></IconBtn> : null}
        {onEdit && can.edit ? <IconBtn title={lang === 'es' ? 'Editar' : 'Edit'} onClick={onEdit}><Pencil size={14} /></IconBtn> : null}
        {onArchive && can.full ? <IconBtn title={item.status === 'archived' ? 'Restore' : 'Archive'} onClick={onArchive}>{item.status === 'archived' ? <RotateCcw size={14} /> : <Archive size={14} />}</IconBtn> : null}
      </>}
    >
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0">
          {item.kind === 'video' ? (
            <div className="rounded-xl overflow-hidden bg-black">
              {(hasEn && hasEs) ? (
                <div className="flex items-center gap-2 px-3 py-2 bg-ink text-white text-[12px]">
                  <Languages size={13} />
                  <LeanPick<Lang> value={playLang} size="sm" onPick={setPlayLang} options={[{ v: 'en', label: 'English', on: 'bg-white text-ink border-white' }, { v: 'es', label: 'Español', on: 'bg-white text-ink border-white' }]} />
                </div>
              ) : null}
              {src ? (isExternal
                ? <a href={src} target="_blank" rel="noopener noreferrer" onClick={logView} className="block p-6 text-center text-white text-[13px] underline">{lang === 'es' ? 'Abrir el video' : 'Open the video'} ↗</a>
                : <video key={src} controls playsInline preload="metadata" onPlay={logView} className="w-full max-h-[60vh] bg-black" src={src} />)
                : <div className="p-6 text-center text-white/70 text-[13px]">{lang === 'es' ? 'Este video aún no se ha subido.' : 'This video has not been uploaded yet.'}</div>}
            </div>
          ) : null}
          {tx.body ? <div className="rounded-xl border border-line bg-app/40 px-4 py-3 text-[13px] text-ink/90 whitespace-pre-wrap leading-relaxed mt-2">{tx.body}</div> : null}
          <div className="flex items-center gap-2 mt-3 flex-wrap">
            {mineA?.completedAt ? <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-emerald-700"><Check size={14} /> {lang === 'es' ? 'Hecho' : 'Done'} · {dayShort(mineA.completedAt.slice(0, 10))}</span>
              : <button onClick={() => onDone()} className={btn('ok')}><Check size={14} /> {lang === 'es' ? 'Marcar como hecho' : 'Mark as done'}</button>}
            {item.audience.length ? <span className="text-[11.5px] text-muted">{lang === 'es' ? 'Para' : 'For'}: {item.audience.map(cap).join(', ')}</span> : null}
          </div>
        </div>
        {can.edit ? (
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1">{lang === 'es' ? 'Asignado a' : 'Assigned to'} {assigned.length ? <span className="tabular-nums">{assigned.length}</span> : null}</p>
            {!assigned.length ? <p className="text-[12.5px] text-muted">{lang === 'es' ? 'Nadie todavía.' : 'Nobody yet.'}</p> : (
              <ul className="space-y-1">
                {assigned.map(a => {
                  const p = people[a.personKey]
                  const isLate = !a.completedAt && !!a.dueOn && a.dueOn < today
                  return (
                    <li key={a.id} className="flex items-center gap-1.5 text-[12.5px]">
                      <span className="truncate font-medium">{p?.name || a.personKey}</span>
                      {a.completedAt ? <Tag tone="emerald" title={`${a.completedVia || ''} ${a.completedLang || ''}`}>{dayShort(a.completedAt.slice(0, 10))}</Tag> : isLate ? <Tag tone="rose">{lang === 'es' ? 'vencido' : 'late'}{a.dueOn ? ` ${dayShort(a.dueOn)}` : ''}</Tag> : <Tag tone="amber">{a.dueOn ? dayShort(a.dueOn) : (lang === 'es' ? 'pendiente' : 'pending')}</Tag>}
                      <span className="ml-auto inline-flex items-center gap-0.5">
                        {a.completedAt ? (onReopen ? <IconBtn title="Reopen" onClick={() => onReopen(a.personKey)}><RotateCcw size={12} /></IconBtn> : null) : <IconBtn title="Mark done for them" tone="ok" onClick={() => onDone(a.personKey)}><Check size={12} /></IconBtn>}
                        {p ? <IconBtn title={`Copy ${p.name}'s link`} onClick={async () => { await copy(learnUrl(p.code)) }}><Link2 size={12} /></IconBtn> : null}
                        {onUnassign ? <IconBtn title="Remove" tone="bad" onClick={() => onUnassign(a.personKey)}><X size={12} /></IconBtn> : null}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </LeanRow>
  )
}

// ---------------------------------------------------------------- people
function PeopleView({ people, byPerson, itemById, today, lang, onb, onProfile, onOnboard, onPush, onBulk, onInviteAll, onFill, onAssign, onCopy, onLang, onDone, onUnassign, onReopen, onNewPerson }: {
  people: Person[]; byPerson: Record<string, Assignment[]>; itemById: Record<string, Item>; today: string; lang: Lang
  onb: Record<string, OnbSum>; onProfile: (pk: string) => void; onOnboard: (p: Person | null) => void; onPush: () => void; onBulk: () => void; onInviteAll: (keys: string[]) => void; onFill: () => void
  onAssign: (pk: string) => void; onCopy: (p: Person) => void; onLang: (p: Person, l: Lang) => void
  onDone: (itemId: string, pk: string) => void; onUnassign: (itemId: string, pk: string) => void; onReopen: (itemId: string, pk: string) => void; onNewPerson: () => void
}) {
  const [filter, setFilter] = useState<'all' | 'onboarding' | 'retraining' | 'pending' | 'late' | 'done'>('all')
  // Ready for an invite: on a track, an email on file, never invited. Sending is always two taps.
  const [find, setFind] = useState('')
  const toInvite = people.filter(p => onb[p.key]?.track && p.email && !onb[p.key]?.invitedAt)
  const [arming, setArming] = useState(false)
  const rows = people.map(p => {
    const as = (byPerson[p.key] || []).filter(a => itemById[a.itemId])
    const done = as.filter(a => a.completedAt).length
    const late = as.filter(a => !a.completedAt && a.dueOn && a.dueOn < today).length
    return { p, as, done, late, pending: as.length - done }
  }).filter(r => filter === 'all' || (filter === 'onboarding' && onb[r.p.key]?.track && !onb[r.p.key]?.onboardedAt) || (filter === 'retraining' && onb[r.p.key]?.openIssues) || (filter === 'pending' && r.pending) || (filter === 'late' && r.late) || (filter === 'done' && r.as.length && r.pending === 0))
    .filter(r => !find.trim() || r.p.name.toLowerCase().indexOf(find.trim().toLowerCase()) >= 0)
    .sort((a, b) => a.p.name.localeCompare(b.p.name))
  // One list per market, in a fixed order, so a name is always in the same place.
  const marketOf = (p: Person) => /brow/i.test(p.market || '') ? 'Broward' : /miami/i.test(p.market || '') ? 'Miami' : /north|vendor/i.test(p.market || '') ? 'North' : 'No market'
  const groups = ['Miami', 'Broward', 'North', 'No market'].map(m => ({ m, list: rows.filter(r => marketOf(r.p) === m) })).filter(g => g.list.length)
  return (
    <>
      <div className="mb-2 flex items-center gap-2 flex-wrap">
        <input value={find} onChange={e => setFind(e.target.value)} placeholder={lang === 'es' ? 'Buscar por nombre…' : 'Find a person…'} className="rounded-xl border border-line bg-white px-3 py-1.5 text-[13px] w-52 focus:outline-none focus:ring-2 focus:ring-brand-200" />
        <button onClick={() => onOnboard(null)} className={`ml-auto ${btn()}`}><Plus size={14} /> {lang === 'es' ? 'Incorporar' : 'Onboard new hire'}</button>
        <button onClick={onBulk} className={btn('ghost')}><Users size={14} /> {lang === 'es' ? 'Agregar equipo' : 'Add team from roster'}</button>
        <button onClick={onFill} title="Fills only what is empty: job title, agency, phone, email and hire date, from the staff roster and Homebase. Nobody is emailed." className={btn('ghost')}><RefreshCw size={14} /> {lang === 'es' ? 'Completar datos' : 'Fill details'}</button>
        <button onClick={onNewPerson} className={btn('ghost')}><Users size={14} /> {lang === 'es' ? 'Asignar' : 'Assign training'}</button>
      </div>
      <div className="mb-3 flex items-center gap-2 flex-wrap">
        <LeanPick value={filter} size="sm" onPick={setFilter} options={[{ v: 'all', label: lang === 'es' ? 'Todos' : 'Everyone' }, { v: 'onboarding', label: lang === 'es' ? 'Incorporándose' : 'Onboarding' }, { v: 'retraining', label: lang === 'es' ? 'Reentrenando' : 'Retraining' }, { v: 'pending', label: lang === 'es' ? 'Con pendientes' : 'Has pending' }, { v: 'late', label: lang === 'es' ? 'Vencidos' : 'Overdue' }, { v: 'done', label: lang === 'es' ? 'Al día' : 'All done' }]} />
      </div>
      {toInvite.length ? (
        <div className="mb-3 flex items-center gap-2 flex-wrap rounded-xl border border-line bg-white px-3 py-2 text-[12.5px]">
          <span><b>{toInvite.length}</b> {lang === 'es' ? 'sin invitar. Nadie recibe correo hasta que lo envíes.' : 'not invited yet. Nobody is emailed until you send it.'}</span>
          {arming ? <>
            <span className="ml-auto font-semibold text-rose-700">{lang === 'es' ? `¿Enviar ${toInvite.length} correos ahora?` : `Email ${toInvite.length} people their portal link now?`}</span>
            <button onClick={() => setArming(false)} className={btn('ghost')}>{lang === 'es' ? 'No' : 'No'}</button>
            <button onClick={() => { setArming(false); onInviteAll(toInvite.map(p => p.key)) }} className={btn()}>{lang === 'es' ? 'Sí, enviar' : 'Yes, send'}</button>
          </> : <button onClick={() => setArming(true)} className={`ml-auto ${btn('ghost')}`}>{lang === 'es' ? 'Enviar invitaciones…' : 'Send invites…'}</button>}
        </div>
      ) : null}
      {!rows.length ? <LeanEmpty>{people.length ? (lang === 'es' ? 'Nadie con ese filtro.' : 'Nobody matches that filter.') : (lang === 'es' ? 'Nadie tiene capacitación asignada todavía.' : 'Nobody has training assigned yet. Assign a video to get started.')}</LeanEmpty> : (
        <>{groups.map(g => (
        <div key={g.m} className="mb-4">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5 px-1">{g.m} · {g.list.length}</h3>
        <LeanList>
          {g.list.map(({ p, as, done, late, pending }) => (
            <LeanRow key={p.key}
              lead={<span className="shrink-0 inline-flex items-center gap-1"><button onClick={() => onProfile(p.key)} className="inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-semibold">{lang === 'es' ? 'Perfil' : 'Profile'}</button><a href={'/learn/' + p.code + '?preview=1'} target="_blank" rel="noopener noreferrer" title={lang === 'es' ? 'Ver su portal como lo ve' : 'See their portal exactly as they see it. Nothing is saved or logged.'} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold hover:bg-app">Portal</a></span>}
              name={p.name}
              meta={[onb[p.key]?.title || (p.dept ? cap(p.dept) : null), onb[p.key]?.agency].filter(Boolean).join(' · ')}
              tags={<>
                {onb[p.key]?.onboardedAt ? <Tag tone="emerald" title="Apps, training, quizzes and sign-off all done">{lang === 'es' ? 'Incorporado' : 'Onboarded'}</Tag> : null}
                <Tag tone={as.length && pending === 0 ? 'emerald' : late ? 'rose' : 'slate'} title="Training lessons done of assigned">{lang === 'es' ? 'Capacitación' : 'Training'} {done}/{as.length}</Tag>
                {late ? <Tag tone="rose">{late} {lang === 'es' ? 'vencidos' : 'late'}</Tag> : null}
                {onb[p.key]?.track && onb[p.key].apps < 4 ? <Tag tone="slate" title="Homebase, Breezeway, Slack, Lighthouse">Apps {onb[p.key].apps}/4</Tag> : null}
                {onb[p.key]?.openIssues ? <Tag tone="rose">{lang === 'es' ? 'Reentrenando' : 'Retraining'}</Tag> : null}
                {onb[p.key]?.track && !onb[p.key].invitedAt ? <Tag tone="slate" title="Their portal exists but they have not been emailed">{lang === 'es' ? 'Sin invitar' : 'Not invited'}</Tag> : null}
                {!p.email ? <Tag tone="amber" title="No email on file. Add one in Profile > Profile > Edit.">{lang === 'es' ? 'sin correo' : 'no email'}</Tag> : null}
              </>}
              actions={<>
                <IconBtn title={lang === 'es' ? 'Asignar' : 'Assign training'} onClick={() => onAssign(p.key)}><Plus size={14} /></IconBtn>
                {!onb[p.key]?.track ? <IconBtn title={lang === 'es' ? 'Incorporar' : 'Start onboarding'} onClick={() => onOnboard(p)}><Users size={14} /></IconBtn> : null}
                <IconBtn title={lang === 'es' ? 'Copiar su enlace personal' : 'Copy their personal link'} onClick={() => onCopy(p)}><Copy size={14} /></IconBtn>
                
              </>}
            >
              <div className="flex items-center gap-2 flex-wrap text-[12px] text-muted">
                <span>{lang === 'es' ? 'Idioma del enlace' : 'Link language'}:</span>
                <LeanPick<Lang> value={p.lang} size="sm" onPick={(l) => onLang(p, l)} options={[{ v: 'en', label: 'English' }, { v: 'es', label: 'Español' }]} />
                <span className="ml-auto font-mono text-[11px] truncate max-w-[22rem]">{learnUrl(p.code)}</span>
              </div>
              {!as.length ? <p className="text-[12.5px] text-muted">{lang === 'es' ? 'Nada asignado.' : 'Nothing assigned.'}</p> : (
                <ul className="divide-y divide-line/70 rounded-xl border border-line bg-white">
                  {as.map(a => {
                    const it = itemById[a.itemId]
                    const isLate = !a.completedAt && !!a.dueOn && a.dueOn < today
                    return (
                      <li key={a.id} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
                        <span className="text-muted">{KIND_ICON[it.kind]}</span>
                        <span className="truncate font-medium">{t(it, lang).title}</span>
                        {a.completedAt ? <Tag tone="emerald">{lang === 'es' ? 'hecho' : 'done'} {dayShort(a.completedAt.slice(0, 10))}{a.completedLang ? ` · ${a.completedLang.toUpperCase()}` : ''}</Tag> : isLate ? <Tag tone="rose">{lang === 'es' ? 'vencido' : 'late'} · {dayShort(a.dueOn)}</Tag> : <Tag tone="amber">{a.dueOn ? `${lang === 'es' ? 'para' : 'due'} ${dayShort(a.dueOn)}` : (lang === 'es' ? 'pendiente' : 'pending')}</Tag>}
                        <span className="ml-auto inline-flex items-center gap-0.5">
                          {a.completedAt ? <IconBtn title="Reopen" onClick={() => onReopen(a.itemId, p.key)}><RotateCcw size={12} /></IconBtn> : <IconBtn title="Mark done" tone="ok" onClick={() => onDone(a.itemId, p.key)}><Check size={12} /></IconBtn>}
                          <IconBtn title="Remove" tone="bad" onClick={() => onUnassign(a.itemId, p.key)}><X size={12} /></IconBtn>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </LeanRow>
          ))}
        </LeanList>
        </div>
        ))}</>
      )}
    </>
  )
}

// ---------------------------------------------------------------- assign sheet
function AssignSheet({ items, candidates, people, preset, lang, onClose, onDone }: {
  items: Item[]; candidates: Candidate[]; people: Person[]; preset: { itemIds: string[]; personKey?: string }; lang: Lang; onClose: () => void; onDone: (m: string) => void
}) {
  const [itemIds, setItemIds] = useState<string[]>(preset.itemIds)
  const [keys, setKeys] = useState<string[]>(preset.personKey ? [preset.personKey] : [])
  const [dept, setDept] = useState<string>('all')
  const [q, setQ] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [result, setResult] = useState<Person[] | null>(null)
  // Everyone assignable: candidates from users + staff, plus people already in the table (keeps a person whose roster row went away).
  const all = useMemo(() => {
    const m: Record<string, Candidate> = {}
    for (const c of candidates) m[c.key] = c
    for (const p of people) if (!m[p.key]) m[p.key] = { key: p.key, name: p.name, email: p.email, dept: p.dept, market: p.market, source: p.email ? 'user' : 'staff' }
    return Object.values(m).sort((a, b) => a.name.localeCompare(b.name))
  }, [candidates, people])
  const depts = useMemo(() => Array.from(new Set(all.map(c => String(c.dept || 'other').toLowerCase()))).sort(), [all])
  const shown = all.filter(c => (dept === 'all' || String(c.dept || 'other').toLowerCase() === dept) && (!q.trim() || c.name.toLowerCase().indexOf(q.trim().toLowerCase()) >= 0))
  const toggle = (k: string, set: (f: (xs: string[]) => string[]) => void) => set(xs => xs.indexOf(k) >= 0 ? xs.filter(x => x !== k) : xs.concat([k]))
  const pickAllShown = () => setKeys(ks => Array.from(new Set(ks.concat(shown.map(c => c.key)))))
  const submit = async () => {
    setBusy(true); setErr('')
    try {
      const chosen = all.filter(c => keys.indexOf(c.key) >= 0).map(c => ({ key: c.key, name: c.name, email: c.email, dept: c.dept, market: c.market }))
      const r = await post({ action: 'assign', itemIds, people: chosen, dueOn: dueOn || null })
      setResult(r.people || [])
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(false) }
  }
  const linkPeople = (result || []).filter(p => !p.email)
  return (
    <Sheet open onClose={onClose} title={lang === 'es' ? 'Asignar capacitación' : 'Assign training'} wide
      footer={result ? <div className="flex justify-end"><button onClick={() => onDone(lang === 'es' ? 'Asignado.' : 'Assigned.')} className={btn()}>{lang === 'es' ? 'Listo' : 'Done'}</button></div>
        : <div className="flex items-center gap-2 justify-between flex-wrap">
          <span className="text-[12px] text-muted">{itemIds.length} {lang === 'es' ? 'elementos' : 'items'} · {keys.length} {lang === 'es' ? 'personas' : 'people'}</span>
          <div className="flex items-center gap-2"><button onClick={onClose} className={btn('ghost')}>{lang === 'es' ? 'Cancelar' : 'Cancel'}</button><button onClick={submit} disabled={busy || !itemIds.length || !keys.length} className={btn()}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {lang === 'es' ? 'Asignar' : 'Assign'}</button></div>
        </div>}>
      {result ? (
        <div className="space-y-3">
          <p className="text-[13px] text-ink">{lang === 'es' ? 'Listo. Los usuarios de Lighthouse lo ven en su campana y en Capacitación.' : 'Done. Lighthouse users see it in their bell and on Training.'}</p>
          {linkPeople.length ? (
            <div>
              <Label>{lang === 'es' ? 'Envía estos enlaces (sin login)' : 'Send these links (no login needed)'}</Label>
              <ul className="rounded-xl border border-line divide-y divide-line/70 bg-white">
                {linkPeople.map(p => (
                  <li key={p.key} className="flex items-center gap-2 px-3 py-2 text-[12.5px]">
                    <span className="font-medium">{p.name}</span>
                    <span className="font-mono text-[11px] text-muted truncate">{learnUrl(p.code)}</span>
                    <span className="ml-auto inline-flex gap-1">
                      <IconBtn title="Copy link" onClick={() => copy(learnUrl(p.code))}><Copy size={12} /></IconBtn>
                      <IconBtn title="WhatsApp" href={`https://wa.me/?text=${encodeURIComponent((p.lang === 'es' ? 'Hola ' + p.name + ', aquí está tu capacitación de Stay: ' : 'Hi ' + p.name + ', here is your Stay training: ') + learnUrl(p.code))}`}><Link2 size={12} /></IconBtn>
                    </span>
                  </li>
                ))}
              </ul>
              <button onClick={() => copy(linkPeople.map(p => `${p.name}: ${learnUrl(p.code)}`).join('\n'))} className={`${btn('ghost')} mt-2`}><Copy size={13} /> {lang === 'es' ? 'Copiar todos' : 'Copy all'}</button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <Label>{lang === 'es' ? 'Qué' : 'What'}</Label>
            <ul className="rounded-xl border border-line divide-y divide-line/70 bg-white max-h-56 overflow-y-auto">
              {items.filter(i => i.status === 'active').map(i => {
                const on = itemIds.indexOf(i.id) >= 0
                return <li key={i.id}><button type="button" onClick={() => toggle(i.id, setItemIds)} className={`w-full flex items-center gap-2 px-3 py-2 text-left text-[12.5px] ${on ? 'bg-brand-50' : ''}`}><span className={`w-4 h-4 rounded border inline-flex items-center justify-center ${on ? 'bg-ink border-ink text-white' : 'border-line'}`}>{on ? <Check size={11} /> : null}</span><span className="text-muted">{KIND_ICON[i.kind]}</span><span className="font-medium truncate">{t(i, lang).title}</span>{i.durationSec ? <span className="text-muted ml-auto">{mmss(i.durationSec)}</span> : null}</button></li>
              })}
            </ul>
          </div>
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <Label>{lang === 'es' ? 'Quién' : 'Who'}</Label>
              <label className="relative ml-auto"><Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" /><input value={q} onChange={e => setQ(e.target.value)} placeholder={lang === 'es' ? 'Nombre…' : 'Name…'} className="rounded-lg border border-line pl-6 pr-2 py-1 text-[12px] w-36" /></label>
              <button type="button" onClick={pickAllShown} className="text-[11.5px] font-semibold text-muted hover:text-ink">{lang === 'es' ? 'Todos los visibles' : 'All shown'}</button>
            </div>
            <LeanPick<string> value={dept} size="sm" onPick={setDept} options={[{ v: 'all', label: 'All' }].concat(depts.map(d => ({ v: d, label: cap(d) })))} />
            <div className="flex flex-wrap gap-1.5 mt-2 max-h-56 overflow-y-auto">
              {shown.map(c => {
                const on = keys.indexOf(c.key) >= 0
                return <button key={c.key} type="button" onClick={() => toggle(c.key, setKeys)} title={[c.dept, c.market, c.email || 'no login — gets a link'].filter(Boolean).join(' · ')}
                  className={`rounded-full border px-2.5 py-1 text-[12px] font-semibold ${on ? 'bg-ink text-white border-ink' : 'bg-white border-line text-muted hover:text-ink'}`}>{c.name}{c.source === 'staff' ? <span className="opacity-60"> ·</span> : ''}</button>
              })}
              {!shown.length ? <span className="text-[12px] text-muted">{lang === 'es' ? 'Nadie.' : 'Nobody.'}</span> : null}
            </div>
            <p className="text-[11px] text-muted mt-1">{lang === 'es' ? 'Las personas con · no tienen login: reciben un enlace personal.' : 'People marked · have no Lighthouse login: they get a personal link to send.'}</p>
          </div>
          <div>
            <Label hint={lang === 'es' ? 'opcional' : 'optional'}>{lang === 'es' ? 'Para cuándo' : 'Due by'}</Label>
            <input type="date" value={dueOn} onChange={e => setDueOn(e.target.value)} className={field + ' max-w-[12rem]'} />
          </div>
          {err ? <p className="text-[12.5px] text-rose-700">{err}</p> : null}
        </div>
      )}
    </Sheet>
  )
}

// ---------------------------------------------------------------- add / edit sheet
function EditSheet({ item, onClose, onSaved }: { item: Item | null; onClose: () => void; onSaved: (m: string) => void }) {
  const [kind, setKind] = useState<Item['kind']>(item?.kind || 'video')
  const [f, setF] = useState({
    titleEn: item?.title.en || '', titleEs: item?.title.es || '', summaryEn: item?.summary.en || '', summaryEs: item?.summary.es || '',
    bodyEn: item?.body.en || '', bodyEs: item?.body.es || '', videoUrlEn: item?.videoUrl.en || '', videoUrlEs: item?.videoUrl.es || '',
    tags: item?.tags || [], audience: item?.audience || [], required: item?.required || false, sortOrder: item?.sortOrder || 100,
  })
  const [saved, setSaved] = useState<Item | null>(item)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [progress, setProgress] = useState<{ lang: Lang; pct: number } | null>(null)
  const fileEn = useRef<HTMLInputElement>(null)
  const fileEs = useRef<HTMLInputElement>(null)
  const set = (k: keyof typeof f, v: any) => setF(s => ({ ...s, [k]: v }))
  const toggleIn = (k: 'tags' | 'audience', v: string) => set(k, f[k].indexOf(v) >= 0 ? f[k].filter(x => x !== v) : f[k].concat([v]))

  const save = async (): Promise<Item | null> => {
    setBusy(true); setErr('')
    try {
      const payload = { ...f, kind }
      const r = saved ? await post({ action: 'item.update', itemId: saved.id, item: payload }) : await post({ action: 'item.create', item: payload })
      setSaved(r.item)
      return r.item
    } catch (e: any) { setErr(e?.message || String(e)); return null } finally { setBusy(false) }
  }
  const upload = async (lang: Lang, file: File) => {
    setErr('')
    let it = saved
    if (!it) { it = await save(); if (!it) return }
    setProgress({ lang, pct: 0 })
    try {
      const dur = await probeDuration(file)
      const s = await post({ action: 'upload.sign', itemId: it.id, lang, filename: file.name })
      await new Promise<void>((res, rej) => {
        const xhr = new XMLHttpRequest()
        xhr.open('PUT', s.signedUrl)
        xhr.setRequestHeader('Content-Type', file.type || 'video/mp4')
        xhr.setRequestHeader('x-upsert', 'true')
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) setProgress({ lang, pct: Math.round(e.loaded / e.total * 100) }) }
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300) ? res() : rej(new Error(`upload failed (${xhr.status})`))
        xhr.onerror = () => rej(new Error('upload failed'))
        xhr.send(file)
      })
      const d = await post({ action: 'upload.done', itemId: it.id, lang, path: s.path, durationSec: dur })
      setSaved(d.item)
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setProgress(null) }
  }
  const finish = async () => { const it = await save(); if (it) onSaved(item ? 'Saved.' : 'Added to the library.') }
  const has = (lang: Lang) => !!(saved && (lang === 'es' ? saved.videoPath.es : saved.videoPath.en))

  return (
    <Sheet open onClose={onClose} title={item ? 'Edit training' : 'Add training'} wide
      footer={<div className="flex items-center justify-between gap-2 flex-wrap">
        {err ? <span className="text-[12px] text-rose-700">{err}</span> : <span className="text-[12px] text-muted">{saved ? 'Saved. Videos upload straight to storage.' : 'Save once, then upload the video files.'}</span>}
        <div className="flex items-center gap-2"><button onClick={onClose} className={btn('ghost')}>Cancel</button><button onClick={finish} disabled={busy || !!progress} className={btn()}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {item ? 'Save' : 'Add'}</button></div>
      </div>}>
      <div className="space-y-4">
        <div>
          <Label>Type</Label>
          <LeanPick<Item['kind']> value={kind} onPick={setKind} options={[{ v: 'video', label: <><Video size={12} /> Video</> }, { v: 'faq', label: <><BookOpen size={12} /> FAQ</> }, { v: 'doc', label: <><FileText size={12} /> Doc</> }]} />
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div><Label>Title · English</Label><input value={f.titleEn} onChange={e => set('titleEn', e.target.value)} className={field} placeholder={kind === 'faq' ? 'The question' : 'How to complete a task in Breezeway'} /></div>
          <div><Label>Título · Español</Label><input value={f.titleEs} onChange={e => set('titleEs', e.target.value)} className={field} placeholder={kind === 'faq' ? 'La pregunta' : 'Cómo completar una tarea en Breezeway'} /></div>
          <div><Label hint="one line">Summary · English</Label><input value={f.summaryEn} onChange={e => set('summaryEn', e.target.value)} className={field} /></div>
          <div><Label hint="una línea">Resumen · Español</Label><input value={f.summaryEs} onChange={e => set('summaryEs', e.target.value)} className={field} /></div>
          <div><Label hint={kind === 'faq' ? 'the answer' : 'notes under the video'}>Text · English</Label><textarea value={f.bodyEn} onChange={e => set('bodyEn', e.target.value)} rows={kind === 'video' ? 3 : 7} className={field} /></div>
          <div><Label hint={kind === 'faq' ? 'la respuesta' : 'notas bajo el video'}>Texto · Español</Label><textarea value={f.bodyEs} onChange={e => set('bodyEs', e.target.value)} rows={kind === 'video' ? 3 : 7} className={field} /></div>
        </div>
        {kind === 'video' ? (
          <div className="grid sm:grid-cols-2 gap-3">
            {(['en', 'es'] as Lang[]).map(l => (
              <div key={l} className="rounded-xl border border-line p-3 space-y-2">
                <div className="flex items-center justify-between"><Label>{l === 'en' ? 'Video · English' : 'Video · Español'}</Label>{has(l) ? <Tag tone="emerald">file uploaded{saved?.durationSec ? ` · ${mmss(saved.durationSec)}` : ''}</Tag> : <Tag tone="amber">no file</Tag>}</div>
                <input ref={l === 'en' ? fileEn : fileEs} type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" className="hidden" onChange={e => { const file = e.target.files?.[0]; if (file) upload(l, file); e.target.value = '' }} />
                <button type="button" disabled={!!progress} onClick={() => (l === 'en' ? fileEn : fileEs).current?.click()} className={btn('ghost')}>
                  {progress?.lang === l ? <><Loader2 size={13} className="animate-spin" /> Uploading {progress.pct}%</> : <><Upload size={13} /> {has(l) ? 'Replace file' : 'Upload file'}</>}
                </button>
                <div><Label hint="or a link (YouTube, Drive)">Link</Label><input value={l === 'en' ? f.videoUrlEn : f.videoUrlEs} onChange={e => set(l === 'en' ? 'videoUrlEn' : 'videoUrlEs', e.target.value)} className={field} placeholder="https://…" /></div>
              </div>
            ))}
          </div>
        ) : null}
        <div className="grid sm:grid-cols-2 gap-3">
          <div><Label>Tags</Label><div className="flex flex-wrap gap-1.5">{TAGS.map(x => <button key={x} type="button" onClick={() => toggleIn('tags', x)} className={`rounded-full border px-2.5 py-1 text-[12px] font-semibold ${f.tags.indexOf(x) >= 0 ? 'bg-ink text-white border-ink' : 'bg-white border-line text-muted hover:text-ink'}`}>{cap(x)}</button>)}</div></div>
          <div><Label hint="who should watch it">Audience</Label><div className="flex flex-wrap gap-1.5">{AUDIENCES.map(x => <button key={x} type="button" onClick={() => toggleIn('audience', x)} className={`rounded-full border px-2.5 py-1 text-[12px] font-semibold ${f.audience.indexOf(x) >= 0 ? 'bg-ink text-white border-ink' : 'bg-white border-line text-muted hover:text-ink'}`}>{cap(x)}</button>)}</div></div>
        </div>
        <div className="flex items-center gap-4 flex-wrap">
          <div><Label hint="everyone with a link sees it">Required</Label><LeanPick<'yes' | 'no'> value={f.required ? 'yes' : 'no'} size="sm" onPick={v => set('required', v === 'yes')} options={[{ v: 'yes', label: 'Yes' }, { v: 'no', label: 'No' }]} /></div>
          <div><Label hint="lower first">Order</Label><input type="number" value={f.sortOrder} onChange={e => set('sortOrder', Number(e.target.value))} className={field + ' w-24'} /></div>
        </div>
        {saved ? <QuizEditor itemId={saved.id} /> : <p className="text-[12px] text-muted">Save once to add a quiz.</p>}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------- inspections → training
// INSPECTION SCORES → TRAINING (Jon, 2026-11-05: "It should read those scores and use it in database
// for training"). Completed HK Post Clean Inspection 1.0 audits, scored per housekeeper (lib/
// inspection-results): the clean as found (1–5), the Yes/No pass rate, where they miss, and the
// training that covers it — one tap to assign. Maintenance PM inspections sit underneath, per technician.
type Miss = { section: string; item_en: string; item_es: string | null; photos: string[] }
type MissGroup = { section: string; count: number; items: { en: string; es: string | null }[] }
type Audit = { task_id: string; unit: string | null; finished_at: string | null; score: number | null; pass_rate: number | null; clean_finished: boolean | null; misses: Miss[]; coaching: string | null; fixed: string | null; inspector: string | null; source: string | null; link: string }
type HkPerson = { key: string; name: string; audits: number; avgScore: number | null; avgPassRate: number | null; cleanNotFinished: number; lastAudit: string | null; misses: MissGroup[]; trend: { recent: number | null; prior: number | null; dir: 'up' | 'down' | 'flat' | null }; recent: Audit[] }
type PmPerson = { key: string; name: string; inspections: number; avgScore: number | null; issues: number; lastAt: string | null; misses: MissGroup[]; recent: Audit[] }
type Suggest = { weak: { section: string; misses: number; passRate: number | null }[]; items: { itemId: string; title: { en: string; es: string | null }; kind: Item['kind']; sections: string[]; reason: string }[] }
type RecentRow = { task_id: string; kind: 'hk_post_clean' | 'pm' | 'arrival'; unit: string | null; finished_at: string | null; inspector: string | null; subject_name: string | null; subject_source: string | null; score: number | null; pass_rate: number | null; misses: number; link: string }
type InspBundle = { ok: boolean; needsMigration?: boolean; note?: string; days?: number; people?: { hk: HkPerson[]; pm: PmPerson[]; unattributed: number }; suggestions?: Record<string, Suggest>; recent?: RecentRow[]; can?: { edit: boolean; full: boolean } }

const pct = (n: number | null | undefined) => n == null ? '—' : `${Math.round(n * 100)}%`
const scoreTone = (n: number | null | undefined) => n == null ? 'slate' : n < 3 ? 'rose' : n < 4 ? 'amber' : 'emerald'
const passTone = (n: number | null | undefined) => n == null ? 'slate' : n < 0.8 ? 'rose' : n < 0.9 ? 'amber' : 'emerald'
const dayOf = (iso: string | null) => iso ? dayShort(iso.slice(0, 10)) : '—'
const KIND_NAME: Record<RecentRow['kind'], string> = { hk_post_clean: 'HK post clean', pm: 'PM inspection', arrival: 'Arrival' }
const SOURCE_NAME: Record<string, string> = { answer: 'named on the audit', last_clean: 'last cleaner of the unit', assignee: 'did the inspection' }

function InspectionsView({ can, say, onAssigned }: { can: { edit: boolean; full: boolean }; say: (m: string) => void; onAssigned: () => void }) {
  const [d, setD] = useState<InspBundle | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [syncDays, setSyncDays] = useState<'7' | '30' | '60'>('7')
  const [syncing, setSyncing] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    setErr(null)
    try {
      const r = await fetch('/api/training/inspections', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`)
      setD(j)
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const sync = async () => {
    setSyncing(true)
    try {
      const r = await fetch('/api/training/inspections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'sync', days: Number(syncDays) }) })
      const j = await r.json().catch(() => ({}))
      if (j?.needsMigration) { setD({ ok: true, needsMigration: true, note: j.error }); return }
      if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
      say(`Read ${j.fetched} inspection${j.fetched === 1 ? '' : 's'} from Breezeway · ${j.stored} scored${j.skipped ? ` · ${j.skipped} not on the 1.0 templates` : ''}${j.stoppedEarly ? ' · more left, press Sync again' : ''}.`)
      load(true)
    } catch (e: any) { say(e?.message || String(e)) } finally { setSyncing(false) }
  }
  const assignItems = async (personKey: string, itemIds: string[], dept: 'housekeeping' | 'maintenance') => {
    setBusy(personKey + ':' + itemIds.join(','))
    try {
      const r = await fetch('/api/training/inspections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'assign', personKey, itemIds, dept }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
      say(itemIds.length === 1 ? 'Assigned.' : `Assigned ${itemIds.length} items.`)
      onAssigned()
      load(true)
    } catch (e: any) { say(e?.message || String(e)) } finally { setBusy(null) }
  }

  const hk = d?.people?.hk || []
  const pm = d?.people?.pm || []
  const recent = d?.recent || []
  const toolbar = (
    <div className="mb-3 flex items-center gap-2 flex-wrap">
      <span className="text-[12px] text-muted">Last {d?.days || 60} days · HK Post Clean Inspection 1.0 scores the clean as found; every NO is a miss.</span>
      <span className="ml-auto inline-flex items-center gap-2">
        {can.full ? <>
          <LeanPick<'7' | '30' | '60'> value={syncDays} size="sm" title="How far back to read" onPick={setSyncDays} options={[{ v: '7', label: '7d' }, { v: '30', label: '30d' }, { v: '60', label: '60d' }]} />
          <button onClick={sync} disabled={syncing} className={btn('ghost')}>{syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sync from Breezeway</button>
        </> : null}
        <IconBtn title="Reload" onClick={() => load(true)}><RefreshCw size={14} /></IconBtn>
      </span>
    </div>
  )

  // THE SCOREBOARD IS THE MAIN PLACE NOW (Jon, 2026-11-06: "a scoreboard for our team, a way to organize
  // the feedback, read the inspection and be able to share the inspection reports with the girls").
  // This tab keeps the scores-to-training view; ranking, reports, feedback and the reader live there.
  const scoreboardBanner = (
    <a href="/training/scoreboard" className="mb-3 flex items-center gap-3 rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3 hover:bg-brand-100/60">
      <ClipboardCheck size={18} className="text-brand-700 shrink-0" />
      <span className="flex-1 min-w-0 text-[13px] text-ink"><b>Inspection scoreboard</b> <span className="text-muted">— rankings, the report to send every 5 inspections, feedback to follow up, and every inspection to read.</span></span>
      <ArrowRight size={16} className="text-brand-700 shrink-0" />
    </a>
  )
  if (loading && !d) return <div className="flex items-center gap-2 text-muted text-[13px] py-10 justify-center"><Loader2 size={15} className="animate-spin" /> Loading…</div>
  if (err && !d) return <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px] mb-3">{err}</div>
  if (d?.needsMigration) return <LeanEmpty>Run migration <span className="font-mono">174_inspection_results.sql</span> in Supabase, then sync — inspection scores are stored there.</LeanEmpty>

  return (
    <>
      {scoreboardBanner}
      {toolbar}
      {err ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px] mb-3">{err}</div> : null}
      <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5 px-1 flex items-center gap-2"><ClipboardCheck size={13} /> Housekeepers <span className="tabular-nums">{hk.length}</span>
        {d?.people?.unattributed ? <span className="normal-case tracking-normal font-medium text-amber-700" title="Audits where the housekeeper could not be worked out (no name on the audit and no departure clean found)">· {d.people.unattributed} audit{d.people.unattributed === 1 ? '' : 's'} not matched to a person</span> : null}
      </h2>
      {!hk.length ? <LeanEmpty>No scores yet. They appear here once <b>HK Post Clean Inspection 1.0</b> tasks are completed in Breezeway — read hourly{can.full ? ', or press Sync from Breezeway' : ''}.</LeanEmpty> : (
        <div className="rounded-2xl border border-line bg-white overflow-x-auto mb-5">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-muted border-b border-line">
                <th className="px-3 py-2 font-semibold">Housekeeper</th>
                <th className="px-2 py-2 font-semibold text-right">Audits</th>
                <th className="px-2 py-2 font-semibold text-right" title="The 1–5 score the inspector gave the clean as found">Score</th>
                <th className="px-2 py-2 font-semibold text-right" title="Yes answers of all Yes/No lines">Pass</th>
                <th className="px-2 py-2 font-semibold" title="Score, last 30 days vs the 30 before">Trend</th>
                <th className="px-2 py-2 font-semibold">Top missed areas</th>
                <th className="px-2 py-2 font-semibold">Last audit</th>
                <th className="w-6" />
              </tr>
            </thead>
            <tbody>
              {hk.map(p => {
                const isOpen = open === 'hk:' + p.key
                const sug = d?.suggestions?.[p.key]
                return (
                  <HkRows key={p.key} p={p} isOpen={isOpen} onToggle={() => setOpen(isOpen ? null : 'hk:' + p.key)} sug={sug} canAssign={can.edit} busy={busy}
                    onAssign={(ids) => assignItems(p.key, ids, 'housekeeping')} />
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5 px-1">Maintenance · PM inspections <span className="tabular-nums">{pm.length}</span></h2>
      {!pm.length ? <LeanEmpty>No Preventative Maintenance Inspection 1.0 tasks completed in this window yet.</LeanEmpty> : (
        <div className="rounded-2xl border border-line bg-white overflow-x-auto mb-5">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-muted border-b border-line">
                <th className="px-3 py-2 font-semibold">Technician</th>
                <th className="px-2 py-2 font-semibold text-right">Inspections</th>
                <th className="px-2 py-2 font-semibold text-right" title="Average overall condition (1–5) the technician gave the units">Condition</th>
                <th className="px-2 py-2 font-semibold text-right" title="NO answers — something wrong found in the unit">Issues found</th>
                <th className="px-2 py-2 font-semibold">Where</th>
                <th className="px-2 py-2 font-semibold">Last</th>
                <th className="w-6" />
              </tr>
            </thead>
            <tbody>
              {pm.map(p => {
                const isOpen = open === 'pm:' + p.key
                const sug = d?.suggestions?.[p.key]
                return (
                  <PmRows key={p.key} p={p} isOpen={isOpen} onToggle={() => setOpen(isOpen ? null : 'pm:' + p.key)} sug={sug} canAssign={can.edit} busy={busy}
                    onAssign={(ids) => assignItems(p.key, ids, 'maintenance')} />
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {recent.length ? (
        <details className="rounded-2xl border border-line bg-white mb-5">
          <summary className="px-3 py-2 text-[12px] font-semibold text-muted cursor-pointer">All recent inspections ({recent.length})</summary>
          <ul className="divide-y divide-line/70">
            {recent.map(r => (
              <li key={r.task_id} className="flex items-center gap-2 px-3 py-1.5 text-[12px] flex-wrap">
                <Tag>{KIND_NAME[r.kind] || r.kind}</Tag>
                <span className="font-medium">{r.unit || '—'}</span>
                <span className="text-muted">{dayOf(r.finished_at)}</span>
                {r.subject_name ? <span title={r.subject_source ? SOURCE_NAME[r.subject_source] || r.subject_source : ''}>{r.subject_name}</span> : null}
                {r.score != null ? <Tag tone={scoreTone(r.score)}>{r.score}/5</Tag> : null}
                {r.pass_rate != null ? <Tag tone={passTone(r.pass_rate)}>{pct(r.pass_rate)}</Tag> : null}
                {r.misses ? <Tag tone="rose">{r.misses} miss{r.misses === 1 ? '' : 'es'}</Tag> : null}
                <span className="text-muted">by {r.inspector || '—'}</span>
                <a href={r.link} target="_blank" rel="noopener noreferrer" className="ml-auto text-muted hover:text-ink inline-flex items-center gap-1">Breezeway <ExternalLink size={11} /></a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  )
}

function TrendArrow({ dir, recent, prior }: { dir: 'up' | 'down' | 'flat' | null; recent: number | null; prior: number | null }) {
  if (!dir) return <span className="text-muted">—</span>
  const title = `Last 30 days ${recent ?? '—'} vs ${prior ?? '—'} the 30 before`
  if (dir === 'up') return <span title={title} className="inline-flex text-emerald-700"><ArrowUp size={14} /></span>
  if (dir === 'down') return <span title={title} className="inline-flex text-rose-700"><ArrowDown size={14} /></span>
  return <span title={title} className="inline-flex text-muted"><ArrowRight size={14} /></span>
}

function MissChips({ misses }: { misses: MissGroup[] }) {
  if (!misses.length) return <span className="text-muted">none</span>
  return <span className="inline-flex flex-wrap gap-1">{misses.slice(0, 3).map(m => <Tag key={m.section} tone={m.count >= 2 ? 'rose' : 'amber'} title={m.items.map(i => i.en).join(' · ')}>{m.section} · {m.count}</Tag>)}</span>
}

function AuditList({ audits, kind }: { audits: Audit[]; kind: 'hk' | 'pm' }) {
  if (!audits.length) return <p className="text-[12.5px] text-muted">No inspections in this window.</p>
  return (
    <ul className="divide-y divide-line/70 rounded-xl border border-line bg-white">
      {audits.map(a => (
        <li key={a.task_id} className="px-3 py-2 text-[12.5px] space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold">{a.unit || '—'}</span>
            <span className="text-muted">{dayOf(a.finished_at)}</span>
            {a.score != null ? <Tag tone={scoreTone(a.score)} title={kind === 'hk' ? 'Clean as found' : 'Overall condition'}>{a.score}/5</Tag> : null}
            {a.pass_rate != null ? <Tag tone={passTone(a.pass_rate)}>{pct(a.pass_rate)} pass</Tag> : null}
            {kind === 'hk' && a.clean_finished === false ? <Tag tone="amber" title="The inspector started before the clean was finished">clean not finished</Tag> : null}
            {kind === 'hk' && a.source && a.source !== 'answer' ? <Tag tone="sky" title="No housekeeper name on the audit matched the roster">{SOURCE_NAME[a.source] || a.source}</Tag> : null}
            <span className="text-muted">by {a.inspector || '—'}</span>
            <a href={a.link} target="_blank" rel="noopener noreferrer" className="ml-auto text-muted hover:text-ink inline-flex items-center gap-1">Breezeway <ExternalLink size={11} /></a>
          </div>
          {a.misses.length ? (
            <ul className="space-y-0.5 pl-1">
              {a.misses.map((m, i) => (
                <li key={i} className="flex gap-1.5">
                  <X size={12} className="text-rose-600 mt-[3px] shrink-0" />
                  <span><span className="text-muted">{m.section}:</span> {m.item_en}{m.item_es ? <span className="block text-muted text-[11.5px]">{m.item_es}</span> : null}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-emerald-700 text-[12px]">No misses.</p>}
          {a.fixed ? <p className="text-[12px]"><span className="text-muted">{kind === 'hk' ? 'Inspector fixed:' : 'Fixed today:'}</span> {a.fixed}</p> : null}
          {a.coaching ? <p className="text-[12px]"><span className="text-muted">Coaching:</span> {a.coaching}</p> : null}
        </li>
      ))}
    </ul>
  )
}

function Suggestions({ sug, canAssign, busy, personKey, onAssign }: { sug?: Suggest; canAssign: boolean; busy: string | null; personKey: string; onAssign: (ids: string[]) => void }) {
  const items = sug?.items || []
  const weak = sug?.weak || []
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2 mb-1">
        <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Suggested training</p>
        {canAssign && items.length > 1 ? <button onClick={() => onAssign(items.map(i => i.itemId))} disabled={!!busy} className={`ml-auto ${btn('ink')} !py-1 !px-2 !text-[11.5px]`}>{busy === personKey + ':' + items.map(i => i.itemId).join(',') ? <Loader2 size={12} className="animate-spin" /> : <Users size={12} />} Assign all</button> : null}
      </div>
      {weak.length ? <p className="text-[11.5px] text-muted mb-1">Weak areas: {weak.map(w => `${w.section} (${w.misses}${w.passRate != null ? `, ${pct(w.passRate)}` : ''})`).join(' · ')}</p> : <p className="text-[12px] text-muted">No weak area yet — fewer than 2 misses in every section.</p>}
      {weak.length && !items.length ? <p className="text-[12px] text-muted">Nothing in the library covers these yet (or it is already assigned). Tag a video Housekeeping / Maintenance with the area in its title to have it suggested.</p> : null}
      {items.length ? (
        <ul className="divide-y divide-line/70 rounded-xl border border-line bg-white">
          {items.map(i => (
            <li key={i.itemId} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
              <span className="text-muted">{KIND_ICON[i.kind] || null}</span>
              <span className="min-w-0"><span className="font-medium block truncate">{i.title.en}</span><span className="text-[11px] text-muted block truncate">{i.reason}</span></span>
              {canAssign ? <button onClick={() => onAssign([i.itemId])} disabled={!!busy} className={`ml-auto ${btn('ghost')} !py-1 !px-2 !text-[11.5px]`}>{busy === personKey + ':' + i.itemId ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} Assign</button> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function HkRows({ p, isOpen, onToggle, sug, canAssign, busy, onAssign }: { p: HkPerson; isOpen: boolean; onToggle: () => void; sug?: Suggest; canAssign: boolean; busy: string | null; onAssign: (ids: string[]) => void }) {
  return (
    <>
      <tr onClick={onToggle} className={`border-b border-line/70 cursor-pointer hover:bg-app/50 ${isOpen ? 'bg-app/40' : ''}`}>
        <td className="px-3 py-2 font-semibold text-ink">{p.name}{p.cleanNotFinished ? <span className="ml-1.5"><Tag tone="amber" title="Audits started before the clean was finished">{p.cleanNotFinished} unfinished</Tag></span> : null}</td>
        <td className="px-2 py-2 text-right tabular-nums">{p.audits}</td>
        <td className="px-2 py-2 text-right"><Tag tone={scoreTone(p.avgScore)}>{p.avgScore == null ? '—' : p.avgScore.toFixed(1)}</Tag></td>
        <td className="px-2 py-2 text-right"><Tag tone={passTone(p.avgPassRate)}>{pct(p.avgPassRate)}</Tag></td>
        <td className="px-2 py-2"><TrendArrow {...p.trend} /></td>
        <td className="px-2 py-2"><MissChips misses={p.misses} /></td>
        <td className="px-2 py-2 text-muted whitespace-nowrap">{dayOf(p.lastAudit)}</td>
        <td className="pr-2"><ChevronDown size={14} className={`text-muted transition ${isOpen ? 'rotate-180' : ''}`} /></td>
      </tr>
      {isOpen ? (
        <tr className="border-b border-line/70 bg-app/30">
          <td colSpan={8} className="px-3 py-3">
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1">Recent audits</p><AuditList audits={p.recent} kind="hk" /></div>
              <Suggestions sug={sug} canAssign={canAssign} busy={busy} personKey={p.key} onAssign={onAssign} />
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}

function PmRows({ p, isOpen, onToggle, sug, canAssign, busy, onAssign }: { p: PmPerson; isOpen: boolean; onToggle: () => void; sug?: Suggest; canAssign: boolean; busy: string | null; onAssign: (ids: string[]) => void }) {
  return (
    <>
      <tr onClick={onToggle} className={`border-b border-line/70 cursor-pointer hover:bg-app/50 ${isOpen ? 'bg-app/40' : ''}`}>
        <td className="px-3 py-2 font-semibold text-ink">{p.name}</td>
        <td className="px-2 py-2 text-right tabular-nums">{p.inspections}</td>
        <td className="px-2 py-2 text-right"><Tag tone={scoreTone(p.avgScore)}>{p.avgScore == null ? '—' : p.avgScore.toFixed(1)}</Tag></td>
        <td className="px-2 py-2 text-right tabular-nums">{p.issues}</td>
        <td className="px-2 py-2"><MissChips misses={p.misses} /></td>
        <td className="px-2 py-2 text-muted whitespace-nowrap">{dayOf(p.lastAt)}</td>
        <td className="pr-2"><ChevronDown size={14} className={`text-muted transition ${isOpen ? 'rotate-180' : ''}`} /></td>
      </tr>
      {isOpen ? (
        <tr className="border-b border-line/70 bg-app/30">
          <td colSpan={7} className="px-3 py-3">
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1">Recent PM inspections · a NO here is something wrong in the unit</p><AuditList audits={p.recent} kind="pm" /></div>
              <Suggestions sug={sug} canAssign={canAssign} busy={busy} personKey={p.key} onAssign={onAssign} />
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}
