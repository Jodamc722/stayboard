// WEEK VIEW ASSIGN (Jon, 2026-12-17: "on the week schedule side ... you should be able to assign cleaners
// directly from there ... it should show if it's assigned or unassigned"). Pure rules for the chip on
// each clean of the week grid; components/WeekAssign renders them.

export type WeekChip = { kind: 'assigned' | 'unassigned' | 'none'; label: string; urgent: boolean; title: string }

function addDay(d: string, n: number): string {
  const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10)
}
function first(n: string): string { return String(n || '').trim().split(/\s+/)[0] || '' }

/**
 * Vendor rows and moved-off pointers have nothing of ours to assign. Unassigned is red only when the
 * clean is today or tomorrow (Mia's rule: red means act now). Done cleans show who did them.
 */
export function weekChip(c: { assignedNames?: string[] | null; date: string; vendor?: string | null; movedTo?: string | null }, today: string): WeekChip {
  if (c.vendor || c.movedTo) return { kind: 'none', label: '', urgent: false, title: '' }
  const names = (c.assignedNames || []).filter(Boolean)
  if (names.length) {
    const label = first(names[0]) + (names.length > 1 ? ' +' + (names.length - 1) : '')
    return { kind: 'assigned', label, urgent: false, title: names.join(', ') }
  }
  const urgent = c.date >= today && c.date <= addDay(today, 1)
  return { kind: 'unassigned', label: 'Unassigned', urgent, title: urgent ? 'Nobody on this clean yet, and it is ' + (c.date === today ? 'today' : 'tomorrow') : 'Nobody on this clean yet' }
}

/** Hours already on each person that day (first assignee carries the clean), for the picker hint. */
export function hoursByPerson(cleans: { assignedNames?: string[] | null; vendor?: string | null; movedTo?: string | null }[], hoursOf: (c: any) => number | null): Record<string, number> {
  const out: Record<string, number> = {}
  for (const c of cleans) {
    if (c.vendor || c.movedTo) continue
    const n = (c.assignedNames || []).filter(Boolean)[0]
    if (!n) continue
    const h = hoursOf(c) || 0
    const k = n.trim().toLowerCase()
    out[k] = Math.round(((out[k] || 0) + h) * 10) / 10
  }
  return out
}
