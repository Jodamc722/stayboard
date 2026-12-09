// JON'S AGENT TEAM (Jon, 2026-12-09). The Claude agents that work for Jon, each with its own chat in
// the "Agents" Claude project. Eve is chief of staff and the front door: tell her a task and she hands
// the pieces to the others. Every agent reads live systems only; anything that sends, posts or writes
// comes back to Jon first. Plain data, no imports, so tests can load it.
export type DeskState = 'needs' | 'doing' | 'next' | 'done'

export const DESK_STATES: { key: DeskState; label: string; hint: string }[] = [
  { key: 'needs', label: 'Needs you', hint: 'Waiting on an answer or an action from you' },
  { key: 'doing', label: 'In progress', hint: 'An agent is working on it' },
  { key: 'next', label: 'Coming up', hint: 'Scheduled runs and queued work' },
  { key: 'done', label: 'Done', hint: 'Finished, newest first' },
]

const PROJECT = 'https://claude.ai/code/project/chan_01TLkxVSaMyT8E9pjAAXLsWq?thread='

export type DeskAgent = { key: string; name: string; role: string; runs: string; chat: string }

export const DESK_AGENTS: DeskAgent[] = [
  { key: 'eve', name: 'Eve', role: 'Chief of Staff · your command center', runs: 'Fri 2:19 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqTJPZAdojWUvYCgG11TdeGg' },
  { key: 'ada', name: 'Ada', role: 'Your assistant · day and email', runs: 'Weekdays 7:47 am', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqXy8KSQs6sVS45qJgpBSq2W' },
  { key: 'otto', name: 'Otto', role: 'Lighthouse & Ops', runs: 'Mon 1:23 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqYPsu3mHbo3xPmgan9Hmb5B' },
  { key: 'grace', name: 'Grace', role: 'Guest Experience', runs: 'Mon 3:41 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqFReYhjEGcpVZhuRznuDgGq' },
  { key: 'lena', name: 'Lena', role: 'Listings & Revenue', runs: 'Tue 1:37 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqVxwE1qeHmHuqQbVVcJDJNG' },
  { key: 'remy', name: 'Remy', role: 'Owner Reports & Money', runs: 'Tue 3:12 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqBWeoDYk8yXDhK9VbuRVZ7n' },
  { key: 'sage', name: 'Sage', role: 'Sales & Onboarding', runs: 'Wed 1:44 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq9paS3AHHAT1iyQgW6sBsy8' },
  { key: 'paige', name: 'Paige', role: 'Properties', runs: 'Wed 3:28 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqKE4z9AHYSntnqwJk6TCxYs' },
  { key: 'theo', name: 'Theo', role: 'Team & Labor', runs: 'Thu 1:52 pm', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqHK3gw2JZqnUKeE96nPWas7' },
  { key: 'security', name: 'Security', role: 'Code & vulnerability scans', runs: 'On request', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqQ1ctvXja6vVijyBbD7x3bz' },
  { key: 'data', name: 'Data analyst', role: 'Checks data is coming in right', runs: 'On request', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqBNeZdtKNu9BRgmnxJQV6Zk' },
  { key: 'hospitality', name: 'Hospitality', role: 'Tone & language review', runs: 'On request', chat: PROJECT + 'cmsg_01TLkxVSaMyT8E9pjAAXLsWqRa5grS8Vw7YmpL4sPU6LPE' },
]

export const DESK_AGENT_KEYS = new Set(DESK_AGENTS.map(a => a.key).concat('jon'))

export function isDeskState(v: unknown): v is DeskState {
  return v === 'needs' || v === 'doing' || v === 'next' || v === 'done'
}
