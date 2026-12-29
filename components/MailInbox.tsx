'use client'
// THE SHARED INBOX, STEP 1: READ ONLY (GM desk spec, gm-desk/inbox/spec.md; Jon 12-29 11:47 AM ET "a real email inbox").
// One component for every desk: <MailInbox mailbox=… />. Gmail is read live through /api/mail/*, which checks on every
// call that the signed-in person IS the mailbox. Desktop: folders, list, reading pane. Phone: folder chips, list, then
// the email full screen. No actions yet (archive, star, reply come in steps 2 and 3): they are left out, not greyed.
//
// HTML MAIL (Vic): sanitized in the browser with DOMPurify, then shown in a sandboxed frame that runs no script and,
// by its own Content-Security-Policy, loads nothing remote until the person taps "Show images".
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Paperclip, Search, X, ArrowLeft, ExternalLink, RefreshCw, ImageIcon } from 'lucide-react'
import { MAIL_FOLDERS, frameCsp, displayName, type MailListItem, type MailMessage } from '@/lib/mail-inbox-rules'

const NAVY = '#0A175F'
type Thread = { id: string; subject: string; messages: MailMessage[] }

const when = (iso: string) => {
  if (!iso) return ''
  const d = new Date(iso), now = new Date()
  const et = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  if (et(d) === et(now)) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}), timeZone: 'America/New_York' })
}
const initials = (s: string) => { const w = displayName(s).replace(/[^A-Za-z\s]/g, ' ').trim().split(/\s+/).filter(Boolean); return ((w[0]?.[0] || '?') + (w[1]?.[0] || '')).toUpperCase() }
const kb = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')

export function MailInbox({ mailbox, note }: { mailbox: string; note?: string }) {
  const [folder, setFolder] = useState<string>('inbox')
  const [q, setQ] = useState(''), [typed, setTyped] = useState('')
  const [items, setItems] = useState<MailListItem[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(false), [more, setMore] = useState(false)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [thread, setThread] = useState<Thread | null>(null)
  const [tLoading, setTLoading] = useState(false), [tErr, setTErr] = useState('')
  const seq = useRef(0)

  const base = useCallback((p: Record<string, string>) => '/api/mail/threads?' + new URLSearchParams({ mailbox, ...p }).toString(), [mailbox])
  const load = useCallback(async (page?: string | null) => {
    const my = ++seq.current
    page ? setMore(true) : (setLoading(true), setErr(''))
    try {
      const r = await fetch(base({ folder: q ? 'search' : folder, q, ...(page ? { page } : {}) }), { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (my !== seq.current) return
      if (!r.ok || !j?.ok) { setErr(j?.error || 'Could not read your mail just now.'); if (!page) setItems([]); return }
      setItems(x => (page ? [...x, ...j.items] : j.items)); setNext(j.next || null)
    } catch { if (my === seq.current) setErr('Could not reach Lighthouse. Check your connection.') }
    finally { if (my === seq.current) { setLoading(false); setMore(false) } }
  }, [base, folder, q])
  useEffect(() => { load(null) }, [load])

  useEffect(() => {
    if (!open) { setThread(null); return }
    let live = true
    setTLoading(true); setTErr('')
    fetch('/api/mail/thread?' + new URLSearchParams({ mailbox, id: open }).toString(), { cache: 'no-store' })
      .then(r => r.json().then(j => ({ r, j })).catch(() => ({ r, j: null })))
      .then(({ r, j }) => { if (!live) return; if (!r.ok || !j?.ok) { setTErr(j?.error || 'Could not open this email.'); setThread(null) } else setThread(j) })
      .catch(() => live && setTErr('Could not reach Lighthouse.'))
      .finally(() => live && setTLoading(false))
    return () => { live = false }
  }, [open, mailbox])

  const pick = (f: string) => { setFolder(f); setQ(''); setTyped(''); setOpen(null) }
  const label = q ? `Search: ${q}` : MAIL_FOLDERS.find(f => f.key === folder)?.label || 'Inbox'

  return (
    <div className="flex flex-col gap-2">
      {/* Phone: folder chips across the top. */}
      <div className={'flex gap-1.5 overflow-x-auto pb-1 md:hidden ' + (open ? 'hidden' : '')} role="group" aria-label="Folders">
        {MAIL_FOLDERS.map(f => <button key={f.key} onClick={() => pick(f.key)} aria-pressed={!q && folder === f.key} className={'shrink-0 h-9 rounded-full px-3.5 text-[13.5px] font-semibold border ' + (!q && folder === f.key ? 'text-white border-transparent' : 'bg-white border-line text-slate-700')} style={!q && folder === f.key ? { background: NAVY } : undefined}>{f.label}</button>)}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-[176px_minmax(300px,380px)_1fr] rounded-2xl border border-line bg-white overflow-hidden md:h-[calc(100vh-220px)] md:min-h-[520px]">
        {/* FOLDERS (desktop) */}
        <aside className="hidden md:flex flex-col gap-0.5 p-3 bg-[#F6F2EA] border-r border-line">
          {MAIL_FOLDERS.map(f => <button key={f.key} onClick={() => pick(f.key)} aria-current={!q && folder === f.key ? 'true' : undefined} className={'text-left rounded-lg px-3 py-2 text-[14px] ' + (!q && folder === f.key ? 'bg-[#E9E1D3] font-bold text-ink' : 'font-medium text-slate-700 hover:bg-white/60')}>{f.label}</button>)}
          <p className="mt-auto px-2 pt-3 text-[12px] leading-snug text-slate-500">{mailbox}<br />{note || 'Only you can see this inbox.'}</p>
        </aside>
        {/* LIST */}
        <section className={'flex flex-col min-h-0 min-w-0 md:border-r border-line ' + (open ? 'hidden md:flex' : '')} aria-label={label}>
          <form onSubmit={e => { e.preventDefault(); setOpen(null); setQ(typed.trim()) }} className="flex items-center gap-2 p-3 border-b border-[#E9E1D3]">
            <label className="flex flex-1 items-center gap-2 rounded-full border border-line bg-white px-3 h-10">
              <Search size={15} className="text-slate-400 shrink-0" />
              <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Search all mail" aria-label="Search all mail" className="flex-1 bg-transparent outline-none text-[15px] md:text-[14px]" />
              {typed || q ? <button type="button" aria-label="Clear search" onClick={() => { setTyped(''); setQ('') }} className="text-slate-400 hover:text-ink"><X size={15} /></button> : null}
            </label>
            <button type="button" aria-label="Refresh" onClick={() => load(null)} className="h-10 w-10 grid place-items-center rounded-full border border-line text-slate-600 hover:text-ink"><RefreshCw size={15} /></button>
          </form>
          <div className="px-4 pt-2 pb-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-slate-500">{label}</div>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {loading ? <p className="flex items-center gap-2 px-4 py-6 text-[14px] text-slate-500"><Loader2 size={15} className="animate-spin" /> Reading your mail…</p>
              : err ? <p className="m-3 rounded-xl border border-line bg-[#F6F2EA] px-3 py-3 text-[14px] text-ink">{err}</p>
              : !items.length ? <p className="px-4 py-6 text-[14px] text-slate-500">{q ? 'Nothing matches that search.' : 'Nothing here.'}</p>
              : <ul>{items.map(m => (
                <li key={m.id}>
                  <button onClick={() => setOpen(m.id)} aria-current={open === m.id ? 'true' : undefined} className={'w-full text-left grid grid-cols-[34px_1fr_auto] gap-x-3 px-3.5 py-3 border-b border-[#E9E1D3] ' + (open === m.id ? 'bg-[#F6F2EA]' : 'hover:bg-[#FCFAF6]')}>
                    <span className="h-[34px] w-[34px] rounded-full bg-[#E9E1D3] grid place-items-center text-[13px] font-bold text-ink">{initials(m.from)}</span>
                    <span className="min-w-0">
                      <span className={'block truncate text-[15px] text-ink ' + (m.unread ? 'font-bold' : 'font-medium')}>{m.from || '(unknown)'}{m.count > 1 ? <span className="ml-1 text-[12px] font-normal text-slate-500">{m.count}</span> : null}</span>
                      <span className={'block truncate text-[14px] text-ink ' + (m.unread ? 'font-bold' : '')}>{m.subject}</span>
                      <span className="block truncate text-[13px] text-slate-500">{m.snippet}</span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <time className={'text-[12.5px] ' + (m.unread ? 'font-bold' : 'text-slate-500')} style={m.unread ? { color: NAVY } : undefined}>{when(m.date)}</time>
                      {m.starred ? <span aria-label="Starred" className="text-[15px] leading-none" style={{ color: NAVY }}>★</span> : null}
                      {m.attachments ? <Paperclip size={13} className="text-slate-400" aria-label="Has attachments" /> : null}
                    </span>
                  </button>
                </li>))}
              </ul>}
            {next && !loading && !err ? <div className="p-3"><button onClick={() => load(next)} disabled={more} className="w-full h-10 rounded-full border border-line text-[14px] font-semibold text-ink hover:bg-[#FCFAF6]">{more ? 'Loading…' : 'Show more'}</button></div> : null}
          </div>
        </section>
        {/* READING PANE */}
        <section className={'min-h-0 min-w-0 flex-col ' + (open ? 'flex' : 'hidden md:flex')} aria-label="Email">
          {!open ? <p className="m-auto px-6 text-center text-[14px] text-slate-500">Pick an email to read it.</p>
            : <>
              <div className="flex items-center gap-2 px-4 py-3 border-b border-[#E9E1D3]">
                <button onClick={() => setOpen(null)} className="md:hidden inline-flex items-center gap-1 h-10 rounded-full border border-line px-3 text-[14px] font-semibold"><ArrowLeft size={15} /> Back</button>
                <a href={`https://mail.google.com/mail/u/?authuser=${encodeURIComponent(mailbox)}#all/${encodeURIComponent(open)}`} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 h-10 rounded-full border border-line px-3 text-[13.5px] font-semibold text-ink hover:bg-[#FCFAF6]"><ExternalLink size={14} /> Open in Gmail</a>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-6 py-4">
                {tLoading ? <p className="flex items-center gap-2 text-[14px] text-slate-500"><Loader2 size={15} className="animate-spin" /> Opening…</p>
                  : tErr ? <p className="rounded-xl border border-line bg-[#F6F2EA] px-3 py-3 text-[14px]">{tErr}</p>
                  : thread ? <>
                    <h2 className="text-[20px] leading-snug font-semibold text-ink mb-2 break-words">{thread.subject}</h2>
                    {thread.messages.map((m, i) => <Message key={m.id} m={m} mailbox={mailbox} startOpen={i === thread.messages.length - 1 || m.unread} />)}
                  </> : null}
              </div>
            </>}
        </section>
      </div>
    </div>
  )
}

function Message({ m, mailbox, startOpen }: { m: MailMessage; mailbox: string; startOpen: boolean }) {
  const [shown, setShown] = useState(startOpen)
  return (
    <article className="py-4 border-b border-[#E9E1D3] last:border-0">
      <button onClick={() => setShown(v => !v)} aria-expanded={shown} className="w-full text-left flex gap-3">
        <span className="h-[34px] w-[34px] shrink-0 rounded-full bg-[#E9E1D3] grid place-items-center text-[13px] font-bold text-ink">{initials(m.from)}</span>
        <span className="min-w-0 flex-1">
          <span className="flex justify-between gap-3 text-[14px]"><b className="truncate text-ink">{displayName(m.from)}</b><time className="shrink-0 text-slate-500 text-[13px]">{when(m.date)}</time></span>
          {shown ? <span className="block truncate text-[12.5px] text-slate-500">to {m.to}{m.cc ? ` · cc ${m.cc}` : ''}</span> : <span className="block truncate text-[13px] text-slate-500">{(m.text || '').slice(0, 140)}</span>}
        </span>
      </button>
      {shown ? <div className="mt-3 md:pl-[46px]">
        {m.html ? <HtmlBody html={m.html} /> : <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink max-w-[72ch]">{m.text || '(no text)'}</p>}
        {m.attachments.length ? <div className="mt-3 flex flex-wrap gap-2">{m.attachments.map(a => (
          <a key={a.partId} href={'/api/mail/attachment?' + new URLSearchParams({ mailbox, messageId: m.id, part: a.partId }).toString()} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13.5px] text-ink hover:bg-[#FCFAF6]" download={a.filename}>
            <Paperclip size={13} /> <span className="max-w-[220px] truncate">{a.filename}</span> <span className="text-slate-500">{kb(a.size)}</span>
          </a>))}</div> : null}
      </div> : null}
    </article>
  )
}

/** A sanitized copy of the email's HTML in a frame that runs no script. Remote images stay off until tapped. */
function HtmlBody({ html }: { html: string }) {
  const [images, setImages] = useState(false)
  const [clean, setClean] = useState<string | null>(null)
  const [h, setH] = useState(240)
  useEffect(() => {
    let live = true
    import('dompurify').then(mod => {
      const P: any = (mod as any).default || mod
      P.addHook('afterSanitizeAttributes', (node: any) => { if (node.tagName === 'A') { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer') } })
      const out = P.sanitize(html, { FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'base', 'meta', 'link'], ALLOW_DATA_ATTR: false, WHOLE_DOCUMENT: false })
      P.removeHook('afterSanitizeAttributes')
      if (live) setClean(String(out))
    }).catch(() => live && setClean(''))
    return () => { live = false }
  }, [html])
  const remote = useMemo(() => !!clean && /<img[^>]+src=["']?https?:/i.test(clean), [clean])
  const doc = useMemo(() => clean == null ? '' : `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${frameCsp(images)}"><style>body{margin:0;font:15px/1.55 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#171D3A;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}a{color:#0A175F}</style></head><body>${clean}</body></html>`, [clean, images])
  // The frame runs no script and has no same-origin access, so its height can't be measured. A height from the
  // length of the mail (240 to 1400 px) plus the frame's own scroll keeps long mail readable.
  useEffect(() => { setH(Math.min(1400, Math.max(240, Math.round((clean || '').length / 9)))) }, [clean])
  if (clean == null) return <p className="text-[14px] text-slate-500">Loading…</p>
  return (
    <div className="flex flex-col gap-2">
      {remote && !images ? <button onClick={() => setImages(true)} className="self-start inline-flex items-center gap-1.5 h-9 rounded-full border border-line px-3 text-[13px] font-semibold text-ink"><ImageIcon size={14} /> Show images</button> : null}
      <iframe title="Email" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} className="w-full rounded-lg border border-[#E9E1D3] bg-white" style={{ height: h }} />
    </div>
  )
}
