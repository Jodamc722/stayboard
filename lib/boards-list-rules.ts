// MY BOARD LIST VIEW (Jon, 2026-12-11 "Finish my board, I like your vision"; 2026-12-13 "not working the way it should,
// does not look the way it should"). Pillar: Absolute clarity. The list groups cards by date, not by priority:
// Overdue, Today, Next 7 days, Later, No date, then Agents working on it (desk doing/next) and Finished (collapsed).
// Pure: the component (components/boards/ListView) and the tests share it.

export type ListSection = 'overdue' | 'today' | 'week' | 'later' | 'nodate' | 'agents' | 'finished'
export const LIST_SECTIONS: { id: ListSection; name: string; empty?: string }[] = [
  { id: 'overdue', name: 'Overdue' },
  { id: 'today', name: 'Today', empty: 'Nothing due today.' },
  { id: 'week', name: 'Next 7 days' },
  { id: 'later', name: 'Later' },
  { id: 'nodate', name: 'No date' },
  { id: 'agents', name: 'Agents working on it' },
  { id: 'finished', name: 'Finished' },
]
export type ListTile = 'overdue' | 'today' | 'yes' | 'agents'

export type ListCard = {
  due: string | null; due0: string | null; done: boolean; doneAt: string | null
  agent?: { state: string } | null; approvals?: boolean; created?: string; title?: string
}

const plusDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** Late, as the lanes say it: past its date, or rolled over to today from an earlier first date. */
export function isOverdue(c: ListCard, t: string): boolean {
  if (c.done || !c.due) return false
  if (c.due0 && c.due0 < c.due && c.due <= t) return true
  return c.due < t
}
/** An agent is on it and nothing is needed from Jon. */
export const agentWorking = (c: ListCard) => !c.done && !!c.agent && (c.agent.state === 'doing' || c.agent.state === 'next')
/** Something waits on Jon's yes: the agent asked, or the approvals card. */
export const needsYes = (c: ListCard) => !c.done && (!!c.approvals || c.agent?.state === 'needs')

/** The one section a card sits in. Overdue wins over everything; an agent's card sits with the agents unless it is late. */
export function sectionOf(c: ListCard, t: string): ListSection {
  if (c.done) return 'finished'
  if (isOverdue(c, t)) return 'overdue'
  if (agentWorking(c)) return 'agents'
  if (!c.due) return 'nodate'
  if (c.due === t) return 'today'
  if (c.due <= plusDays(t, 7)) return 'week'
  return 'later'
}

/** Finished shows only the last 7 days (by when it was done); the count says how many. */
export const recentlyDone = (c: ListCard, t: string) => c.done && !!c.doneAt && c.doneAt.slice(0, 10) >= plusDays(t, -7)

export function tileCounts(cards: ListCard[], t: string): Record<ListTile, number> {
  const open = cards.filter(c => !c.done)
  return {
    overdue: open.filter(c => isOverdue(c, t)).length,
    today: open.filter(c => c.due === t && !isOverdue(c, t)).length,
    yes: open.filter(needsYes).length,
    agents: open.filter(agentWorking).length,
  }
}
export function tileMatch(c: ListCard, tile: ListTile, t: string): boolean {
  if (c.done) return false
  if (tile === 'overdue') return isOverdue(c, t)
  if (tile === 'today') return c.due === t && !isOverdue(c, t)
  if (tile === 'yes') return needsYes(c)
  return agentWorking(c)
}

/** Within a section: due date first (no date last), then oldest first; Finished newest done first. */
export function sortInSection<T extends ListCard>(list: T[], s: ListSection): T[] {
  const idx = new Map(list.map((c, i) => [c, i]))
  if (s === 'finished') return list.slice().sort((a, b) => (a.doneAt || '') < (b.doneAt || '') ? 1 : (a.doneAt || '') > (b.doneAt || '') ? -1 : idx.get(a)! - idx.get(b)!)
  const d = (c: ListCard) => c.due || '9999'
  return list.slice().sort((a, b) => (d(a) < d(b) ? -1 : d(a) > d(b) ? 1 : 0) || ((a.created || '') < (b.created || '') ? -1 : (a.created || '') > (b.created || '') ? 1 : 0) || idx.get(a)! - idx.get(b)!)
}

/** Two letters for the avatar: "Penny" -> "PE"? No: first letters of up to two words, else the first two letters. */
export function initials(name: string): string {
  const w = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!w.length) return '?'
  return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase()
}

/** The page's date line: "Sunday, December 13". */
export const dateLine = (t: string) => new Date(t + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
