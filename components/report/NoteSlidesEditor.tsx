'use client'
// OWNER NOTES SLIDES, ON THE REPORT BUILDER (Jon, 2026-12-16). The pages an owner review can carry
// after its numbers — "Highlights", "What we fixed", "Plan for the season", "Open items and next
// steps" — written here, on /reports, as a title and a short body each. Plain text: a line starting
// with "-" is a bullet, a blank line starts a new paragraph. Shape and cleaning: lib/report-notes.
//
// Two places use it: the New report form (the slides go to /api/reports/generate as noteSlides) and
// the Owner notes button on an existing review (NoteSlidesPanel below, which saves them into the
// report's content.noteSlides through PUT /api/reports — no migration, the same JSON as every other
// report setting).
import { useEffect, useState } from 'react'
import { Loader2, Plus, Trash2, ArrowUp, ArrowDown, X } from 'lucide-react'
import { NOTE_PRESETS, MAX_NOTE_SLIDES, MAX_NOTE_TITLE, MAX_NOTE_BODY, cleanNoteSlides, newNoteSlide, type NoteSlide } from '@/lib/report-notes'

export function NoteSlidesEditor({ value, onChange }: { value: NoteSlide[]; onChange: (next: NoteSlide[]) => void }) {
  const list = Array.isArray(value) ? value : []
  const set = (i: number, patch: Partial<NoteSlide>) => onChange(list.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= list.length) return
    const next = list.slice()
    const tmp = next[i]; next[i] = next[j]; next[j] = tmp
    onChange(next)
  }
  const used = list.map(s => s.title)
  return (
    <div>
      {list.map((s, i) => (
        <div key={s.id} className="mb-2 rounded-xl border border-line bg-white p-3">
          <div className="flex items-center gap-2">
            <input value={s.title} maxLength={MAX_NOTE_TITLE} onChange={e => set(i, { title: e.target.value })} placeholder="Slide title, e.g. Highlights"
              aria-label="Notes slide title" className="flex-1 min-w-0 rounded-lg border border-line px-2.5 py-1.5 text-[13px] font-semibold text-ink" />
            <button type="button" onClick={() => move(i, -1)} disabled={i === 0} title="Earlier" aria-label="Move earlier" className="rounded-lg border border-line w-7 h-7 inline-flex items-center justify-center text-muted hover:text-ink disabled:opacity-30"><ArrowUp size={13} /></button>
            <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} title="Later" aria-label="Move later" className="rounded-lg border border-line w-7 h-7 inline-flex items-center justify-center text-muted hover:text-ink disabled:opacity-30"><ArrowDown size={13} /></button>
            <button type="button" onClick={() => onChange(list.filter((_, j) => j !== i))} title="Remove this slide" aria-label="Remove this slide" className="rounded-lg border border-line w-7 h-7 inline-flex items-center justify-center text-muted hover:text-rose-600"><Trash2 size={13} /></button>
          </div>
          <textarea value={s.body} maxLength={MAX_NOTE_BODY} onChange={e => set(i, { body: e.target.value })} rows={4}
            placeholder={(NOTE_PRESETS.find(p => p.title === s.title) || NOTE_PRESETS[0]).hint}
            aria-label="Notes slide text" className="mt-2 block w-full rounded-lg border border-line px-2.5 py-2 text-[13px] leading-relaxed text-ink" />
        </div>
      ))}
      {list.length < MAX_NOTE_SLIDES && (
        <div className="flex flex-wrap items-center gap-1.5">
          {NOTE_PRESETS.filter(p => used.indexOf(p.title) < 0).map(p => (
            <button key={p.title} type="button" onClick={() => onChange([...list, newNoteSlide(list, p.title)])}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1 text-[12px] font-semibold text-ink hover:border-brand-300">
              <Plus size={12} /> {p.title}
            </button>
          ))}
          <button type="button" onClick={() => onChange([...list, newNoteSlide(list, '')])}
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-line bg-white px-3 py-1 text-[12px] font-semibold text-muted hover:text-ink">
            <Plus size={12} /> Blank slide
          </button>
        </div>
      )}
      <p className="mt-1.5 text-[11.5px] text-muted">Plain text. Start a line with - for a bullet; leave a blank line between paragraphs. Shown after the snapshot.</p>
    </div>
  )
}

/** The Owner notes panel for an existing review on /reports: load, edit, save into content.noteSlides. */
export function NoteSlidesPanel({ report, onClose }: { report: { id: string; title?: string | null; scope_label?: string | null; code: string }; onClose: () => void }) {
  const [slides, setSlides] = useState<NoteSlide[] | null>(null)
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let off = false
    setSlides(null); setMsg('')
    fetch('/api/reports?id=' + encodeURIComponent(report.id), { cache: 'no-store' })
      .then(r => r.json())
      .then(d => { if (!off) setSlides(cleanNoteSlides(d?.report?.content?.noteSlides)) })
      .catch(() => { if (!off) { setSlides([]); setMsg('Could not load this report.') } })
    return () => { off = true }
  }, [report.id])

  async function save() {
    setSaving(true); setMsg('')
    try {
      // Read the content fresh and change ONLY noteSlides, so an edit made on the deck since this
      // panel opened is not overwritten with an older copy.
      const cur = await fetch('/api/reports?id=' + encodeURIComponent(report.id), { cache: 'no-store' }).then(r => r.json())
      const content = cur?.report?.content
      if (!content || typeof content !== 'object') { setMsg('Could not load this report.'); setSaving(false); return }
      const clean = cleanNoteSlides(slides || [])
      // Stamped, so a deck that is open with older notes cannot put them back (lib/report-notes).
      const next = { ...content, noteSlides: clean, noteSlidesAt: new Date().toISOString() }
      const res = await fetch('/api/reports', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: report.id, content: next }) })
      const d = await res.json().catch(() => null)
      if (!res.ok || !d?.ok) setMsg(d?.message || d?.error || 'Could not save (' + res.status + ').')
      else { setSlides(clean); setMsg('Saved — ' + clean.length + ' notes slide' + (clean.length === 1 ? '' : 's') + ' on the report.') }
    } catch { setMsg('Could not save — no connection.') }
    setSaving(false)
  }

  return (
    <div className="rounded-2xl border border-line bg-app/40 p-4">
      <div className="flex items-center gap-2 mb-3">
        <p className="text-[13px] font-semibold text-ink flex-1 min-w-0 truncate">Owner notes · {report.scope_label || report.title}</p>
        <a href={'/r/' + report.code} target="_blank" rel="noreferrer" className="text-[12px] font-semibold text-brand-700 hover:underline">Open report</a>
        <button type="button" onClick={onClose} aria-label="Close" className="text-muted hover:text-ink"><X size={15} /></button>
      </div>
      {slides == null ? (
        <p className="text-[12.5px] text-muted"><Loader2 size={12} className="inline animate-spin mr-1.5" />Loading…</p>
      ) : (
        <>
          <NoteSlidesEditor value={slides} onChange={setSlides} />
          <div className="mt-3 flex items-center gap-3">
            <button type="button" onClick={save} disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 text-white text-[13px] font-semibold px-4 py-1.5 hover:bg-brand-700 disabled:opacity-50">
              {saving ? <Loader2 size={13} className="animate-spin" /> : null} Save notes
            </button>
            {msg && <span role="status" className="text-[12.5px] text-muted">{msg}</span>}
          </div>
        </>
      )}
    </div>
  )
}
