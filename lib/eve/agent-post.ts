// AGENT POSTS GET A TRANSLATION, NOTHING ELSE (Jon, 2026-12-13, Slack noise audit: "Apply all 8 changes").
// Pure, no imports: lib/eve/__tests__/agent-post.test.mjs.
//
// Jon's agents post from his Slack account and end with the Eve tag so the Spanish-first team can read them. The
// Eve bot was answering those posts instead: long English analysis, "Want me to...?" questions to staff, a reaction
// footer, and once (Capri 214, #vr-lakeworth) a "For Jon:" note and the "Sent using Claude" line carried into the
// Spanish copy. Now a post from Jon's account that is an agent post is translated only, wherever the tag sits, with
// the internal lines taken out first, and a short thank-you is not translated at all.

/** "Jon's AI assistant (Remi, reviews):" at the top, or the line Slack's Claude connector adds at the bottom. */
const LABEL = /^[>\s*_~`]*Jon['’]s AI assistant \(/i
const SENT_USING = /^[\s>*_~`]*(?:sent (?:using|from|via|with)|enviado (?:usando|con|desde|por|mediante|v[ií]a))(?![a-záéíóúñ]).*claude.*$/gim
/** A line that is a note to Jon, not to the room: "For Jon: …", "Jon: waiting on your yes". */
const FOR_JON = /^[\s>*_~`]*(?:for jon|para jon|note for jon|jon only)\b[:\s-]/i

export function isAgentPost(text: string): boolean {
  const t = String(text || '')
  SENT_USING.lastIndex = 0
  return LABEL.test(t) || SENT_USING.test(t)
}

/** The post as the room should read it: no "Sent using Claude" line and no "For Jon:" paragraph. */
export function forRoom(text: string): string {
  const lines = String(text || '').replace(SENT_USING, '').split('\n')
  const out: string[] = []
  let skipping = false
  for (const l of lines) {
    if (FOR_JON.test(l)) { skipping = true; continue }
    if (skipping && !l.trim()) { skipping = false; continue }
    if (!skipping) out.push(l)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** The translation as posted: a "Sent using/from Claude" line the model carried over (or wrote in Spanish) is
 *  taken out too (Bree 12-14: "*Enviado desde* @Claude"). */
export function stripSentLine(text: string): string {
  SENT_USING.lastIndex = 0
  return String(text || '').replace(SENT_USING, '').replace(/\n{3,}/g, '\n\n').trim()
}

/** Nothing worth translating: a thank-you or "done" once the label, tags and emoji are taken out. */
export function isShortThanks(text: string): boolean {
  const t = forRoom(text)
    .replace(/^[>\s*_~`]*Jon['’]s AI assistant \([^)]*\):?/i, '')
    .replace(/<[@#!][^>]+>/g, ' ')
    .replace(/:[a-z0-9_+-]+:/gi, ' ')
    .replace(/[^A-Za-z0-9À-ÿ\s']/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase()
  if (!t) return true
  if (t.length > 60) return false
  return /^(?:(?:thank you|thanks|thx|ty|gracias|muchas gracias|great|perfect|perfecto|got it|noted|done|listo|ok|okay|all set|appreciate it|much appreciated|thank you all|thanks team|thanks everyone)\b[\s,!.]*)+(?:[a-z]+\s?){0,3}$/i.test(t)
}
