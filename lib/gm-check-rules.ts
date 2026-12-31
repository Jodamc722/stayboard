// THE HOURLY CHECK — the rules for closing a board row because the work is done (Jon 2026-12-31: "smart enough to scan at
// least every hour during the workday to close things out that may have been completed ... instead of just leaving it up
// there indefinitely and reminding me about it").
//
// Pure: lib/gm-check.ts reads Breezeway, Slack and Gmail and hands the facts to these rules. No AI anywhere.
//   close  the proof is tied to this exact thing (its own Breezeway task finished, the person asked said it is done, the
//          reply this row was waiting for went out). The row closes with the proof line and one-tap Undo.
//   ask    something says it may be done, but not for certain. The row shows "Is this done?" with the proof; Jon taps.
//   keep   nothing new.
// Never closed here: legal and private rows (left out before anything is read), money, an agent's ask waiting on Jon, a
// repeating task, a row with open subtasks. Those can only ask. A proof Jon said no to is never used again.
import { closesIt } from './eve/still-open-rules'
import type { Proof } from './gm-todo-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const ms = (v: unknown) => { const n = Date.parse(str(v)); return Number.isFinite(n) ? n : 0 }
export type Verdict = { go: 'close' | 'ask'; proof: Proof } | { go: 'keep' }
export const KEEP: Verdict = { go: 'keep' }
const V = (go: 'close' | 'ask', ref: string, line: string, link: string | null, at: string | null): Verdict => ({ go, proof: { ref, line, link, at } })

/** "2:14 PM" today, "Dec 30, 2:14 PM" another day, in New York. */
export function whenET(at: unknown, now: Date = new Date()): string {
  const t = ms(at)
  if (!t) return ''
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
  const d = new Date(t)
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', ...(day(d) === day(now) ? {} : { month: 'short', day: 'numeric' }) }).format(d).replace(/\u202f/g, ' ')
}
const quote = (t: unknown, n = 90) => { const s = str(t).replace(/<@[A-Z0-9]+>/g, '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n).trim() + '…' : s }
export const bzLink = (id: string) => 'https://app.breezeway.io/task/' + id

// ── Breezeway ────────────────────────────────────────────────────────────────────────────────────────────────────
export type TaskFact = { id: string; name: string; state: 'open' | 'running' | 'done' | 'gone' | 'unread'; finishedAt: string | null; by: string | null }
/** The row's own task. `sure` = linked in the message or worked out for this exact issue; a guess from the words only asks. */
export function taskVerdict(t: TaskFact, o: { sure: boolean; since: string; now?: Date }): Verdict {
  // Finished before the problem was raised: that was other work.
  if (t.state === 'done' && t.finishedAt && ms(t.finishedAt) < ms(o.since)) return KEEP
  if (t.state === 'done') return V(o.sure ? 'close' : 'ask', 'bz:' + t.id, `Breezeway task "${quote(t.name, 60)}" was finished${t.finishedAt ? ' ' + whenET(t.finishedAt, o.now) : ''}${t.by ? ' by ' + t.by : ''}.`, bzLink(t.id), t.finishedAt)
  if (t.state === 'gone') return V('ask', 'bzgone:' + t.id, 'Its Breezeway task was cancelled or deleted.', null, null)
  return KEEP
}
/**
 * Another task on the same unit, finished after the problem was raised, about the same thing: "no hot water in 1103" at
 * 11:03, and a water task there finished at 1 PM. Matched on unit and subject, not on an id, so it asks.
 */
export function sameUnitVerdict(tasks: (TaskFact & { topics: string[] })[], topics: string[], since: string, now?: Date): Verdict {
  const real = topics.filter(t => t !== 'clean' && t !== 'checkin')
  const want = real.length ? real : topics
  const hit = tasks.filter(t => t.state === 'done' && t.finishedAt && ms(t.finishedAt) > ms(since) && t.topics.some(x => want.includes(x)))
    .sort((a, b) => ms(b.finishedAt) - ms(a.finishedAt))[0]
  return hit ? V('ask', 'bz:' + hit.id, `On the same unit, Breezeway task "${quote(hit.name, 60)}" was finished ${whenET(hit.finishedAt, now)}${hit.by ? ' by ' + hit.by : ''}.`, bzLink(hit.id), hit.finishedAt) : KEEP
}

// ── Slack ────────────────────────────────────────────────────────────────────────────────────────────────────────
export type SlackLine = { user: string | null; name: string; text: string; ts: string; bot: boolean }
/** The last thing a person wrote in the issue's own thread. "Yes" and "on it" are not done; a clear "done" is. */
export function threadVerdict(lines: SlackLine[], o: { channel: string; root: string; owner: string | null; link: string | null; now?: Date }): Verdict {
  const last = lines.filter(l => !l.bot && Number(l.ts) > Number(o.root)).sort((a, b) => Number(a.ts) - Number(b.ts)).pop()
  if (!last || !closesIt(last.text)) return KEEP
  const at = new Date(Number(last.ts) * 1000).toISOString()
  return V(o.owner && last.user === o.owner ? 'close' : 'ask', `slack:${o.channel}:${last.ts}`, `${last.name || 'Someone'} wrote in Slack, ${whenET(at, o.now)}: "${quote(last.text)}"`, o.link, at)
}

export const QUIET_ISSUE_HOURS = 48
/**
 * A Slack issue nobody has mentioned for two days and that no open Breezeway task is following. That is not proof it is
 * done, so it only asks. The answer "Not done" holds until somebody writes about it again.
 */
export function quietVerdict(l: { id: string; lastSeen: string; urgent: boolean; followed: boolean }, link: string | null, now: Date = new Date()): Verdict {
  if (l.urgent || l.followed || !ms(l.lastSeen) || now.getTime() - ms(l.lastSeen) < QUIET_ISSUE_HOURS * 3600_000) return KEEP
  return V('ask', `quiet:${l.id}:${str(l.lastSeen).slice(0, 10)}`, `Nobody has mentioned this since ${whenET(l.lastSeen, now)}, and no open Breezeway task is following it.`, link, null)
}

// ── Email ────────────────────────────────────────────────────────────────────────────────────────────────────────
export type MailFact = { id: string; at: number; sent: boolean; draft: boolean }
export const QUIET_DAYS = 3
/**
 * One email row and its thread. Only a SENT message is proof (a draft never is), and only when it is the newest message.
 *   the row was a reply to send, and the reply went out  → close: that step is done (a new message brings the row back).
 *     Not while the sorter says it waits on them, and not before the sorter has read what was sent: a question Jon asked is
 *     still open work (12-31, first live run). If they wrote after the draft, what was sent may be something else → ask;
 *   Jon wrote last and nobody answered for QUIET_DAYS     → ask;
 *   anything else                                        → keep.
 */
export function mailVerdict(msgs: MailFact[], row: { threadId: string; replyWritten: boolean; draftAt: string | null; due: string | null; waiting: boolean; readTo: string | null }, link: string | null, today: string, now: Date = new Date()): Verdict {
  const real = msgs.filter(m => !m.draft).sort((a, b) => a.at - b.at)
  const last = real[real.length - 1]
  if (!last || !last.sent) return KEEP
  const at = new Date(last.at).toISOString(), ref = `mail:${row.threadId}:${last.id}`
  if (row.replyWritten && !row.waiting && last.at > ms(row.draftAt)) {
    if (ms(row.readTo) < last.at) return KEEP
    const stale = real.some(m => !m.sent && m.at > ms(row.draftAt))
    return V(stale ? 'ask' : 'close', ref, `You replied ${whenET(at, now)}, after this was written.`, link, at)
  }
  if (row.due && row.due > today) return KEEP
  const days = Math.floor((now.getTime() - last.at) / 86400_000)
  return days >= QUIET_DAYS ? V('ask', ref, `You wrote last, ${whenET(at, now)}, and nobody has written back since.`, link, at) : KEEP
}

// ── Agents and glitches ──────────────────────────────────────────────────────────────────────────────────────────
/** An agent posted a result on its ask after the ask last changed: it asks, never closes (Jon reads results). */
export function resultVerdict(e: { id: string; title: string; at: string } | null, agent: string, since: string, now?: Date): Verdict {
  return e && ms(e.at) >= ms(since) ? V('ask', 'event:' + e.id, `${agent} reported ${whenET(e.at, now)}: "${quote(e.title)}"`, null, e.at) : KEEP
}
export function glitchVerdict(id: string, status: string, at: string | null, now?: Date): Verdict {
  return /^(closed|resolved|done|completed?)$/i.test(status.trim()) ? V('close', 'glitch:' + id, `Its guest issue #${id} was closed${at ? ' ' + whenET(at, now) : ''}.`, null, at) : KEEP
}

// ── A teammate Jon gave it to ────────────────────────────────────────────────────────────────────────────────────
export function givenVerdict(g: { name: string; at: string; reply: { state: string; note: string; at: string } | null } | null, now?: Date): Verdict {
  if (!g?.reply || g.reply.state !== 'done') return KEEP
  return V('close', 'given:' + g.reply.at, `${g.name} marked it done ${whenET(g.reply.at, now)}${g.reply.note ? ': "' + quote(g.reply.note) + '"' : ''}.`, null, g.reply.at)
}

// ── The whole row ────────────────────────────────────────────────────────────────────────────────────────────────
export type RowGuard = {
  money: boolean          // a bill, an amount, or the Money area: only Jon closes it
  needsJon: boolean       // an agent's ask waiting on Jon's answer
  repeats: boolean
  openSubtasks: boolean
  kept: string[]          // proofs Jon said no to
}
/**
 * One verdict per member of the row (an email joined to a card, a Slack issue raised twice). It closes only when every
 * member has its own certain proof and nothing on the row holds it open; otherwise the newest proof is shown and Jon
 * decides. A teammate's own "Done" speaks for the whole row.
 */
export function rowVerdict(members: Verdict[], given: Verdict, g: RowGuard): Verdict {
  const usable = (v: Verdict): Verdict => (v.go !== 'keep' && g.kept.includes(v.proof.ref) ? KEEP : v)
  const own = usable(given), all = members.map(usable)
  const held = g.money || g.needsJon || g.repeats || g.openSubtasks
  const found = [own, ...all].filter((v): v is Exclude<Verdict, { go: 'keep' }> => v.go !== 'keep').sort((a, b) => ms(b.proof.at) - ms(a.proof.at))
  if (!found.length) return KEEP
  if (!held && own.go === 'close') return own
  if (!held && all.length && all.every(v => v.go === 'close')) return found[0]
  return { go: 'ask', proof: found[0].proof }
}

/** The scheduled run works 7 AM to 8 PM New York time. Vercel cron is UTC, so the hour is checked here (EST and EDT). */
export function inWorkday(now: Date = new Date()): boolean {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now))
  return h >= 7 && h < 20
}

// ── Giving a row to someone ──────────────────────────────────────────────────────────────────────────────────────
export const WORDS_MAX = 600
/** The words of the link in that message; the preview on the board shows the same words. */
export const GIVE_LINK = 'Open your page for this task'
/** Exactly what the teammate gets in Slack; the page shows this same text before Jon sends it. */
export function giveText(o: { name: string; words: string; due: string | null; link: string | null }): string {
  const first = str(o.name).split(/\s+/)[0]
  const due = o.due ? new Date(o.due + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : ''
  return [`Hi ${first}, Jon gave you this:`, str(o.words).trim(), due ? `Due ${due}.` : '', o.link ? `When it's finished, or if you need something: ${o.link}` : `Tell Jon when it's finished.`].filter(Boolean).join('\n')
}
