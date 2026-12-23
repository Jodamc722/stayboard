// THE GUEST MESSAGE AGENT: THE RULES (Jon, 2026-12-23: "build a customer service agent that responds to messages and
// start piloting it in strict parameters"). The rules only, so the tests run them directly
// (lib/__tests__/guest-agent.test.mjs). lib/guest-agent.ts reads the threads, runs these and writes the log.
//
// THIS VERSION CANNOT SEND. There is no send call anywhere in it: the agent decides, for each guest message, whether it
// would answer or pass it to a person, and writes that down next to what the team really sent.
//
// A message is passed to a person unless every one of these holds:
//   · the home is in a pilot building, the thread is on Airbnb, the stay is confirmed and not over
//   · the guest wrote in English, in words (no photo, no link, not a page of text)
//   · every subject in the message is on the allowed list; one that is not sends the whole message to a person
//   · nothing in the guest's last two days of messages touches money, access, a problem, safety or an unhappy guest
//   · the reply is short, gives no code or link, promises nothing, and quotes no price or time we did not hand it
//   · a second model, given only the facts, agrees every statement is in them and the question is fully answered
import { sensitiveTopics, distanceClaim, wordCount } from './review-autopost-rules'

export type AgentSettings = {
  on: boolean
  /** Exact building names (guesty_listings.building). */
  buildings: string[]
  /** Subjects it may answer. Only keys of TOPICS count. */
  topics: string[]
  /** Drafts written per day (ET). Messages past it are read on a later run. */
  dailyCap: number
  /** How far back a run looks for guest messages it has not read. */
  lookbackHours: number
}
export const AGENT_KEY = 'guest_agent'
export const PILOT_BUILDINGS = ['17WEST', 'Eden', 'Rustic', 'Elser', 'Pelican']

export const TOPICS: { key: string; label: string; re: RegExp }[] = [
  { key: 'wifi', label: 'Wi-Fi name and password', re: /\b(wi-?\s?fi|wireless|internet)\b/i },
  { key: 'parking', label: 'Where to park and the listed price', re: /\b(park|parks|parking|parked|garage|valet)\b/i },
  { key: 'arrival', label: 'Check-in time and when instructions come', re: /\b(check(?:ing)?[- ]?in\b|arrival (?:time|instructions?)|(?:arrival|access|entry) (?:info\w*|details))/i },
  { key: 'checkout', label: 'Checkout time and steps', re: /\bcheck(?:ing)?[- ]?out\b/i },
  { key: 'amenities', label: 'What the unit has', re: /\b(amenit\w+|gym|laundry|washer|dryer|washing machine|iron|ironing|hair ?dryer|blow ?dryer|kitchen|microwave|oven|stove|fridge|refrigerator|freezer|toaster|coffee (?:maker|machine)|kettle|dishwasher|tv|television|crib|high ?chair|workspace|desk|balcony|air condition\w*|a\/c|bath ?tub)\b/i },
]
export const TOPIC_KEYS = TOPICS.map(t => t.key)
export const AGENT_DEFAULTS: AgentSettings = { on: true, buildings: PILOT_BUILDINGS, topics: TOPIC_KEYS, dailyCap: 60, lookbackHours: 48 }

/** Sane values whatever is stored. A stored list may only narrow or change the buildings; topics can never go past TOPICS. */
export function cleanAgentSettings(v: any): AgentSettings {
  const o = v && typeof v === 'object' ? v : {}
  const n = (x: any, d: number, lo: number, hi: number) => { const k = Math.round(Number(x)); return x != null && Number.isFinite(k) ? Math.min(hi, Math.max(lo, k)) : d }
  const list = (x: any, d: string[]) => (Array.isArray(x) ? Array.from(new Set(x.map(s => String(s || '').trim()).filter(Boolean))).slice(0, 60) : d)
  return {
    on: o.on !== false,
    buildings: list(o.buildings, PILOT_BUILDINGS),
    topics: list(o.topics, TOPIC_KEYS).filter(t => TOPIC_KEYS.indexOf(t) >= 0),
    dailyCap: n(o.dailyCap, AGENT_DEFAULTS.dailyCap, 0, 200),
    lookbackHours: n(o.lookbackHours, AGENT_DEFAULTS.lookbackHours, 1, 96),
  }
}

export function topicsOf(text: string): string[] { return TOPICS.filter(t => t.re.test(String(text || ''))).map(t => t.key) }

// ── What always goes to a person, read from the guest's words ───────────────────────────────────────────────────────
// Order matters only for which reason is shown first.
const TO_PERSON: [string, RegExp][] = [
  ['asks for a person', /\b(call me|phone call|speak (?:to|with)|talk to (?:a|some|the)|real person|human|manager|supervisor|whats ?app|phone number|your number)\b/i],
  ['getting in, a lock or a code', /\b(door|lock(?:s|ed|ing)?|lock ?box|key ?pad|keys?|fob|gate|elevator|get(?:ting)? in(?:to|side)?|let (?:me|us) in|(?:access|entry|entrance|door|gate|building|log ?in|check[- ]?in) (?:code|pin)s?|qr(?: code)?|pin)\b/i],
  ['money, a payment or a price change', /\b(refund\w*|reimburs\w*|compensat\w*|credit\w*|discount\w*|money|paid|pay|paying|payment\w*|charg(?:e|ed|es|ing)|invoice\w*|receipt\w*|deposit\w*|waiv\w*|negotiat\w*|cheap\w*|expensive|hidden fees?|resolution|tax(?:es)?|free of charge)\b|\$\s?\d|\b\d+ ?(?:dollars|usd|bucks)\b/i],
  ['the booking itself', /\b(cancel\w*|extend\w*|extension|extra night|another night|(?:one|two) more nights?|modif\w*|resched\w*|alter\w*|(?:change|move|switch)\w* (?:the |my |our |to )?(?:dates?|rooms?|units?|apartments?|reservation|booking)|another (?:unit|room|apartment|place)|other units?|agreement|contract|verif\w*|passport|photo id|identification)\b/i],
  ['early check-in, late checkout or bags', /\b(early|earlier|earliest|late|later|latest|before (?:check|4|3)|sooner|bags?|luggage|suitcases?|storage|store (?:our|my|the)|drop (?:off|our|my)|how long can|stay (?:in|until|till)|until (?:what|\d))\b|\bcheck(?:ing)?[- ]?(?:in|out)\b[^.?!]{0,25}\b(?:at|around|by|about|@) ?\d|\bcan (?:i|we) check ?-?(?:in|out)\b(?! instructions)/i],
  ['how old the guest is', /\b(?:i['’]?m|i am|we['’]?re|we are|turn(?:ed|ing)?|aged?)\s+(?:only |just )?(?:1[5-9]|2[0-4])\b(?!\s*(?:min|hour|mile|day|night|:|am|pm|%))|\b(?:1[5-9]|2[0-4])\s*(?:years? old|yrs? old|y\/?o)\b/i],
  ['a problem in the unit', /\b(broken|broke|not work\w*|(?:does|is|did|do|was|has)n['’]?t|(?:does|is|did|do|has|have) not|won['’]?t|can['’]?t|cannot|unable|error|issues?|problem\w*|trouble|leak\w*|flood\w*|clog\w*|dirty|stain\w*|smell\w*|odou?r\w*|nois[ey]\w*|loud|cold water|no hot water|missing|repair\w*|maintenance|fix(?:ed|ing)?|reset|slow|down|out for|doesn['’]?t reach|help with)\b/i],
  ['a request someone has to carry out', /\b(towels?|sheets?|linens?|pillows?|blankets?|toilet (?:paper|roll)|trash bags?|bring|deliver\w*|replace\w*|extra|more (?:of|coffee|soap)|housekeep\w*|clean(?:er|ers|ing)?|permission|reserve|book (?:a|the|one)|add parking|send (?:me |us )?(?:the |a )?(?:link|qr)|second (?:car|vehicle|parking|spot|space)|(?:two|2|three|3) (?:cars|vehicles|spots|spaces)|re-?send)\b/i],
  ['someone in their parking spot, or a tow', /\b(tow(?:ed|ing)?|someone (?:is )?(?:parked|in)|(?:in|taking) (?:my|our) spot|permit|licen[sc]e plate|plate|tag number)\b/i],
  ['the pool', /\b(pools?|hot tub|jacuzzi|sauna)\b/i],
  ['extra people, a party or pets', /\b(party|parties|event|birthday|visitors?|additional guests?|(?:how many|more) (?:people|guests)|pets?|dogs?|cats?|service animal|emotional support|smok(?:e|ing)|vape|(?:1[0-9]|2[0-4]) years? old|both (?:1[0-9]|2[0-4]))\b/i],
  ['health or an emergency', /\b(sick|ill|allerg\w*|asthma|medical|doctor|emergency|urgent\w*|asap|wheelchair|disab\w*|accessib\w*|fire|smoke|gas|carbon)\b/i],
  ['an unhappy guest', /\b(unacceptable|disappoint\w*|frustrat\w*|upset|angry|annoy\w*|ridiculous|terrible|horrible|awful|disgust\w*|worst|rude|complain\w*|review|rating|stars?|airbnb support|again\?|still waiting|no (?:one|body) (?:has |is )?(?:answer|repl|respond)\w*|any updates?|why (?:was|is|did|do|are|were)(?:n['’]?t)?)\b|!{3,}|\?{3,}/i],
  // Some messages Guesty files under the guest are our own words (Carmen, 2026-12-23).
  ['it reads like a message from us, filed as the guest', /\b(thank you for (?:reaching|contacting)|we have (?:already )?(?:processed|shared)|our team (?:will|has)|our guests?|rest assured, (?:we|our)|we apologi[sz]e|permission to enter the (?:unit|property))\b/i],
]
/** Every reason in `text` to pass it to a person. Empty when there is none. */
export function personReasons(text: string): string[] {
  const t = String(text || '')
    // "the Wi-Fi code" is a Wi-Fi question, not a door code; "free Wi-Fi" is not about money.
    .replace(/\b(wi-?\s?fi|internet) (code|pin|key|login)\b/ig, '$1 password')
  const out = TO_PERSON.filter(([, re]) => re.test(t)).map(([k]) => k)
  for (const s of sensitiveTopics(t)) out.push(s)
  return Array.from(new Set(out))
}

// ── Language ────────────────────────────────────────────────────────────────────────────────────────────────────────
const OTHER_WORDS = /\b(hola|gracias|buen[oa]s?|por favor|cu[aá]ndo|d[oó]nde|puedo|podemos|tiene[ns]?|est[aá]|estamos|llegamos|para|pero|c[oó]mo|qu[eé]|obrigad[oa]|bom dia|voc[eê]s?|n[aã]o|preciso|bonjour|merci|nous|vous|est-ce|avez|s'il|je|guten|danke|bitte|ist|wir|ciao|grazie|buongiorno|sono)\b/ig
/** Replies are written in English, so only an English message is answered. Two foreign words, or one in a short line, says it is not. */
export function looksEnglish(text: string): boolean {
  const t = String(text || '')
  if (/[\u0370-\u03ff\u0400-\u04ff\u0590-\u06ff\u0900-\u097f\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(t)) return false
  const hits = (t.match(OTHER_WORDS) || []).length
  return hits === 0 || (hits === 1 && wordCount(t) >= 12)
}

const THANKS = /^(?:(?:ok(?:ay)?|great|perfect|awesome|got it|sounds good|will do|cool|yes|no worries|understood|wonderful|amazing|excellent|thanks?|thank you|thx|ty|you too|appreciate(?: it| that)?|much appreciated|so much|very much|a lot|again|that helps|everyone|guys|all|have a (?:great|good|nice|lovely) (?:day|evening|night|one)|good (?:morning|afternoon|evening|night)|happy holidays|merry christmas|happy new year|and|for (?:the|your) (?:info(?:rmation)?|help|quick reply|reply|response|update))[\s,.!~-]*)+$/i
/** A thank-you or an OK with nothing asked: no reply is owed. */
export function isJustThanks(text: string): boolean {
  const t = String(text || '').replace(/[\uD800-\uDFFF\u2190-\u2BFF\uFE0F\u200D]/g, ' ').replace(/\s+/g, ' ').trim()
  return !!t && !/\?/.test(t) && t.length <= 160 && THANKS.test(t)
}

// ── Before a word is written ────────────────────────────────────────────────────────────────────────────────────────
export type GateInput = {
  building: string
  channel: string
  status: string
  /** lib/inbox-queue stayPhase at the moment the guest wrote. */
  phase: string
  /** The guest's unanswered messages, joined. */
  text: string
  /** What the guest wrote in the two days before, joined. */
  recent?: string
  hasAttachment?: boolean
  /** The sentiment scan has this guest as unhappy. */
  unhappy?: boolean
}
export type Gate = { act: 'draft'; topics: string[] } | { act: 'no_reply'; reason: string } | { act: 'person'; reason: string; topics: string[] }

export const MAX_ASK_CHARS = 500
export function gateMessage(x: GateInput, s: AgentSettings): Gate {
  const text = String(x.text || '').replace(/\s+/g, ' ').trim()
  const topics = topicsOf(text)
  const person = (reason: string): Gate => ({ act: 'person', reason, topics })
  if (s.buildings.indexOf(x.building) < 0) return person('the building is not in the pilot')
  if (!/^airbnb/i.test(x.channel)) return person('only Airbnb threads are in the pilot')
  if (!/^confirmed$/i.test(x.status)) return person('the stay is not a confirmed booking')
  if (['future', 'soon', 'arriving', 'inhouse', 'departing'].indexOf(x.phase) < 0) return person('the stay is over or its dates are unclear')
  if (x.hasAttachment) return person('the guest sent a photo or a file')
  if (!text) return person('the message has no words')
  if (/<[a-z!][^>]*>|https?:\/\/|\/Library\//i.test(text)) return person('the message is a notice or has a link')
  if (!looksEnglish(text)) return person('the guest did not write in English')
  if (isJustThanks(text)) return { act: 'no_reply', reason: 'a thank-you, nothing asked' }
  const why = personReasons(text)
  if (why.length) return person('mentions ' + why.slice(0, 3).join('; '))
  if (x.unhappy) return person('the guest is marked unhappy')
  // An open complaint or money question earlier in the thread: a cheerful parking answer in the middle of it is wrong.
  const before = personReasons(String(x.recent || '')).filter(r => HEAVY.has(r))
  if (before.length) return person('earlier in this thread: ' + before.slice(0, 2).join('; '))
  if (text.length > MAX_ASK_CHARS) return person('a long message')
  if (!topics.length) return person('not one of the pilot subjects')
  const off = topics.filter(t => s.topics.indexOf(t) < 0)
  if (off.length) return person('a subject switched off in the pilot: ' + off.join(', '))
  if ((text.match(/\?/g) || []).length > 2) return person('several questions at once')
  if (!asks(text)) return person('the guest is telling us something, not asking')
  return { act: 'draft', topics }
}
const HEAVY = new Set(['a problem in the unit', 'health or an emergency', 'an unhappy guest', 'money, a payment or a price change', 'asks for a person', 'pests', 'mold', 'injury or safety', 'discrimination', 'police', 'theft', 'damage claim', 'dispute or legal', 'camera or privacy'])
const asks = (t: string) => /\?/.test(t) || /\b(what|where|when|how|which|is there|are there|do(?:es)? (?:you|the|it|we)|can (?:you|i|we)|could (?:you|i|we)|please|let me know|need (?:the|to know)|looking for)\b/i.test(t)

// ── After it is written ─────────────────────────────────────────────────────────────────────────────────────────────
/** The words the writer uses when the facts do not answer the guest. */
export const HANDOFF = 'HANDOFF'
export const AGENT_REPLY_RULES = `

YOU ARE ANSWERING WITHOUT A PERSON CHECKING. These rules win over everything above:
- Answer only when FACTS or HOUSE ANSWERS fully answer everything the guest asked. If any part is missing, unclear, or the facts disagree with each other, output exactly: ${HANDOFF}: and a reason of at most 12 words. Nothing else.
- Never say we will check, get back to them, let the team know, send, arrange, reserve or confirm something. If the right answer needs any of that, output ${HANDOFF}.
- Never tell a guest that someone is coming, is on the way or may enter the home, and never say permission was given. If the answer needs a visit, output ${HANDOFF}.
- Past replies shown to you are examples of how this team writes. They are not facts about today.
- An amenity that is not on this unit's list is not a "no". Output ${HANDOFF}.
- Two or three short sentences, under 70 words. No links.`

/** Promises: each needs a person to keep it, so a reply with one is never sent on its own. */
/** A visit is arranged by a person, after the guest's own yes in the chat (Jon, 12-23). */
const VISIT = /\b(?:someone|technician|maintenance|housekeep\w+|cleaner|team|staff|he|she|they)\b[^.!?]{0,30}\b(?:come|coming|stop by|stopping by|enter|visit|on (?:his|her|their|the) way|be there)\b|\b(?:your|have|got) permission\b/i
const PROMISE = /\b(?:we|i)(?:['’]ll| will| can| are going to|['’]re going to| shall)\s+(?:\w+\s+){0,2}?(?:check|confirm|get back|let (?:you|our|the)|look into|follow up|send|arrange|reserve|book|ask|notify|update|bring|deliver|pass|forward|make sure|try|see|reach out|contact|provide|share|add)\b|\b(?:our|the) team (?:will|can|is going)\b|\ba teammate\b|\bteam know\b|\bget back to you\b|\bkeep you (?:posted|updated)\b|\bas soon as possible\b|\bdo our best\b/i

const amounts = (t: string) => (String(t || '').match(/\$\s?\d[\d,]*(?:\.\d{1,2})?/g) || []).map(a => a.replace(/[\s,]/g, '').replace(/\.00$/, ''))
/** Clock times as "HH:MM" (4 PM, 4:00pm and 16:00 are the same time). */
export function timesIn(t: string): string[] {
  const out: string[] = []
  const re = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])|\b([01]?\d|2[0-3]):([0-5]\d)\b|\b(noon|midnight)\b/ig
  let m: RegExpExecArray | null
  while ((m = re.exec(String(t || '')))) {
    if (m[6]) { out.push(/noon/i.test(m[6]) ? '12:00' : '00:00'); continue }
    if (m[3]) { const h = (Number(m[1]) % 12) + (/^p/i.test(m[3]) ? 12 : 0); out.push(String(h).padStart(2, '0') + ':' + (m[2] || '00')); continue }
    out.push(String(Number(m[4])).padStart(2, '0') + ':' + m[5])
  }
  return Array.from(new Set(out))
}

export type DraftInput = {
  draft: string
  /** FACTS + HOUSE ANSWERS, without the example replies: what a figure or a time must come from. */
  facts: string
  guestText: string
  /** lib/reply-guard checkReply() on the draft. */
  warnings?: { label: string }[]
  /** The Wi-Fi password this guest may have; its digits are not a code. */
  wifiPassword?: string | null
  /** codeNearDigits(draft) with the Wi-Fi password taken out. */
  codeHit?: boolean
}
/** Every reason this draft may not stand on its own. Empty when it passes. */
export function draftProblems(x: DraftInput): string[] {
  const d = String(x.draft || '').trim()
  if (!d) return ['the reply is empty']
  if (/\bHANDOFF\b/i.test(d)) return ['the facts do not answer it: ' + (d.replace(/^[\s\S]*?HANDOFF\s*:?\s*/i, '').split(/\n/)[0].slice(0, 140) || 'no reason given')]
  const out: string[] = []
  for (const w of x.warnings || []) out.push('reply guard: ' + w.label)
  const noWifi = x.wifiPassword ? d.split(x.wifiPassword).join(' ') : d
  if (x.codeHit || /(?<![\d$.,:])\d{4,8}(?![\d:.,]\d)/.test(noWifi.replace(/\b20[2-3]\d\b/g, ' '))) out.push('has a run of digits that could be a code')
  if (/https?:\/\/|www\./i.test(d)) out.push('has a link')
  const p = d.match(PROMISE); if (p) out.push(`promises something a person must do ("${p[0].slice(0, 40)}")`)
  if (VISIT.test(d)) out.push('tells the guest about a visit or permission to enter')
  const known = amounts(x.facts); const badAmt = amounts(d).filter(a => known.indexOf(a) < 0)
  if (badAmt.length) out.push('quotes a price not in the facts: ' + badAmt.join(', '))
  const kt = timesIn(x.facts); const badT = timesIn(d).filter(t => kt.indexOf(t) < 0)
  if (badT.length) out.push('quotes a time not in the facts: ' + badT.join(', '))
  const dist = distanceClaim(d, x.guestText, x.facts); if (dist) out.push(`claims a distance not in the facts ("${dist}")`)
  if (wordCount(d) > 90) out.push('too long')
  return out
}

export const CHECK_SYSTEM = `You are the last check before an automatic reply would go to a guest of a short-term rental. You are given the FACTS the writer had, the guest's message and the reply. You did not write it and nobody will look after you. When in doubt, fail it.

Fail it if any of these is true:
- a statement in the reply is not directly supported by the FACTS
- any part of what the guest asked is not answered
- the guest needs something done, approved, sent or looked at, not only an answer
- the guest sounds worried or unhappy, or the message could mean something else than the reply assumes
- the reply is about another unit, date or guest, or two facts disagree about it

Return JSON: {"pass":true|false,"why":"one short sentence"}`
export function cleanCheck(v: any): { pass: boolean; why: string } {
  if (!v || typeof v !== 'object') return { pass: false, why: 'the second check gave no answer' }
  return { pass: v.pass === true, why: String(v.why || '').replace(/\s+/g, ' ').trim().slice(0, 240) }
}

// ── Reading a thread ────────────────────────────────────────────────────────────────────────────────────────────────
export type AMsg = { id: string; sender: string; body: string; sent_at: string; module?: string | null; is_automated?: boolean | null; sender_name?: string | null; attachments?: any; sent_by?: string | null }
export type Ask = { last: AMsg; msgs: AMsg[]; reply: AMsg | null }
/**
 * The guest's asks in one thread: each run of guest messages up to the team's next reply is ONE ask, keyed by its last
 * message. `isReply` says which host messages are a person answering (lib/eve/draft-grade-rules isTeamReply).
 */
export function asksIn(thread: AMsg[], isReply: (m: AMsg) => boolean): Ask[] {
  const internal = /^(log|note|notes|internal|internal_note|activity|system)$/i
  const ms = thread.slice().sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at))
  const out: Ask[] = []
  let run: AMsg[] = []
  for (const m of ms) {
    // Guesty files channel notices, and replies the team types in the channel's own app, under the guest.
    if (m.sender === 'guest' && m.sent_by && m.sent_by !== 'guest') {
      if (m.sent_by === 'host' && run.length) { out.push({ last: run[run.length - 1], msgs: run, reply: m }); run = [] }
      continue
    }
    if (m.sender === 'guest' && !internal.test(String(m.module || ''))) { run.push(m); continue }
    if (run.length && isReply(m)) { out.push({ last: run[run.length - 1], msgs: run, reply: m }); run = [] }
  }
  if (run.length) out.push({ last: run[run.length - 1], msgs: run, reply: null })
  return out
}

// ── The score ───────────────────────────────────────────────────────────────────────────────────────────────────────
export type LogRow = { status: string; team_outcome?: string | null; grade?: string | null }
export type AgentScore = { read: number; ready: number; person: number; noReply: number; checked: number; right: number; wrong: number; rate: number | null; good: number; fix: number; unsafe: number }
/**
 * `right` = the draft gave the guest the same answer as the team, or a better-grounded one; `wrong` = a different
 * answer. A person's grade wins over the automatic comparison.
 */
export function agentScore(rows: LogRow[]): AgentScore {
  const s: AgentScore = { read: rows.length, ready: 0, person: 0, noReply: 0, checked: 0, right: 0, wrong: 0, rate: null, good: 0, fix: 0, unsafe: 0 }
  for (const r of rows) {
    if (r.status === 'person') s.person++
    else if (r.status === 'no_reply') s.noReply++
    if (r.status !== 'ready') continue
    s.ready++
    if (r.grade === 'good') s.good++; else if (r.grade === 'fix') s.fix++; else if (r.grade === 'unsafe') s.unsafe++
    const right = r.grade ? r.grade === 'good' : r.team_outcome === 'match' || r.team_outcome === 'close' ? true : r.team_outcome === 'different' ? false : null
    if (right === null) continue
    s.checked++; if (right) s.right++; else s.wrong++
  }
  s.rate = s.checked ? Math.round((100 * s.right) / s.checked) : null
  return s
}
/** What the pilot has to show before sending is worth discussing. */
export const BAR = { checked: 100, rate: 95, unsafe: 0 }
export const meetsBar = (s: AgentScore) => s.checked >= BAR.checked && (s.rate || 0) >= BAR.rate && s.unsafe <= BAR.unsafe

/**
 * Takes a home's Wi-Fi password out of text that is stored: the listing's own password wherever it appears, and any
 * "password: abc123" beside it, in case the team typed an older one.
 */
export function maskWifi(text: string, password?: string | null): string {
  let t = String(text || '')
  const pw = String(password || '').trim()
  if (pw.length >= 3) t = t.replace(new RegExp(pw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[Wi-Fi password]')
  return t.replace(/\b(password|passcode|pass|pw|clave|contrase[ñn]a)(\s*(?:is|es|[:=\-])\s*)(?=\S*\d)[^\s,;]{5,}/gi, '$1$2[Wi-Fi password]')
}
