'use client'
// THE OWNER LETTER, EDITED (lib/walk-letter LetterDoc; Jon, 2026-12-04: "make it easy to edit").
// Left: the letter as boxes, in the order the email reads. Who it goes to, the subject, the greeting
// and opening line, each new item (title, sentence, its photos: tap one to drop it, tap one from the
// walk to add it; up, down, take out), each open item (title, where it stands), what was fixed, the
// two closing lines. Right: the email exactly as it will arrive, redrawn as you type. Nothing leaves
// until "Save to Gmail draft"; the draft is then sent from the mailbox as before. "Start over" throws
// the typing away and drafts it again from the walk.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ExternalLink, Loader2, Plus, X } from 'lucide-react'
import { Tag } from '@/components/lean'
import { letterHtml, thumbUrl, type LetterDoc, type DocItem, type LetterSign } from '@/lib/walk-letter'

const inp = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink focus:outline-none focus:ring-2 focus:ring-ink/10'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'
const dark = 'rounded-lg bg-ink px-3.5 py-2 text-[13px] font-semibold text-white disabled:opacity-50'
const icon = 'inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-white text-muted hover:text-ink hover:border-ink/40 disabled:opacity-40'
const label = 'text-[11.5px] font-semibold text-muted'
const post = (body: Record<string, any>) => fetch('/api/walks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) })).catch(() => ({ ok: false, data: {} as any }))

type View = { code: string; programName: string; doc: LetterDoc; owners: string[]; bcc: string[]; listLink: string; walkLink: string; flags: string[]; state: 'sent' | 'draft' | 'none'; edited: boolean; sign: LetterSign }

function Section({ title, n, children, right }: { title: string; n?: number; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-white p-3 space-y-2">
      <div className="flex items-center gap-2"><h2 className="text-[13.5px] font-bold text-ink">{title}{n != null ? <span className="font-normal text-muted"> · {n}</span> : null}</h2><span className="ml-auto">{right}</span></div>
      {children}
    </section>
  )
}

export function WalkLetterEditor({ code }: { code: string }) {
  const [v, setV] = useState<View | null>(null)
  const [doc, setDoc] = useState<LetterDoc | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const [dirty, setDirty] = useState(false)
  const [toQ, setToQ] = useState('')
  const [askReset, setAskReset] = useState(false)

  const load = useCallback(() => {
    setErr('')
    fetch('/api/walks?letter=' + encodeURIComponent(code), { cache: 'no-store' }).then(async r => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => { if (ok && j.doc) { setV(j); setDoc(j.doc); setDirty(false) } else setErr(String(j?.error || 'This letter could not be opened.')) })
      .catch(() => setErr('This letter could not be opened.'))
  }, [code])
  useEffect(() => { load() }, [load])

  const edit = (patch: Partial<LetterDoc>) => { setDoc(d => (d ? { ...d, ...patch } : d)); setDirty(true); setMsg('') }
  const editFresh = (i: number, patch: Partial<DocItem>) => doc && edit({ fresh: doc.fresh.map((x, k) => (k === i ? { ...x, ...patch } : x)) })
  const move = <T,>(list: T[], i: number, by: number): T[] => { const j = i + by; if (j < 0 || j >= list.length) return list; const out = list.slice(); const t = out[i]; out[i] = out[j]; out[j] = t; return out }
  const addTo = () => { const e = toQ.trim().toLowerCase().replace(/[,;]+$/, ''); if (doc && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e) && doc.to.indexOf(e) < 0) edit({ to: doc.to.concat([e]) }); setToQ('') }

  const preview = useMemo(() => (doc && v ? letterHtml(doc, { listLink: v.listLink, sign: v.sign }) : ''), [doc, v])

  const save = async (draft: boolean) => {
    if (!doc) return
    setBusy(draft ? 'draft' : 'save'); setErr(''); setMsg('')
    const r = await post({ op: 'letter-save', code, doc, draft })
    setBusy('')
    if (!r.ok) { setErr(String(r.data?.error || 'That did not save. Try again.')); return }
    setDirty(false)
    setMsg(draft ? (r.data?.draft === 'created' ? 'Saved. A new draft is in Gmail Drafts.' : 'Saved. The Gmail draft is updated.') : 'Saved here. The Gmail draft is not changed yet.')
    if (draft) setV(x => (x ? { ...x, state: 'draft', edited: true } : x)); else setV(x => (x ? { ...x, edited: true } : x))
  }
  const reset = async () => { setBusy('reset'); const r = await post({ op: 'letter-reset', code }); setBusy(''); setAskReset(false); if (r.ok) { setMsg('Drafted again from the walk.'); load() } else setErr(String(r.data?.error || 'Could not start over.')) }

  if (err && !doc) return <p className="text-[13px] text-rose-700 px-1" role="alert">{err}</p>
  if (!doc || !v) return <p className="text-[13px] text-muted px-1"><Loader2 size={14} className="inline animate-spin mr-1" /> Opening the letter…</p>
  const sent = v.state === 'sent'

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[14px] font-bold text-ink">{v.programName}</span>
        {sent ? <Tag tone="emerald">sent to owners</Tag> : v.state === 'draft' ? <Tag tone="violet" title="It is in the mailbox's Gmail Drafts. Sending it from there is the approval.">in Gmail drafts</Tag> : <Tag>not in Gmail yet</Tag>}
        {dirty ? <Tag tone="amber">unsaved changes</Tag> : null}
        <span className="ml-auto flex items-center gap-2 flex-wrap">
          <a href={v.listLink} target="_blank" rel="noreferrer" className={ghost}>The owners&rsquo; live list <ExternalLink size={12} /></a>
          <a href={v.walkLink} target="_blank" rel="noreferrer" className={ghost}>The walk, line by line <ExternalLink size={12} /></a>
          {!sent ? <button type="button" className={ghost} onClick={() => save(false)} disabled={!!busy || !dirty}>{busy === 'save' ? 'Saving…' : 'Save'}</button> : null}
          {!sent ? <button type="button" className={dark} onClick={() => save(true)} disabled={!!busy}>{busy === 'draft' ? 'Saving…' : 'Save to Gmail draft'}</button> : null}
        </span>
      </div>
      {msg ? <p className="text-[12.5px] text-emerald-800 px-1">{msg} {v.state === 'draft' ? <a href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noreferrer" className="underline">Open Gmail drafts</a> : null}</p> : null}
      {err ? <p className="text-[12.5px] text-rose-700 px-1" role="alert">{err}</p> : null}
      {v.flags.length && !v.edited ? <ul className="text-[12.5px] text-amber-800 px-1 list-disc pl-5">{v.flags.map(f => <li key={f}>{f}</li>)}</ul> : null}

      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {/* ── the boxes ── */}
        <fieldset disabled={sent} className="space-y-3 min-w-0">
          <Section title="Who and what">
            <div>
              <div className={label}>To</div>
              <div className="flex gap-1.5 flex-wrap items-center mt-1">
                {doc.to.map(e => <span key={e} className="h-7 pl-2.5 pr-1 rounded-full border border-line bg-white text-ink text-[12px] font-semibold inline-flex items-center gap-1">{e}<button type="button" onClick={() => edit({ to: doc.to.filter(x => x !== e) })} className="h-5 w-5 inline-flex items-center justify-center rounded-full hover:bg-ink/10" aria-label={'Remove ' + e}><X size={11} /></button></span>)}
                <input value={toQ} onChange={e => setToQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ',' || e.key === ' ') { e.preventDefault(); addTo() } }} onBlur={addTo} placeholder="Add an address…" aria-label="Add a recipient" className="h-7 w-[190px] rounded-full border border-line px-2.5 text-[12px] outline-none focus:ring-2 focus:ring-ink/10" />
              </div>
              <p className="text-[11.5px] text-muted mt-1">{doc.to.length ? '' : 'Nobody yet. '}Blind copy: {v.bcc.length ? v.bcc.join(', ') : 'none'}.</p>
            </div>
            <div><div className={label}>Subject</div><input className={inp} value={doc.subject} onChange={e => edit({ subject: e.target.value })} aria-label="Subject" /></div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><div className={label}>Small line on top</div><input className={inp} value={doc.kicker} onChange={e => edit({ kicker: e.target.value })} aria-label="Small line on top" /></div>
              <div><div className={label}>Heading</div><input className={inp} value={doc.heading} onChange={e => edit({ heading: e.target.value })} aria-label="Heading" /></div>
            </div>
            <div><div className={label}>Hi …</div><input className={inp} value={doc.greeting} onChange={e => edit({ greeting: e.target.value })} placeholder="Names the email greets" aria-label="Who the email greets" /></div>
            <div><div className={label}>Opening line</div><textarea className={inp} rows={2} value={doc.intro} onChange={e => edit({ intro: e.target.value })} aria-label="Opening line" /></div>
          </Section>

          <Section title="New this week" n={doc.fresh.length} right={<button type="button" className={ghost} onClick={() => edit({ fresh: doc.fresh.concat([{ id: '', title: '', detail: '', photos: [], more: [] }]) })}><Plus size={12} /> Add</button>}>
            {!doc.fresh.length ? <p className="text-[12.5px] text-muted">Nothing new. The email leaves this part out.</p> : null}
            {doc.fresh.map((x, i) => {
              const spare = x.more.filter(u => x.photos.indexOf(u) < 0)
              return (
                <div key={i} className="rounded-lg border border-line p-2.5 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12.5px] font-bold text-muted w-4">{i + 1}</span>
                    <input className={inp + ' font-semibold'} value={x.title} onChange={e => editFresh(i, { title: e.target.value })} placeholder="What and where, in a few plain words" aria-label={'Item ' + (i + 1) + ' title'} />
                    <button type="button" className={icon} title="Move up" disabled={i === 0} onClick={() => edit({ fresh: move(doc.fresh, i, -1) })}><ArrowUp size={13} /></button>
                    <button type="button" className={icon} title="Move down" disabled={i === doc.fresh.length - 1} onClick={() => edit({ fresh: move(doc.fresh, i, 1) })}><ArrowDown size={13} /></button>
                    <button type="button" className={icon} title="Take it out of this email (it stays on the list)" onClick={() => edit({ fresh: doc.fresh.filter((_, k) => k !== i) })}><X size={13} /></button>
                  </div>
                  <textarea className={inp} rows={3} value={x.detail} onChange={e => editFresh(i, { detail: e.target.value })} placeholder="What was seen and what it needs" aria-label={'Item ' + (i + 1) + ' detail'} />
                  {x.unsure ? <p className="text-[11.5px] text-amber-800">Worded from the photos, because the walker left no note. Check it says the right thing.</p> : null}
                  {x.photos.length ? <div className="flex gap-1.5 flex-wrap items-end">
                    {x.photos.map(u => <button type="button" key={u} onClick={() => editFresh(i, { photos: x.photos.filter(p => p !== u) })} title="In the email. Tap to take it out." className="relative rounded-lg overflow-hidden border-2 border-ink"><img src={thumbUrl(u, '200x150')} alt="" className="h-[66px] w-[88px] object-cover block" /><span className="absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-ink text-white inline-flex items-center justify-center"><X size={10} /></span></button>)}
                  </div> : null}
                  {spare.length ? <div className="flex gap-1.5 flex-wrap items-center">
                    <span className="text-[11.5px] text-muted">{x.photos.length >= 4 ? 'Four photos is the most.' : 'More from the walk, tap to add:'}</span>
                    {x.photos.length < 4 ? spare.map(u => <button type="button" key={u} onClick={() => editFresh(i, { photos: x.photos.concat([u]) })} title="Tap to put it in the email" className="rounded-lg overflow-hidden border border-line opacity-70 hover:opacity-100"><img src={thumbUrl(u, '200x150')} alt="" className="h-[48px] w-[64px] object-cover block" /></button>) : null}
                  </div> : null}
                </div>
              )
            })}
          </Section>

          <Section title="Still open" n={doc.open.length}>
            {!doc.open.length ? <p className="text-[12.5px] text-muted">Nothing is open from before.</p> : null}
            {doc.open.map((x, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <div className="flex-1 min-w-0 grid gap-1.5 sm:grid-cols-2">
                  <input className={inp + ' font-semibold'} value={x.title} onChange={e => edit({ open: doc.open.map((o, k) => (k === i ? { ...o, title: e.target.value } : o)) })} aria-label={'Open item ' + (i + 1)} />
                  <input className={inp} value={x.stands} onChange={e => edit({ open: doc.open.map((o, k) => (k === i ? { ...o, stands: e.target.value } : o)) })} placeholder="Where it stands" aria-label={'Where open item ' + (i + 1) + ' stands'} />
                </div>
                <button type="button" className={icon} title="Take it out of this email (it stays on the list)" onClick={() => edit({ open: doc.open.filter((_, k) => k !== i) })}><X size={13} /></button>
              </div>
            ))}
          </Section>

          <Section title="Fixed" n={doc.fixed.length} right={<button type="button" className={ghost} onClick={() => edit({ fixed: doc.fixed.concat([{ title: '', detail: '' }]) })}><Plus size={12} /> Add</button>}>
            {!doc.fixed.length ? <p className="text-[12.5px] text-muted">Nothing to report as fixed.</p> : null}
            {doc.fixed.map((x, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <div className="flex-1 min-w-0 grid gap-1.5 sm:grid-cols-2">
                  <input className={inp + ' font-semibold'} value={x.title} onChange={e => edit({ fixed: doc.fixed.map((o, k) => (k === i ? { ...o, title: e.target.value } : o)) })} placeholder="What was fixed" aria-label={'Fixed ' + (i + 1)} />
                  <input className={inp} value={x.detail} onChange={e => edit({ fixed: doc.fixed.map((o, k) => (k === i ? { ...o, detail: e.target.value } : o)) })} placeholder="By whom, when" aria-label={'Fixed ' + (i + 1) + ' detail'} />
                </div>
                <button type="button" className={icon} title="Take it out" onClick={() => edit({ fixed: doc.fixed.filter((_, k) => k !== i) })}><X size={13} /></button>
              </div>
            ))}
          </Section>

          <Section title="The end">
            <div><div className={label}>Everything else</div><input className={inp} value={doc.good} onChange={e => edit({ good: e.target.value })} placeholder="Leave empty to say nothing" aria-label="Everything else line" /></div>
            <div><div className={label}>Closing</div><textarea className={inp} rows={2} value={doc.closing} onChange={e => edit({ closing: e.target.value })} placeholder="Leave empty to say nothing" aria-label="Closing line" /></div>
            <p className="text-[11.5px] text-muted">The button to the live list and your signature are added for you.</p>
          </Section>

          {!sent ? <div className="flex items-center gap-2 flex-wrap px-1">
            {askReset ? <>
              <span className="text-[12.5px] text-ink">Throw away what was typed and draft it again from the walk?</span>
              <button type="button" className={ghost} onClick={reset} disabled={busy === 'reset'}>{busy === 'reset' ? 'Starting over…' : 'Yes, start over'}</button>
              <button type="button" className={ghost} onClick={() => setAskReset(false)}>Keep it</button>
            </> : <button type="button" className="text-[12px] font-semibold text-muted hover:text-ink hover:underline" onClick={() => setAskReset(true)}>Start over from the walk</button>}
          </div> : null}
        </fieldset>

        {/* ── the email as it arrives ── */}
        <div className="lg:sticky lg:top-4 min-w-0">
          <div className="rounded-xl border border-line bg-white overflow-hidden">
            <div className="px-4 py-2.5 border-b border-line text-[12.5px] space-y-0.5">
              <div className="truncate"><span className="text-muted">To</span> {doc.to.join(', ') || '—'}</div>
              <div className="truncate font-semibold text-ink">{doc.subject || '—'}</div>
            </div>
            <div className="p-4 overflow-x-auto" dangerouslySetInnerHTML={{ __html: preview }} />
          </div>
        </div>
      </div>
    </div>
  )
}
