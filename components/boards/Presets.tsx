'use client'
// TEAM PRESETS (Jon, 2026-12-12: "presets for different roles and different market areas"). Admins only, opened from the
// gear on their own My board. One row per active team member: a role and the markets, as buttons (never drop-downs,
// Jon's rule), Save per person, and whether they have a board yet. Saving makes the person's board if they have none.
// The rules are in lib/boards-presets-rules; the server side in lib/boards-presets.
import { useCallback, useEffect, useState } from 'react'
import { Check, Loader2, Search } from 'lucide-react'
import { MARKETS, PRESET_ROLES, marketsLabel, presetLine, roleDef, type Market, type Preset, type PresetRole } from '@/lib/boards-presets-rules'
import { marketLabel } from '@/lib/segments'
import { BTN_DARK, FIELD, LABEL, chip, send } from './shared'

type Row = { email: string; name: string; appRole: string | null; hasBoard: boolean; setupDone: boolean; preset: Preset | null }

function PersonRow({ row, onSaved }: { row: Row; onSaved: (r: Row) => void }) {
  const [role, setRole] = useState<PresetRole | ''>(row.preset?.role || '')
  const [markets, setMarkets] = useState<Market[]>(row.preset?.markets || [])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const dirty = role !== (row.preset?.role || '') || markets.join(',') !== (row.preset?.markets || []).join(',')
  const toggle = (m: Market) => setMarkets(cur => (cur.includes(m) ? cur.filter(x => x !== m) : MARKETS.filter(x => x === m || cur.includes(x))))
  const save = async () => {
    setErr(''); setMsg('')
    if (role && !markets.length) { setErr('Pick at least one market.'); return }
    setBusy(true)
    const r = await send('/api/boards', { action: 'preset', email: row.email, role, markets })
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'Could not save.'); return }
    setMsg(r.created ? 'Saved. Their board is made and fills on the next hourly run.' : r.changed ? 'Saved.' : 'Already set.')
    onSaved({ ...row, hasBoard: row.hasBoard || !!r.created || !!r.preset, setupDone: row.setupDone || !!r.preset, preset: r.preset || null })
  }
  return (
    <div className="rounded-lg border border-line p-3 space-y-2">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <div className="min-w-0"><div className="text-[13.5px] font-semibold text-ink truncate">{row.name}</div><div className="text-[11.5px] text-muted truncate">{row.email}</div></div>
        <div className="text-[11.5px] text-muted">{row.hasBoard ? (row.setupDone ? 'Has a board' : 'Board not set up') : 'No board yet'}</div>
      </div>
      {row.preset ? <div className="text-[12px] text-muted">Now: {presetLine(row.preset)}</div> : null}
      <div>
        <div className={LABEL + ' mb-1'}>Role</div>
        <div className="flex flex-wrap gap-1.5">
          {PRESET_ROLES.map(r => <button type="button" key={r.key} className={chip(role === r.key)} aria-pressed={role === r.key} title={r.hint} onClick={() => setRole(role === r.key ? '' : r.key)}>{r.label}</button>)}
        </div>
        {role ? <p className="text-[11.5px] text-muted mt-1">{roleDef(role)?.hint}</p> : null}
      </div>
      <div>
        <div className={LABEL + ' mb-1'}>Markets</div>
        <div className="flex flex-wrap gap-1.5">
          {MARKETS.map(m => <button type="button" key={m} className={chip(markets.includes(m))} aria-pressed={markets.includes(m)} onClick={() => toggle(m)}>{marketLabel(m)}</button>)}
          <button type="button" className={chip(markets.length === MARKETS.length)} aria-pressed={markets.length === MARKETS.length} onClick={() => setMarkets(markets.length === MARKETS.length ? [] : MARKETS.slice())}>All</button>
        </div>
      </div>
      {err ? <div className="text-[12px] text-rose-700">{err}</div> : msg ? <div className="text-[12px] text-emerald-700">{msg}</div> : null}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] text-muted">{role ? (roleDef(role)?.label + ' · ' + marketsLabel(markets)) : row.preset ? 'No role: saving clears the preset.' : 'No preset.'}</span>
        <button type="button" className={BTN_DARK} disabled={busy || !dirty} onClick={save}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}Save</button>
      </div>
    </div>
  )
}

/** The Team presets screen's body. The modal around it is the board settings modal's (components/boards/Settings). */
export function TeamPresets() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const load = useCallback(async () => {
    const r = await send('/api/boards', { action: 'presets' })
    if (!r.ok) { setErr(r.error || 'Could not load the team.'); return }
    setRows(Array.isArray(r.people) ? r.people : [])
  }, [])
  useEffect(() => { load() }, [load])
  if (err && !rows) return <div className="text-[12.5px] text-rose-700">{err}</div>
  if (!rows) return <div className="flex items-center gap-2 text-muted text-[13px]"><Loader2 className="w-4 h-4 animate-spin" /> Loading the team…</div>
  const shown = q.trim() ? rows.filter(r => (r.name + ' ' + r.email).toLowerCase().includes(q.trim().toLowerCase())) : rows
  return (
    <div className="space-y-3">
      <p className="text-[12.5px] text-muted">Give each person a role and their markets. Their My board then shows that work for those markets, rolled up one card per market a day, through the Lighthouse work source. They cannot change their own role or markets; they keep their own areas and sources. Saving makes a board for someone who has none.</p>
      <div className="relative">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person" className={FIELD + ' pl-8'} aria-label="Find a person" />
      </div>
      {shown.length ? shown.map(r => <PersonRow key={r.email} row={r} onSaved={n => setRows(cur => (cur || []).map(x => (x.email === n.email ? n : x)))} />) : <div className="text-[12.5px] text-muted">Nobody matches.</div>}
    </div>
  )
}
