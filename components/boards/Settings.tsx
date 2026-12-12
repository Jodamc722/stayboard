'use client'
// BOARD SETUP AND SETTINGS: My board's short setup (name, areas, sources, roll-over, the money list) and a shared board's
// name, people and areas. Deleting a shared board takes two taps.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Plus, Check, X, Mail, Trash2, Loader2, Sparkles, Users, ArrowLeft, MapPin } from 'lucide-react'
import { Tag, type Tone } from '@/components/lean'
import { AREA_COLORS, type Area } from '@/lib/boards-rules'
import { SOURCES, SLACK_EMOJI_CHOICES, type SourceKey } from '@/lib/boards-sources-rules'
import { presetLine } from '@/lib/boards-presets-rules'
import { TeamPresets } from './Presets'
import { type Board, type Home, type Person, BTN, BTN_DARK, CHIP, FIELD, LABEL, chip, send, ConfirmButton } from './shared'

// ── Setup and settings ──────────────────────────────────────────────────────────────────────────
const SUGGESTED = ['Work', 'Personal', 'Finance', 'Health', 'Family', 'Projects']

function AreasEditor({ value, onChange }: { value: Area[]; onChange: (a: Area[]) => void }) {
  const [name, setName] = useState('')
  const addArea = (n: string) => { const v = n.trim(); if (!v || value.some(a => a.name.toLowerCase() === v.toLowerCase()) || value.length >= 12) return; onChange([...value, { id: '', name: v, color: AREA_COLORS[value.length % AREA_COLORS.length] }]); setName('') }
  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-1.5">
        {value.map(a => <span key={a.name} className={CHIP}><Tag tone={a.color as Tone}>{a.name}</Tag><button onClick={() => onChange(value.filter(x => x !== a))} aria-label={'Remove ' + a.name} className="w-8 h-8 -my-1 -mr-2 inline-flex items-center justify-center rounded-md text-muted hover:text-ink"><X className="w-3.5 h-3.5" /></button></span>)}
        {SUGGESTED.filter(s => !value.some(a => a.name.toLowerCase() === s.toLowerCase())).map(s => <button key={s} className={CHIP + ' text-muted'} onClick={() => addArea(s)}><Plus className="w-3 h-3" />{s}</button>)}
      </div>
      <form onSubmit={e => { e.preventDefault(); addArea(name) }} className="flex gap-2">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Name an area, e.g. Stay ops" className={FIELD} aria-label="New area" />
        <button className={BTN} disabled={!name.trim()}><Plus className="w-3.5 h-3.5" /></button>
      </form>
    </div>
  )
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className="w-full text-left flex items-start gap-3 rounded-lg border border-line p-3 hover:bg-app" aria-pressed={on}>
      <span className={`mt-0.5 w-9 h-5 rounded-full shrink-0 relative ${on ? 'bg-ink' : 'bg-slate-300'}`}><span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} /></span>
      <span><span className="block text-[13px] font-semibold text-ink">{label}</span><span className="block text-[12px] text-muted">{hint}</span></span>
    </button>
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <button className="absolute inset-0 bg-black/30" onClick={onClose} aria-label="Close" />
      <div className="relative w-full sm:w-[520px] max-h-[92vh] overflow-y-auto bg-white rounded-t-2xl sm:rounded-2xl shadow-xl p-5 space-y-4">
        <div className="flex items-center justify-between"><h2 className="text-[17px] font-bold text-ink">{title}</h2><button onClick={onClose} className={BTN} aria-label="Close"><X className="w-4 h-4" /></button></div>
        {children}
      </div>
    </div>
  )
}

export function SetupModal({ board, googleConnected, money, people, canPresets, onClose, onSaved }: { board: Board | null; googleConnected: boolean; money: Home['money']; people: Person[]; canPresets?: boolean; onClose: () => void; onSaved: () => void }) {
  const first = !board?.settings?.setupDone
  // TEAM PRESETS (admins): the same gear, a second screen. Back returns to the settings as they were.
  const [team, setTeam] = useState(false)
  const preset = board?.settings?.preset || null
  const [name, setName] = useState(board?.name || 'To Do')
  const [areas, setAreas] = useState<Area[]>(board?.areas || [])
  const [gmail, setGmail] = useState(board?.settings?.gmail ?? false)
  const [summaries, setSummaries] = useState(board?.settings?.summaries ?? true)
  const [slack, setSlack] = useState(board?.settings?.slack ?? false)
  const [emoji, setEmoji] = useState(board?.settings?.slackEmoji || 'pushpin')
  const [work, setWork] = useState(board?.settings?.work ?? false)
  const [moneyOn, setMoneyOn] = useState((board?.settings?.money ?? false) && money.allowed)
  const [rollover, setRollover] = useState(board?.settings?.rollover ?? true)
  const [moneyPeople, setMoneyPeople] = useState<string[]>(money.people || [])
  const [who, setWho] = useState('')
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  const [suggesting, setSuggesting] = useState(false)
  const [err, setErr] = useState('')
  // CLAUDE SUGGESTS (from the person's role and the tabs they can open): the areas, and which sources fit. Asked once on a
  // first setup with no areas yet; the person can take, change or drop any of it.
  const suggest = useCallback(async () => {
    setSuggesting(true)
    const r = await send('/api/boards', { action: 'suggest' })
    setSuggesting(false)
    if (!r.ok) { setErr(r.error || 'No suggestion right now.'); return }
    const got: string[] = Array.isArray(r.areas) ? r.areas : []
    setAreas(cur => { const out = [...cur]; for (const n of got) if (out.length < 12 && !out.some(x => x.name.toLowerCase() === String(n).toLowerCase())) out.push({ id: '', name: String(n), color: AREA_COLORS[out.length % AREA_COLORS.length] }); return out })
    const src: string[] = Array.isArray(r.sources) ? r.sources : []
    if (src.includes('gmail')) setGmail(true)
    if (src.includes('slack')) setSlack(true)
    if (src.includes('work')) setWork(true)
    if (src.includes('money') && money.allowed) setMoneyOn(true)
    setHint((r.by === 'claude' ? 'Claude: ' : '') + String(r.why || ''))
  }, [money.allowed])
  useEffect(() => { if (first && !(board?.areas || []).length) suggest() }, [first, board, suggest])
  const saveMoneyPeople = async (next: string[]) => {
    const prev = moneyPeople
    setMoneyPeople(next)
    const r = await send('/api/boards', { action: 'money-people', people: next })
    if (!r.ok) { setMoneyPeople(prev); setErr(r.error || 'Could not save.') } else if (Array.isArray(r.people)) setMoneyPeople(r.people)
  }
  const whoMatches = who.trim() ? people.filter(p => !moneyPeople.includes(p.email) && (p.name + ' ' + p.email).toLowerCase().includes(who.trim().toLowerCase())).slice(0, 6) : []
  const save = async (thenConnect: boolean) => {
    setBusy(true)
    const r = await send('/api/boards', { action: 'setup', name, areas, settings: { gmail, summaries, rollover, slack, slackEmoji: emoji, work, money: moneyOn } })
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'Could not save.'); return }
    if (thenConnect) { window.location.href = '/api/google/auth?scopes=mail'; return }
    onSaved()
  }
  const needConnect = gmail && (!googleConnected || board?.settings?.gmailStatus && board.settings.gmailStatus !== 'ok')
  const hintOf = (k: SourceKey) => SOURCES.find(x => x.key === k)?.hint || ''
  if (team) return (
    <Modal title="Team presets" onClose={onClose}>
      <button type="button" className={CHIP} onClick={() => setTeam(false)}><ArrowLeft className="w-3.5 h-3.5" />Back to My board settings</button>
      <TeamPresets />
    </Modal>
  )
  return (
    <Modal title={first ? 'Set up My board' : 'My board settings'} onClose={onClose}>
      {first ? <p className="text-[13px] text-muted">Your own to-do board. Only you see it. A few quick choices; change any of them later with the gear.</p> : null}
      {preset ? (
        <div className="rounded-lg border border-line bg-app p-3 text-[12.5px]">
          <div className="flex items-center gap-1.5 font-semibold text-ink"><MapPin className="w-3.5 h-3.5" />Your preset</div>
          <div className="text-ink mt-0.5">{presetLine(preset)}</div>
          <div className="text-muted mt-0.5">Your role and markets decide what Lighthouse work shows here{work ? '' : ' (turn Lighthouse work on below to see it)'}. Ask your manager to change them. Your areas and sources stay yours.</div>
        </div>
      ) : null}
      {canPresets && !first ? <button type="button" className={CHIP + ' w-full justify-center'} onClick={() => setTeam(true)}><Users className="w-3.5 h-3.5" />Team presets: roles and markets</button> : null}
      <div><div className={LABEL + ' mb-1'}>1. Name it</div><input value={name} onChange={e => setName(e.target.value)} className={FIELD} aria-label="Board name" /></div>
      <div>
        <div className="flex items-center justify-between mb-1"><div className={LABEL}>2. Your areas</div>
          <button type="button" className={CHIP + ' h-7'} onClick={suggest} disabled={suggesting}>{suggesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}Suggest from my role</button></div>
        <p className="text-[12px] text-muted mb-1.5">{hint || 'The parts of your work you want to filter by. Pick some or type your own.'}</p>
        <AreasEditor value={areas} onChange={setAreas} />
      </div>
      <div className="space-y-2">
        <div className={LABEL}>3. What becomes a card</div>
        <p className="text-[12px] text-muted">Read only, every hour 7 AM to 7 PM. Nothing is sent, posted or changed for you.</p>
        <Toggle on={gmail} onChange={setGmail} label="Email" hint={hintOf('gmail')} />
        <Toggle on={slack} onChange={setSlack} label="Slack" hint={hintOf('slack')} />
        {slack ? (
          <div className="pl-3">
            <div className="text-[12px] text-muted mb-1">React with this to make a message a card:</div>
            <div className="flex flex-wrap gap-1.5">{SLACK_EMOJI_CHOICES.map(e => <button type="button" key={e} className={chip(emoji === e)} onClick={() => setEmoji(e)}>:{e}:</button>)}</div>
          </div>
        ) : null}
        <Toggle on={work} onChange={setWork} label="Lighthouse work" hint={hintOf('work')} />
        {money.allowed ? <Toggle on={moneyOn} onChange={setMoneyOn} label="Revenue App" hint={hintOf('money')} />
          : <div className="rounded-lg border border-line p-3 text-[12px] text-muted"><span className="font-semibold text-ink">Revenue App</span> · not turned on for you. Jon decides who gets money data.</div>}
        {gmail || slack ? <Toggle on={summaries} onChange={setSummaries} label="Claude line on email and Slack cards" hint="Claude writes where each one stands and whose move it is. Never a guest name or a door code." /> : null}
      </div>
      <div className="space-y-2">
        <div className={LABEL}>4. Roll-over</div>
        <Toggle on={rollover} onChange={setRollover} label="Unfinished cards move to today" hint="A card past its date moves to today, so nothing goes stale quietly. Its first date is kept." />
      </div>
      {money.canSet ? (
        <div className="space-y-1.5 rounded-lg border border-line p-3">
          <div className={LABEL}>Money data on boards · only you see this</div>
          <p className="text-[12px] text-muted">Only these people can turn on the Revenue App source. Everyone else’s board never shows revenue, budget or profit, and their Claude lines leave money out. Saved as soon as you tap.</p>
          <div className="flex flex-wrap gap-1.5">{moneyPeople.map(e => <span key={e} className={CHIP}>{people.find(p => p.email === e)?.name || e}<button type="button" onClick={() => saveMoneyPeople(moneyPeople.filter(x => x !== e))} aria-label={'Remove ' + e} className="w-8 h-8 -my-1 -mr-2 inline-flex items-center justify-center rounded-md text-muted hover:text-ink"><X className="w-3.5 h-3.5" /></button></span>)}</div>
          <input value={who} onChange={e => setWho(e.target.value)} placeholder="Type a name to add someone" className={FIELD} aria-label="Add a person to the money list" />
          {whoMatches.length ? <div className="flex flex-wrap gap-1.5">{whoMatches.map(p => <button type="button" key={p.email} className={CHIP} onClick={() => { setWho(''); saveMoneyPeople([...moneyPeople, p.email]) }}><Plus className="w-3 h-3" />{p.name}</button>)}</div> : null}
        </div>
      ) : null}
      {err ? <div className="text-[12.5px] text-rose-700">{err}</div> : null}
      <div className="flex gap-2 justify-end">
        {needConnect ? <button className={BTN_DARK} disabled={busy} onClick={() => save(true)}><Mail className="w-3.5 h-3.5" />Save and connect Gmail</button>
          : <button className={BTN_DARK} disabled={busy} onClick={() => save(false)}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}{first ? 'Start my board' : 'Save'}</button>}
      </div>
    </Modal>
  )
}

export function SharedModal({ board, people, me, onClose, onSaved }: { board: Board | null; people: Person[]; me: string; onClose: () => void; onSaved: (gone: boolean, id?: string) => void }) {
  const [name, setName] = useState(board?.name || '')
  const [areas, setAreas] = useState<Area[]>(board?.areas || [])
  const [members, setMembers] = useState<string[]>(board?.members || [])
  const [who, setWho] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const matches = who.trim() ? people.filter(p => p.email !== me && !members.includes(p.email) && (p.name + ' ' + p.email).toLowerCase().includes(who.trim().toLowerCase())).slice(0, 6) : []
  const save = async () => {
    setBusy(true)
    const r = board ? await send('/api/boards', { action: 'update', id: board.id, name, areas, members }) : await send('/api/boards', { action: 'create', name, areas, members })
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'Could not save.'); return }
    onSaved(false, r.board?.id)
  }
  const remove = async () => {
    setBusy(true)
    const r = await send('/api/boards', { action: 'remove', id: board!.id })
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'Could not delete.'); return }
    onSaved(true)
  }
  return (
    <Modal title={board ? 'Board settings' : 'New shared board'} onClose={onClose}>
      <div><div className={LABEL + ' mb-1'}>Name</div><input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Leadership, Miami ops, Owner onboarding" className={FIELD} aria-label="Board name" /></div>
      <div>
        <div className={LABEL + ' mb-1'}>Shared with</div>
        <div className="flex flex-wrap gap-1.5 mb-1.5">{members.map(e => <span key={e} className={CHIP}>{people.find(p => p.email === e)?.name || e}<button onClick={() => setMembers(members.filter(x => x !== e))} aria-label={'Remove ' + e} className="w-8 h-8 -my-1 -mr-2 inline-flex items-center justify-center rounded-md text-muted hover:text-ink"><X className="w-3.5 h-3.5" /></button></span>)}</div>
        <input value={who} onChange={e => setWho(e.target.value)} placeholder="Type a name to share with someone" className={FIELD} aria-label="Add a person" />
        {matches.length ? <div className="flex flex-wrap gap-1.5 mt-1.5">{matches.map(p => <button key={p.email} className={CHIP} onClick={() => { setMembers([...members, p.email]); setWho('') }}><Plus className="w-3 h-3" />{p.name}</button>)}</div> : null}
        <p className="text-[12px] text-muted mt-1">Everyone here sees and edits the cards. Only you change the name, areas and who it is shared with.</p>
      </div>
      <div><div className={LABEL + ' mb-1'}>Areas</div><AreasEditor value={areas} onChange={setAreas} /></div>
      {err ? <div className="text-[12.5px] text-rose-700">{err}</div> : null}
      <div className="flex gap-2 justify-between">
        {board ? <ConfirmButton label="Delete board" yes="Yes, delete the board and its cards" disabled={busy} onYes={remove} icon={<Trash2 className="w-3.5 h-3.5" />} /> : <span />}
        <button className={BTN_DARK} disabled={busy || !name.trim()} onClick={save}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}{board ? 'Save' : 'Create'}</button>
      </div>
    </Modal>
  )
}
