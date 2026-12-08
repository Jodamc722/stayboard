// A REACTION IS A GRADE (Jon, 2026-12-08: "we should be able to reward agents, like a particular emoji
// means well done, or a negative emoji means bad job. Our goal needs to be able to help her learn …
// we need to make this manageable").
//
// The cheapest feedback anyone on the team can give is the one they already give each other: an emoji
// on a Slack message. Until now Eve could not see it. A reaction on one of her answers is now graded,
// and the grade goes where a thumb in the app already went (app/api/eve/feedback): the answer is rated,
// and the beliefs it drew on are nudged up for a well done and down for a bad job (lib/eve/beliefs.ts
// moveBeliefs). A bad job also gets one line back in the thread asking what she should have said,
// because a thumbs-down without the right answer teaches her what not to do but not what to do.
//
// WHO COUNTS. Someone matched to a Lighthouse login (lib/slack-identity.ts). An unmatched person, a
// vendor or a guest account is not counted: a grade is only worth what the grader knows. An admin's grade
// moves a belief at full strength, anyone else's at half; one emoji is one person on one answer.
//
// No imports: pure, tested in plain node (lib/__tests__/eve-feedback.test.mjs).

/** Slack's names for the emoji, without colons. Skin tones (::skin-tone-3) are stripped first. */
export const WELL_DONE = ['+1', 'thumbsup', 'white_check_mark', 'heavy_check_mark', 'ballot_box_with_check', 'tada', 'raised_hands', 'clap', '100', 'star', 'star2', 'fire', 'muscle', 'trophy', 'medal', 'sports_medal', 'heart', 'brain', 'rocket', 'dart', 'ok_hand', 'pray']
export const BAD_JOB = ['-1', 'thumbsdown', 'x', 'heavy_multiplication_x', 'no_entry', 'no_entry_sign', 'grimacing', 'face_palm', 'facepalm', 'man-facepalming', 'woman-facepalming', 'rage', 'angry', 'warning', 'thinking_face', 'confused', 'disappointed', 'rotating_light']
/** The bad-job emoji that mean "that did not help" rather than "that was wrong" (Jon, 2026-12-08: ✅ right, ❌ wrong, 🤦 unhelpful). */
export const UNHELPFUL = ['face_palm', 'facepalm', 'man-facepalming', 'woman-facepalming', 'thinking_face', 'confused', 'grimacing']

/** 'wrong' or 'unhelpful' for a bad-job emoji, null otherwise. */
export function badKind(name: unknown): 'wrong' | 'unhelpful' | null {
  const n = String(name || '').toLowerCase().replace(/::skin-tone-\d$/, '').replace(/^:|:$/g, '').trim()
  if (reactionValue(n) >= 0) return null
  return UNHELPFUL.indexOf(n) >= 0 ? 'unhelpful' : 'wrong'
}

/**
 * The line under each of her Slack answers that tells people how to grade it (Jon, 2026-12-08: "add on
 * to Eve messages to drop an emoji: checkmark if this was correct/helpful and X if this was wrong or 🤦
 * if unhelpful"). Small and last, so it never gets in the way of the answer.
 */
export const GRADE_FOOTER = '_React ✅ if this was right and helpful · ❌ if it was wrong · 🤦 if it didn\'t help_'

/** The answer with the footer, once. */
export function withGradeFooter(reply: unknown): string {
  const r = String(reply || '').replace(/\s+$/, '')
  if (!r) return r
  if (r.indexOf('React ✅') >= 0) return r
  return r + '\n' + GRADE_FOOTER
}

/** +1 well done, -1 bad job, 0 not a grade (an eyes emoji, a laugh, a flag someone uses for themselves). */
export function reactionValue(name: unknown): 1 | -1 | 0 {
  const n = String(name || '').toLowerCase().replace(/::skin-tone-\d$/, '').replace(/^:|:$/g, '').trim()
  if (!n) return 0
  if (WELL_DONE.indexOf(n) >= 0) return 1
  if (BAD_JOB.indexOf(n) >= 0) return -1
  return 0
}

export type Grade = { by: string; emoji: string; v: 1 | -1; at: string; kind?: 'wrong' | 'unhelpful' }

/** The grades on one answer after a reaction is added or taken away. One grade per person per emoji. */
export function applyReaction(grades: Grade[] | null | undefined, ev: { by: string; emoji: string; added: boolean; at: string }): Grade[] {
  const v = reactionValue(ev.emoji)
  const list = (Array.isArray(grades) ? grades : []).filter(g => g && g.by && g.emoji)
  const rest = list.filter(g => !(g.by === ev.by && g.emoji === ev.emoji))
  if (!ev.added || !v) return rest
  const kind = badKind(ev.emoji)
  return rest.concat([{ by: ev.by, emoji: ev.emoji, v, at: ev.at, ...(kind ? { kind } : {}) }])
}

/** The answer's rating from its grades: 1, -1, or null when they cancel out or there are none. */
export function netRating(grades: Grade[] | null | undefined): 1 | -1 | null {
  // One vote per person: their latest emoji decides their vote.
  const byPerson = new Map<string, Grade>()
  for (const g of (Array.isArray(grades) ? grades : [])) {
    const prev = byPerson.get(g.by)
    if (!prev || String(g.at) >= String(prev.at)) byPerson.set(g.by, g)
  }
  let s = 0
  byPerson.forEach(g => { s += g.v })
  return s > 0 ? 1 : s < 0 ? -1 : null
}

/** How hard a grade moves the beliefs behind the answer. */
export function gradeStrength(input: { admin: boolean }): number {
  return input.admin ? 1 : 0.5
}

/** The one line she posts back under a bad-job reaction, once per answer. */
export function askWhatWasWrong(firstName: string, eveMention: string, kind: 'wrong' | 'unhelpful' = 'wrong'): string {
  const who = String(firstName || '').trim()
  const q = kind === 'unhelpful' ? 'What would have helped?' : 'What should I have said?'
  const how = kind === 'unhelpful' ? 'with what you needed' : 'with the right answer'
  return `${who ? `Thanks, ${who}. ` : ''}${q} Reply here${eveMention ? ` tagging ${eveMention}` : ''} ${how} and I'll learn it.`
}

export type AgentGrades = { up: number; down: number; answers: number; score: number | null }

/** Per agent: answers graded well done, bad job, and the share that were well done. */
export function gradesByAgent(rows: { specialist?: string | null; rating?: number | null }[]): Record<string, AgentGrades> {
  const out: Record<string, AgentGrades> = {}
  for (const r of rows || []) {
    const k = String(r?.specialist || '').trim() || 'eve'
    const a = out[k] || (out[k] = { up: 0, down: 0, answers: 0, score: null })
    a.answers++
    if (r.rating === 1) a.up++
    else if (r.rating === -1) a.down++
  }
  for (const k of Object.keys(out)) {
    const a = out[k], graded = a.up + a.down
    a.score = graded ? Math.round((100 * a.up) / graded) : null
  }
  return out
}
