// ASK OR DELEGATE FROM ANY CARD (Jon, 2026-12-12: "I should be able to assign, delegate… connect to the agent
// automatically based on the type of work"). The pure part: who a prompt goes to, whether it is a question or a job,
// and the card's chat. lib/board-prompt.ts does the reads and writes; lib/__tests__/board-prompt.test.mjs runs this.
//   who      an @name (or "Name:" at the start) or the Change picker wins; else the work-type table below; else the
//            model's pick (routeFromModel); else Eve, who hands it on.
//   what     a question about the card is answered in the app by Eve, at once; anything else is a job (handOff, or
//            an added instruction when the card is already with an agent).
import { HANDOFF_AGENTS } from './boards-rules'
import { noCodes } from './briefs/field-recap'

export type Intent = 'question' | 'do'
export type Route = { agent: string; why: string; by: 'you' | 'words' | 'model' | 'default' }

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
export const isAgentKey = (k: unknown) => HANDOFF_AGENTS.some(a => a.key === k)

/** Work type → agent. The first rule with the most hits wins; order breaks ties (the narrower rule first). A strong rule
 *  wins on any hit: "refund the guest for the broken AC" is a refund first (Carmen), the repair second. */
export const ROUTES: ReadonlyArray<{ agent: string; why: string; words: RegExp; strong?: boolean }> = [
  { agent: 'service', why: 'claim or refund', strong: true, words: /\b(claims?|refunds?|compensat\w*|chargebacks?|resolution center|damage deposit|escalat\w*)\b/gi },
  { agent: 'adam', why: 'Garden Hotel / Cloudbeds', words: /\b(garden hotel|garden|botanica|cloudbeds|margaux)\b/gi },
  // Billables go to Bea, Penny's assistant, ahead of Penny (Jon, 2026-12-16: "Looks like Penny is being overloaded, give
  // her an agent assistant."). A tie goes to Bea ("billables on the owner statement"); two owner words keep it with Penny.
  { agent: 'billing', why: 'billables and invoices', words: /\b(billables?|invoices?|reimburs\w*|bill(?:ed|ing)?[ -]backs?)\b/gi },
  { agent: 'money', why: 'owners and money', words: /\b(owner statements?|statements?|payouts?|owner pay\w*|owners?|1099|w-?9|quickbooks)\b/gi },
  { agent: 'reviews', why: 'reviews', words: /\b(reviews?|ratings?|stars?|review repl(?:y|ies))\b/gi },
  { agent: 'revenue', why: 'listing or pricing', words: /\b(listings?|pric(?:e|es|ing)|rates?|pricelabs|min(?:imum)? nights?|occupancy|pacing|airbnb title|vrbo|booking\.com)\b/gi },
  { agent: 'marketing', why: 'ads and visuals', words: /\b(ad studio|ads?|campaigns?|visuals?|instagram|social|reels?|creatives?|flyers?|brand)\b/gi },
  { agent: 'builder', why: 'Lighthouse code', words: /\b(lighthouse|bugs?|code|feature|button|page|app|crash\w*|error|broken link|deploy\w*|PR)\b/g },
  { agent: 'inventory', why: 'inventory and linen', words: /\b(inventory|linens?|towels?|sheets?|supplies|stock|par levels?|jantex|reorders?)\b/gi },
  { agent: 'housekeeping', why: 'cleaning', words: /\b(clean(?:s|ing|er|ers)?|housekeep\w*|hk|turnovers?|deep clean|checklists?|inspections?)\b/gi },
  { agent: 'maintenance', why: 'maintenance', words: /\b(maintenance|repairs?|fix(?:ed)?|leaks?|a\/?c|hvac|plumb\w*|electric\w*|vendors?|quotes?|appliances?|water heater|pest\w*|broken)\b/gi },
  { agent: 'properties', why: 'building facts', words: /\b(buildings?|parking|faq|hoa|association|amenit\w*|pool|gym|door codes?|access|address|front desk|valet|elevators?)\b/gi },
  { agent: 'team', why: 'staff', words: /\b(staff|hiring|hire|payroll|schedules?|shifts?|homebase|employees?|crew|labor|time ?off|interview\w*)\b/gi },
  { agent: 'guests', why: 'guest', words: /\b(guests?|check-?ins?|check-?outs?|reservations?|bookings?|arrivals?|stay(?:s|ing)?|early check|late check)\b/gi },
]

/** The work-type table. Null when no rule matched. */
export function routeByWords(text: unknown): Route | null {
  const t = str(text)
  let best: { agent: string; why: string; n: number } | null = null
  for (const r of ROUTES) {
    const n = (t.match(r.words) || []).length
    if (n > 0 && r.strong) return { agent: r.agent, why: r.why, by: 'words' }
    if (n > 0 && (!best || n > best.n)) best = { agent: r.agent, why: r.why, n }
  }
  return best ? { agent: best.agent, why: best.why, by: 'words' } : null
}

/** "@hank …", "@Hank, …" anywhere, or "Hank: …" / "Hank, …" at the start: that agent, and the prompt without the name. */
export function mentioned(prompt: unknown): { agent: string; rest: string } | null {
  const p = str(prompt).trim()
  const find = (w: string) => { const l = w.toLowerCase(); return HANDOFF_AGENTS.find(a => a.key === l || a.name.toLowerCase() === l) || null }
  const at = p.match(/(^|\s)@([A-Za-z]{2,20})\b[,:]?\s*/)
  if (at) { const a = find(at[2]); if (a) return { agent: a.key, rest: (p.slice(0, at.index) + (at[1] || '') + p.slice((at.index || 0) + at[0].length)).trim() } }
  const lead = p.match(/^([A-Za-z]{2,20})\s*[,:]\s+/)
  if (lead) { const a = find(lead[1]); if (a) return { agent: a.key, rest: p.slice(lead[0].length).trim() } }
  return null
}

const DO_VERB = /^(?:fix|do|send|call|book|update|change|set|make|create|add|remove|delete|draft|write|follow ?up|handle|take|assign|check|ask|schedule|order|pay|reply|respond|email|text|message|build|investigate|look into|find|get|move|cancel|refund|post|review|approve|decline|price|list|clean|order|chase|confirm|prepare|plan|start|finish|close|push|merge)\b/i
const ASK_WORD = /^(?:what|why|how|when|where|who|whose|which|is|are|was|were|does|did|has|have|explain|summari[sz]e|tell me|remind me|status|any update)\b/i
/** A question about the card (answered in the app) or a job for an agent. */
export function intentOf(prompt: unknown): Intent {
  let p = str(prompt).trim().replace(/^@?[A-Za-z]{2,20}\s*[,:]\s+/, '')
  p = p.replace(/^(?:please|pls|hey|ok|okay)[,!]?\s+/i, '')
  const polite = p.match(/^(?:can|could|would|will) you\s+(?:please\s+)?/i)
  if (polite) return DO_VERB.test(p.slice(polite[0].length)) ? 'do' : (/\?\s*$/.test(p) ? 'question' : 'do')
  if (DO_VERB.test(p)) return 'do'
  if (ASK_WORD.test(p) || /\?\s*$/.test(p)) return 'question'
  return 'do'
}

/** Who gets it: the picker, an @name, the table, the model, then Eve. */
export function pickRoute(o: { override?: unknown; prompt: unknown; context?: unknown; model?: { agent: string; why: string } | null }): Route {
  if (isAgentKey(o.override)) return { agent: String(o.override), why: 'your pick', by: 'you' }
  const m = mentioned(o.prompt)
  if (m) return { agent: m.agent, why: 'you named them', by: 'you' }
  const w = routeByWords(o.prompt) || routeByWords(o.context)
  if (w) return w
  if (o.model && isAgentKey(o.model.agent)) return { agent: o.model.agent, why: str(o.model.why).replace(/\s+/g, ' ').trim().slice(0, 80) || 'best fit', by: 'model' }
  return { agent: 'eve', why: 'Eve hands it on', by: 'default' }
}

/** "Sent to Hank · Properties: parking question". */
export function routeLine(r: Route, appended = false): string {
  const full = HANDOFF_AGENTS.find(a => a.key === r.agent)?.full || 'Eve · Chief of Staff'
  return `${appended ? 'Added for' : 'Sent to'} ${full}: ${r.why}`
}

/** The model tiebreak, when the table found nothing. Its answer is checked against the agent list. */
export const ROUTE_PROMPT = [
  'You route a task from a property-management owner\'s to-do board to one agent on his team.',
  'Agents (key: what they take):',
  ...HANDOFF_AGENTS.map(a => `${a.key}: ${a.full} (${a.role})`),
  'Answer ONLY with JSON: {"agent":"<key>","why":"<3-6 words>"}. Pick eve when nothing fits.',
].join('\n')
export function parseModelRoute(text: unknown): { agent: string; why: string } | null {
  const m = str(text).match(/\{[\s\S]*\}/)
  if (!m) return null
  try { const j = JSON.parse(m[0]); return isAgentKey(j?.agent) ? { agent: String(j.agent), why: str(j.why).slice(0, 80) } : null } catch { return null }
}

/** Eve answering a question about one card, in the app. */
export const ASK_PROMPT = [
  'You are Eve, chief of staff to Jon (owner, Stay Hospitality: short-term rentals in South Florida).',
  'Jon asks a question about one card on his to-do board. Answer from the card, its notes and its agent activity only.',
  'Two to four plain sentences. If the card does not say, say so and who would know. No times or time zones.',
  'Never include door codes, lock codes, passwords, card numbers or guest phone numbers.',
].join(' ')

export type ChatLine = { at: string; who: string; kind: string; text: string }
/** The card's chat, oldest first: Jon's lines, Eve's answers, the agent's desk updates. Codes masked on every line. */
export function chatLines(messages: { created_at: string; author: string; kind: string; body: string }[], events: { at: string; agent: string | null; kind: string; title: string; detail: string | null }[]): ChatLine[] {
  const name = (k: string) => (k === 'jon' ? 'You' : HANDOFF_AGENTS.find(a => a.key === k)?.name || 'Agent')
  const out: ChatLine[] = []
  for (const m of messages) out.push({ at: str(m.created_at), who: name(str(m.author)), kind: str(m.kind), text: noCodes(str(m.body)).slice(0, 2000) })
  for (const e of events) {
    if (e.kind !== 'update' && e.kind !== 'result') continue
    if (/^Jon (handed|replied)/.test(str(e.title))) continue // Jon's own lines are already in the messages
    out.push({ at: str(e.at), who: name(str(e.agent)), kind: e.kind, text: noCodes(str(e.detail || e.title)).slice(0, 2000) })
  }
  return out.filter(l => l.text.trim()).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-80)
}

/** Jon only, and at most this many prompts per board in 10 minutes. */
export const PROMPT_CAP = 20
