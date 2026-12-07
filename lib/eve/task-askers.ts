// WHO MAY ASK EVE FOR A BREEZEWAY TASK IN SLACK, AND WHEN THEIR ASK IS THE YES.
//
// Jon, 2026-12-07: "I should be able to request Breezway tax creation from Slack same for our
// supervisors and field coordinator Karla, operations manager, Roberto, etc." (task creation)
//
// What happened that day: he tagged her in a channel with "create a task on breezeway and make sure we
// do a thorough clean" and she answered that the task was waiting for his yes in Telegram or in
// Settings; he replied "yes" in the thread and she told him his yes did not count there. The rung for
// task_create is "propose" — built for a task SHE thinks of at 6am, where a person should say yes
// first. A person who runs the field typing "create a task" IS the yes. And everybody below admin was
// simply told "an admin can".
//
// The rule, in one place and pure (tested in __tests__/task-askers.test.mjs):
//
//   WHO      an admin, or a Lighthouse role that runs the field: Manager (the field coordinator, the
//            operations manager, the supervisors) and Ops. Not Customer Service (their desk room has
//            its own flow), not maintenance, and never a housekeeper — Jon's standing rule is that
//            housekeepers do not create Breezeway tasks; they report in Slack.
//   WHAT     task_create only. A post, a guest reply, a Guesty write, a cancel keep their own rungs.
//   WHEN     the latest message asks for it in words ("create a task…", "crea una tarea…"), or is a
//            plain yes to HER offer to make one. Never because the room's transcript said so.
//   THE OFF SWITCH still works: if Jon sets task_create to draft or observe, or switches Agent mode
//            off, nobody's ask creates anything.
//
// No imports: this file is read by the Slack tier (server) and by plain-node tests.

/** app_roles keys whose people run the field. Add a role here and its people may ask. */
export const TASK_ASKER_ROLES: readonly string[] = ['manager', 'ops']

/** The actions a task asker's own words approve. One on purpose. */
export const TASK_ASK_ACTIONS: readonly string[] = ['task_create']

/** May this person ask Eve for a Breezeway task in Slack? `admin` = a Lighthouse admin or the owner. */
export function mayAskForTasks(p: { admin?: boolean; accessRole?: string | null } | null | undefined): boolean {
  if (!p) return false
  if (p.admin) return true
  const role = String(p.accessRole || '').toLowerCase().trim()
  return !!role && TASK_ASKER_ROLES.indexOf(role) >= 0
}

// A plain yes, in the English and Spanish the team writes — the whole message, give or take a
// "please" and a full stop. "yes but not today" is not a plain yes; it is a new instruction and goes
// through the ordinary "did they ask for it" test.
const BARE_YES = /^\s*(?:yes|yes,? please|yep|yeah|yup|sure|ok|okay|please|please do|correct|s[ií]|s[ií],? por favor|claro|dale|por favor)[\s.!,]*$/i
// Her previous message offered to make a task: it has to name the thing and put it as an offer.
const OFFER = /\b(?:want me to|shall i|should i|i can|i could|do you want|would you like|say (?:the word|yes|"?create)|quieres que|puedo|creo la|la creo)\b/i
const TASK_WORD = /\b(?:task|work order|tarea|orden de trabajo)\b/i

/** Is the message a plain yes and nothing else? */
export function saidYes(text: any): boolean { return BARE_YES.test(String(text || '')) }

/** Did her previous message offer to create a task? (Her own words, so a transcript cannot fake it.) */
export function offeredTask(prevAnswer: any): boolean {
  const t = String(prevAnswer || '')
  return TASK_WORD.test(t) && OFFER.test(t)
}

/**
 * Is this person's own message the approval for this action, right now?
 *
 *   ownYes     — the actions this asker's words may approve in this conversation (from the Slack tier)
 *   mode/rung  — what the Agent-mode fence said: only a "propose" at rung 2 or above is lifted; act
 *                needs no lifting, and draft / observe / off are Jon's switch and stay shut
 *   asked      — the latest message asked for this action in words
 *   question / prevAnswer — for the plain yes to her offer
 */
export function ownYesApplies(i: {
  action: string
  ownYes?: readonly string[] | null
  mode: string
  rung: number
  asked: boolean
  question?: any
  prevAnswer?: any
}): boolean {
  if (!i || !Array.isArray(i.ownYes) || i.ownYes.indexOf(i.action) < 0) return false
  if (TASK_ASK_ACTIONS.indexOf(i.action) < 0) return false
  if (i.mode !== 'propose' || !(Number(i.rung) >= 2)) return false
  if (i.asked) return true
  return saidYes(i.question) && offeredTask(i.prevAnswer)
}

/** May propose_action take this action in a conversation limited to `only`? null/empty = no limit. */
export function actionAllowedHere(action: string, only?: readonly string[] | null): boolean {
  if (!Array.isArray(only) || !only.length) return true
  return only.indexOf(action) >= 0
}

// ---- The link to the task (Jon, 2026-12-07: "it should link the taks once created") ---------------
// A task she makes in a conversation is named with its link, every time. She is told to include it
// (core.ts puts it in the tool result), but a rule that depends on the model remembering is a rule
// that is sometimes broken — so the room that posts her reply (Slack) adds the line itself when the
// reply does not already carry the link.

export type MadeTask = { ref: string; link: string }

/** Where a Breezeway task opens. '' for anything that is not a plain task id. */
export function taskLink(id: any): string {
  const t = String(id == null ? '' : id).trim()
  return /^[A-Za-z0-9_-]{1,40}$/.test(t) ? 'https://app.breezeway.io/task/' + t : ''
}

/**
 * The reply, with one "Open task #N in Breezeway" line for each task made this turn whose link the
 * reply does not already carry. Slack link syntax (<url|label>); at most three lines.
 */
export function withTaskLinks(reply: any, made?: readonly MadeTask[] | null): string {
  const text = String(reply == null ? '' : reply)
  if (!Array.isArray(made) || !made.length) return text
  const seen = new Set<string>()
  const lines: string[] = []
  for (const m of made) {
    const ref = String((m && m.ref) || '').trim()
    const link = taskLink(ref)
    if (!link || seen.has(ref)) continue
    seen.add(ref)
    // Already linked: the URL followed by something that is not more of the id.
    if (new RegExp(link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_-])').test(text)) continue
    lines.push(`<${link}|Open task #${ref} in Breezeway>`)
    if (lines.length >= 3) break
  }
  return lines.length ? (text.replace(/\s+$/, '') + '\n' + lines.join('\n')) : text
}
