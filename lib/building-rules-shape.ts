// BUILDING RULES: pure shape and checks (lib/__tests__/building-rules.test.mjs). Migration 266. No imports, no data:
// the rules themselves live in the database, because this repository is public.
export type RuleStatus = 'confirmed' | 'to_confirm'
export type Rule = {
  building: string; category: CategoryKey; rule: string; applies_to: AppliesTo; onboarding: boolean; todo: string | null; sort: number
  status: RuleStatus; source: string | null; source_link: string | null; learned_on: string | null
  /** The onboarding step (267): who it goes to (a role), papers to send split by ;, days before the live date. */
  send_to: string | null; attach: string | null; lead_days: number | null
}
export type RuleRow = Rule & { id: string; updated_by?: string | null; updated_at?: string | null }

/** Shown in this order, on the FAQ and on the onboarding page. */
export const CATEGORIES = [
  ['approval', 'Building approval and documents'], ['licenses', 'Licenses and registrations'], ['insurance', 'Insurance (COI)'], ['fees', 'Building fees and deposits'],
  ['access', 'Keys, fobs and team access'], ['guests', 'Guest registration and check-in'], ['parking', 'Parking'], ['stays', 'Minimum stay and guest limits'],
  ['listing', 'What the listing can say'], ['team', 'Cleaners, vendors and deliveries'], ['trash', 'Trash and moving'], ['amenities', 'Pool, gym and amenities'],
  ['conduct', 'Quiet hours, smoking and pets'], ['contacts', 'Who to contact'], ['house', 'It is a house'],
] as const
export type CategoryKey = typeof CATEGORIES[number][0]
export const APPLIES = [['team', 'Our team'], ['guests', 'Guests'], ['vendors', 'Vendors'], ['owner', 'The owner'], ['listing', 'The listing']] as const
export type AppliesTo = typeof APPLIES[number][0]
export const categoryLabel = (k: string) => CATEGORIES.find(c => c[0] === k)?.[1] || k

/** What we ask any building before the first home goes live there. A question drops off once the building has a rule for it. */
export const STANDARD: { category: CategoryKey; ask: string }[] = [
  { category: 'approval', ask: 'Ask the building what it needs to approve us as the manager: forms, signed agreement, how long it takes' },
  { category: 'licenses', ask: 'Check which licenses and registrations the building and the city need before the first guest' },
  { category: 'insurance', ask: 'Ask for the insurance certificate limits and who must be named on it' },
  { category: 'fees', ask: 'Ask about application fees, deposits and per-stay fees' },
  { category: 'access', ask: 'Ask how our team gets in, and how many keys and fobs the home comes with' },
  { category: 'guests', ask: 'Ask how guests are registered, how far ahead, and what they show at check-in' },
  { category: 'parking', ask: 'Ask about guest parking: spots, price and how to register a car' },
  { category: 'stays', ask: 'Ask about minimum stay, guest limits and minimum age' },
  { category: 'contacts', ask: 'Get the name and email of the person who handles short-term rentals' },
]
/** The standard questions this building has no confirmed answer for. A house has no building office, so nothing to ask. */
export function gaps(rows: Pick<Rule, 'category' | 'status'>[]): { category: CategoryKey; ask: string }[] {
  if (rows.some(r => r.category === 'house')) return []
  const have = new Set(rows.filter(r => r.status === 'confirmed').map(r => r.category))
  return STANDARD.filter(s => !have.has(s.category))
}

// Buildings lib/segments does not list, or names in a way that would split them. Checked first; segments answers the rest.
const ALIAS: [RegExp, string][] = [
  [/\bgale\b/i, 'Gale'], [/\bcrosby\b/i, 'Crosby'], [/^\s*w\b|\bw residences?\b|^\s*(the )?residences?\b/i, 'W Residences'],
  [/\bbunkhouse\b/i, 'Bunkhouse'], [/\b72\s?park\b/i, '72 Park'],
]
export const aliasBuilding = (name?: string | null): string | null => ALIAS.find(a => a[0].test(String(name || '')))?.[1] || null

/** Who the answer is for. Anything but an explicit 'team' is a guest: only confirmed rules for guests, never ours or the owner's. */
export const audience = (v: unknown): 'guest' | 'team' => v === 'team' ? 'team' : 'guest'
export const rowsFor = <T extends Pick<Rule, 'applies_to' | 'status'>>(rows: T[], who: 'guest' | 'team'): T[] =>
  who === 'team' ? rows : rows.filter(r => r.applies_to === 'guests' && r.status === 'confirmed')

const order = new Map<string, number>(CATEGORIES.map((c, i) => [c[0], i]))
export const byOrder = (a: Pick<Rule, 'category' | 'sort' | 'rule'>, b: Pick<Rule, 'category' | 'sort' | 'rule'>) =>
  (order.get(a.category) ?? 99) - (order.get(b.category) ?? 99) || a.sort - b.sort || a.rule.localeCompare(b.rule)
/** The to-do wording for a rule needed at onboarding (a to-do title holds 300 characters). */
export const todoText = (r: Pick<Rule, 'todo' | 'rule'>) => (r.todo || r.rule).slice(0, 300)
/** Every word typed must be somewhere in the rule, its building or its category. */
export function matches(r: Pick<Rule, 'building' | 'category' | 'rule' | 'todo' | 'source'>, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const hay = [r.building, categoryLabel(r.category), r.rule, r.todo, r.source].join(' ').toLowerCase()
  return words.every(w => hay.includes(w))
}

const clip = (v: unknown, n: number) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n); return s || null }
const url = (v: unknown) => { const s = String(v ?? '').trim(); return /^https:\/\/[^\s]+$/i.test(s) ? s.slice(0, 500) : null }
const date = (v: unknown) => { const s = String(v ?? '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) ? s : null }
/** A rule from the page, checked. */
export function cleanRule(b: any): { ok: true; row: Rule } | { ok: false; error: string } {
  const building = clip(b?.building, 80), rule = clip(b?.rule, 1200)
  if (!building) return { ok: false, error: 'Pick the building.' }
  if (!rule) return { ok: false, error: 'Write the rule.' }
  if (!CATEGORIES.some(c => c[0] === b?.category)) return { ok: false, error: 'Pick what the rule is about.' }
  if (b?.source_link && !url(b.source_link)) return { ok: false, error: 'The source link must start with https://' }
  if (b?.learned_on && !date(b.learned_on)) return { ok: false, error: 'That date is not a date.' }
  const sort = Number(b?.sort), lead = b?.lead_days == null || b.lead_days === '' ? null : Number(b.lead_days)
  if (lead != null && !(Number.isInteger(lead) && lead >= 0 && lead <= 365)) return { ok: false, error: 'Days before the live date is 0 to 365.' }
  if (/@|\d{3}[-. )]*\d{4}/.test(String(b?.send_to || ''))) return { ok: false, error: 'Who it goes to is a role, like “the management office”. Emails go under “How to email this building”.' }
  return { ok: true, row: {
    building, category: b.category, rule, applies_to: APPLIES.some(a => a[0] === b?.applies_to) ? b.applies_to : 'team',
    onboarding: b?.onboarding === true, todo: clip(b?.todo, 200), sort: b?.sort != null && b.sort !== '' && Number.isInteger(sort) && sort >= 0 && sort < 1000 ? sort : 100,
    status: b?.status === 'to_confirm' ? 'to_confirm' : 'confirmed', source: clip(b?.source, 160), source_link: url(b?.source_link), learned_on: date(b?.learned_on),
    send_to: clip(b?.send_to, 120), attach: clip(b?.attach, 400), lead_days: lead,
  } }
}
