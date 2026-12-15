// lib/crew-share.ts — MORE THAN ONE PERSON ON A TASK (Jon, 2026-12-15: "we need to be able to assign more than one
// person in scheduler from lighthouse. also we need to track multiple team members in breezeway when assigned").
//
// Until now a Breezeway task with several assignees counted for ONE person only: the first assignee who works in the
// field (Jon, 2026-09-07, lib/labor-econ doer). With the switch on (app_settings schedule_multi_assign.shareCredit),
// every field assignee on the task is credited: each one counts the task, and its money and KPI hours are split evenly
// between them, so two cleaners on a 2-hour turn each carry 1 KPI hour. Office people listed on a task are still
// shown on it and still never credited. Switch off = exactly the old single-doer rule.
//
// Pure: no value imports, so node can test it directly.

export const MULTI_ASSIGN_KEY = 'schedule_multi_assign'
/** Breezeway takes up to 3 assignees per task from us (the bz_task op's own limit). */
export const MAX_CREW = 3

export type MultiAssign = { enabled: boolean; shareCredit: boolean }
/** The switch as saved: { enabled } shows "+ helper" in the Scheduler, { shareCredit } splits credit. Both default off. */
export function readMultiAssign(raw: any): MultiAssign {
  const v = raw && typeof raw === 'object' ? raw : {}
  return { enabled: v.enabled === true, shareCredit: v.shareCredit === true }
}

export type CrewShare = { name: string; share: number }

/**
 * Who is credited with a task, and with what share.
 * `listed` = assignee names in Breezeway's order, already put on the roster spelling.
 * `isOffice(name)` = an office person (shown, never credited).
 * `fallback` = the single doer the old rule picks (first field assignee, else first listed, else who finished it).
 * Off, or fewer than two field people on it: the old rule, one person with share 1.
 */
export function crewShares(listed: string[], isOffice: (name: string) => boolean, fallback: string | null, shareCredit: boolean): CrewShare[] {
  if (!fallback) return []
  if (!shareCredit) return [{ name: fallback, share: 1 }]
  const seen: Record<string, boolean> = {}
  const field: string[] = []
  for (const raw of listed) {
    const n = String(raw || '').trim()
    if (!n || seen[n] || isOffice(n)) continue
    seen[n] = true
    field.push(n)
  }
  if (field.length < 2) return [{ name: fallback, share: 1 }]
  const share = 1 / field.length
  return field.map(name => ({ name, share }))
}

/** A helper list for one clean in the Scheduler: whole ids, no repeats, never the main cleaner, at most MAX_CREW - 1. */
export function cleanHelpers(mainId: number | null, helpers: { id: any; name?: any }[]): { id: number; name: string }[] {
  const out: { id: number; name: string }[] = []
  const seen: Record<string, boolean> = {}
  if (mainId != null) seen[String(mainId)] = true
  for (const h of Array.isArray(helpers) ? helpers : []) {
    const id = Number(h && h.id)
    if (!Number.isInteger(id) || id <= 0 || seen[String(id)]) continue
    seen[String(id)] = true
    out.push({ id, name: String((h && h.name) || '').slice(0, 120) })
    if (out.length >= MAX_CREW - 1) break
  }
  return out
}
