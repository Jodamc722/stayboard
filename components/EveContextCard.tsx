'use client'
// THE CONTEXT CARD (Jon, 2026-12-09: "sometimes you ask a question but no context, visibility etc"). Every
// question or decision Eve puts to a person shows the same five things, in the same order: what it is about,
// where it came from (with a link and who said it), why she is asking, what each button does, and what
// happens if nobody answers. Built by lib/eve/item-context; used by the Inbox and the Questions list.
import type { ItemContext } from '@/lib/eve/item-context'

const Line = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-[92px_1fr] gap-2 py-0.5">
    <div className="text-[10.5px] font-bold uppercase tracking-wider text-muted pt-0.5">{k}</div>
    <div className="text-[12.5px] text-ink/90 min-w-0">{children}</div>
  </div>
)

export function EveContextCard({ c }: { c: ItemContext }) {
  return (
    <div className="rounded-lg border border-line bg-app/60 px-3 py-2">
      <Line k="About">{c.about || <span className="text-muted">Not tied to one unit or guest</span>}</Line>
      <Line k="From">
        {c.fromLink ? <a href={c.fromLink} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{c.from}</a> : c.from}
        {c.who ? <span className="text-muted"> · {c.who}</span> : null}
        {c.quote ? <div className="mt-0.5 text-[12px] text-muted italic border-l-2 border-line pl-2">“{c.quote}”</div> : null}
      </Line>
      {c.why ? <Line k="Why">{c.why}</Line> : null}
      <Line k="Your options">
        <ul className="space-y-0.5">{c.buttons.map(b => <li key={b.label}><b>{b.label}</b>: {b.does}</li>)}</ul>
      </Line>
      <Line k="If you skip it">{c.ifNothing}</Line>
    </div>
  )
}
