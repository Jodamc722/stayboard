'use client'
// BOTANICA SLACK: CHECKOUTS & STAYOVERS — the switch, the time, the channel, the preview and Send now (Jon, 2026-12-16:
// "This should be built in Lighthouse and triggered from Lighthouse"). The message and the rules: lib/garden/botanica-
// turnover(-rules).ts. Ships OFF; anyone with hotel 'settings' view sees the preview, 'settings' full changes it or posts.
import { useCallback, useEffect, useState } from 'react'
import { Eye, Loader2, Send } from 'lucide-react'
import { LeanSection, Tag } from '@/components/lean'

const post = (body: any) => fetch('/api/garden/botanica-slack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(e => ({ ok: false, error: String(e) }))
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''
const TIMES = Array.from({ length: 24 }, (_, i) => { const m = 7 * 60 + i * 15; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` })
const nice = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` }

export function GardenBotanicaSlack({ owner }: { owner: boolean }) {
  const [d, setD] = useState<any>(null)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [show, setShow] = useState(false)
  const load = useCallback(async () => setD(await fetch('/api/garden/botanica-slack', { cache: 'no-store' }).then(r => r.json()).catch(e => ({ ok: false, error: String(e) }))), [])
  useEffect(() => { load() }, [load])
  const title = 'Botanica Slack: checkouts & stayovers'
  if (!d) return <LeanSection title={title}><p className="text-[12.5px] text-muted inline-flex items-center gap-2 px-1"><Loader2 size={13} className="animate-spin" /> Reading…</p></LeanSection>
  if (!d.ok) return <LeanSection title={title}><p className="text-[12.5px] text-rose-700 px-1">{d.error || 'Could not read it.'}</p></LeanSection>
  const st = d.settings, p = d.preview, c = p.counts
  const chLabel = (id: string) => (d.channels || []).find((x: any) => x.id === id)?.label || id
  const sentToday = (d.today || []).filter((x: any) => x.status === 'sent' || x.status === 'approved')
  const save = async (patch: any) => { setBusy('save'); setMsg(''); const r = await post({ op: 'save', ...patch }); setMsg(r.ok ? 'Saved.' : r.error || r.message || 'Could not save.'); setBusy(''); load() }
  const send = async () => {
    const again = sentToday.length > 0
    if (!confirm(`${again ? 'Post another copy of' : 'Post'} today's message to ${chLabel(st.channel)} now?`)) return
    setBusy('send'); setMsg(''); const r = await post({ op: 'send', again }); setMsg(r.ok ? r.reason : r.reason || r.error || r.message || 'Not posted.'); setBusy(''); load()
  }
  const btn = 'text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white text-ink hover:bg-app disabled:opacity-50 inline-flex items-center gap-1'
  const sel = 'text-[12px] font-semibold border border-line rounded-lg pl-2 pr-1 py-1.5 bg-white text-ink outline-none disabled:opacity-60'
  return (
    <LeanSection title={title} right={<Tag tone={st.on ? 'emerald' : 'slate'}>{st.on ? `on · ${nice(st.time)} ET` : 'off'}</Tag>}>
      <div className="rounded-xl border border-line bg-white p-3.5 text-[12.5px] space-y-3">
        <p className="text-muted">Each morning, one post: today&apos;s checkouts split into hotel and Airbnb (by booking source), then the rooms that need a stayover clean (Airbnb stays get none). First names only. Read from Cloudbeds.</p>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="w-28 shrink-0 text-muted">Daily post</span>
          <button className={btn} disabled={!owner || !!busy} onClick={() => save({ on: !st.on })}>{st.on ? 'Switch off' : 'Switch on'}</button>
          {!st.on ? <span className="text-muted">Nothing posts until this is on.</span> : null}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="w-28 shrink-0 text-muted">Post time (ET)</span>
          <select aria-label="Post time" className={sel} value={st.time} disabled={!owner || !!busy} onChange={e => save({ time: e.target.value })}>
            {(TIMES.includes(st.time) ? TIMES : [st.time, ...TIMES]).map(t => <option key={t} value={t}>{nice(t)}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="w-28 shrink-0 text-muted">Channel</span>
          <select aria-label="Slack channel" className={sel} value={st.channel} disabled={!owner || !!busy} onChange={e => save({ channel: e.target.value })}>
            {((d.channels || []).some((x: any) => x.id === st.channel) ? d.channels : [{ id: st.channel, label: st.channel }, ...d.channels]).map((x: any) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
          {d.bot === false ? <span className="text-amber-800">The Lighthouse bot is not in {chLabel(st.channel)} yet, so it cannot post there. Add it to the channel first.</span> : null}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="w-28 shrink-0 text-muted">Today</span>
          <span className="text-ink">{c.checkouts} checkouts ({c.hotel} hotel · {c.airbnb} Airbnb) · {c.stayovers} stayover cleans{c.skipped ? ` · ${c.skipped} skip` : ''}</span>
          <span className="text-muted">{sentToday.length ? `· posted ${when(sentToday[0].sent_at || sentToday[0].created_at)}${sentToday[0].status === 'approved' ? ' (waiting for 7 am)' : ''}` : '· not posted today'}</span>
          <span className="ml-auto inline-flex items-center gap-1.5">
            <button className={btn} onClick={() => setShow(v => !v)}><Eye size={12} /> {show ? 'Hide preview' : 'Preview'}</button>
            {owner ? <button className={btn} disabled={!!busy} onClick={send}>{busy === 'send' ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} {sentToday.length ? 'Send again' : 'Send now'}</button> : null}
          </span>
        </div>
        {(d.today || []).some((x: any) => x.status === 'failed') ? <p className="text-rose-700">Last try failed: {(d.today || []).find((x: any) => x.status === 'failed')?.error || 'Slack refused it'}.</p> : null}
        {show ? <div className="border-t border-line/60 pt-2">
          <p className="text-muted mb-1">Exactly what posts{p.syncAt ? ` · Cloudbeds synced ${when(p.syncAt)}` : ''}. Slack shows *bold* as bold.</p>
          <pre className="whitespace-pre-wrap font-sans text-[12.5px] text-ink bg-app rounded-lg p-2.5 max-h-96 overflow-y-auto">{p.text}</pre>
        </div> : null}
        {msg ? <p className="text-ink">{msg}</p> : null}
        {!owner ? <p className="text-muted">Someone with full access to the hotel&apos;s settings switches this on or posts it.</p> : null}
      </div>
    </LeanSection>
  )
}
