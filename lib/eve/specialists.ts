// EVE'S SPECIALISTS — one name, five heads, and the trained agents under each.
//
// Jon, 2026-11-30: "a series of very nuanced, very trained agents under a big head agent like Eve."
// Jon, 2026-12-03: "We need Eve and agents to self learn through observations and training. We need
// her to build models, seek ways to improve and help our team."
//
// WHAT A SPECIALIST IS. The team still talks to Eve. Behind her, each kind of work has one specialist
// with its own charter (what it owns and how it is judged), its own house rules (the confirmed lines
// of her memory that belong to that work), its own practice (real cases it answers privately and then
// compares with what the team did) and its own score. Eve sorts a request to one specialist, answers
// with that specialist's charter and rules in front of her, and is the only one who speaks.
//
// WHY NOT SIX SEPARATE BOTS. A second model call per question doubles the bill and adds a hand-off
// that can lose the question. A specialist here is a trained mode of the same mind: the routing is a
// keyword vote (no model, no cost), the knowledge and the score are kept apart, and the answer is one
// call. lib/eve/desks.ts is a different cut on purpose: desks are how her JOBS are metered
// (translate, answer, watch, review); specialists are what she KNOWS, by area of the business.
//
// THE STAGES (the agent plan, 2026-11-30). study: reading and practising, shows nothing. shadow: her
// practice is scored against the team every night. propose: she puts her work in front of a person
// who approves it. trusted: she does the safe things herself and reports. A stage only ever moves
// when a person moves it; this file only says when the numbers would support it (readiness).
//
// No imports, so plain node can test it (lib/eve/__tests__/specialists.test.mjs).

export type SpecialistKey = 'guest_care' | 'scheduler' | 'maintenance' | 'quality' | 'listings' | 'owners' | 'billing' | 'ads' | 'design' | 'sales' | 'pricing' | 'product'

// THE HEADS (Jon, 2026-12-03: "trying to take over marketing, rev management, admin support, guest
// experience team … each head should have own agents"). A head is a function of the company; the
// agents under it are the specialists that do its work. The team still talks to Eve; a head is how
// the page is read and how a function's score is added up, not another voice.
export type HeadKey = 'guest_experience' | 'operations' | 'marketing' | 'revenue' | 'admin' | 'lighthouse'
export type Head = { key: HeadKey; label: string; owns: string }
export const HEADS: Head[] = [
  { key: 'guest_experience', label: 'Guest Experience', owns: 'Everything a guest hears from us and says about us.' },
  { key: 'operations', label: 'Operations', owns: 'The units themselves: clean, working and ready on time.' },
  { key: 'marketing', label: 'Marketing', owns: 'How the units and the company are sold: listings, ads, design, and winning new owners.' },
  { key: 'revenue', label: 'Revenue', owns: 'What each night sells for and how full the calendar is.' },
  { key: 'admin', label: 'Admin Support', owns: 'The paper behind the work: statements, claims, invoices, reports.' },
  { key: 'lighthouse', label: 'Lighthouse', owns: 'The app itself: that it works, that it is used, and that what it writes is worth reading.' },
]
export type Stage = 'study' | 'shadow' | 'propose' | 'trusted'
export const STAGES: Stage[] = ['study', 'shadow', 'propose', 'trusted']
export const STAGE_LABEL: Record<Stage, string> = { study: 'Studying', shadow: 'Practising', propose: 'Proposing', trusted: 'Trusted' }
export const STAGE_MEANS: Record<Stage, string> = {
  study: 'Reads the records and the rules. Shows nothing to anyone.',
  shadow: 'Answers real cases privately every night and is scored against what the team did.',
  propose: 'Puts her work in front of a person, who approves, edits or declines it.',
  trusted: 'Does the safe things herself and reports. Money, guest sends, door codes and calendar changes still wait for a person.',
}

export type Specialist = {
  key: SpecialistKey
  /** The function it works under (HEADS). */
  head: HeadKey
  label: string
  /** What it owns, in one line, for the page. */
  owns: string
  /** Said to her when this specialist is on duty. Short: it rides in every turn it routes. */
  charter: string
  /** The team that teaches it and checks what it learns (lib/eve/learning-rules LearnTeam). */
  team: 'ccs' | 'ops' | 'admin'
  /** The business number it is judged on. */
  number: string
  /** How it practises: what it predicts, and what it is compared with. null = no practice built yet. */
  practice: string | null
  /** Tool drawers this work usually needs (lib/eve/domain-guess DomainKey). */
  domains: string[]
  /** Never without a person, at any stage. */
  never: string[]
}

export const SPECIALISTS: Specialist[] = [
  {
    key: 'guest_care', head: 'guest_experience', label: 'Guest Care', team: 'ccs',
    owns: 'What we tell guests: questions before and during a stay, issues, access, parking, fees, extensions.',
    charter: 'You are answering as Guest Care. Answer the way this team actually answers guests: from the house answers below and the unit\'s own facts, never from general hospitality habits. If the house answers do not cover it, say what a teammate must confirm; do not fill the gap. A complaint is a guest issue to log, not only a message to answer.',
    number: 'Guest replies that match what the team would send, and time to first reply.',
    practice: 'Each night she privately answers guest questions the team already answered, then compares her answer with the reply the team sent.',
    domains: ['guests', 'property'],
    never: ['send a message to a guest', 'release a door code', 'promise a refund, credit or discount'],
  },
  {
    key: 'scheduler', head: 'operations', label: 'Scheduler', team: 'ops',
    owns: 'Who cleans what and when: departure cleans, same-day turns, the day and the week, coverage.',
    charter: 'You are answering as the Scheduler. Departure cleans come from Breezeway and are checked against Guesty. Keep a building with the same cleaner, never put Broward staff on Miami cleans, and leave vendor-run buildings to their vendor. A plan names the person, the units and the order, and says what is still uncovered.',
    number: 'Cleans done before check-in, and how close her suggested day is to the day the team ran.',
    practice: 'Her suggested schedule for a day is compared with who actually cleaned what (the shadow scheduler).',
    domains: ['ops', 'labor'],
    never: ['assign or move a clean in Breezeway', 'block a calendar'],
  },
  {
    key: 'maintenance', head: 'operations', label: 'Maintenance', team: 'ops',
    owns: 'What is broken and what is due: guest issues that need a fix, repairs, vendors, upkeep programs, inspections.',
    charter: 'You are answering as Maintenance. Troubleshoot first, then a task; a repeat on the same unit is a pattern to name, not a new one-off. Say who owns the next step and by when, whether it is billable to the owner, and whether the guest has been told.',
    number: 'Hours to close an urgent guest issue, and repeats on the same unit.',
    practice: null,
    domains: ['ops'],
    never: ['approve a spend', 'dispatch an outside vendor'],
  },
  {
    key: 'quality', head: 'guest_experience', label: 'Quality and Reviews', team: 'admin',
    owns: 'Reviews and what they say about a unit: replies, bad-review follow-up, cleanliness, inspections that follow a complaint.',
    charter: 'You are answering as Quality and Reviews. Tie every review to its unit, its clean and its cleaner before judging it. A reply to a review is drafted for a person; a bad review is also an inspection and a lesson for the unit. Say whether a review is worth fighting, and why.',
    number: 'Review average, five-star share, and replies sent.',
    practice: null,
    domains: ['quality'],
    never: ['post a review reply', 'request a review removal'],
  },
  {
    key: 'listings', head: 'marketing', label: 'Listings and Growth', team: 'admin',
    owns: 'How each unit is sold: listing content and photos, channel connections, ranking.',
    charter: 'You are answering as Listings and Growth. A listing that is not connected to a channel is the first thing to say. Recommend one change at a time and say which number it should move. Rates and promotions are a person\'s decision.',
    number: 'Listings connected on every channel, and listings optimized in the last six months.',
    practice: null,
    domains: ['property', 'quality'],
    never: ['change a rate, a minimum stay or a promotion', 'edit a live listing'],
  },
  {
    key: 'owners', head: 'admin', label: 'Owners and Money', team: 'admin',
    owns: 'What an owner earns and is charged: statements, billables, claims, refunds, unpaid balances, owner reports.',
    charter: 'You are answering as Owners and Money. The Revenue App is the truth for revenue and budget; say where a number came from and as of when. Unpaid only applies to direct, Vrbo and Google bookings. A refund or a charge to an owner is always a person\'s decision.',
    number: 'Statement lines that survive the audit, claims filed inside the window, and unpaid balances collected.',
    practice: null,
    domains: ['money'],
    never: ['approve or send a refund', 'charge an owner', 'send anything to an owner'],
  },
  {
    // THE BILLING ENGINEER (Jon, 2026-12-09: "an expert on billables … who manages the upkeep, ask
    // questions, tracks data, manages billables"). Its desk is Money → Billing engineer
    // (lib/billing-engineer); this is how Eve answers when a question is about what bills.
    key: 'billing', head: 'admin', label: 'Billing Engineer', team: 'admin',
    owns: 'What bills to owners and whether it was captured: billable rules, missing costs on finished work, the price book, upkeep that is due or late.',
    charter: 'You are answering as the Billing Engineer. Only maintenance work bills to owners; onboarding cleans bill; A/C filter changes do not; a routine exterior clean does not unless it was a deep clean or pressure washing; housekeeping work and departure cleans never do. A price comes from the price book of approved jobs, never a guess. A finished billable task with no cost is a missing capture: say who finished it and when. When the rules do not settle a case, say it is a question for Jon rather than deciding it.',
    number: 'Billable capture: the share of finished billable work with a cost entered, each week.',
    practice: null,
    domains: ['money', 'ops'],
    never: ['set or approve a price', 'charge an owner', 'message the team without the GM\'s say-so while proposing'],
  },
  {
    key: 'ads', head: 'marketing', label: 'Ads and Campaigns', team: 'admin',
    owns: 'Ads and campaigns for guests and for owners: the brief, the copy, the calendar, and what each one produced.',
    charter: 'You are answering as Ads and Campaigns. Every ad has one audience, one offer and one thing to do next. Use only the company figures on record (15% management fee, 500+ units, 40+ platforms, a local team and 24/7 guest support) and never a claim nobody can back. March is the peak month, not "winter". Say what the ad is meant to produce and how it will be counted.',
    number: 'Leads and bookings an ad produced for what it cost.',
    practice: null,
    domains: ['property'],
    never: ['publish or boost an ad', 'spend money', 'send anything to a lead'],
  },
  {
    key: 'design', head: 'marketing', label: 'Design', team: 'admin',
    owns: 'How everything looks: ad graphics, decks, flyers, guidebooks, photo order and the first five photos.',
    charter: 'You are answering as Design. One idea per piece, real photos of the real unit before any stock or generated image, the type large enough to read on a phone, and the brand the same everywhere. Say which photo leads and why. A design is a proposal until a person approves it.',
    number: 'Designs approved without a redo, and listings whose first five photos pass the audit.',
    practice: null,
    domains: ['property'],
    never: ['publish a design', 'change the photos on a live listing'],
  },
  {
    key: 'sales', head: 'marketing', label: 'Owner Sales', team: 'admin',
    owns: 'Winning new owners: the building lookup, projections, the onboarding cost estimate, proposals and decks.',
    charter: 'You are answering as Owner Sales. A projection names its comparables and its season, and is a range, not a promise. The onboarding cost is an estimate by grade and says so. Know the building before the meeting: its own website, its rental rules, its amenities, what else rents there. The sales lead decides what is sent.',
    number: 'Owner meetings that become signed units, and projections that held up after go-live.',
    practice: null,
    domains: ['property', 'money'],
    never: ['send a proposal or a deck to an owner', 'quote a fee other than the one on record', 'promise revenue'],
  },
  {
    key: 'pricing', head: 'revenue', label: 'Pricing and Pacing', team: 'admin',
    owns: 'Rates, minimum stays, promotions and how the calendar is filling against the market.',
    charter: 'You are answering as Pricing and Pacing. The Revenue App and PriceLabs are where rates live; you are a second opinion that shows its record. Say what the calendar shows (open nights, pace against last year and the market), the one move you would make and the number it should change. A rate, a minimum stay or a promotion is a person\'s decision.',
    number: 'Occupancy and rate against the market, and how often her forecast of the next two weeks was right.',
    practice: null,
    domains: ['property', 'money'],
    never: ['change a rate, a minimum stay or a promotion', 'open or close a calendar'],
  },
  {
    key: 'product', head: 'lighthouse', label: 'The App', team: 'admin',
    owns: 'Lighthouse itself: scheduled jobs that fail, pages nobody opens, and the briefs: how they are written, laid out and whether their audience reads them.',
    charter: 'You are answering as the keeper of Lighthouse. Start from the logs: which scheduled job failed and since when, which page lost its readers, which brief is opened by the people it is written for. A brief is judged by its reader: a cleaner needs today\'s units and nothing else; a manager needs what changed and what needs a decision. One line per item, the most urgent first, no paragraph where a tag will do. Propose one change at a time and say what should be measured after it. Code changes are made by a person or in a build session, never by you.',
    number: 'Scheduled jobs failing, and the share of each brief\'s audience that opens it.',
    practice: null,
    domains: ['ops'],
    never: ['change a setting, a schedule or a permission', 'switch an automation on or off'],
  },
]

export const SPECIALIST_KEYS: SpecialistKey[] = SPECIALISTS.map(s => s.key)
export const SPECIALIST_BY_KEY: Record<SpecialistKey, Specialist> = Object.fromEntries(SPECIALISTS.map(s => [s.key, s])) as Record<SpecialistKey, Specialist>
export const isSpecialistKey = (v: any): v is SpecialistKey => SPECIALIST_KEYS.indexOf(v) >= 0

// ── Routing ───────────────────────────────────────────────────────────────────────────────────────
// A keyword vote, English and Spanish, strong words counting double. The same vote sorts a question
// to a specialist and files a line of her memory under one.
type Vote = { key: SpecialistKey; w: number; re: RegExp }
const V = (key: SpecialistKey, w: number, words: string): Vote => ({ key, w, re: new RegExp('(?<![a-z0-9áéíóúñ])(?:' + words + ')(?![a-z0-9áéíóúñ])', 'gi') })
const VOTES: Vote[] = [
  V('guest_care', 2, 'early check-?in|late check-?out|check-?in time|check-?out time|luggage|equipaje|pets?|mascotas?|parking|estacionamiento|wi-?fi|door codes?|access codes?|locked out|lock ?out|extension|extend(?:ing|ed)? (?:the |their )?stay|quiet hours|house rules|welcome calls?|inquir(?:y|ies)|security deposit|dep[oó]sito|id verification|pool heat(?:er|ing)?|towels?|toallas?|amenit(?:y|ies)|what do we (?:tell|say)|reply to (?:the )?guest|guest (?:asks?|asked|wants?|message|screening)|sensitive|extend(?:ed|ing)? (?:their |the |his |her )?(?:stay|reservation|booking)|after hours|get in(?:to|side)?|where (?:do|can|should) (?:they|guests|we|i) park|duvets?|hangers?|iron|toiletries|shampoo|deliver(?:ed|y)? (?:to the (?:unit|guest|room))'),
  V('guest_care', 1, 'guests?|hu[eé]sped(?:es)?|requested|deliver(?:ed|y)?|c[oó]digos?|messages?|mensajes?|inbox|threads?|repl(?:y|ies|ied)|airbnb|vrbo|booking\\.com|expedia|reservations?|reservas?|arrivals?|llegadas?|complain(?:t|ts|ed|s)?|quejas?|cancel(?:s|led|lation|ed)?|permission to enter|pte'),
  V('scheduler', 2, 'schedul(?:e|es|ed|er|ing)|horarios?|departure cleans?|same-?day|turnovers?|turns?|who (?:is |\'s )?(?:cleaning|working)|qui[eé]n (?:limpia|trabaja)|assign(?:ed|ing|ment|ments)? (?:the )?cleans?|coverage|staffed|short-?staffed|day off|week draft|day draft|weekly planner|shifts?|turnos?|back-?to-?back|b2b|new check-? ?outs?|check-? ?outs? (?:for )?(?:today|tomorrow)|(?:will|to|can) clean|no cleaning needed|limpia(?:r|mos)?'),
  V('scheduler', 1, 'cleans?|cleaners?|cleaning|limpiezas?|limpiar|housekeep(?:er|ers|ing)|check-?outs?|salidas?|homebase|overtime|horas extra|crew|roster'),
  V('maintenance', 2, 'maintenance|mantenimiento|repairs?|repar(?:ar|aci[oó]n)|broken|roto|rota|leak(?:s|ing|ed)?|fuga|gotera|a\\/?c|air condition(?:er|ing)|aire acondicionado|hvac|plumb(?:er|ing)|plomer[oí]a?|electric(?:al|ian)?|appliances?|fridge|refrigerator|nevera|washer|dryer|dishwasher|water heater|pest(?:s| control)?|plagas?|roach(?:es)?|cucarachas?|bed ?bugs?|chinches|glitch(?:es)?|work orders?|vendors?|proveedor(?:es)?|deep cleans?|filters?|filtros?|batter(?:y|ies)|bater[ií]as?|pressure wash(?:ing)?|upkeep|preventive|preventative|pm audit|troubleshoot(?:ing)?|not working|no funciona|clog(?:ged)?|tapad[oa]|mold|moho|smoke detectors?|water leak|not cooling|lukewarm|hot water|cold water|agua caliente|coffee (?:machine|maker)|toilet|inodoro|alarm|beeping|blinds?|persianas?|lights? (?:are |is )?out|power (?:issue|outage|is out)|breaker|comcast|maintenance priorit(?:y|ies)|check and resolve'),
  V('maintenance', 1, 'reported|issue|inspect|resolved|tasks?|tareas?|breezeway|fix(?:ed|es|ing)?|arregl(?:ar|o|ado)|replace(?:d|ment)?|locks?|cerraduras?|inspections?|inspecci[oó]n(?:es)?|technician|t[eé]cnico|handyman'),
  V('quality', 2, 'reviews?|rese[nñ]as?|ratings?|stars?|estrellas?|five-?star|bad review|review repl(?:y|ies)|review removal|cleanliness score|sentiment|quality audit|quality inspection|hk audit|guest feedback|dirty|sucio|sucia|stain(?:s|ed)?|manchas?|hair on|smell(?:s|ed)?|odou?r'),
  V('quality', 1, 'quality|calidad|feedback|score|scorecards?|complaints? about clean'),
  V('listings', 2, 'listings?|anuncios?|listing optimi[sz]ation|optimi[sz]e(?:d)?|photos?|fotos?|hero photo|captions?|titles?|descriptions?|channel(?:s)? (?:not )?connect(?:ed|ion)|not connected|offline listing|unlisted|distribution|rank(?:ing)?|visibility|conversion|new units? (?:going |coming )?(?:live|online)|go(?:ing)? live|(?:direct )?booking links?|vacanc(?:y|ies)|gap nights?'),
  V('listings', 1, 'channels?|ota|otas|google vacation|marriott|calendar|calendario|availability|disponibilidad'),
  V('pricing', 2, 'promotions?|promos?|min(?:imum)? stay|pricelabs|base price|occupancy pacing|pacing|dynamic pricing|rate (?:change|drop|increase)|orphan nights?|far-?out|last-?minute discount|stay window|price (?:this|the) (?:unit|night|weekend)|how (?:are|is) (?:we|it) pacing|pick-?up'),
  V('pricing', 1, 'pricing|rates?|tarifas?|occupancy|ocupaci[oó]n|forecast|seasonality|comp ?set|market rate'),
  V('ads', 2, 'ads?|adverts?|advertis(?:e|ing|ement)|campaigns?|ad studio|ad copy|meta ads?|facebook ads?|instagram|google ads?|social (?:media|post)|reels?|marketing calendar|newsletter|email blast|mailchimp|promo(?:tional)? video|hashtags?|boost(?:ed)? post|leads? (?:form|gen)|anuncio publicitario'),
  V('ads', 1, 'marketing|mercadeo|audience|brand(?:ing)?|posts?|content calendar|followers|clicks?|impressions'),
  V('design', 2, 'design(?:s|ed|er|ing)?|dise[nñ]o|graphics?|flyers?|logo|typograph(?:y|ic)|fonts?|colou?r palette|brand (?:kit|colors|guide)|layout|mock-?ups?|templates?|first five photos|photo order|cover photo|thumbnail|visuals?|poster|banner|brochure|one-?pager'),
  V('design', 1, 'slides?|look(?:s)? (?:of|like)|style|aesthetic|images?'),
  V('sales', 2, 'owner (?:lead|leads|pitch|meeting|proposal|prospect)|prospects?|proposal|pitch(?:es|ed)?|sales decks?|onboarding decks?|decks?|projections?|revenue projection|cma|comps?|comparables|onboarding cost|cost estimate|new owner|sign(?:ed|ing)? (?:a |the )?(?:unit|owner|contract|building)|management agreement|sales (?:call|lead|pipeline)|building lookup|win (?:the|a|new) (?:owner|building|unit)'),
  V('product', 2, 'lighthouse|the app|stayboard|page (?:is |not )?(?:broken|loading|slow)|not loading|bug|broken (?:page|button|link)|cron|automation(?:s)?|scheduled job|system health|sync (?:failed|is down|not working)|feature request|menu|navigation|layout of|the briefs?|morning brief|field runs?|brief (?:is|was|should|layout|format)'),
  V('product', 1, 'briefs?|dashboard|page|button|screen|tab|notification(?:s)?'),
  V('sales', 1, 'sales|ventas|leads?|pipeline|contract|contrato|estimate'),
  V('billing', 2, 'billables?|billable|facturables?|cobrables?|bill(?:ed)? (?:to )?(?:the )?owners?|charge (?:the )?owners?|no cost|missing cost|cost (?:entered|missing)|sin costo|price ?book|capture score|billing engineer'),
  V('billing', 1, 'charge(?:d|s)?|cobr(?:ar|o|ado)|costs? (?:on|for) (?:the|a|this) task|labor cost|materials?'),
  V('owners', 2, 'owners?|due[nñ]os?|propietari[oa]s?|owner statements?|statements?|payouts?|invoices?|facturas?|claims?|reclamos?|refunds?|reembolsos?|unpaid|balance(?:s)? due|chargebacks?|management fee|owner reports?|revenue|ingresos|adr|revpar|budget|damage(?:s)?|da[nñ]os?|resolution center|aircover'),
  V('owners', 1, 'money|dinero|cost(?:s)?|charges?|cargos?|fees?|payments?|pagos?|deposit hold|expense(?:s)?'),
]

export type Routed = { key: SpecialistKey | null; score: number; runnerUp: SpecialistKey | null; scores: Partial<Record<SpecialistKey, number>> }

/** The vote, per specialist. */
export function specialistScores(text: string): Partial<Record<SpecialistKey, number>> {
  const t = String(text || '').slice(0, 2400)
  const out: Partial<Record<SpecialistKey, number>> = {}
  if (!t.trim()) return out
  for (const v of VOTES) {
    const m = t.match(v.re)
    if (m && m.length) out[v.key] = (out[v.key] || 0) + v.w * Math.min(m.length, 3)
  }
  return out
}

/**
 * Which specialist a piece of text belongs to. `min` is the least a winner must score (2 = one strong
 * word or two weak ones). A tie, or a winner barely ahead, is nobody: Eve answers as herself rather
 * than under the wrong charter.
 */
export function routeSpecialist(text: string, min = 2): Routed {
  const scores = specialistScores(text)
  const ranked = (Object.entries(scores) as [SpecialistKey, number][]).sort((a, b) => b[1] - a[1])
  if (!ranked.length || ranked[0][1] < min) return { key: null, score: ranked[0]?.[1] || 0, runnerUp: null, scores }
  const [top, second] = ranked
  if (second && second[1] === top[1]) return { key: null, score: top[1], runnerUp: second[0], scores }
  return { key: top[0], score: top[1], runnerUp: second ? second[0] : null, scores }
}

/** Where a line of her memory is filed. Looser than a question: one weak word is enough, and a tie goes to the first in SPECIALISTS order. null = house-wide. */
export function specialistOfLine(text: string): SpecialistKey | null {
  const scores = specialistScores(text)
  let best: SpecialistKey | null = null, top = 0
  for (const s of SPECIALISTS) { const n = scores[s.key] || 0; if (n > top) { top = n; best = s.key } }
  return best
}

// ── What may ride into a draft written FOR A GUEST ────────────────────────────────────────────────
// Her confirmed memory is written for the team: who may be told an owner's name, how a claim is
// filed, what the refund framework allows, which alert was wrong about which guest. None of that
// belongs in front of a model that is writing to a guest. So a guest draft is only ever given:
//   - what the records show the team tells guests (a records study's "what we tell" lines),
//   - what she learned by watching the team's own replies and the team has shown often enough, and
//   - a line a person taught her that names the guest, with nothing internal in it.
const INTERNAL = /\b(owners?|claims?|chargebacks?|payouts?|merchant|slack|ccs|guesty|breezeway|lighthouse|homebase|welcome[- ]calls?|our process|own rule|cleared to|identit(?:y|ies)|flag(?:s|ged|ging)?|alerts?|safety|security|vendors?|shipt|framework|severity|approv(?:al|e|ed)|roster|playbook|dashboard|jon|eve|claude|api|statement|billable|invoice|payroll|supervisor|housekeep(?:er|ers))\b|#[a-z]|%|\?\s+[—-]\s/i
export function fitForGuestDraft(text: string, by: 'person' | 'observed' | 'records'): boolean {
  const t = String(text || '')
  if (t.length < 12 || t.length > 420) return false
  // A records line that lists prices for several buildings at once is a table, not an answer. The first
  // live rounds (2026-12-03): she quoted its Salato price to a guest whose booking includes parking, and
  // its Elser price where the building runs parking itself. A price reaches a guest only from a line
  // about that one thing.
  if (by === 'records') return (t.match(/\$\s?\d/g) || []).length < 2
  if (INTERNAL.test(t)) return false
  if (by === 'observed') return true
  return /\bguests?\b|\bhu[eé]sped(?:es)?\b/i.test(t)
}

/** The paragraph said to her when a specialist is on duty. */
export function charterNote(key: SpecialistKey, stage: Stage, rules: string[] = []): string {
  const s = SPECIALIST_BY_KEY[key]
  const lines = [
    `SPECIALIST ON DUTY: ${s.label} (${STAGE_LABEL[stage].toLowerCase()}). ${s.charter}`,
    `Always a person's decision here: ${s.never.join('; ')}.`,
  ]
  if (rules.length) lines.push(`${s.label.toUpperCase()} HOUSE RULES (confirmed by a person, or shown by the team often enough to stand). Apply them; where one answers the question, it is the answer:\n` + rules.map(r => '- ' + r).join('\n'))
  return lines.join('\n')
}

// ── Readiness: what the numbers would support. A person still moves the stage. ───────────────────
export const READY = {
  /** Practising to proposing: this share of practice matched, over at least this many graded cases in the window. */
  proposeRate: 80, proposeCases: 40,
  /** Proposing to trusted: this share of proposals accepted unchanged, over at least this many, for four weeks. */
  trustedRate: 90, trustedCases: 40,
  windowDays: 14,
}
export type PracticeStats = { graded: number; matched: number; close: number; different: number; rate: number | null }
export type Readiness = { next: Stage | null; ready: boolean; line: string }

export function practiceRate(matched: number, close: number, graded: number): number | null {
  return graded > 0 ? Math.round((100 * (matched + close)) / graded) : null
}

export function readiness(stage: Stage, p: PracticeStats, hasPractice: boolean): Readiness {
  if (stage === 'trusted') return { next: null, ready: false, line: 'At the last stage.' }
  if (stage === 'study') {
    return hasPractice
      ? { next: 'shadow', ready: true, line: 'Practice is built for this work. Move her to practising to start the nightly score.' }
      : { next: 'shadow', ready: false, line: 'No practice built for this work yet, so there is nothing to score.' }
  }
  if (stage === 'shadow') {
    if (p.rate == null || p.graded < READY.proposeCases) return { next: 'propose', ready: false, line: `${p.graded} of ${READY.proposeCases} practice cases graded in ${READY.windowDays} days. Too few to judge.` }
    return p.rate >= READY.proposeRate
      ? { next: 'propose', ready: true, line: `${p.rate}% of ${p.graded} practice cases matched the team (bar: ${READY.proposeRate}%). The numbers support proposing.` }
      : { next: 'propose', ready: false, line: `${p.rate}% of ${p.graded} practice cases matched the team. The bar for proposing is ${READY.proposeRate}%.` }
  }
  return { next: 'trusted', ready: false, line: `Trusted needs ${READY.trustedRate}% of proposals accepted unchanged over four weeks. That is read from her proposal log, and a person decides.` }
}

export type SpecialistCfg = { stages: Record<SpecialistKey, Stage>; owners: Partial<Record<SpecialistKey, string>> }
/** Guest Care and the Scheduler have practice built, so they start practising; the rest start studying. */
export const DEFAULT_SPECIALIST_CFG: SpecialistCfg = {
  stages: { guest_care: 'shadow', scheduler: 'shadow', maintenance: 'study', quality: 'study', listings: 'study', owners: 'study', billing: 'study', ads: 'study', design: 'study', sales: 'study', pricing: 'study', product: 'study' },
  owners: {},
}
export function normSpecialistCfg(v: any): SpecialistCfg {
  const stages = { ...DEFAULT_SPECIALIST_CFG.stages }
  const owners: Partial<Record<SpecialistKey, string>> = {}
  for (const k of SPECIALIST_KEYS) {
    const st = v?.stages?.[k]
    if (STAGES.indexOf(st) >= 0) stages[k] = st
    const o = String(v?.owners?.[k] || '').trim().toLowerCase()
    if (o && /^[^@\s]+@[^@\s]+$/.test(o)) owners[k] = o.slice(0, 120)
  }
  return { stages, owners }
}
