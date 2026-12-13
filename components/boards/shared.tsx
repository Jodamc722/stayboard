'use client'
// BOARDS — the pieces every part of the page shares: the card shape, the styles, saving, dates, the tap-twice button.
// One card shape for every board (My board, shared boards, Tasks & Projects), so they look and work alike.
import { useEffect, useState, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import type { Tone } from '@/components/lean'
import { priorityRank, type Area, type BoardSettings, type Media, type Priority } from '@/lib/boards-rules'
import { sourceOfKey, type SourceKey } from '@/lib/boards-sources-rules'
import { linkLabel, LANES as TEAM_KINDS } from '@/lib/board-rules'

export type Sub = { id: string; title: string; done: boolean; due: string | null }
export type CLink = { id: string; label: string; url: string }
export type Board = { id: string; kind: 'personal' | 'shared'; name: string; owner_email: string; members: string[]; areas: Area[]; settings: BoardSettings }
export type Person = { email: string; name: string }
export type Home = {
  me: string; personal: Board | null; shared: Board[]; team: { canEdit: boolean } | null; people: Person[]; googleConnected: boolean
  agents: { canEdit: boolean } | null; money: { allowed: boolean; canSet: boolean; people: string[] }
  presets?: { canSet: boolean }
}
/** One card, whichever board it is on. Tasks & Projects rows are mapped into this shape (fromTeam). */
export type Card = {
  id: string; title: string; notes: string; lane: string; area: string | null; due: string | null; due0: string | null; done: boolean; doneAt: string | null
  assignees: string[]; links: CLink[]; subs: Sub[]; summary: string | null; src: string | null; fromEmail: boolean
  priority: Priority | null; media: Media[]; created: string
  source?: SourceKey | 'agents' | null
  property?: string | null; comments?: number; photos?: number; auto?: boolean
}
export type Lane = { id: string; name: string; hint: string }
/** Tasks & Projects' kinds, shown as its areas. */
export const TEAM_AREAS: Area[] = TEAM_KINDS.map((k, i) => ({ id: k, name: k, color: (['sky', 'violet', 'amber', 'slate', 'rose'] as const)[i] || 'slate' }))

// ── Look ────────────────────────────────────────────────────────────────────────────────────────
export const BTN = 'inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-line bg-white text-[12.5px] font-semibold text-ink hover:bg-app disabled:opacity-40 whitespace-nowrap'
export const BTN_DARK = 'inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#0A175F] text-white text-[12.5px] font-semibold disabled:opacity-40 whitespace-nowrap'
export const BTN_DANGER = 'inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-rose-600 text-white text-[12.5px] font-semibold whitespace-nowrap'
export const CHIP = 'shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-line bg-white text-[12.5px] font-semibold text-ink hover:bg-app whitespace-nowrap'
export const CHIP_ON = 'shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[#0A175F] bg-[#0A175F] text-white text-[12.5px] font-semibold whitespace-nowrap'
export const FIELD = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[16px] sm:text-[13px] text-ink'
export const LABEL = 'text-[12px] font-semibold text-muted'
export const STRIP = 'flex items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible -mx-1 px-1'
export const ICON_BTN = 'shrink-0 w-8 h-8 inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-app'
export const chip = (on: boolean) => (on ? CHIP_ON : CHIP)

/** The colour of a priority, whichever board: the accent on its lane header and its tag on a row. */
export const PRIO_LOOK: Record<string, { tone: Tone; bar: string; name: string }> = {
  urgent: { tone: 'roseSolid', bar: 'bg-rose-600', name: 'Urgent' },
  high: { tone: 'roseSolid', bar: 'bg-rose-500', name: 'High' },
  med: { tone: 'amber', bar: 'bg-amber-400', name: 'Medium' },
  low: { tone: 'sky', bar: 'bg-sky-400', name: 'Low' },
}
/** Tasks & Projects' High sits under Urgent, so it is amber there. */
export const TEAM_PRIO_LOOK: Record<string, { tone: Tone; bar: string; name: string }> = {
  urgent: PRIO_LOOK.urgent, high: { tone: 'amber', bar: 'bg-amber-400', name: 'High' }, low: PRIO_LOOK.low,
}

// ── Dates ───────────────────────────────────────────────────────────────────────────────────────
export const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
export const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const niceDate = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
export const shortDate = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
/**
 * Late since when, or null. A card past its date, and a card roll-over moved to today (its first date is in due0):
 * roll-over must not hide that it is late. A card someone moved to a later date on purpose is not late.
 */
export function lateSince(c: { due: string | null; due0: string | null; done: boolean }, t: string): string | null {
  if (c.done || !c.due) return null
  if (c.due0 && c.due0 < c.due && c.due <= t) return c.due0
  return c.due < t ? c.due : null
}
export function dueTag(c: { due: string | null; due0: string | null; done: boolean }, t: string): { tone: Tone; label: string } | null {
  if (!c.due) return null
  if (c.done) return { tone: 'slate', label: shortDate(c.due) }
  const since = lateSince(c, t)
  if (since) return { tone: 'rose', label: 'Late since ' + shortDate(since) }
  if (c.due === t) return { tone: 'amber', label: 'Today' }
  if (c.due === addDays(t, 1)) return { tone: 'slate', label: 'Tomorrow' }
  return { tone: 'slate', label: niceDate(c.due) }
}

// ── Words ───────────────────────────────────────────────────────────────────────────────────────
export const first = (s: string) => String(s || '').split('@')[0].split(/[.\s]/)[0]
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const rid = () => Math.random().toString(36).slice(2, 10)
/** The Claude line says the thread looks finished (on any line: agents' dated lines can sit above it). */
export const looksFinished = (c: Card) => !c.done && /(^|\n)\s*looks finished/i.test(c.summary || '')
export const durLabel = (s: number | null) => { if (!s && s !== 0) return ''; const n = Math.round(s); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0') }

// ── Saving ──────────────────────────────────────────────────────────────────────────────────────
export const OFFLINE = 'No connection — that did not save.'
/** A browser's network failure in plain words. */
export const friendly = (e: unknown): string => {
  const m = String((e as any)?.message || e || '')
  if ((typeof navigator !== 'undefined' && navigator.onLine === false) || /failed to fetch|networkerror|load failed|network request failed|the internet connection/i.test(m)) return OFFLINE
  return m || 'Something went wrong. Try again.'
}
export async function send(url: string, body: any): Promise<{ ok: boolean; error?: string; [k: string]: any }> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    return r.ok && j.ok !== false ? { ok: true, ...j } : { ok: false, error: String(j.error || j.message || 'Could not save (' + r.status + ')') }
  } catch (e: any) { return { ok: false, error: friendly(e) } }
}
export const mediaUrl = (board: string, card: string, path: string) =>
  '/api/boards/media?board=' + encodeURIComponent(board) + '&card=' + encodeURIComponent(card) + '&path=' + encodeURIComponent(path)

// ── Cards in and out ────────────────────────────────────────────────────────────────────────────
export function fromTeam(it: any): Card {
  const links: CLink[] = [...(it.links || []).map((l: any) => ({ id: String(l.id), label: String(l.label || linkLabel(l.url)), url: String(l.url) }))]
  return {
    id: String(it.id), title: String(it.title || ''), notes: String(it.details || ''), lane: String(it.priority || 'normal'), area: String(it.lane || 'Tasks'),
    due: it.due || null, due0: null, done: !!it.done, doneAt: it.doneAt || null, assignees: Array.isArray(it.assignees) ? it.assignees : [], links, subs: [],
    summary: null, src: it.createdBy || null, fromEmail: false, property: it.property || null, comments: (it.comments || []).length, photos: (it.photos || []).length, auto: !!it.auto,
    priority: null, media: [], created: String(it.createdAt || ''),
  }
}
export function fromMine(c: any): Card {
  return {
    id: String(c.id), title: String(c.title || ''), notes: String(c.notes || ''), lane: String(c.bucket || 'inbox'), area: c.area || null,
    due: c.due_on || null, due0: c.due0 || null, done: !!c.done, doneAt: c.done_at || null, assignees: c.assignees || [], links: c.links || [], subs: c.subs || [],
    summary: c.summary || null, src: c.src || null, fromEmail: sourceOfKey(c.thread_id) === 'gmail', source: sourceOfKey(c.thread_id),
    priority: (['high', 'med', 'low'].includes(c.priority) ? c.priority : null) as Priority | null, media: Array.isArray(c.media) ? c.media : [], created: String(c.created_at || ''),
  }
}

// ── Order ───────────────────────────────────────────────────────────────────────────────────────
export type SortKey = 'priority' | 'due' | 'newest'
export const SORTS: { key: SortKey; label: string }[] = [{ key: 'priority', label: 'Priority' }, { key: 'due', label: 'Due' }, { key: 'newest', label: 'Newest' }]
const TEAM_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 }
export const rankOf = (c: Card, team: boolean) => (team ? TEAM_RANK[c.lane] ?? 2 : priorityRank(c.priority))
export function sortBy(cards: Card[], key: SortKey, team: boolean): Card[] {
  const idx = new Map(cards.map((c, i) => [c.id, i]))
  const due = (c: Card) => c.due || '9999'
  const cmp: Record<SortKey, (a: Card, b: Card) => number> = {
    priority: (a, b) => rankOf(a, team) - rankOf(b, team) || (due(a) < due(b) ? -1 : due(a) > due(b) ? 1 : 0),
    due: (a, b) => (due(a) < due(b) ? -1 : due(a) > due(b) ? 1 : 0) || rankOf(a, team) - rankOf(b, team),
    newest: (a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0),
  }
  return cards.slice().sort((a, b) => cmp[key](a, b) || (idx.get(a.id)! - idx.get(b.id)!))
}

// ── Tap twice ───────────────────────────────────────────────────────────────────────────────────
/** A risky button: the first tap asks, the second does it (TaskBoard's "Yes, delete it" / "Keep it"). */
export function ConfirmButton({ label, yes, onYes, icon = <Trash2 className="w-3.5 h-3.5" />, disabled, className }: {
  label: ReactNode; yes: ReactNode; onYes: () => void; icon?: ReactNode; disabled?: boolean; className?: string
}) {
  const [sure, setSure] = useState(false)
  useEffect(() => { if (!sure) return; const t = window.setTimeout(() => setSure(false), 6000); return () => window.clearTimeout(t) }, [sure])
  return sure
    ? <span className="inline-flex items-center gap-1.5 flex-wrap"><button type="button" className={BTN_DANGER} onClick={() => { setSure(false); onYes() }} disabled={disabled}>{icon}{yes}</button><button type="button" className={BTN} onClick={() => setSure(false)}>Keep it</button></span>
    : <button type="button" className={className || BTN + ' text-muted hover:text-rose-700'} onClick={() => setSure(true)} disabled={disabled}>{icon}{label}</button>
}
