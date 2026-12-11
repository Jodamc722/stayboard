// MORNING GAME PLAN — the pure rules under the new Field Run body (Jon, 2026-12-10, Team Briefs samples in
// /mnt/project-files/team-briefs/). The team plans the 8:00 huddle from it: decide (4 max) → the run (each
// person's stops in order, ⚡ same-day turns first, techs in the order the guest feels it) → the clock → guests in
// house with a problem → yesterday still open → this week. Agent sections come from field_run_inputs.
// Pure, so it is tested (lib/__tests__/game-plan.test.mjs). Rules: no door codes, no staffing or role changes,
// nothing repeated across sections.

export type InputItem = { text: string; unit?: string; person?: string; label?: string; when?: string }
export type InputRow = { section: string; agent?: string; items?: any }
export type Inputs = { decide: InputItem[]; run: InputItem[]; guests: InputItem[]; week: InputItem[] }

const one = (s: any, max: number, redact?: (s: string) => string | null) => {
  let t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  if (redact) t = String(redact(t) ?? '')
  return t.slice(0, max)
}

/** The agents' rows, cleaned by `redact` (in the app: cleanText then the field-recap noCodes mask; this module stays
 * import-free so node tests can load it), capped, grouped by section, one copy of each text. */
export function inputsOf(rows: InputRow[] | null | undefined, redact?: (s: string) => string | null): Inputs {
  const out: Inputs = { decide: [], run: [], guests: [], week: [] }
  const seen = new Set<string>()
  for (const r of rows || []) {
    const sec = String(r?.section || '') as keyof Inputs
    if (!(sec in out)) continue
    for (const x of Array.isArray(r.items) ? r.items : []) {
      if (!x || typeof x.text !== 'string') continue
      const text = one(x.text, 300, redact)
      if (!text) continue
      const key = sec + '|' + text.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const item: InputItem = { text }
      for (const k of ['unit', 'person', 'label', 'when'] as const) { const v = one(x[k], 40, redact); if (v) item[k] = v }
      out[sec].push(item)
    }
  }
  return out
}

export type Decision = { label: string; html: string; sub?: string; key: string }
/**
 * Decide before the 8:00 huddle: at most `cap`. What only Lighthouse knows (cleans with no one) comes first, then
 * the agents' items, then the rest of Lighthouse's. A unit already named by an earlier item is not named again.
 */
export function decisions(built: { first: Decision[]; rest: Decision[] }, agent: InputItem[], esc: (s: string) => string, cap = 4): Decision[] {
  const fromAgents: Decision[] = agent.map(x => ({ label: (x.label || 'TODAY').toUpperCase().slice(0, 14), html: (x.unit ? `<b>${esc(x.unit)}</b>: ` : '') + esc(x.text), sub: x.person ? esc('Who: ' + x.person) : undefined, key: (x.unit || x.text).toLowerCase() }))
  const out: Decision[] = []
  const keys = new Set<string>()
  for (const d of [...built.first, ...fromAgents, ...built.rest]) {
    if (out.length >= cap) break
    if (keys.has(d.key)) continue
    keys.add(d.key)
    out.push(d)
  }
  return out
}

export type Stop = { unit: string; what?: string; hot?: boolean; done?: boolean; guestIn?: boolean; arrivalToday?: boolean; late?: number; guestReported?: boolean }
/**
 * A tech's order: what the guest feels first. A guest-reported job in an occupied unit, then a job on a unit with
 * an arrival today, then other guest-reported work, then late recurring work, then the rest. Done jobs last.
 */
export function techOrder(stops: Stop[]): Stop[] {
  const rank = (s: Stop) => s.done ? 9 : (s.guestReported && s.guestIn) ? 0 : s.arrivalToday ? 1 : s.guestReported ? 2 : (s.late || 0) > 0 ? 3 : 4
  return stops.slice().sort((a, b) => rank(a) - rank(b) || (b.late || 0) - (a.late || 0) || a.unit.localeCompare(b.unit))
}

/** A cleaner's order: ⚡ same-day turns first, done last, then by unit. */
export function cleanOrder(stops: Stop[]): Stop[] {
  return stops.slice().sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || (b.hot ? 1 : 0) - (a.hot ? 1 : 0) || a.unit.localeCompare(b.unit))
}

/** Notes the agents left for one person's run, matched by first name. */
export function runNotesFor(person: string, notes: InputItem[]): InputItem[] {
  const f = String(person || '').trim().split(/\s+/)[0].toLowerCase()
  if (!f) return []
  return notes.filter(n => String(n.person || '').trim().split(/\s+/)[0].toLowerCase() === f)
}
