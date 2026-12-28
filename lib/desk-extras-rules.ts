// The shapes and small rules of the Listing desk's two borrowed lists (lib/desk-extras), pure, so the page
// can import them and plain node can test them (lib/__tests__/promo-desk.test.mjs).
export type CopyFix = { id: string; name: string; building: string; fixes: { kind: string; field: string; message: string }[] }
export type OnboardTodo = { id: string; title: string; owner: string; home: string; due: string; high: boolean; assignee: string }
export type OnboardOwner = { code: string; name: string; home: string; next: string; liveDate: string; daysLate: number }
/** A part is null when this person cannot open the page it comes from, or it could not be read. */
export type DeskExtras = { ok: boolean; error?: string; today: string; copy: { at: string; rows: CopyFix[] } | null; onboarding: { todos: OnboardTodo[]; owners: OnboardOwner[] } | null }

/** Soonest due first, no date last; high priority first on the same day. */
export function sortTodos(xs: OnboardTodo[]): OnboardTodo[] {
  return xs.slice().sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || Number(b.high) - Number(a.high) || a.owner.localeCompare(b.owner) || a.title.localeCompare(b.title))
}
export function dueText(due: string, today: string): { text: string; tone: 'rose' | 'amber' | 'slate' } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return null
  const d = Math.round((Date.parse(due + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000)
  if (d < 0) return { text: -d + (d === -1 ? ' day late' : ' days late'), tone: 'rose' }
  if (d === 0) return { text: 'due today', tone: 'amber' }
  return { text: 'due ' + new Date(due + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }), tone: 'slate' }
}
