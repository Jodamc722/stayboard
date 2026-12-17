// THE AGENT DESK OVER A KEY (Jon, 2026-12-17: "I want my other Claude account that's connected to Lighthouse to operate
// with similar data from your agents. And as it does things, it communicates to the agents here."). Spec:
// /mnt/project-files/second-account/bridge-spec.md. Lighthouse is the shared brain: the other account reads the desk and
// the feed, adds tasks for an agent, and leaves notes; the agents here pick those up. It never sends, pays, deletes or
// approves. Pure (node tests: lib/__tests__/desk-v1-rules.test.mjs).
import { DESK_AGENT_KEYS, DESK_AREA_KEYS, isDeskPriority } from './agent-desk'

export const BRIDGE_SOURCE = 'claude-2'
/** The other account's words → the feed's kinds: what it did, what it found, what it asks. */
export const NOTE_KINDS = { did: 'result', found: 'update', ask: 'decision' } as const
export type NoteKind = keyof typeof NOTE_KINDS

const clip = (v: unknown, n: number) => String(v ?? '').replace(/\s+\n/g, '\n').trim().slice(0, n)
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
const url = (v: unknown) => (typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v) ? v.slice(0, 500) : null)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type DeskAdd = { title: string; detail: string | null; agent: string; state: 'next'; area: string; priority: string; due: string | null; link: string | null; source: string }
export type DeskNote = { agent: string; kind: string; area: string | null; title: string; detail: string | null; link: string | null; task_id: string | null }

/** A task for one of the agents here. Unknown or missing agent → Eve (she routes it); 'jon' is not a target here. */
export function cleanDeskAdd(b: any): { ok: true; row: DeskAdd } | { ok: false; error: string } {
  const title = clip(b?.title, 300)
  if (!title) return { ok: false, error: 'A task needs a title.' }
  const want = String(b?.agent || '')
  const agent = want !== 'jon' && DESK_AGENT_KEYS.has(want) ? want : 'eve'
  return { ok: true, row: {
    title, detail: clip(b?.detail, 2000) || null, agent, state: 'next',
    area: DESK_AREA_KEYS.has(b?.area) ? b.area : 'other',
    priority: isDeskPriority(b?.priority) ? b.priority : 'week',
    due: day(b?.due), link: url(b?.link), source: BRIDGE_SOURCE,
  } }
}

/** A note on the feed, always signed by the other account (never by an agent here). */
export function cleanDeskNote(b: any): { ok: true; row: DeskNote } | { ok: false; error: string } {
  const title = clip(b?.title, 300)
  if (!title) return { ok: false, error: 'A note needs a title.' }
  const k = String(b?.kind || 'did') as NoteKind
  if (!(k in NOTE_KINDS)) return { ok: false, error: 'kind is did, found or ask.' }
  const tid = String(b?.task_id || '')
  if (tid && !UUID.test(tid)) return { ok: false, error: 'task_id is not a desk task id.' }
  return { ok: true, row: {
    agent: BRIDGE_SOURCE, kind: NOTE_KINDS[k], area: DESK_AREA_KEYS.has(b?.area) ? b.area : null,
    title, detail: clip(b?.detail, 2000) || null, link: url(b?.link), task_id: tid || null,
  } }
}
