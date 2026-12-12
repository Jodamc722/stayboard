// BOARD SEARCH (screensaver v2 PR B, spec /mnt/project-files/screensaver/screensaver-v2-spec.md): Jon and admins
// type a person, a unit or a building over the screensaver and get today's picture. Never on the office TV.
// Pure rules, no imports, so the node tests load this file as it is (lib/__tests__/saver-search.test.mjs).
// Nothing about pay, HR or departures is ever read for it; everyone shows the same way.

export type HitKind = 'person' | 'unit' | 'building'
export type Hit = { kind: HitKind; key: string; label: string; sub?: string }

/** The query as typed, made safe to match: 2 to 40 characters, lower case, letters/digits/space/-/ only. */
export function normQ(q: unknown): string | null {
  const s = String(q ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 /-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)
  return s.length >= 2 ? s : null
}
const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** How well a label matches: 3 exact, 2 a word starts with the query, 1 contains it, 0 no. Every query word must hit. */
export function matchScore(q: string, label: string): number {
  const l = fold(label), words = l.split(/[\s/-]+/).filter(Boolean)
  if (l === q) return 3
  const parts = q.split(' ').filter(Boolean)
  if (!parts.every(p => l.includes(p))) return 0
  return parts.every(p => words.some(w => w.startsWith(p))) ? 2 : 1
}

/** The best `max` hits, people first on a tie, then shorter labels. Duplicates (same kind + label) collapse. */
export function rankHits(q: string, items: Hit[], max = 8): Hit[] {
  const order: Record<HitKind, number> = { person: 0, building: 1, unit: 2 }
  const seen = new Set<string>()
  return items
    .map(h => ({ h, s: matchScore(q, h.label) }))
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || order[a.h.kind] - order[b.h.kind] || a.h.label.length - b.h.label.length || a.h.label.localeCompare(b.h.label))
    .filter(x => { const k = x.h.kind + '|' + fold(x.h.label); if (seen.has(k)) return false; seen.add(k); return true })
    .slice(0, max).map(x => x.h)
}

/** The building word of a listing ("Alpha Tower 502" → "Alpha"); '' when none. */
export const buildingOf = (b: unknown): string => String(b || '').trim().split(/\s+/)[0] || ''

/** Same person? Exact, first + last, or one name is the other's first + last initial-free prefix. Never fuzzy. */
export function samePerson(a: string, b: string): boolean {
  const x = fold(a).replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean), y = fold(b).replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean)
  if (!x.length || !y.length) return false
  if (x.join(' ') === y.join(' ')) return true
  if (x.length >= 2 && y.length >= 2) return x[0] === y[0] && x[x.length - 1] === y[y.length - 1]
  return false
}

export type TaskState = 'done' | 'running' | 'open'
export function taskState(t: { status?: string | null; started_at?: string | null; finished_at?: string | null }): TaskState {
  const s = String(t.status || '').toLowerCase()
  if (t.finished_at || /finish|complete|closed|approved/.test(s)) return 'done'
  if (t.started_at || /progress|started/.test(s)) return 'running'
  return 'open'
}
/** A person's status right now: on a task, clocked in, done for the day, or not in. Plain words, no blame. */
export function personStatus(tasks: { state: TaskState }[], punch: { open: boolean; clockOut?: string | null } | null): 'working' | 'clocked in' | 'done' | 'not in' {
  if (tasks.some(t => t.state === 'running')) return 'working'
  if (punch?.open) return 'clocked in'
  if (punch && !punch.open && punch.clockOut) return 'done'
  if (tasks.length && tasks.every(t => t.state === 'done')) return 'done'
  return 'not in'
}
