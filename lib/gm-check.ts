// THE HOURLY CHECK (server): reads Breezeway, Slack and Gmail for every open row on Jon's board and closes what is done.
// Rules: lib/gm-check-rules.ts. Called by /api/cron/gm-check (hourly, workday) and by "Check now" on the board.
// JON ONLY data. No AI, nothing sent, nothing written outside Lighthouse. Legal and private rows are left out before
// anything about them is read, and if the legal or private list cannot be read, the check does not run (fail closed).
// Every close and every "Is this done?" is written with its proof; every close has Undo (undoClose).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { readBoard, doneItem, reopenItem, agentName } from './gm-board'
import { etDay, loopTask, type BoardItem } from './gm-board-rules'
import { maskSecrets, isPrivateMail, cleanPrivateList, privateListReady, LEGAL_PREFIX, LEGAL_IDS_KEY, readLegalIds } from './gm-desk-rules'
import { deskState, PRIVATE_KEY } from './gm-desk'
import { getSettingFresh, setSetting } from './app-settings'
import { getGoogleReadGrant } from './google-read'
import { accessTokenFor } from './gmail-send'
import { gmailGet, hdr, myBoards } from './boards'
import { ownerEmail } from './access'
import { liveTask } from './eve/still-open'
import { topicsOf } from './eve/loop-match'
import { isDepartureCleanName } from './breezeway'
import { isTaskDone } from './task-categories'
import { metasFor, saveMeta, metaOf } from './gm-todo'
import { emptyMeta, eveEligible, isKey, type Given, type Meta, type Proof } from './gm-todo-rules'
import { KEEP, givenVerdict, glitchVerdict, mailVerdict, quietVerdict, resultVerdict, rowVerdict, sameUnitVerdict, taskVerdict, threadVerdict, type MailFact, type SlackLine, type TaskFact, type Verdict } from './gm-check-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const nowIso = () => new Date().toISOString()
export const CHECK_KEY = 'gm_check'                 // { at, by, looked, closed, asked, problems } of the last run
export const CHECK_BY = 'Hourly check'
/** The desk's own version log: "Claude…" so the mail sorter never learns from it as if Jon had closed the row. */
const DESK_BY = 'Claude (hourly check)'
const RUN_MS = 210_000                              // stop starting new rows after this; the next hour takes the rest
export type CheckResult = { ok: true; looked: number; closed: number; asked: number; left: number; problems: string[]; rows?: { key: string; go: string; line: string }[] } | { ok: false; error: string }

const migrated = async () => !(await supabaseAdmin().from('gm_todo_meta').select('looks_done').limit(1)).error
async function each<T>(xs: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) await fn(xs[i++]) }))
}
type M = { source: string; id: string }
const membersOf = (it: { source: string; id: string; also: M[] }): M[] => [{ source: it.source, id: it.id }, ...it.also.map(m => ({ source: m.source, id: m.id }))]

// ── Facts ────────────────────────────────────────────────────────────────────────────────────────────────────────
const TASK_COLS = 'id,name,status,finished_at,finished_by_name'
/** A task as Breezeway has it now; who and when come from the mirror, which is at most half an hour behind. */
async function taskFact(id: string): Promise<TaskFact> {
  const [live, m] = await Promise.all([liveTask(id), supabaseAdmin().from('breezeway_tasks_sync').select(TASK_COLS).eq('id', id).maybeSingle()])
  const row = m.data as any
  return { id, name: str(live.name || row?.name) || 'task ' + id, state: live.state, finishedAt: row?.finished_at ? str(row.finished_at) : null, by: str(row?.finished_by_name) || null }
}

type Ctx = {
  now: Date; today: string; problems: Set<string>
  loops: Map<string, any>; desk: Map<string, any>; names: Map<string, string>
  mail: { token: string; priv: ReturnType<typeof cleanPrivateList> } | null
}
const note = (c: Ctx, what: string) => { c.problems.add(what) }

async function loopVerdict(c: Ctx, id: string): Promise<Verdict> {
  const l = c.loops.get(id)
  if (!l) return KEEP
  const db = supabaseAdmin(), since = str(l.first_seen)
  const own = loopTask({ taskId: str(l.taskId), matchedBy: str(l.matchedBy) })
  const guess = own || (/^\d{6,12}$/.test(str(l.taskId)) ? str(l.taskId) : '')
  let state = ''
  if (guess) {
    const t = await taskFact(guess)
    if (t.state === 'unread') note(c, 'Breezeway did not answer for some tasks')
    state = t.state
    const v = taskVerdict(t, { sure: !!own, since, now: c.now })
    if (v.go !== 'keep') return v
  }
  if (/^\d+$/.test(str(l.glitchId))) {
    const { data: g } = await db.from('glitches').select('id,status,closed_at').eq('id', str(l.glitchId)).maybeSingle()
    const v = g ? glitchVerdict(str((g as any).id), str((g as any).status), (g as any).closed_at ? str((g as any).closed_at) : null, c.now) : KEEP
    if (v.go !== 'keep') return v
  }
  // Its own thread in Slack. A read that fails is said on the board, never taken as an answer.
  const { slackGet } = await import('./slack')
  const root = str(l.thread_ts || l.msg_ts)
  const r = await slackGet('conversations.replies', { channel: str(l.channel), ts: root, limit: '100' }).catch(() => null)
  if (!r?.ok) { if (r?.error !== 'thread_not_found') { note(c, 'Slack did not answer for some messages'); return KEEP } }
  else {
    const lines: SlackLine[] = ((r.messages || []) as any[]).map(m => ({ user: m.user || null, name: c.names.get(str(m.user)) || '', text: maskSecrets(str(m.text)), ts: str(m.ts), bot: !!(m.bot_id || m.subtype === 'bot_message' || !m.user) }))
    const link = `https://slack.com/archives/${str(l.channel)}/p${str(l.msg_ts).replace('.', '')}`
    const v = threadVerdict(lines, { channel: str(l.channel), root: str(l.msg_ts), owner: str(l.owner_slack) || null, link, now: c.now })
    if (v.go !== 'keep') return v
  }
  // Another finished task on the unit about the same thing, unless its own task is known and still open.
  if (l.kind === 'problem' && l.listing_id && !(own && (state === 'open' || state === 'running'))) {
    const topics = topicsOf(str(l.summary))
    if (topics.length) {
      const { data } = await db.from('breezeway_tasks_sync').select(TASK_COLS + ',description:raw->>description').eq('reference_property_id', str(l.listing_id)).gt('finished_at', since).order('finished_at', { ascending: false }).limit(30)
      const tasks = ((data || []) as any[]).filter(t => isTaskDone(t.status, t.finished_at) && !/inspection/i.test(str(t.name)))
        .map(t => ({ id: str(t.id), name: str(t.name), state: 'done' as const, finishedAt: str(t.finished_at), by: str(t.finished_by_name) || null, topics: isDepartureCleanName(str(t.name)) || /turnover/i.test(str(t.name)) ? ['clean'] : topicsOf(str(t.name) + ' ' + str(t.description)) }))   // a turnover settles only a cleaning report
      const v = sameUnitVerdict(tasks, topics, since, c.now)
      if (v.go !== 'keep') return v
    }
  }
  return quietVerdict({ id, lastSeen: str(l.last_seen || since), urgent: !!l.urgent, followed: state === 'open' || state === 'running' || state === 'unread' }, `https://slack.com/archives/${str(l.channel)}/p${str(l.msg_ts).replace('.', '')}`, c.now)
}

async function deskVerdict(c: Ctx, id: string): Promise<Verdict> {
  const d = c.desk.get(id)
  if (!d || !c.mail || !str(d.source_key).startsWith('gmail:')) return KEEP
  const threadId = str(d.source_key).slice(6)
  const r = await gmailGet(c.mail.token, '/threads/' + encodeURIComponent(threadId) + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject')
  if (!r.ok) { if (r.status !== 404) note(c, 'Gmail did not answer for some emails'); return KEEP }
  const raw = ((r.data?.messages || []) as any[])
  // The private list may have grown since the row was made: a match on any message leaves the row alone.
  const subject = raw.length ? hdr(raw[0], 'Subject') : ''
  if (raw.some(m => isPrivateMail(hdr(m, 'From'), subject, c.mail!.priv))) return KEEP
  const msgs: MailFact[] = raw.map(m => ({ id: str(m.id), at: Number(m.internalDate) || 0, sent: (m.labelIds || []).includes('SENT'), draft: (m.labelIds || []).includes('DRAFT') }))
  const draft = d.draft && typeof d.draft === 'object' ? d.draft : null
  return mailVerdict(msgs, { threadId, replyWritten: d.kind === 'email' && !!str(draft?.body).trim() && !!draft?.at, draftAt: draft?.at ? str(draft.at) : null, due: d.due ? str(d.due).slice(0, 10) : null, waiting: d.bucket === 'waiting', readTo: d.last_msg_at ? str(d.last_msg_at) : null }, d.link ? str(d.link) : null, c.today, c.now)
}

async function askVerdict(c: Ctx, id: string): Promise<{ v: Verdict; needs: boolean }> {
  const db = supabaseAdmin()
  const { data: t } = await db.from('agent_desk_tasks').select('id,agent,state,created_at').eq('id', id).maybeSingle()
  if (!t) return { v: KEEP, needs: false }
  const { data: e } = await db.from('agent_desk_events').select('id,title,at').eq('task_id', id).eq('kind', 'result').order('at', { ascending: false }).limit(1)
  const ev = ((e || []) as any[])[0]
  return { v: resultVerdict(ev ? { id: str(ev.id), title: maskSecrets(str(ev.title)), at: str(ev.at) } : null, agentName(str((t as any).agent)) || 'The agent', str((t as any).created_at), c.now), needs: (t as any).state === 'needs' }
}

// ── The run ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** `dry` reads everything and writes nothing: it returns what it would do. */
export async function runCheck(opts: { by: string; dry?: boolean }): Promise<CheckResult> {
  const started = Date.now(), db = supabaseAdmin(), email = ownerEmail()
  if (!opts.dry && !(await migrated())) return { ok: false, error: 'The hourly check needs migration 268.' }
  const b = await readBoard(email)
  const flat = (b.items as BoardItem[]).flatMap(i => (i.kids?.length ? i.kids : [i])).filter(i => isKey(i.key) && !i.title.startsWith(LEGAL_PREFIX))
  const legal = await readLegalIds(() => db.from('app_settings').select('value').eq('key', LEGAL_IDS_KEY).limit(1))
  if (!legal) return { ok: false, error: 'The legal list could not be read, so nothing was checked.' }
  const deskIds = Array.from(new Set(flat.flatMap(r => membersOf(r).filter(m => m.source === 'desk').map(m => m.id)))).filter(id => !legal.has(id.toLowerCase()))
  const desk = new Map<string, any>(), priv = new Set<string>()
  for (let i = 0; i < deskIds.length; i += 200) {
    const p = await db.from('gm_desk_items').select('id').in('id', deskIds.slice(i, i + 200)).eq('private', true)
    if (p.error) return { ok: false, error: 'Private emails could not be told apart, so nothing was checked.' }
    for (const r of (p.data || []) as any[]) priv.add(str(r.id))
    const d = await db.from('gm_desk_items').select('id,kind,bucket,source_key,draft,due,amount,link,last_msg_at').in('id', deskIds.slice(i, i + 200)).eq('private', false)
    if (d.error) return { ok: false, error: 'The email desk could not be read.' }
    for (const r of (d.data || []) as any[]) desk.set(str(r.id), r)
  }
  const rows = eveEligible(flat, priv, legal)
  const c: Ctx = { now: new Date(), today: etDay(), problems: new Set(), loops: new Map(), desk, names: new Map(), mail: null }

  const loopIds = rows.flatMap(r => membersOf(r).filter(m => m.source === 'loop').map(m => m.id))
  for (let i = 0; i < loopIds.length; i += 200) {
    const { data } = await db.from('eve_slack_items').select('id,kind,summary,channel,msg_ts,thread_ts,owner_slack,listing_id,first_seen,last_seen,urgent,taskId:evidence->>taskId,matchedBy:evidence->>matchedBy,glitchId:evidence->>glitchId').in('id', loopIds.slice(i, i + 200))
    for (const r of (data || []) as any[]) c.loops.set(str(r.id), r)
  }
  if (loopIds.length) { try { const { getDirectory } = await import('./slack'); for (const u of (await getDirectory()).users) c.names.set(u.id, u.name) } catch { /* names are a nicety */ } }
  // Email: only with the desk switched on, the private list readable and Jon's Google connected.
  try {
    const st = await deskState()
    const list = cleanPrivateList(await getSettingFresh<any>(PRIVATE_KEY, {}))
    const grant = await getGoogleReadGrant()
    if (st.on && privateListReady(list) && grant.email && grant.granted) {
      const t = await accessTokenFor(grant.email)
      if (t.token) c.mail = { token: t.token, priv: list }
    }
  } catch { /* said below */ }
  if (!c.mail && desk.size) note(c, 'Email could not be checked')

  const metas = opts.dry ? new Map<string, Meta>() : await metasFor(rows.map(r => r.key))
  let looked = 0, closed = 0, asked = 0, left = 0
  const seen: { key: string; go: string; line: string }[] = []
  await each(rows, 5, async it => {
    if (Date.now() - started > RUN_MS) { left++; return }
    try {
      looked++
      const meta = metas.get(it.key) || emptyMeta(it.key)
      let needs = false
      const vs: Verdict[] = []
      for (const m of membersOf(it)) {
        if (m.source === 'loop') vs.push(await loopVerdict(c, m.id))
        else if (m.source === 'desk') vs.push(await deskVerdict(c, m.id))
        else if (m.source === 'task') { const a = await askVerdict(c, m.id); needs = needs || a.needs; vs.push(a.v) }
        else vs.push(KEEP)     // Jon's own card: nothing outside says it is done, except its agent's ask above
      }
      const money = it.area === 'Money' || meta.area === 'Money' || membersOf(it).some(m => m.source === 'desk' && (desk.get(m.id)?.kind === 'bill' || desk.get(m.id)?.amount != null))
      const v = rowVerdict(vs, givenVerdict(meta.given, c.now), { money, needsJon: needs, repeats: !!meta.repeat, openSubtasks: meta.subtasks.some(s => !s.done), kept: meta.kept })
      if (v.go !== 'keep') seen.push({ key: it.key, go: v.go, line: v.proof.line })
      if (v.go === 'close') { closed++; if (!opts.dry && !(await closeRow(it, meta, v.proof))) { closed--; note(c, 'A finished item did not close; it will be tried again') } }
      else if (v.go === 'ask') { asked++; if (!opts.dry) await setLooksDone(meta, v.proof) }
      else if (meta.looks_done && !opts.dry && !c.problems.size) await setLooksDone(meta, null)   // they wrote again, or it was reopened: the hint goes
    } catch { note(c, 'One item could not be checked') }
  })
  const problems = Array.from(c.problems)
  if (!opts.dry) await setSetting(CHECK_KEY, { at: nowIso(), by: opts.by, looked, closed, asked, left, problems }, opts.by)
  return { ok: true, looked, closed, asked, left, problems, ...(opts.dry ? { rows: seen } : {}) }
}

/** The hint for Jon, or no hint. Never touches a field he set. */
async function setLooksDone(meta: Meta, p: Proof | null): Promise<void> {
  if ((meta.looks_done?.ref || '') === (p?.ref || '')) return
  const next = { ...meta, looks_done: p }
  await saveMeta(meta, next, [], CHECK_BY, { looks_done: p })
}

type RowLike = { key: string; source: string; id: string; title: string; also: M[] }
/** Close every member with the proof on record, then write the version that Undo reads. */
async function closeRow(it: RowLike, meta: Meta, p: Proof): Promise<boolean> {
  const members = membersOf(it)
  // The record first: a close with no record would have no Undo.
  const change = { field: 'closed', before: null, after: { title: it.title.slice(0, 200), members, proof: p } }
  const s = await saveMeta(meta, { ...meta, looks_done: null }, [change], CHECK_BY, { looks_done: null })
  if (!s.ok) return false
  const r = await doneItem(ownerEmail(), members, DESK_BY, 'Hourly check: ' + p.line)
  if (r.ok) return true
  // Nothing half closed stays: what did close opens again, and the record is marked undone.
  await reopenItem(ownerEmail(), members, DESK_BY).catch(() => {})
  await supabaseAdmin().from('gm_todo_versions').update({ undone_at: nowIso(), undone_by: CHECK_BY }).eq('key', it.key).eq('by', CHECK_BY).is('undone_at', null)
  return false
}

type Res<T = {}> = ({ ok: true } & T) | { ok: false; error: string; status?: number }
/** "Not done": the hint goes and that proof is never used on this row again. */
export async function notDone(key: unknown): Promise<Res> {
  if (!isKey(key)) return { ok: false, error: 'Bad item.', status: 400 }
  const meta = await metaOf(key)
  if (!meta.looks_done) return { ok: true }
  const kept = [...meta.kept.filter(k => k !== meta.looks_done!.ref), meta.looks_done.ref].slice(-50)
  const s = await saveMeta(meta, { ...meta, looks_done: null, kept }, [], 'Jon', { looks_done: null, kept })
  return s.ok ? { ok: true } : s
}

/** Undo of a close by the hourly check: every member opens again and the proof is not used again. */
export async function undoClose(versionId: unknown): Promise<Res> {
  const id = Number(versionId)
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: 'Bad change id.', status: 400 }
  const db = supabaseAdmin()
  const { data: v, error } = await db.from('gm_todo_versions').select('id,key,by,changes,undone_at').eq('id', id).maybeSingle()
  if (error || !v) return { ok: false, error: 'That change is gone.' }
  if ((v as any).undone_at) return { ok: false, error: 'That was already undone.' }
  const ch = ((v as any).changes || []).find((x: any) => x?.field === 'closed')?.after
  if ((v as any).by !== CHECK_BY || !Array.isArray(ch?.members)) return { ok: false, error: 'That change cannot be undone here.' }
  const meta = await metaOf(str((v as any).key))
  // The answer is saved before the row opens, so the next run cannot close it again on the same proof.
  const kept = [...meta.kept, str(ch.proof?.ref)].filter(Boolean).slice(-50)
  const given: Given | null = meta.given ? { ...meta.given, reply: null } : null
  const s = await saveMeta(meta, { ...meta, kept, given }, [], 'Jon', { kept, given })
  if (!s.ok) return s
  const r = await reopenItem(ownerEmail(), ch.members.map((m: any) => ({ source: str(m?.source), id: str(m?.id) })))
  if (!r.ok) return r
  await db.from('gm_todo_versions').update({ undone_at: nowIso(), undone_by: 'Jon' }).eq('id', id).is('undone_at', null)
  return { ok: true }
}

// ── What closed today ────────────────────────────────────────────────────────────────────────────────────────────
export type ClosedRow = { id: string; title: string; line: string; at: string; who: 'check' | 'slack' | 'you' | 'agent'; by: string; undo: { version: number } | { members: M[] } | null }
/** Done today, newest first: what the check closed (with its proof), what the Slack watch closed, and what Jon closed. */
export async function closedToday(boardId: string | null): Promise<ClosedRow[]> {
  const db = supabaseAdmin(), today = etDay(), since = new Date(Date.now() - 26 * 3600_000).toISOString()
  const isToday = (at: unknown) => !!at && etDay(new Date(str(at))) === today
  const [vs, loops, log, tasks, cards] = await Promise.all([
    db.from('gm_todo_versions').select('id,key,at,changes').eq('by', CHECK_BY).is('undone_at', null).gte('at', since).order('id', { ascending: false }).limit(200),
    db.from('eve_slack_items').select('id,summary,closed_reason,closed_at').eq('status', 'closed').gte('closed_at', since).order('closed_at', { ascending: false }).limit(200),
    db.from('gm_desk_log').select('id,at,item_id,title,outcome,by').is('undone_at', null).gte('at', since).order('at', { ascending: false }).limit(200),
    db.from('agent_desk_tasks').select('id,title,agent,done_at').eq('state', 'done').gte('done_at', since).order('done_at', { ascending: false }).limit(200),
    boardId ? db.from('board_cards').select('id,title,done_at,done_by,thread_id,agent_task').eq('board_id', boardId).eq('done', true).gte('done_at', since).limit(200) : Promise.resolve({ data: [] as any[] }),
  ])
  const out: ClosedRow[] = [], used = new Set<string>()
  for (const v of ((vs.data || []) as any[])) {
    const ch = (v.changes || []).find((x: any) => x?.field === 'closed')?.after
    if (!ch) continue
    for (const m of ch.members || []) used.add(str(m.source) + ':' + str(m.id))
    if (isToday(v.at)) out.push({ id: 'v' + v.id, title: str(ch.title), line: str(ch.proof?.line), at: str(v.at), who: 'check', by: CHECK_BY, undo: { version: Number(v.id) } })
  }
  for (const l of ((loops.data || []) as any[])) {
    if (used.has('loop:' + l.id) || !isToday(l.closed_at)) continue
    const mine = /^Jon marked/.test(str(l.closed_reason))
    out.push({ id: 'l' + l.id, title: maskSecrets(str(l.summary)), line: mine ? '' : maskSecrets(str(l.closed_reason)), at: str(l.closed_at), who: mine ? 'you' : 'slack', by: mine ? 'You' : 'Slack watch', undo: { members: [{ source: 'loop', id: str(l.id) }] } })
  }
  for (const d of ((log.data || []) as any[])) {
    if (used.has('desk:' + d.item_id) || !isToday(d.at)) continue
    const auto = /^(Claude|Sorter)/.test(str(d.by))
    out.push({ id: 'd' + d.id, title: str(d.title), line: str(d.outcome), at: str(d.at), who: auto ? 'check' : 'you', by: auto ? 'Email desk' : 'You', undo: null })
  }
  const cardTasks = new Set<string>()
  for (const k of ((cards.data || []) as any[])) {
    const t = str(k.agent_task) || (str(k.thread_id).startsWith('agent:') ? str(k.thread_id).slice(6) : '')
    if (t) cardTasks.add(t)
    if (used.has('card:' + k.id) || !isToday(k.done_at)) continue
    const agent = str(k.done_by) === 'agent desk'
    out.push({ id: 'c' + k.id, title: str(k.title), line: '', at: str(k.done_at), who: agent ? 'agent' : 'you', by: agent ? 'Agent' : 'You', undo: null })
  }
  for (const t of ((tasks.data || []) as any[])) {
    if (used.has('task:' + t.id) || cardTasks.has(str(t.id)) || !isToday(t.done_at)) continue
    out.push({ id: 't' + t.id, title: maskSecrets(str(t.title)), line: '', at: str(t.done_at), who: 'agent', by: agentName(str(t.agent)) || 'Agent', undo: null })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 150)
}

/** What the board shows besides its rows: the last check, what closed today and the team list. */
export async function boardExtras(email: string) {
  const { teamList } = await import('./gm-give')
  const [check, team, on, mine] = await Promise.all([
    getSettingFresh<any>(CHECK_KEY, null).catch(() => null), teamList().catch(() => []), migrated().catch(() => false), myBoards(email).catch(() => null),
  ])
  const closed = await closedToday(mine?.personal?.id || null).catch(() => [] as ClosedRow[])
  return { check: check?.at ? { at: str(check.at), looked: Number(check.looked) || 0, closed: Number(check.closed) || 0, asked: Number(check.asked) || 0, left: Number(check.left) || 0, problems: Array.isArray(check.problems) ? check.problems.map(str) : [] } : null, team, closed, checkOff: !on }
}
