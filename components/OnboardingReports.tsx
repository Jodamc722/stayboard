'use client'
// THE ONBOARDING REPORT, FROM MADE TO APPROVED (Jon, 2026-12-29: "progressing some of that data gets ported into the
// Owner on boarding reports … once generated and approved they should be able to see it from their owner on board
// portal"). Two views of the same thing (/api/owner-onboarding/<code>/reports):
//   OnboardingReportsCard — on the owner's onboarding page: make it, connect one already made, update it, approve it
//   OnboardingReportBar   — along the bottom of the report itself, so it is approved while looking at it
// Nothing here emails an owner. The owner sees a report only after Jon approves it, in their own portal.
import { useCallback, useEffect, useState } from 'react'
import { Check, ExternalLink, FileText, Loader2, RefreshCw, Send, Undo2 } from 'lucide-react'
import type { TeamReport } from '@/lib/onboarding-reports'

type Loose = { id: string; code: string; title: string; createdAt: string }
type Data = { reports: TeamReport[]; loose: Loose[]; ready: boolean; canApprove: boolean; blocked: string }
type Act = 'refresh' | 'connect' | 'submit' | 'approve' | 'sendback' | 'takedown'

const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '')
const when = (iso: string) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

/** What a report's state says, in one tag. */
export function reportTag(r: Pick<TeamReport, 'state' | 'inPortal' | 'edited'>): { text: string; cls: string } {
  if (r.state === 'waiting') return { text: 'Waiting for approval', cls: 'border-amber-300 bg-amber-50 text-amber-800' }
  if (r.state === 'changes') return { text: 'Sent back', cls: 'border-rose-300 bg-rose-50 text-rose-700' }
  if (r.inPortal) return { text: r.edited ? 'In portal · edited since' : 'In portal', cls: 'border-emerald-300 bg-emerald-50 text-emerald-700' }
  return { text: 'Draft', cls: 'border-line bg-white text-muted' }
}

function useReports(code: string) {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const url = '/api/owner-onboarding/' + encodeURIComponent(code) + '/reports'
  const load = useCallback(async (): Promise<Data | null> => {
    const d = await fetch(url, { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (d?.ok) { setData(d); return d }
    setErr(d?.message || d?.error || 'The reports did not load. Check your connection.')
    return null
  }, [url])
  useEffect(() => { load() }, [load])
  async function act(action: Act, id: string, extra: Record<string, unknown> = {}): Promise<boolean> {
    setBusy(action + id); setErr('')
    const d = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id, ...extra }) }).then(r => r.json()).catch(() => null)
    setBusy('')
    if (d?.ok) { setData(d); return true }
    setErr(d?.message || d?.error || 'That did not save. Check your connection.')
    if (d?.changed) load()
    return false
  }
  return { data, err, setErr, busy, setBusy, load, act }
}

const btn = 'inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-[13px] font-semibold text-ink hover:border-ink disabled:opacity-50'
const main = 'inline-flex items-center gap-1.5 rounded-xl bg-ink px-3 py-2 text-[13px] font-semibold text-white disabled:opacity-50'

/** The buttons one report offers this person, the same in both places. `onRefreshed` runs after its progress changed. */
function Actions({ r, d, busy, act, onRefreshed, seen, unsaved }: { r: TeamReport; d: Data; busy: string; act: (a: Act, id: string, x?: Record<string, unknown>) => Promise<boolean>; onRefreshed?: () => void; seen: string; unsaved: boolean }) {
  const [note, setNote] = useState<string | null>(null)
  const on = (a: Act) => busy === a + r.id
  const spin = <Loader2 size={13} className="animate-spin" />
  const open = !r.inPortal || r.edited                       // there is something new to approve
  if (unsaved) return <p className="text-[12.5px] font-semibold text-amber-800">Save your changes first.</p>
  if (note !== null) return (
    <form className="flex w-full flex-wrap items-center gap-2" onSubmit={async e => { e.preventDefault(); if (await act('sendback', r.id, { note })) setNote(null) }}>
      <input autoFocus value={note} onChange={e => setNote(e.target.value)} maxLength={1000} placeholder="What needs changing?" aria-label="What needs changing" className="min-w-[200px] flex-1 rounded-xl border border-line bg-white px-3 py-2 text-[13px] text-ink" />
      <button type="submit" className={main} disabled={!note.trim() || !!busy}>{on('sendback') ? spin : <Undo2 size={13} />} Send back</button>
      <button type="button" className={btn} onClick={() => setNote(null)}>Cancel</button>
    </form>
  )
  return (
    <div className="flex flex-wrap items-center gap-2">
      {r.behind ? <button type="button" className={btn} disabled={!!busy} onClick={async () => { if (await act('refresh', r.id)) onRefreshed?.() }}>{on('refresh') ? spin : <RefreshCw size={13} />} Update progress</button> : null}
      {d.canApprove && open ? <button type="button" className={main} disabled={!!busy || !!d.blocked} title={d.blocked || undefined} onClick={() => { if (window.confirm('Show this report to the owner?\n\nIt appears in their portal right away, as it reads now. No email is sent.')) act('approve', r.id, { seen }) }}>{on('approve') ? spin : <Check size={13} />} {r.inPortal ? 'Approve the changes' : 'Approve for the portal'}</button> : null}
      {!d.canApprove && open && r.state !== 'waiting' ? <button type="button" className={main} disabled={!!busy} onClick={() => act('submit', r.id)}>{on('submit') ? spin : <Send size={13} />} Send to Jon for approval</button> : null}
      {d.canApprove && r.state === 'waiting' ? <button type="button" className={btn} disabled={!!busy} onClick={() => setNote('')}><Undo2 size={13} /> Send back</button> : null}
      {d.canApprove && r.inPortal ? <button type="button" className={btn} disabled={!!busy} onClick={() => { if (window.confirm('Take this report out of the owner’s portal? They will no longer see it.')) act('takedown', r.id) }}>{on('takedown') ? spin : null} Take out of the portal</button> : null}
    </div>
  )
}

const said = (r: TeamReport) => [
  r.inPortal ? 'In the owner’s portal since ' + day(r.approvedAt) + '.' : r.state === 'waiting' ? 'Sent for approval ' + when(r.at) + '.' : 'Made ' + day(r.createdAt) + '. The owner cannot see it.',
  r.inPortal && r.edited ? 'It was edited after that: the owner still sees the approved version.' : '',
  r.behind ? 'The onboarding has moved on since this report was updated.' : '',
].filter(Boolean).join(' ')

export function OnboardingReportsCard({ code, className = '' }: { code: string; className?: string }) {
  const { data: d, err, setErr, busy, setBusy, act } = useReports(code)
  async function make() {
    setBusy('make'); setErr('')
    const r = await fetch('/api/reports/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'onboarding', ooCode: code, listingIds: [] }) }).then(x => x.json()).catch(() => null)
    const c = r?.report?.code || r?.code
    if (r?.ok && c) { window.location.href = '/r/' + c; return }
    setBusy(''); setErr(r?.message || r?.error || 'The report was not made. Try again.')
  }
  return (
    <section id="oo-report" className={className}>
      <h2 className="font-sans font-semibold text-[18px] leading-tight text-ink mb-1">Onboarding report</h2>
      <p className="text-[12.5px] text-muted mb-3">Filled in from this page. The owner sees it in their portal once Jon approves it.</p>
      {!d && !err ? <Loader2 size={15} className="animate-spin text-muted" /> : null}
      {d && !d.ready ? <p className="text-[12.5px] text-muted">Approving reports is not switched on yet.</p> : null}
      {d?.ready ? (
        <div className="space-y-3">
          {d.reports.map(r => { const t = reportTag(r); return (
            <div key={r.id} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <a href={'/r/' + r.code} className="mr-auto text-[13.5px] font-semibold text-ink underline-offset-2 hover:underline">{r.title}</a>
                <span className={'rounded-md border px-1.5 py-px text-[11px] font-semibold ' + t.cls}>{t.text}</span>
              </div>
              <p className="mt-1 text-[12.5px] text-muted">{said(r)}</p>
              {r.state === 'changes' && r.note ? <p className="mt-1.5 text-[12.5px] text-ink"><b>Sent back:</b> {r.note}</p> : null}
              <div className="oo-noprint mt-2.5 flex flex-wrap items-center gap-2">
                <a href={'/r/' + r.code} className={btn}><FileText size={13} /> Open</a>
                {/* approving happens on the report itself, where it is being read */}
                {r.behind ? <button type="button" className={btn} disabled={!!busy} onClick={() => act('refresh', r.id)}>{busy === 'refresh' + r.id ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Update progress</button> : null}
              </div>
            </div>
          ) })}
          {d.loose.map(x => (
            <div key={x.id} className="rounded-xl border border-dashed border-line p-3">
              <p className="text-[13.5px] font-semibold text-ink"><a href={'/r/' + x.code} className="underline-offset-2 hover:underline">{x.title}</a></p>
              <p className="mt-0.5 text-[12.5px] text-muted">Made {day(x.createdAt)}, not connected to this onboarding. Connecting adds the progress and makes its link open for the team only.</p>
              <button type="button" className={btn + ' oo-noprint mt-2'} disabled={!!busy} onClick={() => act('connect', x.id)}>{busy === 'connect' + x.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Connect it</button>
            </div>
          ))}
          <button type="button" className={(d.reports.length || d.loose.length ? btn : main) + ' oo-noprint'} disabled={!!busy} onClick={make}>{busy === 'make' ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} {busy === 'make' ? 'Making the report…' : d.reports.length || d.loose.length ? 'Make a new one' : 'Make the onboarding report'}</button>
          {d.blocked ? <p className="text-[12.5px] text-amber-800">{d.blocked}</p> : null}
        </div>
      ) : null}
      {err ? <p role="alert" className="mt-2 text-[12.5px] text-rose-700">{err}</p> : null}
    </section>
  )
}

/** `version` = the report's updated_at as this page was loaded; a save made here moves it on (ReportView says so). It
 *  goes with every approval, so what is approved is what was on this screen, never somebody else's edit since. */
export function OnboardingReportBar({ code, id, version }: { code: string; id: string; version: string }) {
  const { data: d, err, busy, load, act } = useReports(code)
  const [seen, setSeen] = useState(version)
  const [unsaved, setUnsaved] = useState(false)
  useEffect(() => {
    const on = (e: Event) => {
      const x = (e as CustomEvent).detail || {}
      if (x.id !== id) return
      setUnsaved(!!x.unsaved)
      if (x.version) { setSeen(x.version); load() }
    }
    window.addEventListener('stay:report', on)
    return () => window.removeEventListener('stay:report', on)
  }, [id, load])
  const r = d?.reports.find(x => x.id === id)
  if (!d?.ready || !r) return err ? <p className="sb-noprint fixed bottom-3 left-3 z-40 rounded-xl border border-line bg-white px-3 py-2 text-[12.5px] text-rose-700">{err}</p> : null
  const t = reportTag(r)
  return (
    <>
      <style>{'body:has(.sb-present) .oo-bar{display:none}@media print{.oo-bar{display:none}}'}</style>
      <div style={{ height: 96 }} className="sb-noprint" />
      <div className="oo-bar sb-noprint fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 backdrop-blur" role="region" aria-label="Approval">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <div className="mr-auto min-w-0 max-w-[620px]">
            <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-ink"><span className={'rounded-md border px-1.5 py-px text-[11px] ' + t.cls}>{t.text}</span><a href={'/owner-onboarding/' + code + '#oo-report'} className="inline-flex items-center gap-1 underline underline-offset-2">Owner’s onboarding <ExternalLink size={11} /></a></p>
            <p className="mt-0.5 text-[12.5px] text-muted">{said(r)}</p>
            {r.state === 'changes' && r.note ? <p className="mt-0.5 text-[12.5px] text-ink"><b>Sent back:</b> {r.note}</p> : null}
            {d.blocked ? <p className="mt-0.5 text-[12.5px] text-amber-800">{d.blocked}</p> : null}
            {err ? <p role="alert" className="mt-0.5 text-[12.5px] text-rose-700">{err}</p> : null}
          </div>
          <Actions r={r} d={d} busy={busy} act={act} seen={seen} unsaved={unsaved} onRefreshed={() => window.location.reload()} />
        </div>
      </div>
    </>
  )
}
