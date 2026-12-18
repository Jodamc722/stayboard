// EVE HANDS WORK TO THE AGENT TEAM (Jon, 2026-12-09: "eve in slack is not great, eve should be chief of staff
// and work with agents to build"). The rules part of desk_handoff, with no imports so
// lib/eve/__tests__/handoff-rules.test.mjs loads it with plain node: which lanes exist, what each one takes,
// which desk area a handoff lands in, and the one line she says to the person after a handoff.
//
// The keys are DESK_AGENTS keys (lib/agent-desk.ts); the test fails if the two drift.

export type Lane = { key: string; name: string; takes: string; area: string }

export const LANES: ReadonlyArray<Lane> = [
  { key: 'builder', name: 'Builder', takes: 'a Lighthouse bug, a missing feature, anything that needs code or a new button', area: 'app' },
  { key: 'service', name: 'Customer Service', takes: 'a guest case: claim, refund or compensation, escalation, a reservation problem, a guest-affecting glitch', area: 'guests' },
  { key: 'guests', name: 'Guests', takes: 'routine guest messaging and reviews', area: 'guests' },
  { key: 'money', name: 'Owners & Money', takes: 'owners, owner statements, owner reports, payouts, 1099s and QuickBooks', area: 'statements' },
  // Penny's assistant (Jon, 2026-12-16: "Looks like Penny is being overloaded, give her an agent assistant.").
  { key: 'billing', name: 'Bea · Billables', takes: 'billables, Breezeway billable tasks, invoices, reimbursements and bill-backs to owners', area: 'billables' },
  { key: 'revenue', name: 'Revenue', takes: 'pricing, listings, house rules, pacing', area: 'revenue' },
  { key: 'adam', name: 'Adam', takes: 'Cloudbeds and the Garden Hotel (Botanica)', area: 'ops' },
  { key: 'team', name: 'Team', takes: 'crews, staffing, hiring, labor and payroll questions', area: 'team' },
  { key: 'properties', name: 'Properties', takes: 'maintenance follow-through, building facts, owner mappings, the property FAQ', area: 'ops' },
  { key: 'sales', name: 'Sales', takes: 'new owners, sales copy, onboarding a new unit', area: 'onboarding' },
  { key: 'marketing', name: 'Marketing', takes: 'ads, Ad Studio, visuals, campaigns', area: 'marketing' },
  { key: 'data', name: 'Data', takes: 'a number that looks wrong, a feed that stopped, a report', area: 'app' },
  { key: 'hospitality', name: 'Hospitality', takes: 'reviewing wording that guests or owners will read', area: 'guests' },
  { key: 'security', name: 'Security', takes: 'access, keys, a possible leak, anything that looks like a security problem', area: 'app' },
  { key: 'maintenance', name: 'Gus · Maintenance', takes: 'a repair, a vendor, upkeep, a recurring maintenance problem', area: 'ops' },
  { key: 'housekeeping', name: 'Hazel · Housekeeping', takes: 'cleaning quality, checklists, housekeeping hours and training', area: 'ops' },
  { key: 'inventory', name: 'Ivy · Inventory', takes: 'stock, linen, supplies and reorders', area: 'ops' },
  { key: 'reviews', name: 'Remi · Reviews', takes: 'a guest review, a review reply, a pattern in reviews', area: 'guests' },
  { key: 'listings', name: 'Lola · Listing Reviewer', takes: 'checking a listing before or after it changes', area: 'revenue' },
  { key: 'onboarding', name: 'Ollie · Onboarding Tracker', takes: 'where a new unit stands on its way to launch', area: 'onboarding' },
  { key: 'recaps', name: 'Scout · Supervisor Recaps', takes: 'the daily supervisor recaps', area: 'team' },
  { key: 'briefs', name: 'Bree · Team Briefs', takes: 'morning game plans, unassigned cleans, the reservation audit', area: 'team' },
  { key: 'trainer', name: 'Tess · Trainer', takes: 'how an agent should work, a lesson learned, agent training', area: 'other' },
  { key: 'roadmap', name: 'Nova · Roadmap', takes: 'the roadmap, a future project idea', area: 'other' },
  { key: 'pi', name: 'PI · Investigator', takes: 'the screensaver, board person search, camera health', area: 'app' },
  { key: 'jon', name: 'Jon', takes: 'a decision only Jon can make: money above the line, a new rule, a person', area: 'other' },
]

export const LANE_KEYS: ReadonlyArray<string> = LANES.map(l => l.key)
export const laneOf = (key: unknown): Lane | null => LANES.find(l => l.key === String(key || '').trim().toLowerCase()) || null

/** The lanes as prompt lines: "builder (Builder): a Lighthouse bug, …". */
export function lanesForPrompt(): string {
  return LANES.map(l => `${l.key} (${l.name}): ${l.takes}`).join('\n')
}

/**
 * Eve's own handoffs are marked 'eve_slack', not 'eve': the Chief of Staff agent writes its desk rows as 'eve' (55 on
 * 2026-12-09), and counting those would have hit the daily cap and filled my_handoffs with someone else's work.
 */
export const HANDOFF_SOURCE = 'eve_slack' as const

export type HandoffInput = { agent_key?: unknown; title?: unknown; detail?: unknown; priority?: unknown; link?: unknown }
export type HandoffRow = { agent: string; title: string; detail: string | null; priority: 'now' | 'week' | 'later'; link: string | null; area: string; state: 'next'; source: typeof HANDOFF_SOURCE }

const clip = (v: unknown, n: number) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n)

/** Validate a handoff and shape its agent_desk_tasks row. An error is said back to the model, not thrown. */
export function shapeHandoff(input: HandoffInput, opts: { askedBy?: string | null; where?: string | null } = {}): { ok: true; row: HandoffRow } | { ok: false; error: string } {
  const lane = laneOf(input.agent_key)
  if (!lane) return { ok: false, error: `agent_key must be one of: ${LANE_KEYS.join(', ')}` }
  const title = clip(input.title, 140)
  if (title.length < 6) return { ok: false, error: 'Give the handoff a title that says what needs doing (a unit, a name, a date).' }
  const p = String(input.priority || '').toLowerCase()
  const priority = p === 'now' || p === 'later' ? p : 'week'
  const linkRaw = clip(input.link, 500)
  const link = /^https:\/\/[^\s]+$/.test(linkRaw) ? linkRaw : null
  const asked = [opts.askedBy ? `Asked by ${clip(opts.askedBy, 80)}` : '', opts.where ? `in ${clip(opts.where, 80)}` : ''].filter(Boolean).join(' ')
  const body = clip(input.detail, 1500)
  const detail = [body, asked ? `(${asked}, handed over by Eve.)` : '(Handed over by Eve.)'].filter(Boolean).join('\n\n')
  return { ok: true, row: { agent: lane.key, title, detail: detail || null, priority, link, area: lane.area, state: 'next', source: HANDOFF_SOURCE } }
}

/** The one line to the person after a handoff: who has it and where to see it. */
export function handoffLine(agentKey: string, title: string): string {
  const lane = laneOf(agentKey)
  const who = lane ? lane.name : agentKey
  if (agentKey === 'jon') return `That one's Jon's call, so it's on his desk now ("${title}"). I'll say here when he decides.`
  return `${who} has "${title}" now. You can follow it on Lighthouse → Agents, and I'll post here when it's done.`
}

/** The line she posts back in the thread when the desk shows it done. */
export function doneLine(agentKey: string, title: string, note?: string | null): string {
  const lane = laneOf(agentKey)
  const n = clip(note, 200)
  return `Done: "${title}" (${lane ? lane.name : agentKey}).${n ? ' ' + n : ''}`
}
