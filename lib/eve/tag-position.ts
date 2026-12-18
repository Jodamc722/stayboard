// WHERE THE TAG SITS IS THE WHOLE INSTRUCTION — the pure half of lib/eve/slack-triage.ts.
//
// Kept in a file with NO imports so lib/eve/__tests__/tag-position.test.mjs can run it with plain
// node (no build). slack-triage.ts re-exports it; the Slack events route imports it from there.
//
// Jon, 2026-09-28: "in Slack if the tag is @Eve at the end, it translates to Spanish and never asks
// a question. If you have @Eve at the beginning, then it answers the question. Make sure that rule
// always works."
//
//   front  — the tag is the first thing said (a greeting or a colleague's tag before it is fine:
//            "Hi @Eve …", "Hola @Eve …", "@Roberto @Eve …"). She answers.
//   end    — the tag is the LAST thing said (trailing punctuation, emoji or "gracias" after it do
//            not count). She translates, and says nothing else.
//   middle — anywhere else ("can @Eve check this?"). Treated as FRONT: a tag inside a sentence is a
//            sentence addressed to her, and answering is the safe reading. The earlier rule sent
//            every non-front tag to the translator, so "can @Eve check 401" came back as Spanish
//            instead of an answer — that is the bug this fixes.
//   none   — no tag for her (a reply in her own room). The caller decides.
//
// THE TAIL, WIDENED (2026-09-28 audit, F35). "Ya terminé el 401 @Eve ✅", "… @Eve — gracias" and
// "… @Eve… " were read as MIDDLE, so she answered instead of translating: the tail only knew ASCII
// punctuation and surrogate-pair emoji. ✅ ✔ ❤ ☀ ⭐ are single BMP characters, the em-dash and the
// ellipsis are general punctuation, and ❤️ carries a variation selector. All of them are tail now.
export type TagPosition = 'front' | 'end' | 'middle' | 'none'

const GREETING = /^(?:(?:hi|hey|hello|hola|buenas|buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches|good\s+(?:morning|afternoon|evening)|team|equipo|por\s+favor|please|ok|okay)[\s,.!:;-]*)+/i

// What may follow the tag and still leave it "at the end": whitespace and ASCII punctuation; the
// general-punctuation block (U+2000–U+206F: em/en dash, ellipsis, curly quotes, the zero-width
// joiner inside emoji); BMP arrows, symbols and dingbats (U+2190–U+2BFF: ✅ ✔ ❤ ☀ ⭐ ➡); the
// emoji variation selector (U+FE0F).
const TAIL_CHARS = '\\s,.!?:;)\\]"\'*_~`\\u2000-\\u206F\\u2190-\\u2BFF\\uFE0F-'
// The words either language ends a message with.
const THANKS = '(?:muchas\\s+|mil\\s+)?gracias|thanks|thank you|thx|ty|please|por favor|pls|plz'

export function tagPosition(rawText: string, botUserId: string): TagPosition {
  if (!botUserId) return 'front'
  const tag = `<@${botUserId}>`
  const t = String(rawText || '').replace(/\s+/g, ' ').trim()
  if (!t.includes(tag)) return 'none'
  // Slack sometimes leads with a blockquote marker or stray punctuation; allow those through,
  // then a greeting, then other people's tags.
  const others = `<@(?!${botUserId}>)[A-Z0-9]+>`
  const lead = t.replace(/^[>\s*_~`-]+/, '').replace(GREETING, '').replace(new RegExp(`^(?:${others}[\\s,]*)+`), '')
  if (lead.startsWith(tag)) return 'front'
  // Trailing punctuation, emoji, "gracias"/"thanks"/"please" and other people's tags after the
  // tag still count as "at the end" — the tag is the last thing SAID.
  const tail = t
    .replace(new RegExp(`(?:[${TAIL_CHARS}]|:[a-z0-9_+-]+:|[\\uD800-\\uDFFF].|${others}|\\b(?:${THANKS})\\b)+$`, 'i'), '')
    .trim()
  if (tail.endsWith(tag)) return 'end'
  return 'middle'
}

// ── THE TRANSLATE TRIGGER IS ITS OWN WORD NOW (Jon, 2026-12-18) ──────────────────────────────────
// "Eve keeps responding as if it's something else. When we tag Eve at the end, it only translates.
// I'm okay to come up with a different symbol to translate … and then @Eve is actually talking to
// the agent." So WHERE the tag sits no longer decides anything: @Eve anywhere is a message to her and
// she answers. Translation is asked for out loud, with the word right next to her tag at the END:
//
//   "Ya terminé el 401 @Eve translate"     "401 is done @Eve traduce"     "listo 401 @Eve tr"
//   "Ya terminé el 401 translate @Eve"     "listo 401 @Eve tr ✅"          "listo 401 @Eve traducir gracias"
//
// "@Eve translate" with nothing else, as a reply in a thread, translates the message just above it.
// (Or, without typing anything: react 🌐 to the message — handled in the Slack events route.)
// The word has to TOUCH the tag and the pair has to be the last thing said, so "@Eve translate the
// house rules for 401 into Spanish" is still a request to her, not a translation of her own name.
export type TranslateAsk = { translate: boolean; text: string }

// The full words go on either side of the tag; the short forms ("tr", "trad") only AFTER it, so a
// sentence that happens to end "… tr @Eve" is not taken for an ask.
const TRANSLATE_WORD = '(?:translate|translation|traduce|traducir|traduc[ei]lo|traducci[oó]n)'
const TRANSLATE_SHORT = '(?:tr|trad|transl)'

export function translateAsk(rawText: string, botUserId: string): TranslateAsk {
  const raw = String(rawText || '')
  if (!botUserId) return { translate: false, text: raw }
  const tag = `<@${botUserId}>`
  const t = raw.replace(/\s+/g, ' ').trim()
  if (!t.includes(tag)) return { translate: false, text: raw }
  const others = `<@(?!${botUserId}>)[A-Z0-9]+>`
  // Peel off the tail exactly as tagPosition does: punctuation, emoji, "gracias", other people's tags.
  const tailRe = new RegExp(`(?:[${TAIL_CHARS}]|:[a-z0-9_+-]+:|[\\uD800-\\uDFFF].|${others}|\\b(?:${THANKS})\\b)+$`, 'i')
  const m = t.match(tailRe)
  let core = m ? t.slice(0, m.index) : t
  const tail = m ? t.slice(m.index) : ''
  // A colon, comma or dash between the tag and the word is fine ("@Eve: translate", "translate - @Eve").
  const sep = '[\\s:,\\-–—]*'
  const pair = new RegExp(`(?:^|\\s)(?:${tag}${sep}(?:${TRANSLATE_WORD}|${TRANSLATE_SHORT})|${TRANSLATE_WORD}${sep}${tag})[\\s:,.!\\-]*$`, 'i')
  // The tail regex can eat a trailing "." or "!" that belonged to the word; trimming is enough.
  core = core.trim()
  if (!pair.test(core)) return { translate: false, text: raw }
  const body = (core.replace(pair, '') + tail).replace(/\s+/g, ' ').trim()
  return { translate: true, text: body }
}

// The reactions that mean "translate this message" — no typing at all, and they work on anyone's post.
export const TRANSLATE_REACTIONS: ReadonlySet<string> = new Set(['globe_with_meridians', 'earth_americas', 'earth_africa', 'earth_asia'])
export function isTranslateReaction(name: unknown): boolean {
  return TRANSLATE_REACTIONS.has(String(name || ''))
}
