'use client'
// THE TEACHING TARGET AND TEAMS — Settings → Eve → Voice (Jon, 2026-11-30: "This will be a KPI where
// the team will be required to teach Eve" · "CCS, Ops, Admin can teach Eve").
//
// Two things are set here and nowhere else: how many things a person is asked to teach her a week,
// and which Lighthouse role teaches for which of the three teams. The count itself is on the Learning
// tab on Today and on Scorecards → Teaching Eve; both read this setting (app_settings `eve_learning`).
// Rows of buttons, no drop-downs: one row a role, the team it counts for picked beside it.
import { useEffect, useState } from 'react'
import { Target, Save, Minus, Plus } from 'lucide-react'
import { LeanPick } from '@/components/lean'

type Team = 'ccs' | 'ops' | 'admin'
type Pick = Team | 'none'
type Role = { key: string; label: string; people: number; team: Team | null; missing?: boolean }
type Data = { ok: boolean; value: { target: number; roles: Record<Team, string[]> }; canEdit: boolean; roles: Role[]; people: Record<Team, number> }
const TEAMS: [Team, string][] = [['ccs', 'Customer Care'], ['ops', 'Ops'], ['admin', 'Admin']]
const OPTIONS: { v: Pick; label: string }[] = [...TEAMS.map(([v, label]) => ({ v: v as Pick, label })), { v: 'none', label: 'Not counted' }]

export function EveLearningSettings() {
  const [d, setD] = useState<Data | null>(null)
  const [target, setTarget] = useState(5)
  const [pick, setPick] = useState<Record<string, Pick>>({})
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  const take = (j: Data) => {
    setD(j); setTarget(j.value.target); setDirty(false)
    setPick(Object.fromEntries(j.roles.map(r => [r.key, (r.team || 'none') as Pick])))
  }
  useEffect(() => {
    fetch('/api/eve/learning-tab?settings=1', { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (!(j?.ok && j.value)) return
      take(j)
      // The card draws after its own read, so a link that names it (section=teaching) is scrolled to here.
      try { if (new URLSearchParams(window.location.search).get('section') === 'teaching') setTimeout(() => document.getElementById('eve-learning')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 150) } catch { /* no link */ }
    }).catch(() => {})
  }, [])

  async function save() {
    if (!d) return
    setBusy(true); setNote('')
    const roles: Record<Team, string[]> = { ccs: [], ops: [], admin: [] }
    for (const r of d.roles) { const p = pick[r.key]; if (p && p !== 'none') roles[p].push(r.key) }
    try {
      const r = await fetch('/api/eve/learning-tab', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'settings', value: { target, roles } }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j?.ok) { setNote(j?.error || `HTTP ${r.status}`); return }
      take(j); setNote('Saved.')
    } catch (e: any) { setNote(e?.message || 'could not save') } finally { setBusy(false) }
  }

  if (!d) return null
  const can = d.canEdit
  const n = d.people.ccs + d.people.ops + d.people.admin
  const step = (by: number) => { setTarget(t => Math.min(50, Math.max(1, t + by))); setDirty(true); setNote('') }
  return (
    <div className="bg-white border border-line rounded-2xl shadow-soft p-4 mb-4">
      <div className="flex items-center gap-2 mb-1"><Target size={15} className="text-brand-600" /><span className="text-sm font-semibold text-ink">Teaching target and teams</span></div>
      <p className="text-[12.5px] text-muted mb-3 max-w-2xl">
        Everyone on Customer Care, Ops and Admin is asked to teach Eve this many things a week, Monday to Sunday: an answer to one of her questions, a lesson, or a check of something she overheard.
        The count is on the <a href="/command?tab=learning" className="font-semibold text-brand-700 hover:underline">Learning tab on Today</a> and on <a href="/scoreboard?team=learning&period=week" className="font-semibold text-brand-700 hover:underline">Scorecards</a>.
      </p>

      <div className="flex items-center gap-2 flex-wrap mb-4">
        <span className="text-[12.5px] text-ink font-semibold">A person, a week</span>
        <div className="inline-flex items-center rounded-lg border border-line overflow-hidden">
          <button type="button" aria-label="One fewer" disabled={!can || target <= 1} onClick={() => step(-1)} className="px-2 py-1.5 text-muted hover:text-ink disabled:opacity-40"><Minus size={13} /></button>
          <span className="px-3 text-[14px] font-bold tabular-nums text-ink min-w-[2.5rem] text-center">{target}</span>
          <button type="button" aria-label="One more" disabled={!can || target >= 50} onClick={() => step(1)} className="px-2 py-1.5 text-muted hover:text-ink disabled:opacity-40"><Plus size={13} /></button>
        </div>
        <span className="text-[12px] text-muted">{dirty ? 'Save to see the new totals.' : `${n} people today, so ${n * target} a week: ${TEAMS.map(([k, label]) => `${label} ${d.people[k]}`).join(', ')}.`}</span>
      </div>

      <div className="text-[11px] uppercase tracking-wider text-muted font-semibold mb-1">Which role teaches for which team</div>
      <ul className="rounded-xl border border-line divide-y divide-line/70">
        {d.roles.map(r => (
          <li key={r.key} className="flex items-center gap-2 flex-wrap px-3 py-2">
            <span className="text-[13px] font-semibold text-ink min-w-[9rem]">{r.label}</span>
            <span className="text-[11.5px] text-muted tabular-nums min-w-[4.5rem]">{r.missing ? 'not in Roles any more' : r.people === 1 ? '1 person' : `${r.people} people`}</span>
            <div className="ml-auto">
              <LeanPick<Pick> size="sm" value={pick[r.key] || 'none'} disabled={!can} title={`The team ${r.label} teaches for`} options={OPTIONS}
                onPick={v => { setPick(p => ({ ...p, [r.key]: v })); setDirty(true); setNote('') }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="text-[11.5px] text-muted mt-2 max-w-2xl">A person with the app&apos;s admin flag always counts as Admin, whatever their role. &quot;Not counted&quot; means the role has no weekly target and does not see the Learning tab.</p>

      <div className="flex items-center gap-3 flex-wrap mt-3">
        {note ? <span className="text-[12px] text-muted">{note}</span> : null}
        {can ? (
          <button onClick={save} disabled={busy || !dirty} className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold bg-brand-600 text-white rounded-lg px-3 py-2 hover:bg-brand-700 disabled:opacity-50"><Save size={13} /> Save target and teams</button>
        ) : <span className="ml-auto text-[11.5px] text-muted">Only an admin can change this.</span>}
      </div>
    </div>
  )
}
