'use client'
// WHO READS SPANISH (lib/task-lang; Jon, 2026-12-17). The default language for tasks Lighthouse pushes to Breezeway,
// and, for smart mode, a tap per person: Spanish or English. A task assigned to a Spanish reader goes in Spanish.
import { useEffect, useState } from 'react'

type Cfg = { mode: 'default' | 'smart'; def: 'en' | 'es' | 'both'; es: number[]; en: number[] }
type Person = { id: number; name: string }

export function TaskLangPanel() {
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState('')
  useEffect(() => { fetch('/api/schedule/task-lang', { cache: 'no-store' }).then(r => r.json()).then(j => { if (j.ok) { setCfg(j.cfg); setPeople(j.people || []) } }).catch(() => {}) }, [])
  const save = async (next: Cfg) => {
    setCfg(next); setMsg('')
    const j = await fetch('/api/schedule/task-lang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) }).then(r => r.json()).catch(() => ({ ok: false }))
    setMsg(j.ok ? 'Saved.' : 'Did not save. Try again.')
    if (j.ok) setCfg(j.cfg)
  }
  if (!cfg) return null
  const set = (id: number, lang: 'es' | 'en' | null) => save({ ...cfg, es: cfg.es.filter(x => x !== id).concat(lang === 'es' ? [id] : []), en: cfg.en.filter(x => x !== id).concat(lang === 'en' ? [id] : []) })
  const shown = people.filter(p => !q || p.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name))
  const pill = (on: boolean) => 'h-8 px-2.5 text-[12px] font-semibold ' + (on ? 'bg-ink text-white' : 'bg-white text-muted hover:text-ink')
  return (
    <div className="rounded-2xl border border-line bg-white p-4 mt-4">
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <div>
          <div className="text-[15px] font-bold text-ink">Task language in Breezeway</div>
          <div className="text-[12.5px] text-muted">Tasks Lighthouse creates go out in this language. Smart: a task assigned to a Spanish reader goes in Spanish; a mixed team gets both.</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex rounded-lg border border-line overflow-hidden">
            <button className={pill(cfg.mode === 'smart')} onClick={() => save({ ...cfg, mode: 'smart' })}>Smart, by person</button>
            <button className={pill(cfg.mode === 'default')} onClick={() => save({ ...cfg, mode: 'default' })}>Always the default</button>
          </span>
          <span className="inline-flex rounded-lg border border-line overflow-hidden" title="The default language">
            <button className={pill(cfg.def === 'en')} onClick={() => save({ ...cfg, def: 'en' })}>English</button>
            <button className={pill(cfg.def === 'es')} onClick={() => save({ ...cfg, def: 'es' })}>Español</button>
            <button className={pill(cfg.def === 'both')} onClick={() => save({ ...cfg, def: 'both' })}>Both</button>
          </span>
        </div>
      </div>
      {cfg.mode === 'smart' && (
        <div className="mt-3">
          <label className="sr-only" htmlFor="tl-q">Find a person</label>
          <input id="tl-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person" className="h-9 w-full max-w-xs rounded-lg border border-line px-2.5 text-[13px]" />
          <div className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
            {shown.map(p => { const l = cfg.es.includes(p.id) ? 'es' : cfg.en.includes(p.id) ? 'en' : null
              return (
                <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-1.5">
                  <span className="text-[13px] text-ink truncate">{p.name}</span>
                  <span className="inline-flex rounded-md border border-line overflow-hidden shrink-0">
                    <button className={'px-2 py-1 text-[11.5px] font-semibold ' + (l === 'es' ? 'bg-ink text-white' : 'bg-white text-muted')} onClick={() => set(p.id, l === 'es' ? null : 'es')} aria-pressed={l === 'es'}>ES</button>
                    <button className={'px-2 py-1 text-[11.5px] font-semibold ' + (l === 'en' ? 'bg-ink text-white' : 'bg-white text-muted')} onClick={() => set(p.id, l === 'en' ? null : 'en')} aria-pressed={l === 'en'}>EN</button>
                  </span>
                </div>) })}
          </div>
          <div className="mt-2 text-[11.5px] text-muted">Not marked: the default above. {msg}</div>
        </div>
      )}
      {cfg.mode === 'default' && msg ? <div className="mt-2 text-[11.5px] text-muted">{msg}</div> : null}
    </div>
  )
}
