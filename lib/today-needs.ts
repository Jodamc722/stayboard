// NEEDS YOU NOW (Lighthouse revamp PR 2, spec /mnt/project-files/lighthouse-revamp/pr2-today-spec.md).
// One ranked list under the Today tiles. Rules decide what is on it and in what order; nothing here
// calls a model. Same approach as lib/glitch-next.ts: plain inputs in, plain rows out, with tests
// (lib/__tests__/today-needs.test.mjs). No imports, so the node tests can load it as it is.
//
// Order: a guest in the unit or arriving today first, then anything past its deadline (longest past
// first), then the least time left. Badges: NOW = a guest is affected and it is past due or under two
// hours left; TODAY = past due, or due before the day ends; SOON = later.

export type Badge = 'NOW' | 'TODAY' | 'SOON'
export type Desk = 'schedule' | 'glitches' | 'claims' | 'reservations' | 'welcome-calls' | 'reservation-emails' | 'reviews' | 'lost-found' | 'blocked' | 'channels' | 'plan' | 'maintenance'

export type Need = {
  key: string
  desk: Desk
  /** One line: what is wrong. */
  what: string
  /** "Next step: …" without the prefix, and who does it. */
  next: string
  who: string
  /** Where the one button goes, and its label. assignTaskId = assign in place instead. */
  href: string
  label: string
  assignTaskId?: string
  /** 'in_house' | 'arriving' when a guest is affected today. */
  guest?: 'in_house' | 'arriving' | null
  /** Minutes past its deadline (> 0), or null. */
  pastMin?: number | null
  /** Minutes left to its deadline (>= 0), or null when there is none today. */
  leftMin?: number | null
  /** Due later than today (SOON), when there is no clock on it. */
  later?: boolean
}
export type RankedNeed = Need & { badge: Badge }

const GUEST_RANK: Record<string, number> = { in_house: 0, arriving: 1 }
const NOW_WINDOW = 120

export function badgeOf(n: Need): Badge {
  const past = (n.pastMin || 0) > 0
  const soon = n.leftMin != null && n.leftMin <= NOW_WINDOW
  if (n.guest && (past || soon)) return 'NOW'
  if (past || (n.leftMin != null && !n.later)) return 'TODAY'
  if (n.guest && !n.later) return 'TODAY'
  return 'SOON'
}

const BADGE_RANK: Record<Badge, number> = { NOW: 0, TODAY: 1, SOON: 2 }

export function compareNeeds(a: RankedNeed, b: RankedNeed): number {
  return BADGE_RANK[a.badge] - BADGE_RANK[b.badge]
    || (a.guest ? GUEST_RANK[a.guest] : 9) - (b.guest ? GUEST_RANK[b.guest] : 9)
    || (b.pastMin || 0) - (a.pastMin || 0)
    || (a.leftMin == null ? 1e9 : a.leftMin) - (b.leftMin == null ? 1e9 : b.leftMin)
    || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
}

/** Rank, keep only desks this person can open, and cut to `max` (the rest are counted). */
export function rankNeeds(needs: Need[], canOpen: (d: Desk) => boolean, max = 8): { rows: RankedNeed[]; more: RankedNeed[] } {
  const seen: Record<string, true> = {}
  const all: RankedNeed[] = []
  for (const n of needs) {
    if (!n || seen[n.key] || !canOpen(n.desk)) continue
    seen[n.key] = true
    all.push({ ...n, badge: badgeOf(n) })
  }
  all.sort(compareNeeds)
  return { rows: all.slice(0, max), more: all.slice(max) }
}

// ── the rules: plain inputs from the day core and the tiles' reads → Need rows ───────────────────

/** "16:00", "4:00 PM" or an ISO time → minutes after midnight ET. Null when unreadable. */
export function clockMin(v: string | null | undefined): number | null {
  const s = String(v || '').trim()
  if (!s) return null
  if (/T\d{2}:\d{2}/.test(s)) {
    const t = Date.parse(s)
    if (!Number.isFinite(t)) return null
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(t))
    const h = Number((p.find(x => x.type === 'hour') || { value: '0' }).value) % 24, m = Number((p.find(x => x.type === 'minute') || { value: '0' }).value)
    return h * 60 + m
  }
  const m = /^(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?/i.exec(s)
  if (!m) return null
  let h = Number(m[1]) % 24
  if (m[3]) { const pm = /p/i.test(m[3]); h = (h % 12) + (pm ? 12 : 0) }
  return h * 60 + Number(m[2])
}

const hm12 = (min: number) => { const h = Math.floor(min / 60) % 24, m = min % 60; return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' AM' : ' PM') }
const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many)
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const CLEAN_DEADLINE = 16 * 60

export type NeedsInput = {
  nowMin: number
  cleans: { taskId: string; unit: string; who: string; status: string; arrivingAt: string | null; sameDay: boolean }[]
  glitches: { id: string; unit: string; issue: string; overdue: boolean; dueDays: number | null; status: string; next: { text: string; who: string } | null }[]
  refunds: { n: number; total: number }
  claims: { id: string; unit: string; daysLeft: number | null; stageLabel: string }[]
  calls: { welcomeOwed: number; recoveryOwed: number; loaded: boolean }
  unpaid: { id: string; unit: string; bucket: string; open: boolean; inGrace: boolean; balance: number }[]
  inspections: { missingToday: string[]; missingTomorrow: number; nobody: number }
  notices: { late: number; due: number }
  reviews: { low: number; loaded: boolean }
  lostFound: { noStay: number; contact: number }
  blocked: { newNoNote: number }
  channels: { hard: number }
  maintenance: { urgentNobody: number }
}

export function buildNeeds(x: NeedsInput): Need[] {
  const out: Need[] = []
  const now = x.nowMin

  // Cleans: a turn nobody is on, or one the clock says will miss its arrival.
  for (const c of x.cleans) {
    if (c.status === 'done' || c.status === 'vendor' || c.status === 'extended') continue
    const due = clockMin(c.arrivingAt) ?? CLEAN_DEADLINE
    const nobody = !String(c.who || '').trim()
    const trouble = c.status === 'late' || c.status === 'atRisk'
    if (!nobody && !trouble) continue
    const left = due - now
    const at = c.arrivingAt ? 'arrives ' + hm12(due) : 'ready by 4 PM'
    out.push({
      key: 'clean:' + c.taskId, desk: 'schedule',
      what: nobody ? c.unit + ': ' + at + ', no cleaner assigned yet' : c.unit + ': ' + at + ', clean ' + (c.status === 'late' ? 'running behind' : 'at risk'),
      next: nobody ? 'assign a cleaner' : 'check in with the cleaner or send help', who: 'Schedule lead',
      href: '/schedule', label: nobody ? 'Assign' : 'Open', assignTaskId: nobody ? c.taskId : undefined,
      guest: c.sameDay || c.arrivingAt ? 'arriving' : null,
      pastMin: left < 0 ? -left : null, leftMin: left >= 0 ? left : null,
    })
  }

  // Inspections: a big arrival today with nothing walking the unit.
  if (x.inspections.missingToday.length) {
    const u = x.inspections.missingToday
    out.push({ key: 'insp:today', desk: 'plan', what: u.length === 1 ? u[0] + ': big arrival today, no inspection yet' : u.length + ' big arrivals today have no inspection (' + u.slice(0, 3).join(', ') + (u.length > 3 ? '…' : '') + ')',
      next: 'create the inspection and assign it', who: 'Ops lead', href: '/plan', label: 'Open plan', guest: 'arriving', leftMin: Math.max(0, CLEAN_DEADLINE - now) })
  }
  if (x.inspections.nobody > 0) out.push({ key: 'insp:nobody', desk: 'plan', what: plural(x.inspections.nobody, 'inspection has', 'inspections have') + ' nobody on ' + (x.inspections.nobody === 1 ? 'it' : 'them'), next: 'assign an inspector', who: 'Ops lead', href: '/plan', label: 'Open plan', leftMin: Math.max(0, CLEAN_DEADLINE - now) })
  if (x.inspections.missingTomorrow > 0) out.push({ key: 'insp:tomorrow', desk: 'plan', what: plural(x.inspections.missingTomorrow, 'big arrival tomorrow has', 'big arrivals tomorrow have') + ' no inspection', next: 'schedule it for the morning', who: 'Ops lead', href: '/plan', label: 'Open plan', later: true })

  // Glitches: overdue ones, each with its rule-made next step (lib/glitch-next).
  for (const g of x.glitches) {
    if (!g.overdue || !g.next) continue
    out.push({ key: 'gl:' + g.id, desk: 'glitches', what: g.unit + ': ' + g.issue + ', past due', next: g.next.text, who: g.next.who,
      href: '/glitches?id=' + encodeURIComponent(g.id), label: 'Open', pastMin: Math.max(1, (g.dueDays || 0) * 1440) })
  }
  if (x.refunds.n > 0) out.push({ key: 'refunds', desk: 'glitches', what: plural(x.refunds.n, 'refund', 'refunds') + ' waiting on approval' + (x.refunds.total > 0 ? ', ' + money(x.refunds.total) + ' total' : ''),
    next: 'approve or send back', who: 'Manager', href: '/glitches', label: 'Review', leftMin: Math.max(0, 18 * 60 - now) })

  // Claims: past or within 3 days of the filing deadline.
  for (const c of x.claims) {
    if (c.daysLeft == null || c.daysLeft > 3) continue
    const past = c.daysLeft < 0
    out.push({ key: 'claim:' + c.id, desk: 'claims', what: c.unit + ': claim window ' + (past ? 'closed ' + plural(-c.daysLeft, 'day', 'days') + ' ago' : c.daysLeft === 0 ? 'closes today' : 'closes in ' + plural(c.daysLeft, 'day', 'days')),
      next: past ? 'ask ' + c.stageLabel + ' whether they will still accept it' : 'file it with ' + c.stageLabel, who: 'Guest team', href: '/claims/' + encodeURIComponent(c.id), label: 'Open claim',
      pastMin: past ? -c.daysLeft * 1440 : null, leftMin: c.daysLeft === 0 ? Math.max(0, 24 * 60 - now) : null, later: c.daysLeft > 0 })
  }

  // Calls owed today (welcome + recovery are one desk).
  const owed = x.calls.welcomeOwed + x.calls.recoveryOwed
  if (x.calls.loaded && owed > 0) out.push({ key: 'calls', desk: 'welcome-calls', what: plural(owed, 'guest call', 'guest calls') + ' due today' + (x.calls.recoveryOwed ? ', ' + x.calls.recoveryOwed + ' of them ' + (x.calls.recoveryOwed === 1 ? 'a follow-up' : 'follow-ups') + ' after a problem' : ''),
    next: 'start the call list', who: 'Calls desk', href: '/welcome-calls', label: 'Start calls', guest: 'arriving', leftMin: Math.max(0, 18 * 60 - now) })

  // Unpaid: past the 48h grace, still open; in house or arriving today first.
  const unpaidHot = x.unpaid.filter(u => u.open && !u.inGrace && (u.bucket === 'in_house' || u.bucket === 'today'))
  for (const u of unpaidHot) out.push({ key: 'unpaid:' + u.id, desk: 'reservations', what: u.unit + ': ' + money(u.balance) + ' still due, ' + (u.bucket === 'in_house' ? 'guest is in the unit' : 'guest arrives today'),
    next: 'send the guest a friendly payment reminder', who: 'Guest team', href: '/reservations/unpaid', label: 'Open', guest: u.bucket === 'in_house' ? 'in_house' : 'arriving', pastMin: 1 })
  const unpaidWeek = x.unpaid.filter(u => u.open && !u.inGrace && u.bucket === 'week').length
  if (unpaidWeek) out.push({ key: 'unpaid:week', desk: 'reservations', what: plural(unpaidWeek, 'stay this week has', 'stays this week have') + ' a balance past the 48h grace', next: 'send a friendly payment reminder', who: 'Guest team', href: '/reservations/unpaid', label: 'Open', later: true })

  // The rest of the former tiles: a row only when something is due or overdue.
  if (x.notices.late > 0) out.push({ key: 'notices:late', desk: 'reservation-emails', what: plural(x.notices.late, 'front-desk notice is', 'front-desk notices are') + ' late', next: 'send them to the building', who: 'Guest team', href: '/reservation-emails', label: 'Open', guest: 'arriving', pastMin: 1 })
  else if (x.notices.due > 0) out.push({ key: 'notices:due', desk: 'reservation-emails', what: plural(x.notices.due, 'front-desk notice is', 'front-desk notices are') + ' due now', next: 'send them to the building', who: 'Guest team', href: '/reservation-emails', label: 'Open', guest: 'arriving', leftMin: 60 })
  if (x.reviews.loaded && x.reviews.low > 0) out.push({ key: 'reviews:low', desk: 'reviews', what: plural(x.reviews.low, 'review at 3★ or under is', 'reviews at 3★ or under are') + ' waiting on a reply', next: 'reply and start recovery', who: 'Guest team', href: '/reviews', label: 'Reply', leftMin: Math.max(0, 18 * 60 - now) })
  if (x.lostFound.noStay + x.lostFound.contact > 0) out.push({ key: 'lostfound', desk: 'lost-found', what: plural(x.lostFound.noStay + x.lostFound.contact, 'found item needs', 'found items need') + ' a stay or a guest contacted', next: 'match the stay and message the guest', who: 'Guest team', href: '/lost-found', label: 'Open', later: true })
  if (x.blocked.newNoNote > 0) out.push({ key: 'blocked:new', desk: 'blocked', what: plural(x.blocked.newNoNote, 'unit was', 'units were') + ' blocked in the last 48h with no note or task', next: 'say why, or open a task', who: 'Ops lead', href: '/blocked', label: 'Manage', leftMin: Math.max(0, 18 * 60 - now) })
  if (x.channels.hard > 0) out.push({ key: 'channels', desk: 'channels', what: plural(x.channels.hard, 'listing is', 'listings are') + ' suspended, removed or disconnected on a channel', next: 'reconnect or relist', who: 'Revenue', href: '/channels', label: 'Channels', leftMin: Math.max(0, 18 * 60 - now) })
  if (x.maintenance.urgentNobody > 0) out.push({ key: 'maint:urgent', desk: 'maintenance', what: plural(x.maintenance.urgentNobody, 'urgent maintenance job has', 'urgent maintenance jobs have') + ' nobody on it', next: 'assign a tech or a vendor', who: 'Maintenance lead', href: '/maintenance', label: 'Open', leftMin: Math.max(0, CLEAN_DEADLINE - now) })
  return out
}
