// REV CLEANS (Jon 2026-12-11: "scheduling is based on rev"). A departure clean counts toward planned hours,
// team capacity and the live KPI alerts only when its Breezeway task links (linked_reservation_id) to a Guesty
// reservation that is confirmed / checked in / checked out, has an accommodation fare above $0, and is not an
// owner stay. Owner stays, $0 stays and unlinked cleans are still tracked and shown as context, never counted.
// Pure: no imports, so node-run tests can load it.

export type RevReservation = { status?: string | null; source?: string | null; fare?: string | number | null } | null | undefined

export const REV_STATUSES = ['confirmed', 'checked_in', 'checked_out']

export function isOwnerSource(source: unknown): boolean {
  return /owner/i.test(String(source ?? ''))
}

export function isRevReservation(r: RevReservation): boolean {
  if (!r) return false
  const status = String(r.status ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!REV_STATUSES.includes(status)) return false
  if (isOwnerSource(r.source)) return false
  const fare = Number(r.fare)
  return Number.isFinite(fare) && fare > 0
}

/** "+N other tasks tracked, not counted" — the grey line under the KPI. Empty when N is 0. */
export function otherTrackedLine(n: number, lang: 'en' | 'es' = 'en'): string {
  if (!(n > 0)) return ''
  return lang === 'es'
    ? `+${n} ${n === 1 ? 'otra tarea registrada' : 'otras tareas registradas'}, sin contar`
    : `+${n} other ${n === 1 ? 'task' : 'tasks'} tracked, not counted`
}
