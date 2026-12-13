// WHAT MAKES A GUEST ISSUE — the judgement, with no server imports so it can be tested bare
// (node lib/__tests__/guest-issue-judge.test.mjs). lib/guest-issue.ts does the reading and filing.
export type IssueSeverity = 'security' | 'issue' | 'watch' | 'none'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

// ── WHAT MAKES SOMETHING URGENT ─────────────────────────────────────────────────────────────────
// A safety or security problem is not "a guest issue" in the ordinary sense: it is somebody in a
// room they are now afraid of. It escalates past customer care to leadership the same minute.
// These patterns come from the Jenna call and from the categories the team already files under.
// TIGHTENED 2026-10-10 (Eve audit): "lock is" matched "the smart lock is not accepting the code" and
// "fell" matched "fell asleep", so Capri 110's code-that-worked-after-troubleshooting went to two rooms
// as a Safety matter. A lock is a safety matter when it will NOT lock, not whenever a lock is mentioned.
const SECURITY_RE = /\b(lock(?:s|ed|ing)?\s+(?:is |are |was |were |keeps? )?(?:not (?:locking|working|engaging|catching|closing)|n't|won'?t|doesn'?t|does not|broken|fail(?:s|ed|ing)?|jammed)|(?:won'?t|will not|does ?not|doesn'?t|did ?not|didn'?t|cannot|can'?t|could ?not|couldn'?t|not) lock(?:ing)?\b|door (?:won'?t|will not|doesn'?t|does not|didn'?t|did not) (?:lock|close|latch|shut)|deadbolt|broke[rn]? in|break[- ]?in|intrud|tried to (?:open|get in|enter)|someone (?:was|is) (?:at|outside|trying)|stranger|unsafe|not safe|afraid|scared|threat|stalk\w*|harass\w*|assault|weapon|gun|robbed|stolen|theft|burglar|police|911|fire(?! ?(?:pit|place|alarm test))|smoke|gas leak|carbon monoxide|flood(?:ing|ed)|(?:water |active |ceiling |roof |pipe )leak\w*|leak(?:ing|s)? (?:from|through|in) the (?:ceiling|wall|roof)|burst pipe|electrical (?:fire|shock)|injur|fell (?:down|off|in the|on the)|blood|hospital)\b/i
// Problems that stop the stay working but are not a safety matter.
const HARD_RE = /\b(malfunction\w*|too (?:cold|hot)|freezing|missing (?:supplies|toilet paper|towels|linens?|items)|no toilet paper|no (?:hot )?water|no (?:a\/?c|air|power|electricity|wifi|internet)|not working|doesn'?t work|won'?t turn|broken|leak|flood|mold|roach|bed ?bug|pest|infest|filthy|dirty|unclean|smell|sewage|locked out|lock(?:ed)? out|can'?t get in|couldn'?t get in|no access|code (?:doesn'?t|did not|didn'?t|does not|is not|isn'?t) work|double ?book|wrong unit|cancel)\b/i
// ROUTINE ASKS ARE NOT ISSUES (Eve audit 2026-10-10). The model lists what a call was ABOUT under
// issues[] — "asked for check-in instructions", "early check-in request", "post-checkout feedback
// call" — and each one posted to #vr-customercareteam as a Guest issue tagging three people, nine to
// fourteen times a day. A call whose every named item is an ordinary ask is recorded on the Detected
// tab and never alerts. Anything concrete (HARD_RE / SECURITY_RE) in the same list still wins.
const ROUTINE_RE = /\b(early check[- ]?in|late check[- ]?out|check[- ]?in (?:instructions|info(?:rmation)?|time|details|process|procedure)|check[- ]?out (?:instructions|time|process|procedure)|how to (?:get in|check in|access|enter)|feedback call|post[- ]?check[- ]?out (?:call|feedback|follow[- ]?up)|follow[- ]?up call|courtesy call|welcome call|parking (?:info|instructions|question|details|pass)|wi-?fi (?:password|name|info|details|network)|directions|luggage|bag storage|extend(?:ing|ed)? (?:the |their |his |her )?stay|extension request|receipt|invoice|confirm(?:ation|ing|ed) (?:the |their )?(?:booking|reservation|stay|dates)|asked (?:about|for|when|where|how|if|whether)|wanted to know|inquir(?:y|ed|ing)|question about|requested? (?:a |an )?(?:early|late|extra|additional)|house ?keeping schedule|towels?|toiletries|amenit(?:y|ies) (?:question|request)|recommendation)\b/i
// SETTLED ON THE CALL (Eve audit 2026-10-10). "The code worked after troubleshooting" is a glitch for
// the record and nothing for customer care to do — they took the call. Filed quietly: no alert, no post.
const RESOLVED_RE = /\b(was resolved|resolved (?:on|during) the call|got it working|now works?|worked after|is working now|working again|was able to (?:get in|enter|access|open|log ?in)|got in(?:side)?|let (?:them|him|her) in(?:side)?|issue (?:was |is )?fixed|fixed (?:it|on the call|during the call)|no further (?:action|issues?|help) (?:needed|required)|all set|settled|resolved the issue|walked (?:them|him|her) through)\b/i

// THE SAFETY LIST, AND ONLY IT (Jon 2026-12-13, Slack noise audit: "unit too cold" and "missing toilet paper" were
// posted as Safety next to a real one). A safety page needs one of: fire, smoke, gas, water leak/flood, a lock or entry
// that is not secure, an injury, an intruder. Everything else that used to page as safety (a rude or "threatening"
// guest, "we don't feel safe" about a high floor, a word in the scan's triggers) goes as an ordinary glitch.
export const REAL_SAFETY_RE = /\b(fire(?! ?(?:pit|place|stick|tv|extinguishers?|exit|escape|alarm test))|flames?|smok(?:e|ing|ed|y)|sparks?|short[- ]?circuit\w*|electrical (?:fire|shock)|electrocut\w*|gas (?:leak|smell)|smell(?:s|ed)? (?:of |like )?gas|carbon monoxide|co (?:alarm|detector) (?:going off|beeping|sounding)|leak(?:s|ing|ed)?|flood(?:s|ing|ed)?|water (?:pouring|everywhere|coming (?:in|through|from)|on the floor|damage)|burst (?:pipe|pipes)|lock(?:s|ed|ing)?\s+(?:is |are |was |were |keeps? )?(?:not (?:locking|working|engaging|catching|closing)|n't|won'?t|doesn'?t|does not|broken|jammed|fail\w*)|(?:won'?t|will not|does ?not|doesn'?t|did ?not|didn'?t|cannot|can'?t|could ?not|couldn'?t|not) lock(?:ing)?\b|door (?:won'?t|will not|doesn'?t|does not|didn'?t|did not) (?:lock|close|latch|shut)|door (?:is |was |left |found )?unlocked|(?:found|finding) (?:the )?door unlocked|unlocked (?:door|connecting door)|stalk\w*|harass\w*|police|stolen|theft|threaten\w* (?:me|us|him|her|them|to)\b|threaten\w* (?:the |our |a )?(?:housekeeper|cleaner|staff|team|tech|technician|guest|neighbou?r|security|front desk)|deadbolt (?:is |was )?(?:broken|missing)|broke[rn]? in|break[- ]?in|intrud\w*|tried to (?:open|get in|enter)|someone (?:was|is) (?:at|outside|in|trying)|stranger|burglar\w*|robbed|weapon|gun|assault\w*|injur\w*|hurt (?:himself|herself|themselves|myself|my|his|her)|bleeding|blood|ambulance|hospital|911|fell (?:down|off|in the|on the))/i

const STRONG_SAFETY_RE = /\b(afraid|scared|unsafe|not safe|intrud(?:er|ed|ing)?|broke[rn]? in|break[- ]?in|stranger|911|gas leak|carbon monoxide|weapon|gun|assault(?:ed)?|threat(?:en(?:ed|ing)?)?|robbed|burglar|stalk|harass|smoke (?:in|coming|filling)|fire in|flooding|electrical shock|bleeding|ambulance)\b/i

/**
 * SAFETY WORDS THAT ARE NOT A SAFETY MATTER (Jon, 2026-11-26: "often get things wrong about security
 * incidents"). Thirty days of Safety/security alerts were replayed against what customer care said
 * back in Slack ("Not a safety concern. Need to deliver towels."). The word was there; the danger was
 * not: a smoke ODOUR charge, a flooded PARKING LOT, a fire alarm INSPECTION, a deadbolt the guest did
 * not understand, a street number 911, a guest who "threatened" a bad review, towels it was "unsafe to
 * leave outside the door", a neighbourhood that "looks unsafe", a lock that failed and locked the guest
 * OUT. Those phrases are taken out of the text before the safety test runs, so what is left still
 * escalates: smoke in the unit, a unit flooding, a door that will not lock, somebody at the door.
 */
const NEAR = '[^.;·\\n]{0,45}'
const BENIGN: RegExp[] = [
  // smoke as a smell, a charge or a neighbour's cigarette, not a fire
  new RegExp('\\b(?:cigar(?:ette)?|marijuana|weed|tobacco|vape)' + NEAR + 'smok\\w*', 'gi'),
  new RegExp('\\bsmok\\w*' + '[^.;·\\n]{0,40}' + '\\b(?:odou?rs?|smells?|smelled|scent|charges?|fees?|fine|dispute|polic(?:y|ies)|damage|free|drifting|from (?:a |the )?(?:neighbou?r\\w*|people|outside|next door))\\b', 'gi'),
  new RegExp('\\b(?:smells?|smelled|odou?r|stinks?|reeks?)' + '[^.;·\\n]{0,20}' + '\\bsmok\\w*', 'gi'),
  // flooding outside the unit, or a worry about the weather
  new RegExp('\\bflood\\w*' + NEAR + '\\b(?:parking|lot|street|streets|road|roads|area|neighbou?rhood|around the property|outside|weather|concerns?|warnings?|on tv|news)\\b', 'gi'),
  new RegExp('\\b(?:parking|lot|street|streets|road|roads|area|storm|weather|worried about|concerned about|concern about|asked (?:about|whether))' + NEAR + 'flood\\w*', 'gi'),
  // fire things that are not a fire
  /\bfire[- ]?(?:alarm|sprinkler|safety|system|marshal|department)?\s*(?:inspections?|tests?|testing|drills?)\b/gi,
  /\bfire\s?(?:stick|tv|extinguishers?|exit|escape|pit|place)\b/gi,
  // a deadbolt that works but confused the guest or kept them out
  /\bdeadbolt(?!\s+(?:is |was |will |does |did )?(?:broken|not|won'?t|doesn'?t|didn'?t|missing|fail\w*))/gi,
  // 911 as a street number, not a call
  /\b(?<!(?:call(?:ed|ing|s)?|dial(?:ed|ing|s)?|phoned?)\s(?:to\s)?)911\b/gi,
  // a threat to our rating or our money, not to a person
  new RegExp('\\bthreat\\w*' + '[^.;·\\n]{0,60}' + '\\b(?:reviews?|chargeback|dispute|refund|lawyer|attorney|legal|sue|report|airbnb|vrbo|booking(?:\\.com)?|expedia|bbb|cancel\\w*|complain\\w*|stars?)\\b', 'gi'),
  // "afraid" as a figure of speech
  /\b(?:i'?m|i am|we'?re|we are)\s+afraid\s+(?:that|we|i|it|this|you|there|not|so)\b/gi,
  // unsafe as an opinion about the street, or about leaving a delivery at the door
  /\bunsafe to leave\b/gi,
  new RegExp('\\b(?:neighbou?rhood|area|exterior|surroundings|street|block|outside of the building)' + NEAR + '(?:unsafe|not safe)', 'gi'),
  // a lock that failed and kept the guest OUT is an access problem
  new RegExp('\\b(?:electronic |smart |door |keypad )?locks? (?:failed|fails|jammed|broken|malfunction\\w*)(?=' + '[^.;·\\n]{0,70}' + '(?:locked out|lock ?out|could ?n[o\']t (?:get in|enter|open)|unable to (?:get in|enter)))', 'gi'),
]
/** The text with the phrases above removed. Pure. */
export function withoutBenignSafetyWords(text: string, taught: string[] = []): string {
  let t = str(text)
  // What the trainers marked "not a safety matter" on Today (lib/eve/train.ts): the same wording never pages again.
  for (const p of taught) {
    const ph = str(p).trim()
    if (ph.length < 4) continue
    let i = t.toLowerCase().indexOf(ph.toLowerCase())
    while (i >= 0) { t = t.slice(0, i) + ' ' + t.slice(i + ph.length); i = t.toLowerCase().indexOf(ph.toLowerCase()) }
  }
  for (const re of BENIGN) t = t.replace(re, ' ')
  return t
}

/**
 * NEVER SAFETY ON A WELCOME OR FEEDBACK CALL (Jon, 2026-11-05). A pre-arrival welcome call and a
 * post-checkout feedback call were labelled "Safety/security" — a guest asking where the fire
 * extinguisher is, or saying the smoke detector chirped last week. Nobody is in the unit on either
 * call, so neither is ever a safety matter; a concrete problem on one is an ordinary issue.
 * `callKind` is talkroute_calls.match_kind ('welcome' | 'post_checkout' | 'stay').
 */
export function noSafetyCall(callKind: string | null | undefined): boolean {
  return /^(welcome|post[_-]?checkout)$/i.test(str(callKind).trim())
}

/** One judgement for a call or a thread: how loud, and whether customer care needs telling at all. */
export function judgeIssue(issues: string[], context: string, sentiment: string | null | undefined, opts: { followUp?: boolean; sentimentAlone?: boolean; callKind?: string | null; taught?: string[] } = {}): { severity: IssueSeverity; quiet: boolean; why: string } {
  const named = issues.map(s => str(s)).filter(Boolean)
  const namedText = named.join(' · ')
  const noSafety = noSafetyCall(opts.callKind)
  // Safety: the named issues, plus the unmistakable words wherever they appear — a guest describing
  // somebody at the door belongs here even when the model filed it under the summary, not issues[].
  if (!noSafety && (SECURITY_RE.test(withoutBenignSafetyWords(namedText, opts.taught)) || STRONG_SAFETY_RE.test(withoutBenignSafetyWords(context, opts.taught)))
    && REAL_SAFETY_RE.test(withoutBenignSafetyWords(namedText + ' · ' + str(context), opts.taught)))
    return { severity: 'security', quiet: false, why: 'safety words' }
  if (!named.length) return { severity: 'watch', quiet: false, why: 'nothing named' }
  const concrete = named.filter(i => HARD_RE.test(i) || SECURITY_RE.test(i) || /\b(smok\w*|flood\w*|deadbolt)\b/i.test(i))
  if (!concrete.length && named.every(i => ROUTINE_RE.test(i))) return { severity: 'watch', quiet: false, why: 'routine ask' }
  const settled = RESOLVED_RE.test(str(context)) && opts.followUp !== true
  if (concrete.length) return { severity: 'issue', quiet: settled, why: settled ? 'concrete, settled on the call' : 'concrete' }
  // Unhappy with nothing concrete named: a guest who could not get early check-in, could not extend,
  // did not like the fee. In WRITING (a dissatisfied thread) that is customer care's to answer; on a
  // CALL customer care already spoke to them, so it is recorded for the Detected tab, not paged
  // (dry run 2026-10-10: these were a third of what still posted after the routine filter).
  if ((sentiment === 'unhappy' || sentiment === 'negative') && opts.sentimentAlone) return { severity: 'issue', quiet: settled, why: settled ? 'unhappy, settled on the call' : 'unhappy' }
  if (sentiment === 'unhappy' || sentiment === 'negative') return { severity: 'watch', quiet: false, why: 'unhappy, nothing concrete' }
  return { severity: 'watch', quiet: false, why: 'nothing concrete' }
}

/** Category, from the CAT_CHIPS vocabulary the Glitches board already files under. `noSafety`: a welcome / feedback call (noSafetyCall). */
export function categoryFor(text: string, opts: { noSafety?: boolean; taught?: string[] } = {}): string {
  const t = text.toLowerCase()
  const safe = !opts.noSafety && SECURITY_RE.test(withoutBenignSafetyWords(t, opts.taught)) && REAL_SAFETY_RE.test(withoutBenignSafetyWords(t, opts.taught))
  if (safe || /\block|door|key|fob|entry|access|code\b/.test(t)) {
    // An access problem that is only "the code did not work" is a building/access matter; a lock
    // that will not lock, or somebody at the door, is security.
    if (safe) return 'Safety/Security Concern'
    return 'Maintenance - Building/Common Areas'
  }
  if (/\b(a\/?c|air con|heat|hot|cold|temperature|hvac|thermostat)\b/.test(t)) return 'Maintenance - HVAC/Temperature'
  if (/\b(hot water|water heater|shower.*(cold|no water))\b/.test(t)) return 'Maintenance - Water Heater'
  if (/\b(dirty|filthy|unclean|clean(?:liness|ing)|stain|trash|dishes|linen|towel)\b/.test(t)) return 'Cleanliness - Inadequate Cleaning'
  if (/\b(toilet|sink|drain|plumb|leak|water everywhere|clog)\b/.test(t)) return 'Maintenance - Plumbing'
  if (/\b(fridge|refrigerator|oven|stove|microwave|washer|dryer|dishwasher|appliance|tv|television)\b/.test(t)) return 'Maintenance - Appliances'
  if (/\b(power|outlet|electric|light|breaker|fuse)\b/.test(t)) return 'Maintenance - Electrical'
  if (/\b(roach|bug|bed ?bug|ant|rodent|mouse|rat|pest|infest)\b/.test(t)) return 'Pests/Bed Bugs'
  if (/\b(park|garage|valet|vehicle|car)\b/.test(t)) return 'Parking/Vehicle'
  if (/\b(elevator|lobby|gym|pool|common|building|hallway|construction|noise)\b/.test(t)) return 'Maintenance - Building/Common Areas'
  return 'Other'
}

/** How loud. Security wins; otherwise a concrete fault is an issue and a grumble is a watch. */
export function severityFor(text: string, sentiment?: string | null): IssueSeverity {
  const t = text.toLowerCase()
  if (SECURITY_RE.test(withoutBenignSafetyWords(t)) && REAL_SAFETY_RE.test(withoutBenignSafetyWords(t))) return 'security'
  if (HARD_RE.test(t)) return 'issue'
  if (sentiment === 'unhappy' || sentiment === 'negative') return 'issue'
  return 'watch'
}


/**
 * WHICH ALERTS REACH SLACK (Jon, 2026-11-05: "more effective, more clear and useful"). Only two tiers
 * post to #vr-customercareteam: a SAFETY matter, and a GUEST WAITING NOW (they wrote last and nobody
 * has answered, or a call during the stay left us owing them something, in the last few hours).
 * Everything else is FYI — the glitch is filed and the bell in Lighthouse has it; no Slack post.
 */
export type AlertTier = 'safety' | 'waiting' | 'fyi'
export const WAITING_HOURS = 3
export function alertTier(d: { severity: IssueSeverity; kind: 'call' | 'message'; waiting?: boolean }): AlertTier {
  if (d.severity === 'security') return 'safety'
  if (d.severity === 'issue' && d.waiting) return 'waiting'
  return 'fyi'
}
/** Is the guest waiting on us now? A thread: the guest wrote last, within WAITING_HOURS. A call: during the stay, we owe a follow-up, within WAITING_HOURS. */
export function guestWaitingNow(p: { kind: 'call' | 'message'; lastGuestAt?: string | null; lastMessageAt?: string | null; callAt?: string | null; followUp?: boolean; callKind?: string | null }, now = Date.now()): boolean {
  const recent = (iso: any) => { const t = Date.parse(str(iso)); return Number.isFinite(t) && now - t <= WAITING_HOURS * 3600_000 }
  if (p.kind === 'message') {
    const g = Date.parse(str(p.lastGuestAt)), m = Date.parse(str(p.lastMessageAt))
    return recent(p.lastGuestAt) && (!Number.isFinite(m) || g >= m)
  }
  return !noSafetyCall(p.callKind) && p.followUp === true && recent(p.callAt)
}

/**
 * THE SAME NOTE, ONCE. A glitch overview is paragraphs; a paragraph that starts "Also heard" and repeats an earlier
 * one word for word is dropped (as is a last one cut off mid-line by the length cap, when it is the start of one
 * already there). Everything a person typed is left exactly as it was. Pure.
 */
export function dropRepeatedNotes(overview: string): string {
  const parts = String(overview || '').split(/\n{2,}/)
  const kept: string[] = []
  const heard: string[] = []
  for (const p of parts) {
    const t = p.trim()
    if (/^Also heard \(/.test(t)) {
      if (heard.some(h => h === t || h.startsWith(t))) continue
      heard.push(t)
    }
    kept.push(p)
  }
  return kept.join('\n\n')
}
/** The matching history: one "merged from <source>" note per source. */
export function dropRepeatedHistory(history: any[]): any[] {
  const seen = new Set<string>()
  return (Array.isArray(history) ? history : []).filter(h => {
    const d = String(h?.detail || '')
    if (h?.action !== 'note' || !/merged from /.test(d)) return true
    if (seen.has(d)) return false
    seen.add(d); return true
  })
}
