'use client'
// BUILDING RULES (migration 266; /api/faq/building-rules).
//   BuildingRules      the Property FAQ tab: pick a building or search all of them; editors add, change and retire rules.
//   HomeBuildingRules  on the Onboarding page, under a home: what its building asked for last time, one tap onto the to-dos,
//                      and the standard questions this building has not answered yet.
import { useEffect, useMemo, useState } from 'react'
import { LeanEmpty } from '@/components/lean'
import { APPLIES, CATEGORIES, gaps, matches, todoText, type RuleRow } from '@/lib/building-rules-shape'

const API = '/api/faq/building-rules'
const inp = 'rounded-lg border border-line bg-white px-2.5 py-2 text-[16px] sm:text-[13px] text-ink'
const small = 'text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white hover:bg-neutral-50 disabled:opacity-50'
const tidy = (b: string) => b === '906' || b === '3316' || b === '1587' ? 'Pompano ' + b : b
const Confirm = () => <span className="ml-2 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11.5px] font-semibold text-amber-800">To confirm</span>
function Source({ r }: { r: RuleRow }) {
  if (!r.source && !r.learned_on) return null
  const on = r.learned_on ? new Date(r.learned_on + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''
  const text = [r.source, on].filter(Boolean).join(', ')
  return <span className="block text-[12px] text-muted">{r.source_link ? <a href={r.source_link} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-ink">{text}</a> : text}</span>
}

export function BuildingRules() {
  const [rows, setRows] = useState<RuleRow[] | null>(null), [canEdit, setCanEdit] = useState(false), [err, setErr] = useState(''), [said, setSaid] = useState('')
  const [building, setBuilding] = useState(''), [q, setQ] = useState(''), [edit, setEdit] = useState<Partial<RuleRow> | null>(null), [busy, setBusy] = useState(false)
  async function load() {
    try {
      const d = await fetch(API, { cache: 'no-store' }).then(r => r.json())
      setRows(d.rows || []); setCanEdit(!!d.canEdit); setErr(d.ok ? '' : d.error || 'The rules could not be read.')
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
    } catch { setErr('Could not save. Try again.') } finally { setBusy(false) }
  }
  const names = useMemo(() => Array.from(new Set((rows || []).map(r => r.building))).sort((a, b) => a.localeCompare(b)), [rows])
  const list = (rows || []).filter(r => (!building || r.building === building) && matches(r, q))
  const shown = names.filter(n => list.some(r => r.building === n))
  const missing = building && !q && rows ? gaps(rows.filter(r => r.building === building)) : []
  if (!rows) return <LeanEmpty>Loading…</LeanEmpty>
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
      {missing.length ? <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3 sm:p-4"><h2 className="text-[14px] font-bold text-ink">Not confirmed yet for {tidy(building)}</h2><ul className="mt-1 list-disc pl-5 text-[13.5px] text-ink">{missing.map(m => <li key={m.category} className="py-0.5">{m.ask}</li>)}</ul></section> : null}
    </div>
  )
}

function Form({ edit, setEdit, names, busy, post }: { edit: Partial<RuleRow>; setEdit: (e: Partial<RuleRow> | null) => void; names: string[]; busy: boolean; post: (b: any) => void }) {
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
      </div>
      <div className="flex items-center gap-2">
        <button disabled={busy} className="text-[12.5px] font-semibold px-3 py-1.5 rounded-lg bg-neutral-900 text-white disabled:opacity-50">Save</button>
        <button type="button" onClick={() => setEdit(null)} className={small}>Cancel</button>
        {edit.id ? <button type="button" disabled={busy} onClick={() => post({ action: 'retire', id: edit.id })} className="ml-auto text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700">Remove</button> : null}
      </div>
    </form>
  )
}

type HomeRules = { building: string | null; rows: RuleRow[]; ask: { category: string; ask: string }[] }
/** `titles` = the home's to-dos, so what is already on the list says so. `onAdd` is missing when to-dos are not theirs to change. */
export function HomeBuildingRules({ home, titles, onAdd }: { home: string; titles: string[]; onAdd?: (title: string) => Promise<void> }) {
  const [d, setD] = useState<HomeRules | null>(null), [busy, setBusy] = useState(''), [err, setErr] = useState('')
  useEffect(() => { let live = true; setD(null); setErr(''); fetch(API + '?home=' + encodeURIComponent(home), { cache: 'no-store' }).then(r => r.json()).then(j => { if (live && j?.ok) setD(j) }).catch(() => { /* the home still works without it */ }); return () => { live = false } }, [home])
  if (!d) return null
  // A question already on the list above (still to confirm) is not asked twice.
  const need = d.rows.filter(r => r.onboarding), known = d.rows.length > 0, ask = d.ask.filter(a => !need.some(r => r.category === a.category))
  if (!need.length && !ask.length) return known ? <p className="mt-4 text-[13.5px] text-muted">{d.rows.find(r => r.category === 'house')?.rule || 'Nothing the building needs first.'}</p> : null
  const line = (key: string, title: string, under: React.ReactNode, extra?: React.ReactNode) => { const on = titles.includes(title); return (
    <li key={key} className="flex items-start gap-3 border-b border-line/70 py-2 last:border-0">
      <div className="min-w-0 flex-1"><p className="text-[14px] font-medium text-ink">{title}{extra}</p>{under}</div>
      {on ? <span className="shrink-0 py-1.5 text-[12.5px] text-muted">On the to-dos</span> : onAdd ? <button type="button" disabled={!!busy} aria-label={'Add to the to-dos: ' + title} onClick={async () => { setBusy(key); setErr(''); try { await onAdd(title) } catch { setErr('That could not be added. Try again.') } setBusy('') }} className={small + ' min-h-[36px] shrink-0'}>{busy === key ? 'Adding…' : 'Add to-do'}</button> : null}
    </li>) }
  return (
    <details className="mt-4 border-t border-line pt-1">
      <summary className="min-h-[44px] cursor-pointer py-2.5 text-[14px] font-semibold text-ink">Building rules{d.building ? ', ' + tidy(d.building) : ''} <span className="text-[13px] font-normal text-muted">{need.length ? need.length + ' needed last time' : known ? '' : 'new building for us'}{ask.length ? (need.length || !known ? ', ' : '') + ask.length + ' to ask' : ''}</span></summary>
      {err ? <p role="alert" className="text-[12.5px] text-rose-700">{err}</p> : null}
      {need.length ? <><h4 className="mt-1 text-[12.5px] font-semibold text-muted">What this building needed before</h4><ul>{need.map(r => line(r.id, todoText(r), <>{r.todo ? <p className="text-[12.5px] text-muted">{r.rule}</p> : null}<Source r={r} /></>, r.status === 'to_confirm' ? <Confirm /> : null))}</ul></> : null}
      {ask.length ? <><h4 className="mt-3 text-[12.5px] font-semibold text-muted">Not on file yet, ask the building</h4><ul>{ask.map(a => line('ask-' + a.category, a.ask, null))}</ul></> : null}
      {known && d.building ? <a href={'/faq?view=rules&building=' + encodeURIComponent(d.building)} className="inline-block py-2 text-[13px] font-semibold text-ink underline underline-offset-4">See all {d.rows.length} rules for {tidy(d.building)}</a> : null}
    </details>
  )
}
