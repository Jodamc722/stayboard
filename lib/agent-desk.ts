// JON'S AGENT TEAM (Jon, 2026-12-09). The Claude agents that work for Jon, each with its own chat in
// the "Agents" Claude project, named by role. The Chief of Staff is the front door: tell it a task and
// it hands the pieces to the others. Every agent reads live systems only; anything that sends, posts or writes
// comes back to Jon first. Plain data, no imports, so tests can load it.
export type DeskState = 'needs' | 'doing' | 'next' | 'done'

export const DESK_STATES: { key: DeskState; label: string; hint: string }[] = [
  { key: 'needs', label: 'Needs you', hint: 'Waiting on an answer or an action from you' },
  { key: 'doing', label: 'In progress', hint: 'An agent is working on it' },
  { key: 'next', label: 'Coming up', hint: 'Scheduled runs and queued work' },
  { key: 'done', label: 'Done', hint: 'Finished, newest first' },
]

// What Jon keeps tabs on (Jon, 2026-12-09: "owner statements, billables, emails, slack, onboarding, etc").
export const DESK_AREAS: { key: string; label: string }[] = [
  { key: 'statements', label: 'Owner statements' },
  { key: 'billables', label: 'Billables' },
  { key: 'email', label: 'Email' },
  { key: 'slack', label: 'Slack' },
  { key: 'onboarding', label: 'Onboarding' },
  { key: 'guests', label: 'Guests & reviews' },
  { key: 'ops', label: 'Ops & properties' },
  { key: 'revenue', label: 'Revenue' },
  { key: 'marketing', label: 'Marketing & sales' },
  { key: 'team', label: 'Team' },
  { key: 'app', label: 'Lighthouse & security' },
  { key: 'other', label: 'Other' },
]
export const DESK_AREA_KEYS = new Set(DESK_AREAS.map(a => a.key))

export type DeskPriority = 'now' | 'week' | 'later'
export const DESK_PRIORITIES: { key: DeskPriority; label: string }[] = [
  { key: 'now', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'later', label: 'Later' },
]
export const isDeskPriority = (v: unknown): v is DeskPriority => v === 'now' || v === 'week' || v === 'later'
export type DeskReview = 'pending' | 'approved' | 'changes'
export const isDeskReview = (v: unknown): v is DeskReview => v === 'pending' || v === 'approved' || v === 'changes'

const PROJECT = 'https://claude.ai/code/project/chan_01TLkxVSaMyT8E9pjAAXLsWq?thread='

export type DeskAgent = { key: string; name: string; role: string; runs: string; chat: string }

export const DESK_AGENTS: DeskAgent[] = [
  { key: 'eve', name: 'Chief of Staff', role: 'Your front door: hands out work, Friday scorecards', runs: 'Fri 2:19 pm · weekdays 7:47 am', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqTJPZAdojWUvYCgG11TdeGg' },
  { key: 'builder', name: 'Builder', role: 'The only agent that writes Lighthouse code', runs: 'On request', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqYPsu3mHbo3xPmgan9Hmb5B' },
  { key: 'guests', name: 'Guests', role: 'Guest experience and reviews', runs: 'Mon 3:41 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqFReYhjEGcpVZhuRznuDgGq' },
  { key: 'revenue', name: 'Revenue', role: 'Listings, pricing and pacing', runs: 'Tue 1:37 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqVxwE1qeHmHuqQbVVcJDJNG' },
  { key: 'money', name: 'Owners & Money', role: 'Owner reports, billables and payouts', runs: 'Tue 3:12 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqBWeoDYk8yXDhK9VbuRVZ7n' },
  { key: 'sales', name: 'Sales', role: 'Sales and owner onboarding', runs: 'Wed 1:44 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq9paS3AHHAT1iyQgW6sBsy8' },
  { key: 'marketing', name: 'Marketing', role: 'Ads, Ad Studio, visuals and campaigns', runs: 'Mon 1:38 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqMyjFCyKXB6C4bYTGmdXZ17' },
  { key: 'properties', name: 'Properties', role: 'One page per building', runs: 'Wed 3:28 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqKE4z9AHYSntnqwJk6TCxYs' },
  { key: 'team', name: 'Team', role: 'Staff, hiring and labor', runs: 'Thu 1:52 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqHK3gw2JZqnUKeE96nPWas7' },
  { key: 'security', name: 'Security', role: 'Code and vulnerability scans', runs: 'Mon 7:00 am', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqQ1ctvXja6vVijyBbD7x3bz' },
  { key: 'data', name: 'Data', role: 'Checks data is coming in right; ops monitoring', runs: 'Daily 7:30 am', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqBNeZdtKNu9BRgmnxJQV6Zk' },
  { key: 'hospitality', name: 'Hospitality', role: 'Tone check on anything guests or owners see', runs: 'On request', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqRa5grS8Vw7YmpL4sPU6LPE' },
  { key: 'service', name: 'Customer Service', role: 'Guides staff and guests; answers staff questions on tasks', runs: 'On request', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqVY8NsAdqaxb6P9ov5gjtfM' },
  { key: 'adam', name: 'Adam', role: 'Cloudbeds & Garden Hotel', runs: 'On request', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqFq44fp4FVuLU9KxPaN2kh3' },
]

export const DESK_AGENT_KEYS = new Set(DESK_AGENTS.map(a => a.key).concat('jon'))

// THE ACTIVITY FEED (migration 191, agent_desk_events). What happened, newest first; the Chief of Staff
// writes the rows from every agent's report.
export type FeedKind = 'update' | 'result' | 'pr' | 'email' | 'decision' | 'review' | 'alert'
export const FEED_KINDS: { key: FeedKind; label: string; tone: string }[] = [
  { key: 'alert', label: 'Alert', tone: 'bg-rose-50 text-rose-800' },
  { key: 'decision', label: 'Decision', tone: 'bg-amber-50 text-amber-800' },
  { key: 'result', label: 'Result', tone: 'bg-emerald-50 text-emerald-800' },
  { key: 'pr', label: 'PR', tone: 'bg-violet-50 text-violet-800' },
  { key: 'review', label: 'Review', tone: 'bg-sky-50 text-sky-800' },
  { key: 'email', label: 'Email', tone: 'bg-brand-50 text-brand-800' },
  { key: 'update', label: 'Update', tone: 'bg-app text-ink/80' },
]
export const isFeedKind = (v: unknown): v is FeedKind => FEED_KINDS.some(k => k.key === v)
export type FeedEvent = { id: string; at: string; agent: string | null; kind: FeedKind; area: string | null; title: string; detail: string | null; link: string | null; task_id: string | null }
export type FeedBucket = 'today' | 'yesterday' | 'week' | 'earlier'
export const FEED_BUCKETS: { key: FeedBucket; label: string }[] = [
  { key: 'today', label: 'Today' }, { key: 'yesterday', label: 'Yesterday' }, { key: 'week', label: 'This week' }, { key: 'earlier', label: 'Earlier' },
]
const ymd = (d: Date, tz: string) => d.toLocaleDateString('en-CA', { timeZone: tz })
/** Which group an event falls in, by its day in Miami: today, yesterday, the 7 days before that, or earlier. */
export function feedBucket(at: string, now: Date = new Date(), tz = 'America/New_York'): FeedBucket {
  const d = ymd(new Date(at), tz), t = ymd(now, tz)
  if (d >= t) return 'today'
  const back = (n: number) => ymd(new Date(now.getTime() - n * 86400000), tz)
  if (d === back(1)) return 'yesterday'
  if (d >= back(7)) return 'week'
  return 'earlier'
}
/** Groups events (newest first) into the buckets above, in order, skipping empty ones. */
export function groupFeed<T extends { at: string }>(events: T[], now: Date = new Date()): { key: FeedBucket; label: string; items: T[] }[] {
  const sorted = events.slice().sort((a, b) => b.at.localeCompare(a.at))
  return FEED_BUCKETS.map(b => ({ ...b, items: sorted.filter(e => feedBucket(e.at, now) === b.key) })).filter(g => g.items.length)
}
/** Within a window: 'today' = Miami today, 'week' = the last 7 days. */
export function inWindow(at: string, win: 'today' | 'week' | 'all', now: Date = new Date()): boolean {
  if (win === 'all') return true
  const b = feedBucket(at, now)
  return win === 'today' ? b === 'today' : b !== 'earlier'
}

export function isDeskState(v: unknown): v is DeskState {
  return v === 'needs' || v === 'doing' || v === 'next' || v === 'done'
}
