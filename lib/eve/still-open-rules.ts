// IS IT STILL OPEN? THE RULES (Jon, 2026-12-27: "sometimes you post things in Slack that are already completed. I need you
// to verify by Breezeway, not just Lighthouse, and check other outlets … self-aware of what it is").
//
// What went wrong: Eve's posts were written from Lighthouse's copy of Breezeway, which is up to half an hour old, and some
// waited hours (overnight, or for the next approval slot) before they went out. Nobody looked again. And a crew often says
// "2105 is ready" in the room before anyone taps Finish in Breezeway, so the live task alone is not enough either.
//
// So every ask is checked again just before it is posted, against three things:
//   Breezeway   the task itself, live, and the other cleans on that home today
//   Slack       what the team wrote about that unit in the last hours
//   Guesty      whether the guest is really leaving, and whether somebody already answered
// lib/eve/still-open.ts reads them; this file decides. No imports: lib/eve/__tests__/still-open-rules.test.mjs.

export type LiveState = 'done' | 'running' | 'open' | 'gone' | 'unread'
/** One Breezeway task as it stands this minute. `unread` = Breezeway did not answer. */
export type LiveTask = { id: string; state: LiveState; assignee: string | null; date: string | null; name?: string | null }

/** What a message says about a unit. `waiting` = the guest has not left yet, `left` = they have; `hold` = nobody should go in. */
export type Signal = 'done' | 'doing' | 'guest_in' | 'stays' | 'waiting' | 'left' | 'hold' | 'clear'
export type RoomLine = { text: string; at: string; who?: string | null; bot?: boolean }

const plain = (s: string): string => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim()

// ── Which unit is a message about? ─────────────────────────────────────────────────────────────────────────────────

/** Every way the team writes a building's name → one key. Longest first, so "17 west" wins over "west". */
const BUILDINGS: [string, string][] = [
  ['district 225', 'district'], ['icon brickell', 'icon'], ['park towers', 'pt'], ['park tower', 'pt'], ['fort lauderdale', 'w'], ['17 west', '17west'],
  ['17west', '17west'], ['17w', '17west'], ['district', 'district'], ['arya', 'arya'], ['aria', 'arya'], ['elser', 'elser'], ['eden', 'eden'], ['rustic', 'rustic'],
  ['pelican', 'pelican'], ['hendricks', 'hendricks'], ['hendrick', 'hendricks'], ['capri', 'capri'], ['lucerne', 'lucerne'], ['salato', 'salato'], ['botanica', 'botanica'],
  ['oasis', 'oasis'], ['icon', 'icon'], ['surfside', 'surfside'], ['nomad', 'nomad'], ['amrit', 'amrit'], ['crosby', 'crosby'], ['gale', 'gale'], ['bunkhouse', 'bunkhouse'], ['pt', 'pt'],
]
const SIZE = /^(\d?\s?(br|ba|b)|\d+br\/\d+ba|\d+br|stu|studio|suite|full|loft|forest|king|double|min|\d+day)$/

export type UnitKey = { building: string | null; code: string | null; words: string[] }

/** "17WEST - 402 - 2BR" → 17west 402; "101/4 Lucerne - STU" → lucerne 101/4; "Oasis Mango - 2BR" → oasis "mango". */
export function unitKey(unit: string): UnitKey {
  let t = ' ' + plain(unit).replace(/[·,]/g, ' ') + ' '
  let building: string | null = null
  for (const [w, k] of BUILDINGS) {
    const re = new RegExp('(^|[^a-z0-9])' + w.replace(/ /g, '\\s*') + '(?![a-z0-9])')
    if (re.test(t)) { building = k; t = t.replace(re, ' '); break }
  }
  const parts = t.split(/[\s-]+/).filter(Boolean)
  const code = parts.find(p => /^\d{1,4}(\/\d{1,3})?$/.test(p) && !SIZE.test(p)) || null
  const words = code ? [] : parts.filter(p => /^[a-z]{4,}$/.test(p) && !SIZE.test(p))
  return { building, code, words }
}

type Tok = { at: number; end: number; building: string | null; code: string }

const COUNT = /^\s?(guests?|min|hrs?|hours?|horas?|days?|dias?|people|personas|nights?|noches?|x|towels?|toallas?|bags?|bolsas?|sheets?|sabanas?|of|de la|more|mas)\b/
/** The unit numbers in one clause, each with the building named before it (carried along a list). */
function unitTokens(c: string): Tok[] {
  const marks: { at: number; end: number; k: string }[] = []
  for (const [w, k] of BUILDINGS) {
    const re = new RegExp('(^|[^a-z0-9])(' + w.replace(/ /g, '\\s*') + ')(?![a-z])', 'g')
    let m: RegExpExecArray | null
    while ((m = re.exec(c))) { const at = m.index + m[1].length, end = at + m[2].length; if (!marks.some(x => at < x.end && end > x.at)) marks.push({ at, end, k }) }
  }
  const out: Tok[] = []
  const num = /\d{1,4}(\/\d{1,3})?/g
  let m: RegExpExecArray | null
  while ((m = num.exec(c))) {
    const at = m.index, end = at + m[0].length
    if (marks.some(x => at < x.end && end > x.at)) continue
    const before = c.slice(Math.max(0, at - 1), at), after = c.slice(end)
    if (/[\d$:/.@a-z]/.test(before) || /^(\d|:\d|\/\d|\.\d|%)/.test(after)) continue
    if (/^\s?(am|pm|a\.m|p\.m|br\b|ba\b|bed)/.test(after)) continue
    const mark = marks.filter(x => x.end <= at).sort((a, b) => b.end - a.end)[0]
    const suffix = marks.find(x => x.at >= end && /^[\s-]*$/.test(c.slice(end, x.at)))   // "101/4 Lucerne"
    const prev = out[out.length - 1]
    const gap = (from: number) => c.slice(from, at)
    const listed = !!prev && /^(\s|,|&|\+|and|y|e|-|#|unit|also|then)*$/.test(gap(prev.end))
    const near = !!mark && (/^(\s|#|-|unit|apt|unidad|apto|,)*$/.test(gap(mark.end)) || (listed && prev.building === mark.k))
    const building = suffix ? suffix.k : mark ? mark.k : null
    // One and two digit numbers are only units right beside their building ("Rustic 12, 14 and 18").
    if (m[0].length < 3 && !near && !suffix) continue
    // A count is not a unit: "12 towels", "3 guests".
    if (m[0].length < 4 && !near && !suffix && COUNT.test(after)) continue
    out.push({ at, end, building, code: m[0] })
  }
  return out
}

const TURNS = /\b(who|when|once|if|until|please|pls|make sure|need|needs|waiting|can|could|will|should|cuando|si|quien|por favor|necesito|falta|asegur\w+|avis\w+)\b/
const sameUnit = (t: Tok, u: UnitKey): boolean => !!u.code && t.code === u.code && (!t.building || !u.building || t.building === u.building)

/** The words said ABOUT this unit in a message, one entry per place it is named. Empty when it is not named. */
export function saidAbout(text: string, unit: string): string[] {
  const u = unitKey(unit)
  const out: string[] = []
  // "Arya ready": a whole building at once, and it covers every unit in it.
  const all = plain(String(text || '').replace(/<[^>]*>/g, ' ').replace(/[:@][a-z0-9_+-]+:?/gi, ' ')).replace(/[.!\s]+$/, '')
  if (u.building && all.split(' ').length <= 4 && !/\d/.test(all.replace(/17 ?w(est)?/, ''))) {
    const b = BUILDINGS.find(([w, k]) => k === u.building && new RegExp('(^|[^a-z0-9])' + w.replace(/ /g, '\\s*') + '(?![a-z0-9])').test(all))
    const rest = b ? all.replace(new RegExp(b[0].replace(/ /g, '\\s*')), ' ').replace(/\s+/g, ' ').trim() : ''
    // Only when nothing else is named: "Oasis Sapodilla completed" is one house, not all of Oasis.
    if (/^((is|are|all|ya|esta|estan|todo|now) )*(ready|done|clean|cleaned|completed?|finished|list[oa]s?|limpi[oa]s?|terminad[oa]s?)$/.test(rest)) return [rest]
  }
  const clauses = plain(String(text || '').replace(/[\n;•]+/g, '. ').replace(/<[^>]*>/g, ' ')).match(/[^.!?]+(\.\d[^.!?]*)*[.!?]*/g) || []
  // "Rooms ready to welcome guests" over a list of units says it about every one of them.
  let header = ''
  for (let i = 0; i < clauses.length; i++) {
    const c = clauses[i]
    if (!u.code) {
      if (u.words.length && u.words.every(w => new RegExp('(^|[^a-z])' + w + '(?![a-z])').test(c))) out.push(c.trim())
      continue
    }
    const toks = unitTokens(c)
    if (!toks.length) { header = c.trim(); continue }
    const bare = !/[a-z]{3}/.test(BUILDINGS.reduce((t, [w]) => t.replace(new RegExp(w.replace(/ /g, '\\s*'), 'g'), ' '), c).replace(/\b(studio|suite|\d?br|stu|unit|and)\b/g, ' '))
    if (!bare) header = ''
    // Numbers side by side are one group: "Rustic 12, 14 and 18 ready" says it about all three.
    const groups: { toks: Tok[]; at: number; end: number }[] = []
    for (const t of toks) {
      const g = groups[groups.length - 1]
      if (g && /^(\s|,|&|\+|and|y|e|-|#|unit|also|then|[a-z]*\s?west|eden|rustic|pelican|elser|arya|aria|hendricks|salato)*$/.test(c.slice(g.end, t.at))) { g.toks.push(t); g.end = t.end } else groups.push({ toks: [t], at: t.at, end: t.end })
    }
    groups.forEach((g, gi) => {
      if (!g.toks.some(t => sameUnit(t, u))) return
      const after = c.slice(g.end, gi + 1 < groups.length ? groups[gi + 1].at : c.length)
      const before = c.slice(gi ? groups[gi - 1].end : 0, g.at)
      const tail = /[a-z]{2}/.test(after.replace(/\b(and|y|the|la|el|en|is|\d?br|stu|studio|suite)\b/g, '')) ? after : before
      let said = (gi === 0 && readSignal(before) && !readSignal(after)) ? before + ' ' + after : tail
      // Words before the unit can turn it round: "when 2105 is ready", "please make sure 2105 is ready", "who has 402".
      if (TURNS.test(before) || OTHER_JOB.test(before)) said = before + ' ' + after
      // "the 402 clean" is the job, not how the unit is.
      if (/\b(the|a|el|la|my|her|his|their)\s*$/.test(before)) said = said.replace(/^\s*clean\b/, ' ')
      if (/\?/.test(c)) said += ' ?'
      if (bare && header) said = header
      // "Rustic 12. Ready!" — the next short sentence, when it names no unit, is still about this one.
      // A longer one counts only for who is in there: "Eden 1, I knocked. The door is locked, there is someone inside."
      if (toks.length === g.toks.length) for (let k = i + 1; k <= i + 2 && clauses[k] && !readSignal(said) && !unitTokens(clauses[k]).length; k++) {
        const next = readSignal(clauses[k])
        if (next && ((k === i + 1 && clauses[k].trim().split(' ').length <= 8) || next === 'guest_in' || next === 'waiting' || next === 'hold' || next === 'stays')) said += '. ' + clauses[k]
      }
      out.push(said.trim())
    })
  }
  return out
}

// ── What does it say? ──────────────────────────────────────────────────────────────────────────────────────────────

const HOLD = /\b(police|policia|fire ?arm|gun\b|weapon|crime scene|shooting|do not enter|don'?t enter|do not go in|don'?t go in|no entr(ar|en|es)|stay out|evacuat\w*|fire department|bomberos|biohazard|ambulance|ambulancia)\b/
const CLEAR = /\b(all clear|clear to (go in|enter|clean)|safe to (go in|enter|clean)|you can go in|can go in now|ya puede[ns]? entrar)\b/
// "Checking out now" is on the way out; "checking out at 12" is still in there.
const LEFT = /\b(checked ?out|checking out now|gone out|moved out|(has|have|guest|they|just|already) left|vacant|is empty|vaci[oa]|desocupad[oa]|ya sali\w+|salieron)\b/
const WAITING = /\b(check(ing)? ?out (at|by|until|around|\d+)|(is|are) packing|(not|n't) (come|gone|moved|got) out|no one has left|still (in|inside|there|here|in house|occupied|packing)|has ?n[o']?t (left|checked ?out)|have ?n[o']?t (left|checked ?out)|has not (left|checked ?out)|late (check ?-?out|departure)|not (out|vacant) yet|todavia (esta|estan|no sale|no salen|adentro)|aun (esta|estan|no sale|no salen|adentro)|no ha(n)? salido|siguen? (adentro|en la unidad|ahi))\b/
const STAYS = /\b(exten(ded|ds|sion|dio|dieron|dieron)|stay(s|ing) (on|another|one more|until|through)|it'?s the same guest|same guest (is |are )?(staying|extend\w*)|no (departure|check ?-?out|salida)|not (leaving|checking out)|se queda[n]?|mismo (huesped|guest|cliente)|no clean(ing)? (is )?needed|no need (to|for a?) ?clean|does ?n'?t need (a )?clean|no hay que limpiar|no necesita limpieza)\b/
const GUEST_IN = /\b((someone|somebody|people) (is |are )?(already )?(inside|in there)|hay (alguien|gente) (adentro|dentro)|occupied by|(guests?|owners?|huesped(es)?|duen[oa]s?|propietari[oa]s?|they|he|she)\b.{0,24}\b(checked in|already (in|inside|there|here|arrived)|(is|are) (in|inside) (already|now)?|ya (entr|lleg)\w+|esta[n]? adentro)|(checked in|in) already|already checked in|ya hizo check ?-?in)\b/
const NOT_DONE = /\b(not|isn'?t|aren'?t|no esta[n]?|aun no|todavia no|never|nobody|no one|nadie|sin)\b[^.]{0,24}\b(ready|clean(ed)?|done|finish(ed)?|complete[d]?|started|list[oa]s?|limpi[oa]s?|terminad[oa]s?|empezad[oa]s?|hech[oa]s?)\b|\b(dirty|suci[oa]s?|unassigned|needs?|necesita[n]?|falta[n]?|pending|pendiente[s]?|missing|can (you|we|someone|anyone)|could (you|we|someone)|who (is|has|can)|quien|please|por favor|pls)\b/
const LATER = /\b(will|'ll|should|make sure|going to|gonna|wont|won't|va a|van a|estara[n]?|estaria|almost|casi|soon|until|hasta|once|when|cuando|if|si (esta|ya|esta[n])|next|luego|tomorrow|manana|before|antes|ready (at|by|for (clean|a clean|cleaning|housekeeping))|ready to (be cleaned|clean|start)|list[oa]s? (para limpiar|a las|para las)|done (at|by|in)|eta|need(s|ed)? to)\b/
const DOING = /\b(in progress|started|starting|working on|cleaning (it|now|this)|already on it|on it now|i'?m (in|at|here|on)|we'?re (in|at|here|on)|empezando|empece|empezamos|empezo|limpiando|en proceso|estoy en|estamos en|almost (done|ready|finished)|casi (lista?|listo|termino|terminamos|terminad[oa]))\b/
const DONE = /\b(ready|all set|good to go|done|finished|completed?|cleaned|list[oa]s?|terminad[oa]s?|termine|termino|terminamos|terminaron|hech[oa]s?|limpi[oa]s?)\b/
// "clean" alone is usually the noun ("the 402 clean"), so it counts only where it says how the unit IS.
const IS_CLEAN = /\b(is|it'?s|its|are|now|already|all|ya|esta) clean\b|^[\s,:-]*([a-z]+ ){0,2}clean[\s.!]*$/

/** Words that make "done" about some other job in the unit. */
const OTHER_JOB = /\b(a\/?c|ac unit|leak|paint\w*|shelf|tv|wi-?fi|lock|code|codigo|toilet|sink|bulb|lights?|battery|fridge|coffee|towels?|toallas?|linen|trash|basura|inspect\w*|repair\w*|install\w*|deliver\w*|entreg\w*|photos?|pool|laundry|dryer|washer|maintenance|mantenimiento)\b/
/** The one thing a sentence says about the unit it names, or null when it says none of them clearly. */
export function readSignal(sentence: string): Signal | null {
  const s = plain(sentence)
  if (!s) return null
  if (CLEAR.test(s)) return 'clear'
  if (HOLD.test(s)) return 'hold'
  const asks = /\?/.test(s)
  if (asks) return null
  if (WAITING.test(s)) return 'waiting'
  // "Let me know if the owner is already in" is a question, whatever its punctuation.
  if (/\b(if|whether|make sure|si|cuando|when|once)\b/.test(s) && !/\b(if|si) (you|need|necesit)/.test(s)) return null
  if (STAYS.test(s)) return 'stays'
  if (LEFT.test(s)) return DONE.test(s) && !NOT_DONE.test(s) && !LATER.test(s) ? 'done' : 'left'
  if (GUEST_IN.test(s)) return 'guest_in'
  if (NOT_DONE.test(s)) return null
  if (DOING.test(s)) return 'doing'
  if (LATER.test(s)) return null
  if (IS_CLEAN.test(s)) return 'done'
  // "1204 shelf done", "towels delivered to 1809, done": finished, but not the clean.
  if (DONE.test(s) && (!OTHER_JOB.test(s) || /\b(clean|cleaned|limpi\w+)\b/.test(s))) return 'done'
  return null
}

/** The latest thing people wrote about a unit since `sinceMs`. Bots don't count: Eve must never quote herself as proof.
 *  A hold stands until somebody says it is clear, whatever else is said after it. */
export function roomSays(lines: RoomLine[], unit: string, sinceMs = 0): { signal: Signal; line: RoomLine } | null {
  let last: { signal: Signal; line: RoomLine } | null = null
  let hold: { signal: Signal; line: RoomLine } | null = null
  const sorted = lines.filter(l => !l.bot && Date.parse(l.at) >= sinceMs).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  for (const line of sorted) for (const said of saidAbout(line.text, unit)) {
    const signal = readSignal(said)
    if (!signal) continue
    if (signal === 'hold') { hold = { signal, line }; continue }
    if (signal === 'clear') { hold = null; continue }
    if (signal === 'left') { if (last && (last.signal === 'waiting' || last.signal === 'guest_in')) last = null; continue }
    last = { signal, line }
  }
  return hold || last
}

// ── The decision ───────────────────────────────────────────────────────────────────────────────────────────────────

/** drop = leave it out, it is settled. hold = leave it out and say why. unread = could not be checked, so not asked. */
export type Verdict = { go: 'post' | 'drop' | 'hold' | 'unread'; why: string; assignee?: string | null }

/**
 * One departure clean Eve is about to ask about.
 *   live      the task, read from Breezeway now
 *   siblings  the other departure cleans on the same home today (a task made twice reads "nobody assigned" for ever)
 *   guest     'stays' when Guesty has a guest in the unit past today, or the same guest coming straight back in
 */
export function cleanVerdict(o: { unit: string; today: string; live: LiveTask | null; siblings?: LiveTask[]; guest?: 'stays' | null; lines: RoomLine[]; sinceMs?: number; nowMs?: number }): Verdict {
  const live = o.live
  if (live && live.state === 'gone') return { go: 'drop', why: 'the task was cancelled in Breezeway' }
  if (live && live.state === 'done') return { go: 'drop', why: 'finished in Breezeway' }
  if (live && live.state === 'running') return { go: 'drop', why: 'started in Breezeway' }
  if (live && live.state === 'open' && live.date && live.date.slice(0, 10) !== o.today) return { go: 'drop', why: 'moved to ' + live.date.slice(0, 10) + ' in Breezeway' }
  const others = (o.siblings || []).filter(s => !live || s.id !== live.id)
  if (others.some(s => s.state === 'done')) return { go: 'drop', why: 'another clean on this unit is finished today' }
  if (others.some(s => s.state === 'running')) return { go: 'drop', why: 'another clean on this unit is under way' }
  let said = roomSays(o.lines, o.unit, o.sinceMs || 0)
  // "Still inside" and "starting now" are only true for a while. Two hours on, Eve goes by Breezeway again.
  if (said && o.nowMs && (said.signal === 'waiting' || said.signal === 'doing') && o.nowMs - Date.parse(said.line.at) > 120 * 60000) said = null
  if (said && said.signal === 'hold') return { go: 'hold', why: 'someone reported an incident there' }
  if (o.guest === 'stays') return { go: 'drop', why: 'the guest is staying on, so there is no turnover' }
  if (said) {
    if (said.signal === 'done') return { go: 'drop', why: 'the team said in Slack it is ready' }
    if (said.signal === 'doing') return { go: 'drop', why: 'the team said in Slack they are on it' }
    if (said.signal === 'stays') return { go: 'drop', why: 'the team said in Slack the guest is staying' }
    if (said.signal === 'guest_in') return { go: 'drop', why: 'the team said in Slack someone is already in the unit' }
    if (said.signal === 'waiting') return { go: 'drop', why: 'the team said in Slack the guest has not left yet' }
  }
  if (!live || live.state === 'unread') return { go: 'unread', why: 'Breezeway did not answer' }
  const named = live.assignee || others.find(s => s.state === 'open' && s.assignee)?.assignee || null
  return { go: 'post', why: 'still open in Breezeway', assignee: named }
}

/** One proposal on an approval card ("put someone on this clean", "add this note", "create this task"). */
export function askVerdict(o: { action: string; live?: LiveTask | null; needsTask: boolean; similar?: LiveTask[]; ageMin: number; self?: boolean }): Verdict {
  if (o.self) return { go: 'drop', why: 'it proposed giving the work to Jon' }
  if (o.action === 'task_create') {
    const hit = (o.similar || []).find(t => t.state === 'open' || t.state === 'running' || t.state === 'done')
    if (hit) return { go: 'drop', why: hit.state === 'done' ? 'the same task was already done' : 'the task already exists in Breezeway' }
    return { go: 'post', why: 'no such task yet' }
  }
  if (!o.needsTask) return { go: 'post', why: '' }
  const t = o.live
  if (!t || t.state === 'unread') return { go: 'unread', why: 'Breezeway did not answer' }
  if (t.state === 'gone') return { go: 'drop', why: 'the task was cancelled in Breezeway' }
  if (t.state === 'done') return { go: 'drop', why: 'finished in Breezeway' }
  if (o.action === 'task_assign') {
    if (t.state === 'running') return { go: 'drop', why: 'started in Breezeway' }
    if (t.assignee) return { go: 'drop', why: t.assignee + ' already has it' }
  }
  return { go: 'post', why: 'still open in Breezeway' }
}

const STOP = new Set(['the', 'and', 'for', 'with', 'unit', 'suite', 'studio', 'check', 'task', 'inspect', 'needs', 'from', 'this', 'that', 'pending', 'please', 'guest'])
const keyWords = (s: string): string[] => plain(s).split(/[^a-z0-9]+/).filter(w => w.length > 3 && !STOP.has(w) && !/^\d/.test(w))
/** Is an existing task the one Eve is about to propose? Two or more telling words in common, and most of the shorter title. */
export function sameJob(a: string, b: string): boolean {
  const A = Array.from(new Set(keyWords(a))), B = new Set(keyWords(b))
  if (!A.length || !B.size) return false
  const hit = A.filter(w => B.has(w)).length
  return hit >= Math.min(2, A.length, B.size) && hit / Math.min(A.length, B.size) >= 0.5
}

// ── A guest's words, later on ──────────────────────────────────────────────────────────────────────────────────────

export type GuestLine = { from: 'guest' | 'us'; text: string; at: string; auto?: boolean }
// A bare "thank you" is not on this list: a guest says it while they are still waiting outside.
const SETTLED = /\b(i'?m in\b(?! the| front)|we'?re in\b(?! the| front)|we are in(side)?\b(?! the| front)|si abrio|it opened|it'?s locked|got in\b|it (worked|works)|works now|working now|that worked|all (good|set|sorted)|no worries|never ?mind|figured it out|found it|resolved|fixed|sorted|ya entr(e|amos)|ya funciona|ya esta|resuelto|listo)\b/
// Ours: "I'm glad it is working", "glad you checked in". Often the only trace, because the guest said it on the phone.
const GLAD = /\bglad\b.{0,60}\b(work(s|ing)|checked ?-?in|settled|you got (it|in)|you'?re in(side)?|you are in(side)?|locked up|resolved|sorted)\b/
const SAME_TROUBLE = /\b(doors?|code|locks?|locked|unlock|open|get in|inside|enter|keypad|puerta|codigo|abre|entrar|cerradura|leak(ing)?|smoke|fire|stuck)\b/
const REALLY_OVER = /\b(fixed|resolved|repaired|false alarm|(it )?(has |is |'?s )?stopped|(all good|fine|ok|okay|safe|dry) now|arreglad[oa]|resuelto|falsa alarma|ya paro)\b/
const STILL_BAD = /\b(still|not work(ing)?|doesn'?t|does not|can'?t|cannot|won'?t|locked out|todavia|sigue|no funciona|no puedo|no abre|help|ayuda|stuck|leak(ing)?|smoke|fire)\b/

/**
 * A safety alert (lockout, leak, fire…) on a guest's message, checked again before it is posted.
 *   settled   the guest has since said it is sorted
 *   handled   one of us has answered since; nobody has said it is sorted
 *   open      nobody has answered, or the guest came back still in trouble
 */
export function guestVerdict(lines: GuestLine[], reportedAt: string, kind = 'lockout'): { state: 'settled' | 'handled' | 'open'; at: string | null } {
  const t0 = Date.parse(reportedAt)
  let state: 'settled' | 'handled' | 'open' = 'open', at: string | null = null
  for (const l of lines.filter(x => Date.parse(x.at) > t0 && !x.auto).sort((x, y) => Date.parse(x.at) - Date.parse(y.at))) {
    const s = plain(l.text)
    const bad = STILL_BAD.test(s)
    // "We're in" or "no worries" ends a lockout. A leak, smoke or an injury is over only when the guest says it is over.
    const over = kind === 'lockout' || kind === 'other' ? (l.from === 'us' ? GLAD.test(s) : SETTLED.test(s) && !bad) : l.from === 'guest' && REALLY_OVER.test(s) && !bad
    if (over) { state = 'settled'; at = l.at; continue }
    // Once it is over, only the same kind of trouble opens it again: "the wifi doesn't work" is another matter.
    if (state === 'settled') { if (l.from === 'guest' && bad && SAME_TROUBLE.test(s)) { state = 'open'; at = l.at } continue }
    if (l.from === 'us') { if (state === 'open') { state = 'handled'; at = l.at } } else if (bad) { state = 'open'; at = l.at }
  }
  return { state, at }
}

const CLOSED = /\b(done|resolved|handled|sorted|settled|solved|fixed|taken care of|completed?|refunded|processed|booked|closed|(i|we)( have|'?ve)? (sent|replied|answered|called|spoke|told|informed|confirmed|offered)|(has|have) been (sent|informed|told|refunded|extended|answered|delivered|replaced|updated)|guest (confirmed|is happy|agreed|accepted|declined|is fine|is ok)|no longer (needed|need|required)|listo|resuelto|hecho|ya se (envio|resolvio|arreglo)|entregad[oa]|delivered)\b/
/** Does a reply in a thread say the matter is closed? A question, a "not yet" or a promise doesn't. */
export function closesIt(text: string): boolean {
  const s = plain(text)
  if (!s || /\?/.test(s)) return false
  if (/\b(not|isn'?t|hasn'?t|haven'?t|didn'?t|wasn'?t|no (esta|se)|still|todavia|aun|will|'ll|going to|once|when|if|need(s)? to|please|can (you|we)|could (you|we)|waiting|until|let me|voy a|cuando|si)\b/.test(s) && !/\bno longer (needed|need|required)\b/.test(s)) return false
  return CLOSED.test(s)
}

/** What kind of trouble, from the words. The report itself is judged elsewhere (lib/safety-incident); this names it. */
export function safetyWord(text: string): 'injury' | 'fire' | 'walk-in' | 'leak' | 'lockout' | 'security' {
  const s = plain(text)
  if (/\b(injury|hurt|injur\w*|bleeding|ambulance|hospital|fell|burned|unconscious|herid[oa]|sangr\w*)\b/.test(s)) return 'injury'
  if (/\b(fire|smoke|smoking|burning|sparks?|gas smell|carbon monoxide|incendio|humo|quemad\w*)\b/.test(s)) return 'fire'
  if (/\b(walked in|came in|entered (the|our|my)|someone (else )?(is |was )?(in|inside)|strangers?|broke in|break ?-?in|intruder|walk ?-?in)\b/.test(s)) return 'walk-in'
  if (/\b(leak\w*|flood\w*|water (is )?(coming|pouring|dripping)|burst|fuga|inunda\w*|goter\w*)\b/.test(s)) return 'leak'
  if (/\b(lock(ed)? ?-?out|can'?t get in|cannot get in|can not get in|unable to (get in|enter|access)|code (is |does|did)?\s?n[o']?t|code (doesn'?t|isn'?t|won'?t|not)|door (code|lock|won'?t)|no puedo entrar|codigo)\b/.test(s)) return 'lockout'
  return 'security'
}

/** How old a safety report may be and still be news. Past this it belongs on the Glitches board, not in the room. */
export const SAFETY_MAX_AGE_H = 18

/** A message written earlier and sent now is only sent while it can still be true. Minutes, by kind of post. */
export const STALE_AFTER_MIN: Readonly<Record<string, number>> = { late_cleans: 20, readiness_3pm: 20, walk_in_risk: 30, blocked_arrival: 30, owner_arrivals: 30, unassigned: 30 }
export function tooOldToSend(eventKey: string, writtenAt: string, nowMs: number, approvedAt?: string | null): boolean {
  const max = STALE_AFTER_MIN[eventKey]
  if (!max) return false
  const from = Math.max(Date.parse(writtenAt) || 0, approvedAt ? Date.parse(approvedAt) || 0 : 0)
  return !!from && nowMs - from > max * 60000
}

// ── Small helpers the reader shares ────────────────────────────────────────────────────────────────────────────────

/** Different units named in a message. Used to give a bare thread reply ("it's clean") the one unit its thread is about. */
export function unitsNamed(text: string): string[] {
  const out: string[] = []
  for (const c of plain(String(text || '').replace(/[\n;•]+/g, '. ').replace(/<[^>]*>/g, ' ')).match(/[^.!?]+/g) || [])
    for (const t of unitTokens(c)) { const k = (t.building ? t.building + ' ' : '') + t.code; if (!out.includes(k)) out.push(k) }
  return out
}
/** A reply in a thread, read on its own: "it's clean" under a post about one unit becomes "eden 2105: it's clean". */
export function threadLine(root: string, reply: string): string {
  if (unitsNamed(reply).length) return reply
  const r = unitsNamed(root)
  return r.length === 1 ? r[0] + ': ' + reply : reply
}

/** A line of a post that says a task has nobody on it. Stale the moment Breezeway shows a name. */
const NOBODY = /\b(no ?one|nobody|unassigned|not assigned|no cleaner|who can (take|do|cover)|need(s)? (a name|someone|somebody|a cleaner|an? assignee)|sin asignar|nadie|quien puede)\b/i
export const asksForAName = (line: string): boolean => NOBODY.test(plain(line))

/** Does Guesty show the guest staying on in this unit past today? `stays` are the live bookings on the listing. */
export function guestStays(stays: { checkIn: string; checkOut: string; guest: string | null; live: boolean }[], today: string): boolean {
  const live = stays.filter(s => s.live)
  if (live.some(s => s.checkIn < today && s.checkOut > today)) return true
  const out = live.filter(s => s.checkOut === today), into = live.filter(s => s.checkIn === today)
  const key = (g: string | null) => plain(g || '').replace(/[^a-z]/g, '')
  return out.some(a => key(a.guest).length > 3 && into.some(b => key(b.guest) === key(a.guest)))
}
