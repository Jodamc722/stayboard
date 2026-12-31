// GIVING A ROW TO SOMEONE (server; Jon 2026-12-31: "I should be able to delegate"). From one row on the board to:
//   an agent     the ask goes on the agent desk in Jon's own words. That desk is readable beyond Jon, so an email's or a
//                Slack issue's own text never goes there: only what Jon typed (codes masked);
//   a teammate   a Slack message from Jon's AI assistant with the words Jon saw and pressed send on, and a page of their own
//                (/given/<token>, after sign-in) to say "Working on it" or "Done". The hourly check closes the row on their Done.
// Nothing goes out except on Jon's press. Private and legal rows cannot be given to anyone.
import 'server-only'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh } from './app-settings'
import { cleanTeam, maskSecrets, LEGAL_IDS_KEY, readLegalIds, isLegalRow } from './gm-desk-rules'
import { dueItem, mergeItems, AGENT_CHOICES, agentName } from './gm-board'
import { myBoards } from './boards'
import { handOff } from './boards-agents'
import { siteOrigin } from './site-origin'
import { ownerEmail } from './access'
import { metaOf, saveMeta, setTodo } from './gm-todo'
import { cleanGiven, isKey, metaFromRow, type Given } from './gm-todo-rules'
import { GIVE_LINK, giveText, WORDS_MAX } from './gm-check-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: unknown) => str(v).trim().toLowerCase()
const nowIso = () => new Date().toISOString()
const DAY = /^\d{4}-\d{2}-\d{2}$/
type M = { source: string; id: string }
type Res<T = {}> = ({ ok: true } & T) | { ok: false; error: string; status?: number }
export type Mate = { email: string; name: string; covers: string; slack: boolean; login: boolean }

/** Slack id by Lighthouse email, the way requests from Slack are matched to people (slack_user_map first, then the profile email). */
async function slackIds(): Promise<Map<string, string>> {
  const { getDirectory, slackUserMap } = await import('./slack')
  const [dir, map] = await Promise.all([getDirectory(), slackUserMap()])
  const out = new Map<string, string>()
  for (const u of dir.users || []) {
    if (u.deleted || u.bot || u.guest) continue
    const e = map[low(u.id)] || map[low(u.email)] || low(u.email)
    if (e && !out.has(e)) out.set(e, u.id)
  }
  return out
}
/** The people Jon can give work to: his own team list (app_settings gm_desk_team). */
export async function teamList(): Promise<Mate[]> {
  const team = cleanTeam(await getSettingFresh<any>('gm_desk_team', []).catch(() => []))
  if (!team.length) return []
  const [ids, users] = await Promise.all([
    slackIds().catch(() => new Map<string, string>()),
    supabaseAdmin().from('app_users').select('email').eq('status', 'active').in('email', team.map(t => low(t.email))),
  ])
  const login = new Set(((users.data || []) as any[]).map(u => low(u.email)))
  return team.map(t => ({ email: low(t.email), name: t.name, covers: t.covers, slack: ids.has(low(t.email)), login: login.has(low(t.email)) }))
}

/** Every email on the row, checked: a private or legal one stops the hand-over, and so does a check that fails. */
async function blocked(members: M[]): Promise<string> {
  const ids = members.filter(m => m.source === 'desk').map(m => m.id)
  if (!ids.length) return ''
  const db = supabaseAdmin()
  const [legal, r] = await Promise.all([readLegalIds(() => db.from('app_settings').select('value').eq('key', LEGAL_IDS_KEY).limit(1)), db.from('gm_desk_items').select('id,private,title').in('id', ids)])
  if (!legal || r.error || (r.data || []).length !== ids.length) return 'Could not check this email. Nothing was sent. Try again.'
  if (((r.data || []) as any[]).some(x => x.private || isLegalRow(x) || legal.has(low(x.id)))) return 'This is a private or legal email. It stays with you.'
  return ''
}

/** The one place a row is handed over. `to` is 'agent:<key>' or 'mate:<email>'. */
export async function giveRow(key: unknown, members: M[], o: { to: unknown; words: unknown; due: unknown; tell: unknown }): Promise<Res<{ line: string }>> {
  if (!isKey(key) || !members.length || members.length > 12 || members.some(m => !isKey(m.source + ':' + m.id)) || !members.some(m => m.source + ':' + m.id === key)) return { ok: false, error: 'Bad item.', status: 400 }
  const words = maskSecrets(str(o.words).replace(/\r\n/g, '\n').trim().slice(0, WORDS_MAX))
  if (!words) return { ok: false, error: 'Write what they should do first.' }
  const due = DAY.test(str(o.due)) ? str(o.due) : null
  const no = await blocked(members)
  if (no) return { ok: false, error: no, status: 403 }
  const to = str(o.to)
  if (to.startsWith('agent:')) return giveAgent(key, members, to.slice(6), words, due)
  if (to.startsWith('mate:')) return giveMate(key, members, low(to.slice(5)), words, due, o.tell !== false)
  return { ok: false, error: 'Pick who gets it.', status: 400 }
}

async function giveAgent(key: string, members: M[], agent: string, words: string, due: string | null): Promise<Res<{ line: string }>> {
  if (!AGENT_CHOICES.some(a => a.key === agent)) return { ok: false, error: 'Pick an agent.', status: 400 }
  const db = supabaseAdmin(), now = nowIso(), name = agentName(agent)
  const task = members.find(m => m.source === 'task'), card = members.find(m => m.source === 'card')
  let taskId = ''
  if (task) {
    // Already an ask on the agent desk: it moves to this agent with Jon's words.
    const r = await db.from('agent_desk_tasks').update({ agent, state: 'doing', updated_at: now, ...(due ? { due } : {}) }).eq('id', task.id).neq('state', 'done').select('id')
    if (r.error || !(r.data || []).length) return { ok: false, error: 'The agent desk could not take it. Try again.' }
    taskId = task.id
    const ev = await db.from('agent_desk_events').insert({ agent, kind: 'decision', task_id: taskId, title: ('Jon gave this to ' + name + ': ' + words.replace(/\s+/g, ' ')).slice(0, 300), detail: words })
    if (ev.error) return { ok: false, error: name + ' has it, but your note did not save. Add it with Reply to the agent.' }
  } else if (card) {
    const mine = (await myBoards(ownerEmail())).personal
    if (!mine) return { ok: false, error: 'Your board is not set up.' }
    const r = await handOff(ownerEmail(), mine, card.id, agent, words)
    if ('error' in r) return { ok: false, error: r.error, status: r.status }
    taskId = str(r.task)
    if (due) await dueItem(ownerEmail(), [card], due)
  } else {
    const title = words.split('\n')[0].slice(0, 200)
    const r = await db.from('agent_desk_tasks').insert({ title, detail: words === title ? null : words, agent, state: 'doing', area: 'other', priority: 'week', due, source: 'jon', sort: 0, created_at: now, updated_at: now }).select('id').single()
    if (r.error || !(r.data as any)?.id) return { ok: false, error: 'The agent desk could not take it. Try again.' }
    taskId = str((r.data as any).id)
    await db.from('agent_desk_events').insert({ agent, kind: 'update', task_id: taskId, title: ('Jon gave this to ' + name + ': ' + title).slice(0, 300), detail: null })
    // One row on Jon's board: the email or Slack issue and the agent's ask, joined.
    const m = await mergeItems(key, 'task:' + taskId)
    if (!m.ok) return { ok: true, line: `Given to ${name}. It shows as its own row because the two could not be joined.` }
  }
  const s = await setTodo(key, { section: 'waiting' }, 'Jon')
  return { ok: true, line: `Given to ${name}.${s.ok || s.error === 'Nothing changed.' ? '' : ' It did not move column; move it by hand.'}` }
}

async function giveMate(key: string, members: M[], email: string, words: string, due: string | null, tell: boolean): Promise<Res<{ line: string }>> {
  const mate = (await teamList()).find(t => t.email === email)
  if (!mate) return { ok: false, error: 'Pick someone from your team list.', status: 400 }
  const slack = tell ? (await slackIds().catch(() => new Map<string, string>())).get(email) : ''
  if (tell && !slack) return { ok: false, error: `${mate.name} was not found in Slack, so nothing was sent. You can still save it without a message.` }
  const before = await metaOf(key)
  const given: Given = { email, name: mate.name, words, due, at: nowIso(), told: 'no', token: randomUUID(), reply: null }
  const lock = before.set_by_jon.includes('section') ? before.set_by_jon : [...before.set_by_jon, 'section']
  // Saved first, so the page behind the link is there when they open it. Undo and Take back both work from this record.
  const s = await saveMeta(before, { ...before, section: 'waiting', set_by_jon: lock, given, looks_done: null }, before.section === 'waiting' ? [] : [{ field: 'section', before: before.section, after: 'waiting' }], 'Jon', { given, looks_done: null }).catch(() => null)
  if (!s) return { ok: false, error: 'Giving work to people needs migration 268. Nothing was sent.' }
  if (!s.ok) return s
  if (due) await dueItem(ownerEmail(), members, due)
  if (!tell) return { ok: true, line: `${mate.name} has it. Nobody was messaged.` }
  const { dmUser } = await import('./slack')
  const text = giveText({ name: mate.name, words, due, link: mate.login ? `<${siteOrigin(null)}/given/${given.token}|${GIVE_LINK}>` : null })
  const r = await dmUser(str(slack), text, undefined, { agent: 'GM desk' }).catch(() => ({ ok: false } as any))
  const at = await metaOf(key)
  if (!r.ok) {
    await saveMeta(at, { ...at, section: before.section, set_by_jon: before.set_by_jon, given: before.given }, [], 'Jon', { given: before.given })
    return { ok: false, error: `Slack did not take the message, so ${mate.name} was not told and it is still yours. Try again.` }
  }
  await saveMeta(at, at, [], 'Jon', { given: { ...given, told: 'slack' } })
  return { ok: true, line: `Sent to ${mate.name} in Slack.` }
}

/** "Take it back": it is Jon's again. Their page stops working; nobody is messaged. */
export async function takeBack(key: unknown): Promise<Res<{ line: string }>> {
  if (!isKey(key)) return { ok: false, error: 'Bad item.', status: 400 }
  const m = await metaOf(key)
  if (!m.given) return { ok: false, error: 'Nobody else has this.' }
  const name = m.given.name
  const s = await saveMeta(m, { ...m, section: null, set_by_jon: m.set_by_jon.filter(f => f !== 'section'), given: null }, [{ field: 'section', before: m.section, after: null }], 'Jon', { given: null })
  return s.ok ? { ok: true, line: `It is yours again. ${name} was not messaged.` } : s
}

// ── The teammate's page ──────────────────────────────────────────────────────────────────────────────────────────
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Their own row by its token, only for the person it was given to. Returns Jon's words to them, nothing about the source. */
async function rowFor(token: string, email: string) {
  if (!TOKEN.test(token) || !low(email)) return null
  const { data, error } = await supabaseAdmin().from('gm_todo_meta').select('*').eq('given->>token', token).maybeSingle()
  if (error || !data) return null
  const g = cleanGiven((data as any).given)
  return g && low(g.email) === low(email) ? { meta: metaFromRow(data), given: g } : null
}
export async function givenPage(token: string, email: string): Promise<{ words: string; due: string | null; at: string; reply: Given['reply'] } | null> {
  const r = await rowFor(token, email)
  return r ? { words: r.given.words, due: r.given.due, at: r.given.at, reply: r.given.reply } : null
}
/** Their answer. It is saved for Jon's board; the next hourly check closes the row on "Done". */
export async function answerGiven(token: string, email: string, state: unknown, text: unknown): Promise<boolean> {
  if (state !== 'done' && state !== 'working') return false
  const r = await rowFor(token, email)
  if (!r) return false
  const given: Given = { ...r.given, reply: { state, note: maskSecrets(str(text).replace(/\s+/g, ' ').trim().slice(0, 300)), at: nowIso() } }
  const s = await saveMeta(r.meta, { ...r.meta, given }, [], r.given.name, { given })
  return s.ok
}
