'use client'
// BUILDING RULES (migration 266; /api/faq/building-rules).
//   BuildingRules      the Property FAQ tab: pick a building or search all of them; editors add, change and retire rules.
//                      With a building picked: its onboarding steps in order, and who we email there.
//   HomeBuildingSteps  on the Onboarding page, under a home: those steps with what is done, one tap onto the to-dos, what is
//                      on file, and the first email to the building, ready to open in Gmail. Nothing is sent from here.
import { useEffect, useMemo, useState } from 'react'
import { LeanEmpty } from '@/components/lean'
import { APPLIES, CATEGORIES, gaps, matches, type RuleRow } from '@/lib/building-rules-shape'
import { ASK_ID, STAGES, buildSteps, cityKey, gmailLink, type Mail, type Profile, type Step } from '@/lib/building-steps'

const API = '/api/faq/building-rules'
const inp = 'rounded-lg border border-line bg-white px-2.5 py-2 text-[16px] sm:text-[13px] text-ink'
const small = 'text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white hover:bg-neutral-50 disabled:opacity-50'
const tidy = (b: string) => b === '906' || b === '3316' || b === '1587' ? 'Pompano ' + b : b
const Confirm = () => <span className="ml-2 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11.5px] font-semibold text-amber-800">To confirm</span>
function Source({ r }: { r: Pick<RuleRow, 'source' | 'source_link' | 'learned_on'> }) {
  if (!r.source && !r.learned_on) return null
  const on = r.learned_on ? new Date(r.learned_on + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''
  const text = [r.source, on].filter(Boolean).join(', ')
  return <span className="block text-[12px] text-muted">{r.source_link ? <a href={r.source_link} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-ink">{text}</a> : text}</span>
}

export function BuildingRules() {
  const [rows, setRows] = useState<RuleRow[] | null>(null), [profs, setProfs] = useState<Profile[]>([]), [canEdit, setCanEdit] = useState(false), [err, setErr] = useState(''), [said, setSaid] = useState('')
  const [building, setBuilding] = useState(''), [q, setQ] = useState(''), [edit, setEdit] = useState<Partial<RuleRow> | null>(null), [busy, setBusy] = useState(false)
  async function load() {
    try {
      const d = await fetch(API, { cache: 'no-store' }).then(r => r.json())
      setRows(d.rows || []); setProfs(d.profiles || []); setCanEdit(!!d.canEdit); setErr(d.ok ? '' : d.error || 'The rules could not be read.')
    } catch { setRows([]); setErr('The rules could not be read. Try again.') }
  }
  useEffect(() => { load(); setBuilding(new URLSearchParams(window.location.search).get('building') || '') }, [])
  const pick = (b: string) => { setBuilding(b); setEdit(null); const u = new URL(window.location.href); b ? u.searchParams.set('building', b) : u.searchParams.delete('building'); window.history.replaceState(null, '', u.toString()) }
  async function post(body: any) {
    setBusy(true); setErr(''); setSaid('')
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), d = await r.json().catch(() => ({}))
      if (!r.ok || !d.ok) { setErr(d.error || 'Could not save.'); return }
      if (d.scrubbed) setSaid('Saved. Something in it looked like a code or password, so it was taken out. Codes stay in the vault.')
      setEdit(null); await load()
      return true
    } catch { setErr('Could not save. Try again.') } finally { setBusy(false) }
  }
  const names = useMemo(() => Array.from(new Set((rows || []).map(r => r.building))).sort((a, b) => a.localeCompare(b)), [rows])
  const list = (rows || []).filter(r => (!building || r.building === building) && matches(r, q))
  const shown = names.filter(n => list.some(r => r.building === n))
  const missing = building && !q && rows ? gaps(rows.filter(r => r.building === building)) : []
  if (!rows) return <LeanEmpty>Loading…</LeanEmpty>
  const prof = profs.find(p => p.building === building) || null, isCity = / \((city|county)\)$/.test(building)
  const plan = building && !q && !isCity ? buildSteps(rows.filter(r => r.building === building), rows.filter(r => r.building === cityKey(prof)), prof) : null
  const form = edit ? <Form edit={edit} setEdit={setEdit} names={names} busy={busy} post={post} /> : null
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Building" value={building} onChange={e => pick(e.target.value)} className={inp}>
          <option value="">All buildings</option>{building && !names.includes(building) ? <option value={building}>{tidy(building)}</option> : null}{names.map(n => <option key={n} value={n}>{tidy(n)}</option>)}
        </select>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search the rules, e.g. fob, insurance, pets" aria-label="Search the rules" className={inp + ' min-w-0 flex-1 basis-[200px]'} />
        {canEdit && !edit ? <button onClick={() => setEdit({ building, category: 'approval', applies_to: 'team', status: 'confirmed' })} className="text-[12.5px] font-semibold px-3 py-2 rounded-lg bg-neutral-900 text-white">Add a rule</button> : null}
      </div>
      {err ? <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">{err}</div> : null}
      {said ? <div role="status" className="rounded-lg border border-line bg-app px-3 py-2 text-[12.5px] text-ink">{said}</div> : null}
      {edit && !edit.id ? form : null}
      {!list.length && !err ? <LeanEmpty>{q ? 'No rule matches “' + q + '”.' : building ? 'Nothing saved for ' + tidy(building) + ' yet.' : 'No building rules saved yet.'}</LeanEmpty> : null}
      {plan ? <section className="rounded-2xl border border-line bg-white p-3 sm:p-4">
        <h2 className="text-[16px] font-bold text-ink">Bringing a new home on at {tidy(building)}</h2>
        {plan.steps.length ? <Stages steps={plan.steps} render={s => <StepText s={s} ask={plan.ask} />} /> : <p className="mt-1 text-[13.5px] text-muted">Nothing the building needs first.</p>}
        <Reach key={building} building={building} p={prof} canEdit={canEdit} busy={busy} post={post} />
      </section> : null}
      {shown.map(n => { const mine = list.filter(r => r.building === n); return (
        <section key={n} className="rounded-2xl border border-line bg-white p-3 sm:p-4">
          <h2 className="text-[16px] font-bold text-ink">{tidy(n)}</h2>
          {CATEGORIES.filter(c => mine.some(r => r.category === c[0])).map(([k, l]) => (
            <div key={k} className="mt-3"><h3 className="text-[12.5px] font-semibold text-muted">{l}</h3>
              <ul>{mine.filter(r => r.category === k).map(r => edit?.id === r.id ? <li key={r.id} className="py-2">{form}</li> : (
                <li key={r.id} className="flex items-start gap-3 border-b border-line/70 py-2 last:border-0">
                  <div className="min-w-0 flex-1 text-[14px] text-ink">{r.rule}{r.status === 'to_confirm' ? <Confirm /> : null}<Source r={r} /></div>
                  {canEdit ? <button onClick={() => setEdit(r)} aria-label={'Edit: ' + r.rule.slice(0, 60)} className={small}>Edit</button> : null}
                </li>))}</ul></div>))}
        </section>) })}
      {missing.length && !plan?.ask.length ? <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3 sm:p-4"><h2 className="text-[14px] font-bold text-ink">Not confirmed yet for {tidy(building)}</h2><ul className="mt-1 list-disc pl-5 text-[13.5px] text-ink">{missing.map(m => <li key={m.category} className="py-0.5">{m.ask}</li>)}</ul></section> : null}
    </div>
  )
}

function Form({ edit, setEdit, names, busy, post }: { edit: Partial<RuleRow>; setEdit: (e: Partial<RuleRow> | null) => void; names: string[]; busy: boolean; post: (b: any) => Promise<unknown> }) {
  const set = (p: Partial<RuleRow>) => setEdit({ ...edit, ...p }), lab = 'flex flex-col gap-0.5 text-[12px] text-muted'
  return (
    <form onSubmit={e => { e.preventDefault(); post({ action: 'save', ...edit }) }} className="space-y-2 rounded-2xl border border-line bg-app p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className={lab}>Building<input required list="brules-buildings" value={edit.building || ''} onChange={e => set({ building: e.target.value })} className={inp} /><datalist id="brules-buildings">{names.map(n => <option key={n} value={n} />)}</datalist></label>
        <label className={lab}>About<select value={edit.category} onChange={e => set({ category: e.target.value as RuleRow['category'] })} className={inp}>{CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={lab + ' sm:col-span-2'}>The rule (no door codes or passwords)<textarea required rows={3} maxLength={1200} value={edit.rule || ''} onChange={e => set({ rule: e.target.value })} className={inp} /></label>
        <label className={lab}>Who it is for<select value={edit.applies_to} onChange={e => set({ applies_to: e.target.value as RuleRow['applies_to'] })} className={inp}>{APPLIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={lab}>How sure are we<select value={edit.status} onChange={e => set({ status: e.target.value as RuleRow['status'] })} className={inp}><option value="confirmed">Confirmed</option><option value="to_confirm">To confirm</option></select></label>
        <label className={lab}>Where it came from<input maxLength={160} value={edit.source || ''} onChange={e => set({ source: e.target.value })} placeholder="e.g. Email from the building office" className={inp} /></label>
        <label className={lab}>Link (https)<input type="url" value={edit.source_link || ''} onChange={e => set({ source_link: e.target.value })} className={inp} /></label>
        <label className={lab}>Date we learned it<input type="date" value={edit.learned_on || ''} onChange={e => set({ learned_on: e.target.value })} className={inp} /></label>
        <label className="flex items-center gap-2 text-[13px] text-ink sm:self-end sm:py-2"><input type="checkbox" checked={!!edit.onboarding} onChange={e => set({ onboarding: e.target.checked })} /> Needed when a new home comes on here</label>
        {edit.onboarding ? <label className={lab + ' sm:col-span-2'}>To-do wording (short)<input maxLength={200} value={edit.todo || ''} onChange={e => set({ todo: e.target.value })} placeholder="e.g. Send the building the insurance certificate" className={inp} /></label> : null}
        {edit.onboarding ? <><label className={lab}>Who it goes to (a role, no email)<input maxLength={120} value={edit.send_to || ''} onChange={e => set({ send_to: e.target.value })} placeholder="e.g. The management office" className={inp} /></label>
          <label className={lab}>Days before the live date<input type="number" min={0} max={365} value={edit.lead_days ?? ''} onChange={e => set({ lead_days: e.target.value === '' ? null : Number(e.target.value) })} className={inp} /></label>
          <label className={lab + ' sm:col-span-2'}>Papers to send, separated by ;<input maxLength={400} value={edit.attach || ''} onChange={e => set({ attach: e.target.value })} placeholder="e.g. Signed management agreement; Insurance certificate" className={inp} /></label></> : null}
      </div>
      <div className="flex items-center gap-2">
        <button disabled={busy} className="text-[12.5px] font-semibold px-3 py-1.5 rounded-lg bg-neutral-900 text-white disabled:opacity-50">Save</button>
        <button type="button" onClick={() => setEdit(null)} className={small}>Cancel</button>
        {edit.id ? <button type="button" disabled={busy} onClick={() => post({ action: 'retire', id: edit.id })} className="ml-auto text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700">Remove</button> : null}
      </div>
    </form>
  )
}

/** The steps under their headings, numbered straight through. */
function Stages({ steps, render }: { steps: Step[]; render: (s: Step) => React.ReactNode }) {
  return <>{STAGES.map(st => { const mine = steps.filter(s => s.stage === st.key); return mine.length ? (
    <div key={st.key} className="mt-3"><h3 className="text-[12.5px] font-semibold text-muted">{st.title}</h3>
      <ol>{mine.map(s => <li key={s.id} className="flex items-start gap-3 border-b border-line/70 py-2 last:border-0"><span className="w-6 shrink-0 whitespace-nowrap text-right text-[14px] tabular-nums text-muted">{s.n}.</span>{render(s)}</li>)}</ol></div>) : null })}</>
}
function StepText({ s, ask }: { s: Step; ask: string[] }) {
  const facts = [s.send_to ? 'Goes to: ' + s.send_to : '', s.lead_days != null ? s.lead_days + ' days before the live date' : ''].filter(Boolean).join('. ')
  return (
    <div className="min-w-0 flex-1">
      <p className="text-[14px] font-medium text-ink">{s.title}{s.to_confirm ? <Confirm /> : null}</p>
      {s.id === ASK_ID ? <ul className="mt-0.5 list-disc pl-4 text-[12.5px] text-muted">{ask.map(a => <li key={a}>{a}</li>)}</ul> : null}
      {s.why ? <p className="text-[12.5px] text-muted">{s.why}</p> : null}
      {s.attach.length ? <p className="text-[12.5px] text-ink">To send: {s.attach.join(', ')}</p> : null}
      {facts ? <p className="text-[12.5px] text-ink">{facts}</p> : null}
      <Source r={{ source: s.source, source_link: s.source_link, learned_on: null }} />
    </div>)
}
/** Who we email at this building, and its city. */
function Reach({ building, p, canEdit, busy, post }: { building: string; p: Profile | null; canEdit: boolean; busy: boolean; post: (b: any) => Promise<unknown> }) {
  const [e, setE] = useState<Partial<Profile> | null>(null), lab = 'flex flex-col gap-0.5 text-[12px] text-muted'
  const f = (k: 'email_to' | 'email_cc' | 'greeting' | 'subject' | 'city', name: string, hint: string) => <label className={lab}>{name}<input value={e?.[k] || ''} onChange={x => setE({ ...e, [k]: x.target.value })} placeholder={hint} className={inp} /></label>
  return (
    <div className="mt-3 border-t border-line pt-3">
      <h3 className="text-[12.5px] font-semibold text-muted">How to email this building</h3>
      {e ? <form onSubmit={async x => { x.preventDefault(); if (await post({ action: 'profile', ...e, building })) setE(null) }} className="mt-1 space-y-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{f('email_to', 'To', 'office@example.com')}{f('email_cc', 'Also copy at the building', '')}{f('greeting', 'Greeting', 'Hello')}{f('subject', 'Subject ({home} is filled in)', '{home}: Stay Hospitality is the new manager')}{f('city', 'City, for its license rules', 'Miami')}
          <label className="flex items-center gap-2 text-[13px] text-ink sm:self-end sm:py-2"><input type="checkbox" checked={!!e.own_licenses} onChange={x => setE({ ...e, own_licenses: x.target.checked })} /> The building’s own rules already list the city’s licenses</label></div>
        <button disabled={busy} className="text-[12.5px] font-semibold px-3 py-1.5 rounded-lg bg-neutral-900 text-white disabled:opacity-50">Save</button> <button type="button" onClick={() => setE(null)} className={small}>Cancel</button>
      </form> : <div className="flex items-start gap-3"><p className="min-w-0 flex-1 break-words text-[13.5px] text-ink">{p?.email_to ? <>{p.email_to}{p.email_cc ? <span className="text-muted">, copying {p.email_cc}</span> : null}</> : <span className="text-muted">No email on file yet.</span>}{p?.city ? <span className="block text-[12.5px] text-muted">City: {p.city}</span> : null}</p>
        {canEdit ? <button type="button" onClick={() => setE(p || {})} className={small}>{p ? 'Edit' : 'Add'}</button> : null}</div>}
    </div>)
}

type HomeStep = Step & { todo?: 'open' | 'done' }
type HomePlan = { building: string | null; rules: number; steps: HomeStep[]; ask: string[]; mail: Mail; files: { type: string; home: string | null; expires_on: string | null; status: string; link: string | null }[] }
const day = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
/** `todos` = the home's to-dos as this page shows them, so a tick here updates the count. `onAdd` is missing when to-dos are not theirs to change. */
export function HomeBuildingSteps({ row, home, todos, onAdd }: { row: string; home: string; todos: { title: string; status: string }[]; onAdd?: (ids: string[]) => Promise<void> }) {
  const [d, setD] = useState<HomePlan | null>(null), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [mail, setMail] = useState(false), [copied, setCopied] = useState(false)
  // Read again when the home's to-dos change (one added, ticked or reopened).
  const seen = todos.map(t => t.status[0] + t.title).join('|')
  useEffect(() => { setD(null); setMail(false); setErr('') }, [row])
  useEffect(() => { let live = true; fetch('/api/owner-onboarding/building-steps?row=' + row, { cache: 'no-store' }).then(r => r.json()).then(j => { if (!live) return; if (j?.ok) setD(j); else if (j?.error) setErr(j.error) }).catch(() => { if (live) setErr('The building’s steps could not be read. Refresh to try again.') }); return () => { live = false } }, [row, seen])
  if (!d) return err ? <p role="alert" className="mt-4 text-[12.5px] text-rose-700">{err}</p> : null
  // A to-do someone wrote with the same words counts as the step.
  const state = (s: HomeStep) => s.todo || (todos.find(t => t.title === s.title)?.status as HomeStep['todo'])
  const left = d.steps.filter(s => !state(s)), done = d.steps.filter(s => state(s) === 'done').length, where = d.building ? tidy(d.building) : home
  const add = async (key: string, ids: string[]) => { if (!onAdd) return; setBusy(key); setErr(''); try { await onAdd(ids) } catch (e: any) { setErr(e?.message || 'That could not be added. Try again.') } setBusy('') }
  const text = 'To: ' + d.mail.to.join(', ') + '\nCc: ' + d.mail.cc.join(', ') + '\nSubject: ' + d.mail.subject + '\n\n' + d.mail.body
  if (!d.steps.length) return d.rules ? <p className="mt-4 text-[13.5px] text-muted">{where}: nothing the building needs first.</p> : null
  return (
    <details className="mt-4 border-t border-line pt-1">
      <summary className="min-h-[44px] cursor-pointer py-2.5 text-[14px] font-semibold text-ink">Building steps, {where} <span className="text-[13px] font-normal text-muted">{done} of {d.steps.length} done</span></summary>
      {err ? <p role="alert" className="text-[12.5px] text-rose-700">{err}</p> : null}
      <div className="flex flex-wrap gap-2 pt-1">
        {onAdd && left.length ? <button type="button" disabled={!!busy} onClick={() => add('all', left.map(s => s.id))} className="min-h-[40px] rounded-lg bg-ink px-3 text-[13px] font-semibold text-white disabled:opacity-50">{busy === 'all' ? 'Adding…' : left.length === d.steps.length ? 'Add these steps to the to-dos' : 'Add the other ' + left.length + ' to the to-dos'}</button> : null}
        {d.ask.length || d.mail.attach.length || d.mail.to.length ? <button type="button" aria-expanded={mail} onClick={() => setMail(m => !m)} className={small + ' min-h-[40px]'}>{mail ? 'Hide the email' : 'Email the building'}</button> : null}
      </div>
      {mail ? <div className="mt-2 rounded-xl border border-line bg-app p-3 text-[13px] text-ink">
        <p className="break-words"><b>To:</b> {d.mail.to.join(', ') || <span className="text-amber-800">No email on file for this building yet</span>}</p>
        {d.mail.cc.length ? <p className="break-words"><b>Cc:</b> {d.mail.cc.join(', ')}</p> : null}
        <p><b>Subject:</b> {d.mail.subject}</p><p className="mt-2 whitespace-pre-wrap">{d.mail.body}</p>
        {d.mail.attach.length ? <p className="mt-2 text-[12.5px] text-muted">Attach before sending: {d.mail.attach.join(', ')}.</p> : null}
        <div className="mt-2 flex flex-wrap gap-2"><a href={gmailLink(d.mail)} target="_blank" rel="noreferrer noopener" className={small}>Open in Gmail</a><button type="button" onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => setErr('Could not copy.'))} className={small}>{copied ? 'Copied' : 'Copy'}</button></div>
      </div> : null}
      <Stages steps={d.steps} render={s => { const st = state(s); return <><StepText s={s} ask={d.ask} />
        {st ? <span className={'shrink-0 py-1.5 text-[12.5px] ' + (st === 'done' ? 'font-semibold text-emerald-700' : 'text-muted')}>{st === 'done' ? 'Done' : 'On the to-dos'}</span> : onAdd ? <button type="button" disabled={!!busy} aria-label={'Add to the to-dos: ' + s.title} onClick={() => add(s.id, [s.id])} className={small + ' min-h-[36px] shrink-0'}>{busy === s.id ? 'Adding…' : 'Add to-do'}</button> : null}</> }} />
      <h4 className="mt-3 text-[12.5px] font-semibold text-muted">Licenses and insurance on file</h4>
      {d.files.length ? <ul>{d.files.map((x, i) => <li key={i} className="py-1 text-[13.5px] text-ink">{x.link ? <a href={x.link} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">{x.type}</a> : x.type}{x.home ? ', ' + x.home : ''}<span className={x.status === 'expired' ? 'text-rose-700' : x.status === 'renew' ? 'text-amber-800' : 'text-muted'}>{x.expires_on ? (x.status === 'expired' ? ', expired ' : ', expires ') + day(x.expires_on) : ', no expiry date'}</span></li>)}</ul> : <p className="text-[13px] text-muted">Nothing saved yet. Add them on the Property FAQ, under Licenses.</p>}
      {d.building ? <a href={'/faq?view=rules&building=' + encodeURIComponent(d.building)} className="inline-block py-2 text-[13px] font-semibold text-ink underline underline-offset-4">See all the rules for {where}</a> : null}
    </details>
  )
}
