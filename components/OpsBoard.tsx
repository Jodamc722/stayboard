'use client'
// THE OPS BOARD (app/ops-board). Today · Matrix · Reminders. Rules: lib/ops-board-rules.ts; server: lib/ops-board.ts.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Loader2, Plus, X } from 'lucide-react'
import { WEEKDAY, isLate, type Duty, type Run } from '@/lib/ops-board-rules'

type Data = { ok: boolean; ready: boolean; day: string; duties: Duty[]; runs: (Run & { note?: string | null })[]; upcoming: Run[]; reminders: { on: boolean; dryRun: boolean; channel: string | null; lastRun: string | null; log: { at: string; line: string }[] } }
const BTN = 'inline-flex items-center gap-1 rounded-lg px-2.5 min-h-[32px] text-[12.5px] font-semibold'
const hm = (iso?: string | null) => { if (!iso) return ''; try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return '' } }
const cadenceText = (d: Duty) => d.cadence === 'daily' ? 'Daily' : d.cadence === 'weekly' ? 'Weekly, ' + WEEKDAY[d.weekday ?? 0] : 'As needed'
const BLANK = { task: '', cadence: 'daily', weekday: 2, due_time: '09:00', owner_name: '', owner_email: '', backup_name: '', backup_email: '', tool: '', done_when: '' }

export function OpsBoard({ canTick, canEdit, isOwner }: { canTick: boolean; canEdit: boolean; isOwner: boolean }) {
  const [tab, setTab] = useState<'today' | 'matrix' | 'reminders'>('today')
  const [d, setD] = useState<Data | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [edit, setEdit] = useState<any | null>(null)
  const load = useCallback(() => fetch('/api/ops-board', { cache: 'no-store' }).then(r => r.json()).then(setD).catch(() => setErr('Could not read the board.')), [])
  useEffect(() => { load(); const id = setInterval(load, 60_000); return () => clearInterval(id) }, [load])
  const post = async (body: any, key: string) => {
    setBusy(key); setErr('')
    try { const j = await fetch('/api/ops-board', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()); if (!j.ok) setErr(j.error || 'Not saved.'); await load(); return j } finally { setBusy('') }
  }
  const byId = useMemo(() => new Map((d?.duties || []).map(x => [x.id, x])), [d])
  const now = Date.now()
  const groups = useMemo(() => {
    const m = new Map<string, (Run & { note?: string | null })[]>()
    for (const r of d?.runs || []) { const k = byId.get(r.duty_id)?.owner_name || 'Owner TBD'; m.set(k, [...(m.get(k) || []), r]) }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [d, byId])

  if (!d) return <div className="p-6 text-[13px] text-muted">{err || 'Reading the board…'}</div>
  if (!d.ready) return <div className="p-6 text-[13px] text-muted">The Ops board needs migration 202 before it can be used.</div>
  const open = d.runs.filter(r => !r.done_at).length, late = d.runs.filter(r => isLate(r, now)).length

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-5 py-4 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="text-[18px] font-bold text-ink">Ops board</h1>
        <span className="text-[12.5px] text-muted">{d.runs.length - open} of {d.runs.length} done today{late ? ` · ${late} late` : ''}</span>
        <div className="ml-auto flex gap-1" role="tablist">
          {(['today', 'matrix', 'reminders'] as const).map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={'rounded-full px-3 py-1 text-[12.5px] font-semibold border ' + (tab === t ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink')}>{t === 'today' ? 'Today' : t === 'matrix' ? 'Matrix' : 'Reminders'}</button>)}
        </div>
      </div>
      {err && <p className="text-[12.5px] text-rose-700">{err}</p>}

      {tab === 'today' && <div className="space-y-3">
        {!groups.length && <p className="text-[13px] text-muted">Nothing due today. Add duties on the Matrix tab.</p>}
        {groups.map(([who, rows]) => <section key={who} className="rounded-2xl border border-line bg-white">
          <h2 className="px-3 py-2 border-b border-line text-[13px] font-bold text-ink">{who} <span className="font-normal text-muted">{rows.filter(r => !r.done_at).length} open</span></h2>
          <ul className="divide-y divide-line/70">{rows.map(r => { const du = byId.get(r.duty_id); const lt = isLate(r, now); return (
            <li key={r.id} className="px-3 py-2 flex items-start gap-3">
              <button disabled={!canTick || busy === r.id} onClick={() => post({ op: 'tick', runId: r.id, done: !r.done_at }, r.id)} aria-label={r.done_at ? 'Mark not done' : 'Mark done'} className={'mt-0.5 h-6 w-6 shrink-0 rounded-md border grid place-items-center ' + (r.done_at ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-line bg-white')}>{busy === r.id ? <Loader2 size={12} className="animate-spin" /> : r.done_at ? <Check size={14} /> : null}</button>
              <div className="min-w-0 flex-1">
                <div className={'text-[13.5px] font-semibold ' + (r.done_at ? 'text-muted line-through' : 'text-ink')}>{du?.task}</div>
                <div className="text-[12px] text-muted">{[r.due_at ? 'by ' + hm(r.due_at) : '', du?.done_when ? 'Done when: ' + du.done_when : '', du?.tool || '', du?.backup_name ? 'Backup ' + du.backup_name : ''].filter(Boolean).join(' · ')}</div>
                {r.done_at && <div className="text-[11.5px] text-emerald-700">Done {hm(r.done_at)} by {String(r.done_by || '').split('@')[0]}</div>}
              </div>
              {lt && <span className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-bold bg-rose-700 text-white">LATE</span>}
            </li>) })}</ul>
        </section>)}
        {d.upcoming.length > 0 && <section className="rounded-2xl border border-line bg-white p-3">
          <h2 className="text-[13px] font-bold text-ink mb-1">Coming up</h2>
          <ul className="text-[12.5px] text-ink space-y-0.5">{d.upcoming.map(r => <li key={r.id}>{WEEKDAY[new Date(r.day + 'T12:00:00Z').getUTCDay()]} {hm(r.due_at)} · {byId.get(r.duty_id)?.task} · {byId.get(r.duty_id)?.owner_name || 'Owner TBD'}</li>)}</ul>
        </section>}
      </div>}

      {tab === 'matrix' && <section className="rounded-2xl border border-line bg-white overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead><tr className="text-left text-muted border-b border-line">{['Task', 'How often', 'Due', 'Owner', 'Backup', 'Tool', 'Done when', ''].map(h => <th key={h} className="px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{d.duties.filter(x => x.active).map(x => <tr key={x.id} className="border-b border-line/70 align-top">
            <td className="px-2 py-1.5 font-semibold text-ink">{x.task}</td><td className="px-2 py-1.5">{cadenceText(x)}</td><td className="px-2 py-1.5">{x.due_time ? String(x.due_time).slice(0, 5) : ''}</td>
            <td className="px-2 py-1.5">{x.owner_name || 'Owner TBD'}</td><td className="px-2 py-1.5">{x.backup_name || ''}</td><td className="px-2 py-1.5">{x.tool || ''}</td><td className="px-2 py-1.5">{x.done_when || ''}</td>
            <td className="px-2 py-1.5 whitespace-nowrap">{canEdit && <><button onClick={() => setEdit({ ...x, due_time: x.due_time ? String(x.due_time).slice(0, 5) : '' })} className="text-brand-700 font-semibold">Edit</button>{' '}<button onClick={() => window.confirm('Take "' + x.task + '" off the board?') && post({ op: 'retire', id: x.id }, 'retire')} className="text-muted">Retire</button></>}</td>
          </tr>)}</tbody>
        </table>
        {canEdit && <div className="p-2"><button onClick={() => setEdit({ ...BLANK })} className={BTN + ' border border-line bg-white text-ink'}><Plus size={13} /> Add a duty</button></div>}
        {!canEdit && <p className="p-2 text-[12px] text-muted">Only Jon and admins change the matrix.</p>}
      </section>}

      {tab === 'reminders' && <section className="rounded-2xl border border-line bg-white p-3 space-y-2">
        <p className="text-[13px] text-ink">Reminders are <b>{!d.reminders.on ? 'off' : d.reminders.dryRun ? 'in dry run' : 'on'}</b>. {d.reminders.dryRun || !d.reminders.on ? 'Nothing is sent to Slack; the log shows what would go.' : 'Messages go through the Slack outbox (approval rules apply).'}</p>
        <p className="text-[12px] text-muted">Owner at the due time (weekly duties also the day before), the backup 2 hours later, the approvals room 4 hours later. Escalation room: {d.reminders.channel || 'not set'}.</p>
        {isOwner && <div className="flex gap-2 flex-wrap">
          <button onClick={() => post({ op: 'reminders', on: !d.reminders.on }, 'rem')} className={BTN + ' border border-line bg-white'}>{d.reminders.on ? 'Turn off' : 'Turn on'}</button>
          <button onClick={() => post({ op: 'reminders', dryRun: !d.reminders.dryRun }, 'rem')} className={BTN + ' border border-line bg-white'}>{d.reminders.dryRun ? 'Leave dry run (send for real)' : 'Back to dry run'}</button>
        </div>}
        <ul className="text-[12px] text-ink divide-y divide-line/70">{d.reminders.log.map((l, i) => <li key={i} className="py-1"><span className="text-muted">{hm(l.at)}</span> {l.line}</li>)}</ul>
        {!d.reminders.log.length && <p className="text-[12px] text-muted">Nothing logged yet.</p>}
      </section>}

      {edit && <div className="fixed inset-0 z-50 bg-black/30 grid place-items-center p-3" onClick={() => setEdit(null)}>
        <div className="w-full max-w-lg rounded-2xl bg-white p-4 space-y-2" onClick={e => e.stopPropagation()}>
          <div className="flex items-center"><h2 className="text-[15px] font-bold flex-1">{edit.id ? 'Edit duty' : 'Add a duty'}</h2><button onClick={() => setEdit(null)} aria-label="Close"><X size={16} /></button></div>
          {[['task', 'Task'], ['owner_name', 'Owner name'], ['owner_email', 'Owner email'], ['backup_name', 'Backup name'], ['backup_email', 'Backup email'], ['tool', 'Tool'], ['done_when', 'Done when']].map(([k, l]) => <label key={k} className="block text-[12px] text-muted">{l}<input value={edit[k] || ''} onChange={e => setEdit({ ...edit, [k]: e.target.value })} className="mt-0.5 w-full rounded-lg border border-line px-2 py-1.5 text-[13px] text-ink" /></label>)}
          <div className="flex gap-2">
            <label className="text-[12px] text-muted">How often<select value={edit.cadence} onChange={e => setEdit({ ...edit, cadence: e.target.value })} className="mt-0.5 block rounded-lg border border-line px-2 py-1.5 text-[13px] text-ink"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="as_needed">As needed</option></select></label>
            {edit.cadence === 'weekly' && <label className="text-[12px] text-muted">Day<select value={edit.weekday ?? 2} onChange={e => setEdit({ ...edit, weekday: Number(e.target.value) })} className="mt-0.5 block rounded-lg border border-line px-2 py-1.5 text-[13px] text-ink">{WEEKDAY.map((w, i) => <option key={w} value={i}>{w}</option>)}</select></label>}
            <label className="text-[12px] text-muted">Due (ET)<input type="time" value={edit.due_time || ''} onChange={e => setEdit({ ...edit, due_time: e.target.value })} className="mt-0.5 block rounded-lg border border-line px-2 py-1.5 text-[13px] text-ink" /></label>
          </div>
          <div className="flex justify-end"><button disabled={busy === 'save'} onClick={async () => { const j = await post({ op: 'save', ...edit }, 'save'); if (j?.ok) setEdit(null) }} className={BTN + ' bg-ink text-white'}>{busy === 'save' ? <Loader2 size={13} className="animate-spin" /> : null} Save</button></div>
        </div>
      </div>}
    </div>
  )
}
