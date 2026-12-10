// Which Slack channels Eve joins (Jon, 2026-12-10: "She should be in every channel except for GM channel …
// or any manage channels managed by Laura or Eric"). Pure, so the test can pin every reason.
//
// Slack has no "manager" field, so a channel's CREATOR stands in for who manages it. #everybody was created
// by Laura but Jon confirmed Eve joins it, so it sits in `include`, which beats the creator rule (never the
// exclude list or the shared-channel rule).

export type JoinConfig = {
  /** Channel ids Eve never joins. Jon can add more by hand. */
  exclude: string[]
  /** Slack user ids whose channels Eve skips (Laura English, Eric E). */
  skipCreators: string[]
  /** Channel ids Eve joins even though a skipCreator made them. */
  include: string[]
  /** Slack Connect / shared channels. Off by default (Security, 12-10): listed for Jon instead. */
  allowShared: boolean
}

export const JOIN_DEFAULTS: JoinConfig = {
  exclude: ['C04JB4FG6JD'],                   // #vr-gm
  skipCreators: ['U01M7TQ8ACF', 'U01N1ABRFG9'], // Laura English, Eric E
  include: ['C01MURXK2QL'],                   // #everybody (Jon confirmed 12-10)
  allowShared: false,
}

export type ChannelInfo = {
  id: string
  name: string
  isPrivate: boolean
  isMember: boolean
  isArchived?: boolean
  isShared?: boolean     // is_shared or is_ext_shared or is_org_shared
  creator?: string
}

export type SkipReason = 'already_in' | 'archived' | 'excluded' | 'creator' | 'shared' | 'private'
export type Plan = {
  join: { id: string; name: string; why?: 'include_override' }[]
  skip: { id: string; name: string; reason: SkipReason; detail?: string }[]
  /** Private channels Eve is not in. A bot can't join these; someone in the room must /invite her. */
  privateNotIn: { id: string; name: string }[]
  alreadyIn: number
}

const ids = (v: unknown): string[] => Array.isArray(v) ? v.map(x => String(x || '').trim()).filter(x => /^[A-Z0-9]{6,}$/.test(x)) : []

/** Whatever is stored, merged over the defaults. An empty stored list means "none", not "default". */
export function joinConfig(stored: any): JoinConfig {
  const s = stored && typeof stored === 'object' ? stored : {}
  return {
    exclude: Array.isArray(s.exclude) ? ids(s.exclude) : JOIN_DEFAULTS.exclude.slice(),
    skipCreators: Array.isArray(s.skipCreators) ? ids(s.skipCreators) : JOIN_DEFAULTS.skipCreators.slice(),
    include: Array.isArray(s.include) ? ids(s.include) : JOIN_DEFAULTS.include.slice(),
    allowShared: s.allowShared === true,
  }
}

export function planJoins(channels: ChannelInfo[], cfg: JoinConfig, creatorNames: Record<string, string> = {}): Plan {
  const plan: Plan = { join: [], skip: [], privateNotIn: [], alreadyIn: 0 }
  const exclude = new Set(cfg.exclude), include = new Set(cfg.include), creators = new Set(cfg.skipCreators)
  const seen = new Set<string>()
  for (const c of channels) {
    if (!c || !c.id || seen.has(c.id)) continue
    seen.add(c.id)
    const row = { id: c.id, name: c.name || c.id }
    if (c.isArchived) { plan.skip.push({ ...row, reason: 'archived' }); continue }
    if (c.isMember) { plan.alreadyIn++; continue }
    // Order matters: the GM room and shared rooms are never joined, whatever the include list says.
    if (exclude.has(c.id)) { plan.skip.push({ ...row, reason: 'excluded' }); continue }
    if (c.isShared && !cfg.allowShared) { plan.skip.push({ ...row, reason: 'shared', detail: 'Slack Connect or shared channel' }); continue }
    if (c.isPrivate) { plan.privateNotIn.push(row); plan.skip.push({ ...row, reason: 'private', detail: 'needs an /invite from someone in it' }); continue }
    if (c.creator && creators.has(c.creator)) {
      if (include.has(c.id)) { plan.join.push({ ...row, why: 'include_override' }); continue }
      plan.skip.push({ ...row, reason: 'creator', detail: 'created by ' + (creatorNames[c.creator] || c.creator) })
      continue
    }
    plan.join.push(row)
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  plan.join.sort(byName); plan.skip.sort(byName); plan.privateNotIn.sort(byName)
  return plan
}

/** The real run joins only ids Jon saw on the dry run AND that the fresh plan still says to join. */
export function approvedJoins(plan: Plan, approvedIds: unknown): { id: string; name: string }[] {
  const ok = new Set(ids(approvedIds))
  return plan.join.filter(j => ok.has(j.id))
}
