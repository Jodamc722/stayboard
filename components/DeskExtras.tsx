'use client'
// TWO CLOSED BARS ON THE LISTING DESK (Jon, 2026-12-22): "Listing details that don't match", from the copy
// audit, and "Owner onboarding to-dos". The data is /api/admin-desk/extras (lib/desk-extras); each bar
// links to the full page.
import { useState } from 'react'
import Link from 'next/link'
import { Home, Square } from 'lucide-react'
import { LeanSection, LeanList, LeanRow, LeanEmpty, IconBtn, Tag } from '@/components/lean'
import { dueText, type DeskExtras } from '@/lib/desk-extras-rules'

const btn = 'inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1 text-[12px] font-bold hover:opacity-90 shrink-0'
const all = 'text-[11.5px] font-semibold text-muted hover:text-ink'
const KIND: Record<string, string> = { limit: 'over a channel limit', facts: 'wrong facts', sync: 'a change did not reach Guesty', content: 'not allowed on the channel', empty: 'empty section', closing: 'closing line' }

export function CopyFixBar({ copy, onAll }: { copy: NonNullable<DeskExtras['copy']>; onAll: () => void }) {
  const [more, setMore] = useState(false)
  const shown = more ? copy.rows : copy.rows.slice(0, 25)
  return (
    <LeanSection fold="closed" title="Listing details that don’t match" n={copy.rows.length} right={<button onClick={onAll} className={all}>Open Copy audit →</button>}>
      {copy.rows.length === 0 ? <LeanEmpty>Every active listing’s copy is within the limits and matches its facts.</LeanEmpty> : (
        <LeanList>
          {shown.map(r => (
            <LeanRow key={r.id} lead={<Link href={'/listings/' + encodeURIComponent(r.id) + '#content'} className={btn}>Fix</Link>}
              name={r.name} meta={r.building}
              tags={<Tag tone={r.fixes.some(f => f.kind === 'facts') ? 'rose' : 'amber'}>{Array.from(new Set(r.fixes.map(f => KIND[f.kind] || f.kind))).join(', ')}</Tag>}
              actions={<IconBtn title="Open the unit page" href={'/listings/' + encodeURIComponent(r.id)}><Home size={14} /></IconBtn>}>
              <ul className="space-y-1">{r.fixes.map((f, i) => <li key={i} className="text-[12.5px] text-ink/85"><b>{f.field}</b> · {f.message}</li>)}</ul>
            </LeanRow>
          ))}
          {copy.rows.length > shown.length && <li className="px-4 py-2 text-center"><button onClick={() => setMore(true)} className="text-[12.5px] font-semibold text-muted hover:text-ink">Show all {copy.rows.length}</button></li>}
        </LeanList>
      )}
    </LeanSection>
  )
}

export function OnboardingBar({ data, today, onChanged }: { data: NonNullable<DeskExtras['onboarding']>; today: string; onChanged: () => void }) {
  const [gone, setGone] = useState<string[]>([])
  const [err, setErr] = useState('')
  const todos = data.todos.filter(t => !gone.includes(t.id))
  const done = async (id: string) => {
    setErr(''); setGone(g => [...g, id])
    try {
      const r = await fetch('/api/owner-notes', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'todo', id, status: 'done' }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) throw new Error(j?.message || j?.error || 'That did not save.')
      onChanged()
    } catch (e: any) { setErr(String(e?.message || e)); setGone(g => g.filter(x => x !== id)) }
  }
  const late = todos.filter(t => t.due && t.due < today).length
  return (
    <LeanSection fold="closed" title="Owner onboarding to-dos" n={todos.length + data.owners.length}
      right={<span className="text-[11px] text-muted">{late ? late + ' late · ' : ''}<Link href="/owner-onboarding/todos" className={all}>Open Onboarding to-dos →</Link></span>}>
      {err && <p role="alert" className="mb-1.5 px-1 text-[12px] font-semibold text-rose-700">{err}</p>}
      {todos.length + data.owners.length === 0 ? <LeanEmpty>Nothing in owner onboarding is waiting on the team.</LeanEmpty> : (
        <LeanList>
          {todos.map(t => {
            const d = dueText(t.due, today)
            return <LeanRow key={t.id} lead={<button onClick={() => done(t.id)} aria-label={'Mark done: ' + t.title} title="Mark done" className="shrink-0 p-1 text-muted hover:text-ink"><Square size={17} /></button>}
              name={t.title} meta={[t.owner, t.home, t.assignee].filter(Boolean).join(' · ')}
              tags={d ? <Tag tone={d.tone}>{d.text}</Tag> : t.high ? <Tag tone="amber">high</Tag> : undefined}>
              <p className="text-[12.5px] text-ink/85">{t.title}</p>
            </LeanRow>
          })}
          {data.owners.map(o => (
            <LeanRow key={'o:' + o.code} lead={<Link href={'/owner-onboarding/' + encodeURIComponent(o.code)} className={btn}>Open</Link>}
              name={o.next} meta={[o.name, o.home].filter(Boolean).join(' · ')}
              tags={o.daysLate ? <Tag tone="rose">{o.daysLate} days past live date</Tag> : undefined}>
              <p className="text-[12.5px] text-ink/85">{o.next}</p>
            </LeanRow>
          ))}
        </LeanList>
      )}
    </LeanSection>
  )
}
