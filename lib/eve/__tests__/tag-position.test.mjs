// node lib/eve/__tests__/tag-position.test.mjs
//
// Since 2026-12-18 the position alone no longer routes anything in the Slack handler (only the
// fallback for people not on the askers list reads it); translateAsk below is the translate rule.
//
// THE TAG-POSITION RULE MUST NEVER REGRESS (Jon, 2026-09-22 and 2026-09-28): a tag at the FRONT is
// a question she answers; a tag at the END means translate only; a tag in the MIDDLE answers.
// Plain node, no build, no deps (node >= 22.18 strips the types; tag-position.ts has no imports).
//
// The first block is the behaviour the 2026-09-28 audit checked against the compiled function (27
// cases, all correct then). The second block is the three it found wrong (F35): a BMP emoji, an
// em-dash + "gracias", and an ellipsis after an end tag.
const { tagPosition, translateAsk, isTranslateReaction } = await import('../tag-position.ts')

const EVE = 'U0EVE1234'
const E = `<@${EVE}>`
const OTHER = '<@U0ROB5678>'

const CASES = [
  // ── existing behaviour ──
  [`${E} what's the status on 401?`, 'front'],
  [`Hi ${E} can you check 401?`, 'front'],
  [`Hola ${E} ¿ya está lista la 401?`, 'front'],
  [`Buenos días ${E}, qué hay hoy?`, 'front'],
  [`Good morning, ${E} anything late?`, 'front'],
  [`hey team ${E} 401?`, 'front'],
  [`${OTHER} ${E} is 401 done?`, 'front'],
  [`> ${E} quoted question`, 'front'],
  [`*${E}* status please`, 'front'],
  [`${E}`, 'front'],
  [`Ya terminé el 401 ${E}`, 'end'],
  [`401 is finished, needs a check ${E}`, 'end'],
  [`Ya terminé el 401 ${E}.`, 'end'],
  [`done with 401 ${E}!!!`, 'end'],
  [`listo 401 ${E} 🙏`, 'end'],
  [`listo 401 ${E} :pray:`, 'end'],
  [`listo 401 ${E} gracias`, 'end'],
  [`listo 401 ${E} por favor`, 'end'],
  [`listo 401 ${E} 👍🏽`, 'end'],
  [`listo 401 ${E} ${OTHER}`, 'end'],
  [`listo 401 (${E})`, 'end'],
  [`401 ready ${E} thanks`, 'end'],
  [`please translate this ${E} please`, 'end'],
  [`can ${E} check 401?`, 'middle'],
  [`I think ${E} should look at 401 today`, 'middle'],
  [`no tag here`, 'none'],
  [`${OTHER} talk to you later`, 'none'],
  // ── the three F35 found (tag at the END, read as middle before the fix) ──
  [`Ya terminé el 401 ${E} ✅`, 'end'],
  [`Terminé la 401 ${E} — gracias`, 'end'],
  [`Terminé la 401 ${E}… `, 'end'],
  // ── neighbours of those three ──
  [`Terminé ${E} ✔️`, 'end'],
  [`Terminé ${E} ❤️`, 'end'],
  [`Terminé ${E} ☀️ ⭐`, 'end'],
  [`401 lista ${E} - gracias`, 'end'],
  [`401 lista ${E} – gracias`, 'end'],
  [`401 lista ${E}...`, 'end'],
  [`401 lista ${E} muchas gracias`, 'end'],
  [`401 lista ${E} “gracias”`, 'end'],
  [`401 lista ${E} 👨‍👩‍👧`, 'end'],
  [`can ${E} — check 401 please?`, 'middle'],
  [`${E} ✅ is 401 done?`, 'front'],
]

let pass = 0, fail = 0
for (const [text, want] of CASES) {
  const got = tagPosition(text, EVE)
  if (got === want) pass++
  else { fail++; console.log(`  FAIL  ${JSON.stringify(text)} → ${got}, want ${want}`) }
}
// No bot id means the caller could not resolve itself: answering is the safe default.
if (tagPosition(`listo ${E}`, '') === 'front') pass++; else { fail++; console.log('  FAIL  empty bot id should read as front') }

// ── THE TRANSLATE ASK (Jon, 2026-12-18): @Eve anywhere talks to her; translation is asked for by name. ──
// [text, translate?, text left to translate (only checked when translate is true)]
const ASKS = [
  [`Ya terminé el 401 ${E} translate`, true, 'Ya terminé el 401'],
  [`401 is done ${E} traduce`, true, '401 is done'],
  [`401 is done ${E} Traducir`, true, '401 is done'],
  [`listo 401 ${E} tr ✅`, true, 'listo 401 ✅'],
  [`listo 401 ${E} tr`, true, 'listo 401'],
  [`listo 401 translate ${E}`, true, 'listo 401'],
  [`listo 401 traduce ${E} gracias`, true, 'listo 401 gracias'],
  [`listo 401 ${E}: traducir gracias`, true, 'listo 401 gracias'],
  [`listo 401 ${E} - translate`, true, 'listo 401'],
  [`listo ${OTHER} ${E} tr ${OTHER}`, true, `listo ${OTHER} ${OTHER}`],
  [`Listo 401 ${E} Translate.`, true, 'Listo 401.'],
  [`${E} translate`, true, ''],
  [`${E} tr`, true, ''],
  // ── NOT an ask: these talk to her ──
  [`Ya terminé el 401 ${E}`, false],
  [`401 is finished, needs a check ${E}`, false],
  [`can you check 401 ${E}?`, false],
  [`${E} what's the status on 401?`, false],
  [`${E} translate the house rules for 401 into Spanish`, false],
  [`${E} can you translate this for the guest: hola`, false],
  [`can you tr ${E}?`, false],             // short forms only AFTER the tag
  [`trabajo listo ${E}`, false],
  [`the translation ${E} is wrong`, false],
  [`no tag here translate`, false],
]
for (const [text, want, rest] of ASKS) {
  const got = translateAsk(text, EVE)
  const okText = !want || got.text === rest
  if (got.translate === want && okText) pass++
  else { fail++; console.log(`  FAIL  translateAsk ${JSON.stringify(text)} → ${JSON.stringify(got)}, want ${want}${want ? ' ' + JSON.stringify(rest) : ''}`) }
}
if (!translateAsk(`listo ${E} translate`, '').translate) pass++; else { fail++; console.log('  FAIL  empty bot id should never translate') }
for (const [name, want] of [['globe_with_meridians', true], ['earth_americas', true], ['+1', false], ['white_check_mark', false], ['', false]]) {
  if (isTranslateReaction(name) === want) pass++; else { fail++; console.log(`  FAIL  isTranslateReaction(${name}) → ${!want}`) }
}

console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
