'use client'
// LEAN — the shared kit for the "clean, one liners and tags" pass (Jon, 2026-09-22, after the Calls
// desk: "Way better… lets fix all pages").
//
// THE RULES EVERY PAGE FOLLOWS
//   1. HEADER IS ONE LINE. Title on the left, the 2–5 numbers that matter as <Pill>s on the right.
//      No eyebrow label, no explainer paragraph. If a number needs explaining, put it in `title=`.
//   2. A THING IS ONE ROW. The verb first (a Call / Open / Fix button when there is one), then the
//      name, then muted context (unit · building · date), then <Tag>s, then icon actions on the right.
//      Sentences on a row become tags ("38 days without a good review" → <Tag tone="rose">38d</Tag>).
//   3. DETAIL IS BEHIND A CLICK. Scripts, notes, quotes, history, secondary buttons — inside the row's
//      expand (<LeanRow>), never stacked on the card.
//   4. SECTIONS BECOME TABS. Stacked sections that each fill a screen become <LeanTabs> with counts.
//   5. EMPTY IS ONE LINE. <LeanEmpty>.
//   6. EVERY ICON-ONLY CONTROL HAS A HOVER LABEL. Use <IconBtn title=…> or wrap it in <Tip label=…>.
//   7. ONE COLOURED CHIP PER ROW (Jon, 2026-11-16: "This is so noisy"). The chip says where the
//      thing stands or the next step, in plain lower-case words ("in progress · late", "Needs ID and
//      $350 deposit"). Never two chips for one fact (late + 38d, To verify + ✗ID). Colour means a
//      person has to act: rose now, amber soon; done is green, everything else grey text.
//   8. NO CAPITALS ON SCREEN for emphasis ("RELEASE DUE"). Colour and position carry urgency.
//   9. ONE MAIN BUTTON PER ROW. Secondary buttons get `lh-quiet` (faded until the row is hovered
//      on a desktop, full strength on a phone) or go behind Details. Rows that use it carry `lh-row`.
//  10. A NUMBER COUNTS WHAT YOU SEE. A filter chip's number is the number of rows it shows; a pill at
//      zero is hidden unless the zero is the news.
import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export type Tone = 'slate' | 'rose' | 'roseSolid' | 'amber' | 'emerald' | 'violet' | 'brand' | 'sky' | 'outline' | 'roseLine'
const TONE: Record<Tone, string> = {
  slate: 'bg-slate-100 text-slate-600',
  rose: 'bg-rose-100 text-rose-700',
  roseSolid: 'bg-rose-600 text-white',
  amber: 'bg-amber-100 text-amber-800',
  emerald: 'bg-emerald-100 text-emerald-700',
  violet: 'bg-violet-100 text-violet-700',
  brand: 'bg-brand-50 text-brand-700',
  sky: 'bg-sky-100 text-sky-700',
  // Stay calm tones (Mia 12-17): a slate outline for a plain next step, a red outline only when a guest is waiting.
  outline: 'bg-white text-slate-600 ring-1 ring-inset ring-slate-300',
  roseLine: 'bg-white text-rose-700 ring-1 ring-inset ring-rose-300',
}

/** A small flag on a row. Two or three words at most. */
export function Tag({ tone = 'slate', title, children }: { tone?: Tone; title?: string; children: ReactNode }) {
  return <span title={title} className={`shrink-0 whitespace-nowrap text-[10.5px] font-semibold leading-none px-1.5 py-[3px] rounded-md ${TONE[tone]}`}>{children}</span>
}

/** A headline number in the page header. */
export function Pill({ tone = 'slate', title, onClick, children }: { tone?: Tone; title?: string; onClick?: () => void; children: ReactNode }) {
  const cls = `rounded-lg px-2 py-1 text-[12px] font-semibold tabular-nums whitespace-nowrap ${TONE[tone]} ${onClick ? 'hover:opacity-80' : ''}`
  return onClick ? <button onClick={onClick} title={title} className={cls}>{children}</button> : <span title={title} className={cls}>{children}</span>
}

/** One-line page header: title left, pills (and any control) right. */
export function LeanHead({ title, icon, sub, children }: { title: ReactNode; icon?: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  // THE ONE PAGE HEADER (2026-10-02): title (display face in Lighthouse, via globals.css), an
  // optional line of facts under it, and the pills / one primary action on the right. 45 pages
  // share it, so a change here is a change everywhere.
  // PHONE: the right side wraps (globals.css .lh-head-right). Give the page's one primary button the
  // class `lh-primary` and it is placed first there, so it is never the thing pushed to a second row.
  return (
    <header className="lh-head flex items-end justify-between gap-3 flex-wrap mb-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-ink tracking-tight inline-flex items-center gap-2">{icon}{title}</h1>
        {sub ? <p className="text-[13px] text-muted mt-0.5">{sub}</p> : null}
      </div>
      {children ? <div className="lh-head-right flex items-center gap-1.5 flex-wrap">{children}</div> : null}
    </header>
  )
}

/** Segmented tabs with counts. */
export function LeanTabs<K extends string>({ tabs, value, onChange, right }: {
  tabs: { key: K; label: string; n?: number | null }[]; value: K; onChange: (k: K) => void; right?: ReactNode
}) {
  return (
    <div className="lh-tabs flex items-center gap-2 flex-wrap mb-3">
      <div className="lh-tabs-strip inline-flex rounded-xl border border-line overflow-hidden text-[12.5px] max-w-full overflow-x-auto">
        {tabs.map(t => (
          <button key={t.key} onClick={() => onChange(t.key)} aria-pressed={value === t.key}
            className={`lh-tab px-2.5 sm:px-3 py-1.5 font-semibold border-l border-line first:border-l-0 whitespace-nowrap ${value === t.key ? 'lh-tab-on bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>
            {t.label}{t.n ? <span className="ml-1 opacity-70 tabular-nums">{t.n}</span> : null}
          </button>
        ))}
      </div>
      {right ? <div className="ml-auto flex items-center gap-2 flex-wrap">{right}</div> : null}
    </div>
  )
}

/** Square icon action for the right end of a row. */
export function IconBtn({ title, onClick, href, disabled, tone, children }: {
  title: string; onClick?: () => void; href?: string; disabled?: boolean; tone?: 'ok' | 'bad' | 'brand'; children: ReactNode
}) {
  const cls = `shrink-0 inline-flex items-center justify-center rounded-lg border bg-white w-8 h-8 disabled:opacity-40 ${
    tone === 'ok' ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
      : tone === 'bad' ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
        : tone === 'brand' ? 'border-brand-200 text-brand-700 hover:bg-brand-50'
          : 'border-line text-muted hover:text-ink hover:bg-app'}`
  const el = href
    ? <a href={href} aria-label={title} className={cls} target={href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer">{children}</a>
    : <button onClick={onClick} disabled={disabled} aria-label={title} className={cls}>{children}</button>
  return <Tip label={title}>{el}</Tip>
}

/**
 * Instant hover label (Jon, 2026-09-22: "what do the symbols mean, should say when you hover over
 * it"). The browser's own title tooltip waits a second and is easy to miss; this shows at once.
 * Every icon-only control gets one.
 */
export function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="relative inline-flex group/tip">
      {children}
      {/* `hidden` until hover, not opacity 0: an invisible label laid out past the right edge still widens the
          pane's scroll width, and a focus or a trackpad swipe then scrolls the page sideways under the sidebar
          (seen on /photos, 2026-10-27). */}
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-50 whitespace-nowrap rounded-md bg-ink text-white text-[11px] font-medium px-2 py-1 hidden group-hover/tip:block shadow">
        {label}
      </span>
    </span>
  )
}

/**
 * ONE ROW OF BUTTONS, NOT A DROP-DOWN (Jon, 2026-10-22: "hate the drop downs"). Every choice visible,
 * the current one dark, one click changes it. `on` overrides the dark style for the picked one.
 */
export function LeanPick<T extends string>({ value, options, onPick, disabled, size = 'md', title }: {
  value: T | '' | null | undefined; options: { v: T; label: ReactNode; title?: string; on?: string }[]
  onPick: (v: T) => void; disabled?: boolean; size?: 'sm' | 'md'; title?: string
}) {
  const pad = size === 'sm' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-1 text-[11.5px]'
  return (
    <div className="flex items-center gap-1 flex-wrap" role="radiogroup" title={title}>
      {options.map(o => {
        const on = value === o.v
        return (
          <button key={String(o.v)} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => { if (!on) onPick(o.v) }} title={o.title}
            className={`inline-flex items-center gap-1.5 rounded-md border font-semibold disabled:opacity-60 ${pad} ${on ? (o.on || 'bg-ink text-white border-ink') : 'bg-white border-line text-muted hover:text-ink hover:border-ink/40'}`}>
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** A list container for LeanRows. */
export function LeanList({ children }: { children: ReactNode }) {
  return <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70 [&>li:first-child]:rounded-t-2xl [&>li:last-child]:rounded-b-2xl">{children}</ul>
}

/**
 * One row. `lead` is the verb button (optional), `name` + `meta` + `tags` form the line, `actions`
 * sit at the right, and `children` is what opens underneath. With no children there is no chevron.
 */
export function LeanRow({ lead, name, meta, tags, actions, children, tint, open: openProp, onToggle, defaultOpen }: {
  lead?: ReactNode; name: ReactNode; meta?: ReactNode; tags?: ReactNode; actions?: ReactNode; children?: ReactNode
  tint?: 'rose' | 'amber' | 'emerald'; open?: boolean; onToggle?: () => void; defaultOpen?: boolean
}) {
  const [own, setOwn] = useState(!!defaultOpen)
  const open = openProp ?? own
  const toggle = onToggle ?? (() => setOwn(o => !o))
  const can = children != null && children !== false
  const bg = tint === 'rose' ? 'bg-rose-50/40' : tint === 'amber' ? 'bg-amber-50/40' : tint === 'emerald' ? 'bg-emerald-50/30' : ''
  return (
    <li className={'lh-row ' + bg}>
      {/* On a phone the actions drop to their own line instead of squeezing the name to nothing
          (2026-11-09 audit: the Calls desk row showed "A…" under five icon buttons). */}
      <div className="flex items-center gap-x-2.5 gap-y-1.5 px-3 sm:px-4 py-2 flex-wrap sm:flex-nowrap">
        {lead}
        <div onClick={can ? toggle : undefined} className={`flex-1 min-w-[55%] sm:min-w-0 ${can ? 'cursor-pointer' : ''}`}>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[13.5px] font-semibold text-ink truncate max-w-[18rem]">{name}</span>
            {meta ? <span className="text-[12px] text-muted truncate max-w-[18rem]">{meta}</span> : null}
            {tags}
          </div>
        </div>
        {/* The actions and the chevron travel together. On a phone a long set of actions wraps inside its
            own block instead of running off the right edge (the Sales rows dragged the page sideways and
            hid Open and Delete), and the chevron stays at the end of that block instead of dropping to a
            line of its own (2026-11-23 audit). From 640px up it is the same single line as before. */}
        {(actions || can) ? (
          <div className="flex items-center gap-1 sm:gap-2.5 ml-auto max-w-full min-w-0 sm:shrink-0">
            {actions ? <div className="lh-row-actions flex items-center gap-1 flex-wrap justify-end min-w-0 sm:flex-nowrap sm:shrink-0">{actions}</div> : null}
            {can && <button onClick={toggle} title={open ? 'Close' : 'Open'} className="shrink-0 text-muted hover:text-ink p-1"><ChevronDown size={15} className={open ? 'rotate-180 transition' : 'transition'} /></button>}
          </div>
        ) : null}
      </div>
      {can && open && <div className="px-3 sm:px-4 pb-3 space-y-2">{children}</div>}
    </li>
  )
}

/** Section label above a LeanList. */
// FOLD (Jon, 2026-12-19: "all the other noise should basically disappear unless you click a tab"). A
// section given `fold` draws as one tappable bar (chevron, title, count) and shows its list only once
// opened. 'closed' starts shut, 'open' starts open; leave it off for a plain, always-open section.
// On a phone the bar carries no side note (it would squeeze the title); the note shows once opened.
export function LeanSection({ title, n, tone, right, fold, children }: { title: ReactNode; n?: number; tone?: 'rose'; right?: ReactNode; fold?: 'closed' | 'open'; children: ReactNode }) {
  const [open, setOpen] = useState(fold !== 'closed')
  if (fold) return (
    <section className="mb-2">
      <h2 className={`flex items-center gap-2 rounded-xl border border-line bg-white pr-3 text-[11px] font-bold uppercase tracking-wider ${tone === 'rose' ? 'text-rose-700' : 'text-muted'}`}>
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 py-3 pl-3 text-left uppercase tracking-wider hover:text-ink">
          <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
          <span className="truncate">{title}</span>
          {n != null ? <span className="tabular-nums">{n}</span> : null}
        </button>
        {right ? <span className="ml-auto hidden min-w-0 truncate normal-case tracking-normal font-medium sm:block">{right}</span> : null}
      </h2>
      {open ? <div className="mt-1.5 mb-3">
        {right ? <div className="mb-1.5 px-1 sm:hidden">{right}</div> : null}
        {children}
      </div> : null}
    </section>
  )
  return (
    <section className="mb-4">
      <h2 className={`text-[11px] font-bold uppercase tracking-wider mb-1.5 px-1 flex items-center gap-2 ${tone === 'rose' ? 'text-rose-700' : 'text-muted'}`}>
        {title}{n != null ? <span className="tabular-nums">{n}</span> : null}
        {right ? <span className="ml-auto normal-case tracking-normal font-medium">{right}</span> : null}
      </h2>
      {children}
    </section>
  )
}

export function LeanEmpty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-line bg-white px-4 py-6 text-center text-[13px] text-muted">{children}</div>
}

/** Long text clamped to two lines; click to read it all. */
export function Clamp({ text, lines = 2 }: { text: string; lines?: 2 | 3 }) {
  const [all, setAll] = useState(false)
  if (!text) return null
  return (
    <p onClick={() => setAll(a => !a)} className={`text-[12.5px] text-ink/85 cursor-pointer ${all ? '' : lines === 2 ? 'line-clamp-2' : 'line-clamp-3'}`}>{text}</p>
  )
}
