'use client'
// THE PORTAL STEP (Jon, 2026-12-21, Icon Brickell Tower 3: "instead of a notice. It's something that
// they have to complete in the link"). What sits behind a Front-desk notices row when the building
// takes registrations on its own site: the link, every detail with its own copy button, and the
// guest list, because Guesty only knows the name the booking was made in.
//
// This fills nothing in by itself. A person signs in to the portal and marks the row done after.
import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Copy, ExternalLink, KeyRound, Loader2, Settings } from 'lucide-react'
import { TASK_DONE, TASK_LABEL, type PortalField, type PortalTask } from '@/lib/portal-rules'

export type PortalInfo = { url: string; login?: string; task: PortalTask; note: string; fields: PortalField[]; names: string[]; guests: number | null }

const BTN = 'inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1 rounded-lg '
const QUIET = BTN + 'border border-line text-muted hover:text-ink'

export function PortalStep({ building, portal, done, canSave = true, onDone, onSaveNames, onSettings, onError }: {
  building: string; portal: PortalInfo; done: boolean; canSave?: boolean
  onDone: () => void; onSaveNames: (names: string) => Promise<boolean>; onSettings: () => void; onError: (m: string) => void
}) {
  const filed = portal.names.join('\n')
  const [names, setNames] = useState(filed)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState('')
  useEffect(() => { setNames(filed) }, [filed])

  const typed = names.split('\n').map(s => s.trim()).filter(Boolean)
  const dirty = typed.join('\n') !== filed
  const short = portal.guests != null && typed.length < portal.guests

  const copy = (key: string, text: string) => {
    navigator.clipboard.writeText(text)
      .then(() => { setCopied(key); setTimeout(() => setCopied(c => (c === key ? '' : c)), 1500) })
      .catch(() => onError('Could not copy.'))
  }
  const save = async () => { setSaving(true); try { await onSaveNames(names) } finally { setSaving(false) } }

  return (
    <div className={'rounded-xl border overflow-hidden ' + (done ? 'border-emerald-300' : 'border-line')}>
      <div className="px-3 py-2 bg-app border-b border-line flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{building} portal</span>
        <span className="flex-1" />
        {portal.url ? (
          <a href={portal.url} target="_blank" rel="noreferrer" className={BTN + 'bg-brand-600 text-white hover:bg-brand-700'}><ExternalLink size={12} /> Open the portal</a>
        ) : (
          <button onClick={onSettings} className={BTN + 'border border-amber-300 bg-amber-50 text-amber-800'} title="The owner can paste the portal link in Settings"><Settings size={12} /> No portal link yet</button>
        )}
      </div>

      {portal.login && !done && (
        <div className="px-3 py-1.5 border-b border-line text-[12.5px] text-muted flex items-start gap-1.5"><KeyRound size={13} className="mt-0.5 shrink-0" /> <span className="min-w-0 break-words">{portal.login}</span></div>
      )}

      {portal.note && !done && (
        <div className="px-3 py-2 border-b border-line text-[12.5px] text-amber-900 bg-amber-50 flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> <span>{portal.note}</span></div>
      )}

      <div className="divide-y divide-line">
        {portal.fields.map(f => (
          <div key={f.key} className="px-3 py-1.5 flex items-start gap-3 text-[12.5px]">
            <span className="w-[74px] shrink-0 text-muted pt-0.5">{f.label}</span>
            <span className="flex-1 min-w-0 whitespace-pre-wrap break-words text-ink font-semibold pt-0.5">{f.value}</span>
            <button onClick={() => copy(f.key, f.value)} className={QUIET} aria-label={'Copy ' + f.label.toLowerCase()}>{copied === f.key ? <Check size={12} /> : <Copy size={12} />} {copied === f.key ? 'Copied' : 'Copy'}</button>
          </div>
        ))}
      </div>

      {!done && portal.task !== 'remove' && (
        <div className="px-3 py-2 border-t border-line">
          <label className="block text-[12px] text-muted mb-1">
            Every guest staying, one full name per line{portal.guests != null ? ` · ${typed.length} of ${portal.guests} named` : ''}
          </label>
          <textarea value={names} onChange={e => setNames(e.target.value)} rows={Math.min(8, Math.max(2, typed.length + 1, portal.guests || 0))} disabled={!canSave}
            className="w-full rounded-lg border border-line px-2.5 py-1.5 text-[13px] bg-white" />
          {short && <p className="text-[12px] text-amber-800 mt-1">Guesty only has the name on the booking. Ask the guest for the others before you register them.</p>}
          {dirty && <button onClick={save} disabled={saving} className={BTN + 'mt-1.5 bg-ink text-white disabled:opacity-50'}>{saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Save names</button>}
        </div>
      )}

      <div className="px-3 py-2 border-t border-line flex items-center gap-2 flex-wrap">
        <button onClick={() => copy('all', portal.fields.map(f => f.label + ': ' + f.value.replace(/\n/g, ', ')).join('\n'))} className={QUIET}>{copied === 'all' ? <Check size={13} /> : <Copy size={13} />} {copied === 'all' ? 'Copied' : 'Copy everything'}</button>
        {!done && <button onClick={onDone} disabled={dirty} title={dirty ? 'Save the names first' : TASK_LABEL[portal.task] + ', then record it here'} className={BTN + 'border border-emerald-300 text-emerald-700 hover:bg-emerald-50 disabled:opacity-50'}><Check size={13} /> {TASK_DONE[portal.task]}</button>}
        {!done && <span className="text-[11px] text-muted">Nothing is emailed to this building.</span>}
      </div>
    </div>
  )
}
