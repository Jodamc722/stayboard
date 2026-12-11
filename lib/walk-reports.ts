// WALK REPORTS — what a finished property-program task tells the owners (Jon, 2026-11-02, the Eden
// exterior walk: "create it as a Breezeway task; once it's done it sends a report to the owners").
//
// A program on the Upkeep page (lib/site-programs) can carry report settings. When one of its
// tasks is finished in Breezeway — the webhook hears it, and the cron sweeps for anything the
// webhook missed — this file:
//   1. reads the task's checklist answers (GET /task/{id}/requirements), its comments and photos;
//   2. files a report with its own unguessable link (/walks/<code>): every line pass / issue /
//      not done, each issue with its photo and note, and what is still open from earlier walks;
//   3. raises one maintenance task per issue, the photo and note in its description — through
//      createBreezewayTask, so the same open issue tomorrow moves the task rather than duplicating it;
//   4. writes the owners their letter (lib/walk-letter: the one checklist, nothing else) to the
//      owners of the place (guesty_owners) and the owner-side addresses on the program, on every
//      walk or only when something failed, as the program says; Monday brings the week's roll-up.
//
// ONE WALK A WEEK, ONE LETTER A WEEK (Jon, 2026-12-03: "just take it from that one inspection that we
// created and generate the email each week"). Five weeks of Eden walks produced no letter, because
// the letter waited on a task being FINISHED and the walks were filled in and never finished: two
// were walked on a task somebody made by hand from the checklist, which this file did not know as
// the program's. So: a task named for the program's template is the program's walk (programForWalk),
// and a weekly walk nobody finished is looked at two days after its day (weeklyWalkCheck). Enough
// lines answered and the letter is drafted from it as it stands; otherwise the reviewers get one note
// that there is no walk this week. Either way a week no longer passes in silence.
//
// STORAGE: the walk_reports table (migration 168). Until that migration has been run the same
// rows live in app_settings (walk_report:<code> + walk_reports_index), so nothing waits on SQL.
import 'server-only'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, setSetting } from './app-settings'
import { bzApi, breezewayConfigured, createBreezewayTask, listBreezewayComments, retrieveBreezewayTask } from './breezeway'
import { loadPrograms, programForTask, reportOf, buildingKey, onDays, ymdET, bareName, type Program, type Place } from './site-programs'
import { letterHtml, goodOrder, reviewFlags, docFromLetter, cleanDoc, namedForTemplate, weekStart, weekVerdict, type LetterSign, type Letter, type LetterDoc } from './walk-letter'
import { noCodes, maskAnswer } from './briefs/field-recap'
import { flaggedLines, fallbackPlain, mergeWalk, listView, saveIssue, type Issue } from './walk-issues-rules'
import { loadIssues, saveIssues, issuesView, taskStates, writePlain, todayET } from './walk-issues'
import { LIGHTHOUSE_BCC } from './owner-mail'
import { DEFAULT_GM } from './owner-onboard'
import { isTaskDone, isTaskGone } from './task-categories'
import { sendGmail, draftGmail, draftStatus, updateGmailDraft } from './gmail-send'
import { sendResendEmail } from './resend-send'
import { recordRun } from './automation-runs'
import { taskCreatorOn } from './task-creators'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const APP = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
const SETTINGS_KEY = 'walk_reports'          // { fromEmail?, cc?: string[], weeklySent?: { [programId]: 'YYYY-MM-DD' } }
const INDEX_KEY = 'walk_reports_index'       // fallback store: { rows: IndexRow[] }
const DEFAULT_FROM = 'jon@stay-hospitality.com'
const CARRY_DAYS = 45

export type WalkItem = {
  section: string; action: string; type: string; response: string; note: string; photos: string[]; photoRequired: boolean
  state: 'pass' | 'issue' | 'open'
}
export type FixTask = { taskId: string; name: string; action: string; note: string; photos: string[]; raisedOn: string }
export type WalkReport = {
  code: string; programId: string; programName: string; place: string; placeId: string | null
  taskId: string; taskName: string; homeId: number | null
  scheduledDate: string; startedAt: string | null; finishedAt: string | null; finishedBy: string; minutes: number | null
  items: WalkItem[]; passed: number; issues: number; open: number
  comments: { body: string; at: string }[]; photos: string[]; reportUrl: string
  fixTasks: FixTask[]
  carried: (FixTask & { code: string; date: string })[]
  emailedAt: string | null; emailedTo: string[]; emailError: string | null
  /** Approval flow: the Gmail draft to the owners waiting in the Lighthouse mailbox (null once sent or if none). */
  draftId?: string | null; draftTo?: string[]; draftedAt?: string | null; draftSentAt?: string | null
  /** Filed from a walk nobody marked finished in Breezeway (the weekly check, or a person asking for it as it stands). */
  unfinished?: boolean
  /**
   * The walk in plain words (lib/walk-issues): who wrote them ('ai', or 'own words' and why), the
   * items this walk added to the place's list, the open items it saw again, and what the walker
   * said was put right. The letter is written from these and the list.
   */
  plain?: { by: string; why?: string; fresh: string[]; seenAgain: string[]; fixed: { title: string; detail: string }[] }
  /** The letter as a person last saved it on the editor page (lib/walk-letter LetterDoc). Absent = written from the list each time. */
  letter?: LetterDoc
  createdAt: string
}
export type IndexRow = { code: string; programId: string; taskId: string; date: string; finishedAt: string | null; finishedBy: string; passed: number; issues: number; open: number; place: string; mail: 'sent' | 'draft' | 'none' }

const mailState = (r: Pick<WalkReport, 'emailedAt' | 'draftId' | 'draftSentAt'>): IndexRow['mail'] => (r.emailedAt || r.draftSentAt ? 'sent' : r.draftId ? 'draft' : 'none')
const toIndex = (r: WalkReport): IndexRow => ({ code: r.code, programId: r.programId, taskId: r.taskId, date: r.scheduledDate, finishedAt: r.finishedAt, finishedBy: r.finishedBy, passed: r.passed, issues: r.issues, open: r.open, place: r.place, mail: mailState(r) })

// ── storage ──────────────────────────────────────────────────────────────────────────────────────

const noTable = (e: any) => /relation .* does not exist|42P01|schema cache|could not find the table/i.test(str(e?.message || e?.details || e))

export async function saveReport(r: WalkReport): Promise<void> {
  const row = {
    code: r.code, program_id: r.programId, program_name: r.programName, place: r.place, task_id: r.taskId, home_id: r.homeId,
    scheduled_date: r.scheduledDate || null, finished_at: r.finishedAt, finished_by: r.finishedBy || null,
    passed: r.passed, issues: r.issues, open_items: r.open, emailed_at: r.emailedAt, report: r, updated_at: new Date().toISOString(),
  }
  try {
    const { error } = await supabaseAdmin().from('walk_reports').upsert(row, { onConflict: 'code' })
    if (!error) return
    if (!noTable(error)) throw new Error(error.message)
  } catch (e: any) { if (!noTable(e)) throw e }
  // No table yet: app_settings.
  await setSetting('walk_report:' + r.code, r, 'walk-reports')
  const idx = await getSetting<{ rows: IndexRow[] }>(INDEX_KEY, { rows: [] })
  const rows = (Array.isArray(idx?.rows) ? idx.rows : []).filter(x => x.code !== r.code).concat([toIndex(r)])
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 400)
  await setSetting(INDEX_KEY, { rows }, 'walk-reports')
}

export async function getReport(code: string): Promise<WalkReport | null> {
  const c = str(code).trim()
  if (!/^[0-9a-f]{12,32}$/i.test(c)) return null
  try {
    const { data, error } = await supabaseAdmin().from('walk_reports').select('report').eq('code', c).limit(1)
    if (!error && data && data[0] && (data[0] as any).report) return (data[0] as any).report as WalkReport
    if (error && !noTable(error)) return null
  } catch { /* fall through */ }
  return getSetting<WalkReport | null>('walk_report:' + c, null)
}

/** Newest first. `since` is a YYYY-MM-DD scheduled date. */
export async function listReports(opts: { programId?: string; since?: string; limit?: number } = {}): Promise<IndexRow[]> {
  const limit = Math.max(1, Math.min(opts.limit || 30, 400))
  try {
    let q = supabaseAdmin().from('walk_reports').select('code, program_id, task_id, scheduled_date, finished_at, finished_by, passed, issues, open_items, place, emailed_at, report->draftId, report->draftSentAt')
    if (opts.programId) q = q.eq('program_id', opts.programId)
    if (opts.since) q = q.gte('scheduled_date', opts.since)
    const { data, error } = await q.order('scheduled_date', { ascending: false }).order('finished_at', { ascending: false }).limit(limit)
    if (!error) return ((data || []) as any[]).map(x => ({ code: str(x.code), programId: str(x.program_id), taskId: str(x.task_id), date: str(x.scheduled_date), finishedAt: x.finished_at || null, finishedBy: str(x.finished_by), passed: Number(x.passed) || 0, issues: Number(x.issues) || 0, open: Number(x.open_items) || 0, place: str(x.place), mail: mailState({ emailedAt: x.emailed_at || null, draftId: x.draftId || null, draftSentAt: x.draftSentAt || null }) }))
    if (!noTable(error)) return []
  } catch { /* fall through */ }
  const idx = await getSetting<{ rows: IndexRow[] }>(INDEX_KEY, { rows: [] })
  return (Array.isArray(idx?.rows) ? idx.rows : []).filter(x => (!opts.programId || x.programId === opts.programId) && (!opts.since || x.date >= opts.since)).slice(0, limit)
}

export async function reportForTask(taskId: string): Promise<IndexRow | null> {
  const id = str(taskId)
  try {
    const { data, error } = await supabaseAdmin().from('walk_reports').select('code, program_id, task_id, scheduled_date, finished_at, finished_by, passed, issues, open_items, place, emailed_at').eq('task_id', id).limit(1)
    if (!error) { const x: any = (data || [])[0]; return x ? { code: str(x.code), programId: str(x.program_id), taskId: id, date: str(x.scheduled_date), finishedAt: x.finished_at || null, finishedBy: str(x.finished_by), passed: Number(x.passed) || 0, issues: Number(x.issues) || 0, open: Number(x.open_items) || 0, place: str(x.place), mail: x.emailed_at ? 'sent' : 'none' } : null }
    if (!noTable(error)) return null
  } catch { /* fall through */ }
  const idx = await getSetting<{ rows: IndexRow[] }>(INDEX_KEY, { rows: [] })
  return (Array.isArray(idx?.rows) ? idx.rows : []).find(x => x.taskId === id) || null
}

// ── reading the task ─────────────────────────────────────────────────────────────────────────────

function photoUrls(v: any): string[] {
  const arr = Array.isArray(v) ? v : v ? [v] : []
  return arr.map((x: any) => (typeof x === 'string' ? x : str(x?.url || x?.file_url || x?.image_url || x?.photo_url || x?.src || x?.path))).filter(u => /^https?:\/\//i.test(u)).slice(0, 12)
}

const YES = /^(yes|y|true|pass|passed|ok|good|done|complete|completed|si|sí|1)$/i
const NO = /^(no|n|false|fail|failed|issue|bad|problem|0)$/i

/** One checklist line, judged: a "no" is an issue; a photo line with a photo passed; nothing answered is open. */
export function judgeItem(q: any): WalkItem {
  const action = (Array.isArray(q?.action) ? q.action.join(' ') : str(q?.action)).replace(/\s+/g, ' ').trim()
  const response = maskAnswer(action + ' ' + str(q?.section_name || q?.section), str(q?.response ?? q?.value ?? q?.answer).trim())
  const type = str(q?.type_requirement || q?.type).toLowerCase()
  // Door codes never leave in a walk letter (Vic 12-11): crew text goes through the Field Run mask.
  const note = noCodes(str(q?.note || q?.comment).trim())
  const photos = photoUrls(q?.photos)
  let state: WalkItem['state'] = 'open'
  if (NO.test(response)) state = 'issue'
  else if (YES.test(response)) state = 'pass'
  else if (/photo|image|picture/.test(type)) state = photos.length ? 'pass' : 'open'
  else if (/rating|score|number/.test(type) && /^\d+(\.\d+)?$/.test(response)) state = Number(response) <= 2 ? 'issue' : 'pass'
  else if (response) state = /\b(issue|problem|broken|leak|damage|missing|not working|fail)/i.test(response) ? 'issue' : 'pass'
  else if (note && !photos.length) state = 'open'
  return { section: str(q?.section_name || q?.section).replace(/\s+/g, ' ').trim(), action, type, response, note, photos, photoRequired: !!q?.photo_required, state }
}

async function requirements(taskId: string): Promise<WalkItem[]> {
  const r = await bzApi('/task/' + encodeURIComponent(taskId) + '/requirements')
  const rows = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.results) ? r.data.results : Array.isArray(r.data?.data) ? r.data.data : []
  return r.ok ? (rows as any[]).map(judgeItem).filter(x => x.action || x.photos.length) : []
}

/** The owners of a place's units, by email — the building's listings, then guesty_owners over them. */
export async function ownerEmailsFor(place: Place | null): Promise<string[]> {
  if (!place) return []
  const db = supabaseAdmin()
  const { data: ls } = await db.from('guesty_listings').select('id,nickname,title,building,active:raw->>active').limit(3000)
  const key = place.ref.toLowerCase()
  const ids = ((ls || []) as any[]).filter(l => String(l.active) !== 'false')
    .filter(l => place.kind === 'unit' ? str(l.id) === place.ref : buildingKey(str(l.building), str(l.nickname || l.title)).toLowerCase() === key)
    .map(l => str(l.id))
  if (!ids.length) return []
  const { data: owners } = await db.from('guesty_owners').select('email, listing_ids').overlaps('listing_ids', ids).limit(200)
  const out = new Set<string>()
  for (const o of (owners || []) as any[]) { const e = str(o.email).trim().toLowerCase(); if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) out.add(e) }
  return Array.from(out)
}

const fmtDate = (ymd: string) => { const d = new Date(ymd + 'T12:00:00Z'); return isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) }
const fmtTime = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) }
const esc = (s: any) => str(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Everyone on the owners' side the letter is addressed to: the Guesty owners of the place, and the program's own owner-side addresses. */
async function ownerSide(rep: ReturnType<typeof reportOf>, place: Place | null): Promise<string[]> {
  const owners = rep.owners ? await ownerEmailsFor(place).catch(() => [] as string[]) : []
  return Array.from(new Set(owners.concat(rep.also || [])))
}
const isOurs = (e: string) => /@(stay-hospitality\.com|staysoflo\.com)$/i.test(e)
/** The Lighthouse address rides blind on anything that reaches an owner, so the conversation shows on their page (lib/owner-mail). */
const blind = (to: string[]) => (to.some(e => !isOurs(e)) ? [LIGHTHOUSE_BCC] : [])
const SIGN: LetterSign = { first: DEFAULT_GM.name.split(' ')[0], lines: [DEFAULT_GM.name, DEFAULT_GM.role + ' · Stay Hospitality', [DEFAULT_GM.phone, DEFAULT_GM.email].filter(Boolean).join(' | '), 'stay-hospitality.com'] }

/**
 * Which reporting program a task is a walk of. The program's own tasks carry its title ("Eden:
 * Exterior walk"); a walk somebody made by hand from the same checklist carries the template's name
 * ("Eden Walk Weekly 1.0") and is the same walk, so it is matched too, for programs that report.
 */
export function programForWalk(task: any, programs: Program[]): { program: Program; place: Place | null } | null {
  const hit = programForTask(task?.name, programs)
  if (hit) return hit
  const name = bareName(task?.name)
  const p = programs.find(x => { const r = reportOf(x); return (r.mode !== 'off' || r.weekly) && !!x.templateName && namedForTemplate(name, x.templateName) })
  return p ? { program: p, place: p.places.length === 1 ? p.places[0] : null } : null
}

// ── building one report ──────────────────────────────────────────────────────────────────────────

/**
 * Turn a finished Breezeway task into a report, file it, raise the fix tasks and email the owners.
 * Idempotent per task: a task that already has a report is left alone. `task` is the raw Breezeway
 * task object (the webhook's re-fetched copy, or a breezeway_tasks_sync row's `raw`).
 */
export async function walkReportForTask(task: any, opts: { force?: boolean; programs?: Program[]; asIs?: boolean; noFix?: boolean } = {}): Promise<{ ok: boolean; code?: string; skipped?: string; error?: string }> {
  try {
    const id = str(task?.id)
    if (!id) return { ok: false, skipped: 'no task id' }
    const status = str(task?.type_task_status?.code || task?.status?.code || task?.status)
    const finished = isTaskDone(status, task?.finished_at) && !isTaskGone(status)
    // AS IT STANDS: the weekly check, or a person on the Upkeep page, files a walk nobody finished.
    if (!finished && !opts.asIs) return { ok: false, skipped: 'not finished' }
    const programs = opts.programs || await loadPrograms()
    const hit = programForWalk(task, programs)
    if (!hit) return { ok: false, skipped: 'not a program task' }
    const { program, place } = hit
    const rep = reportOf(program)
    if (rep.mode === 'off' && !rep.weekly) return { ok: false, skipped: 'program has no report' }
    if (!opts.force) { const had = await reportForTask(id); if (had) return { ok: true, code: had.code, skipped: 'already filed' } }
    if (!breezewayConfigured()) return { ok: false, error: 'Breezeway not configured' }

    // The task as Breezeway has it now — finished_by, times, photos — then its answers and comments.
    const cur = await retrieveBreezewayTask(id).catch(() => null)
    const t: any = cur && cur.ok && cur.data && (cur.data.task || cur.data).id != null ? (cur.data.task || cur.data) : task
    const [items, cmts] = await Promise.all([requirements(id).catch(() => [] as WalkItem[]), listBreezewayComments(id).catch(() => ({ ok: false, comments: [] as { body: string; at: string }[] }))])
    const passed = items.filter(x => x.state === 'pass').length, issues = items.filter(x => x.state === 'issue').length, open = items.filter(x => x.state === 'open').length
    const mins = (() => { const p = str(t?.total_time).split(':').map(Number); return p.length === 3 && p.every(n => Number.isFinite(n)) ? Math.round(p[0] * 60 + p[1] + p[2] / 60) : null })()
    if (!finished && !items.some(x => x.state !== 'open')) return { ok: false, skipped: 'nothing answered on the walk yet' }
    const scheduled = str(t?.scheduled_date).slice(0, 10) || (t?.finished_at ? ymdET(new Date(t.finished_at)) : ymdET(new Date()))
    const report: WalkReport = {
      code: randomBytes(8).toString('hex'), programId: program.id, programName: program.name, place: place ? place.label : str(t?.home?.name || ''), placeId: place ? place.id : null,
      taskId: id, taskName: str(t?.name), homeId: Number(t?.home_id ?? t?.home?.id) || null,
      scheduledDate: scheduled, startedAt: t?.started_at || null, finishedAt: t?.finished_at || (finished ? new Date().toISOString() : null),
      // A walk nobody finished has no "finished by", and its first assignee is not who walked it.
      finishedBy: str(t?.finished_by?.name || t?.finished_by?.full_name || (finished && Array.isArray(t?.assignments) && t.assignments[0] && (t.assignments[0].name || t.assignments[0].full_name)) || ''),
      minutes: finished ? mins : null, items, passed, issues, open, ...(finished ? {} : { unfinished: true }),
      comments: (cmts.comments || []).map(c => ({ body: c.body, at: c.at })).slice(0, 20), photos: photoUrls(t?.photos), reportUrl: str(t?.report_url || t?.task_report_url),
      fixTasks: [], carried: [], emailedAt: null, emailedTo: [], emailError: null, createdAt: new Date().toISOString(),
    }
    // THE SWITCH (Upkeep → Automations, lib/task-creators; on unless someone turned it off): off = the
    // report is still written and sent, but no maintenance task is raised from its failed lines.
    // The flagged lines are put into plain words and folded into the place's list of open items;
    // each new item gets its maintenance task there (fileIssues), unless the switch is off.
    await fileIssues(report, program, { noFix: opts.noFix }).catch(e => { report.plain = undefined; console.error('[walk-reports] items not filed', e?.message || e) })
    report.carried = await carriedIssues(program, report).catch(() => [])
    await saveReport(report)
    const wantMail = rep.mode === 'always' || (rep.mode === 'issues' && issues > 0)
    if (wantMail) {
      const owners = await ownerSide(rep, place)
      if (rep.review) {
        // Approval first: a Gmail draft to the owners, and the letter to the reviewers to read.
        const d = await draftForReview(report, owners, rep.to, rep.greeting || '')
        report.draftId = d.ok ? d.draftId || null : null; report.draftTo = d.ok ? d.to : []; report.draftedAt = d.ok ? new Date().toISOString() : null
        report.emailError = d.ok ? null : d.error || 'draft not created'
      } else {
        const sent = await emailReport(report, Array.from(new Set(owners.concat(rep.to))), rep.greeting || '')
        report.emailedAt = sent.ok ? new Date().toISOString() : null; report.emailedTo = sent.ok ? sent.to : []; report.emailError = sent.ok ? null : sent.error || 'not sent'
      }
      await saveReport(report)
    }
    recordRun({ name: 'walk-reports', ok: true, itemCount: issues, detail: { code: report.code, program: program.name, passed, issues, open, emailed: report.emailedTo.length, drafted: !!report.draftId, fixTasks: report.fixTasks.length, ...(finished ? {} : { unfinished: true }) } })
    return { ok: true, code: report.code }
  } catch (e: any) {
    const error = str(e?.message || e).slice(0, 300)
    recordRun({ name: 'walk-reports', ok: false, error })
    return { ok: false, error }
  }
}

/** One maintenance task for one item, at the walk's Breezeway home, in the item's plain words. */
async function raiseIssueTask(home: number, program: Program, it: Issue, from: string): Promise<FixTask | null> {
  const today = ymdET(new Date())
  const name = (program.name + ' fix: ' + it.title).slice(0, 110)
  const description = [
    it.detail, from,
    it.photos.length ? 'Photos: ' + it.photos.join(' ') : '',
    'Photograph the fix and finish this task; ownership sees it done on their list of open items.',
  ].filter(Boolean).join('\n')
  const res = await createBreezewayTask({
    home_id: home, name, type_department: 'maintenance', type_priority: /gate|rail|stair|wir|electric|hazard|leak/i.test(it.title + ' ' + it.detail) ? 'high' : 'normal',
    scheduled_date: today, description, template_id: null, ...(program.people.length ? { assignments: program.people.map(p => p.id) } : {}),
  }).catch(() => null)
  const taskId = res && res.ok && res.data ? str(res.data.id) : ''
  return taskId ? { taskId, name, action: it.title, note: it.detail, photos: it.photos, raisedOn: today } : null
}

/**
 * THE WALK INTO THE LIST. The flagged lines are written in plain words (one model call; the lines'
 * own words when there is no writer), folded into the place's open items, and each NEW item gets one
 * maintenance task (the walkFixTasks switch, on unless someone turned it off; `noFix` skips it for
 * one filing). Running it again for the same walk rewrites its items and raises nothing twice.
 */
async function fileIssues(report: WalkReport, program: Program, opts: { noFix?: boolean } = {}): Promise<void> {
  const rep = reportOf(program)
  const flagged = flaggedLines(report.items)
  const list = await loadIssues(program.id)
  const tasks = await taskStates(list.items.map(i => i.taskId)).catch(() => [])
  // What the writer may call "the same as": everything open that this walk did not itself add.
  const open = listView(list, tasks, todayET()).open.filter(i => i.reportCode.indexOf(report.code + ':') !== 0).map(i => ({ id: i.id, title: i.title, detail: i.detail }))
  const w = await writePlain({ programName: program.name, place: report.place, date: report.scheduledDate, facts: rep.facts || '', flagged, open })
  const m = mergeWalk(list, w.plain, flagged, { code: report.code, date: report.scheduledDate })
  const fix = report.fixTasks.slice()
  if (!opts.noFix && report.homeId && (await taskCreatorOn('walkFixTasks'))) {
    const from = 'Found on the ' + program.name + ' walk of ' + fmtDate(report.scheduledDate) + (report.finishedBy ? ' by ' + report.finishedBy : '') + '. Walk report: ' + APP() + '/walks/' + report.code
    for (const it of m.fresh.filter(i => !i.taskId && i.state === 'open').slice(0, 20)) {
      const t = await raiseIssueTask(report.homeId, program, it, from)
      if (t) { it.taskId = t.taskId; fix.push(t) }
    }
  }
  const saved = await saveIssues(m.list, 'walk-reports')
  if (!saved.ok) throw new Error(saved.error || 'the list was not saved')
  report.fixTasks = fix
  report.plain = { by: w.by, ...(w.why ? { why: w.why } : {}), fresh: m.fresh.map(i => i.id), seenAgain: m.seenAgain, fixed: m.fixed }
}

/** Issues from the program's earlier reports whose fix task is still open in Breezeway. */
async function carriedIssues(program: Program, current: WalkReport): Promise<WalkReport['carried']> {
  const since = new Date(Date.now() - CARRY_DAYS * 86400000).toISOString().slice(0, 10)
  const rows = (await listReports({ programId: program.id, since, limit: 120 })).filter(x => x.code !== current.code && x.issues > 0)
  const reports = (await Promise.all(rows.slice(0, 40).map(x => getReport(x.code)))).filter(Boolean) as WalkReport[]
  const all = reports.flatMap(rp => rp.fixTasks.map(f => ({ ...f, code: rp.code, date: rp.scheduledDate })))
  const ids = Array.from(new Set(all.map(f => f.taskId).filter(Boolean)))
  if (!ids.length) return []
  const { data } = await supabaseAdmin().from('breezeway_tasks_sync').select('id,status,finished_at').in('id', ids).limit(500)
  const openIds = new Set(((data || []) as any[]).filter(t => !isTaskDone(t.status, t.finished_at) && !isTaskGone(t.status)).map(t => str(t.id)))
  const mine = new Set(current.fixTasks.map(f => f.taskId))
  const seen = new Set<string>()
  return all.filter(f => openIds.has(f.taskId) && !mine.has(f.taskId) && !seen.has(f.taskId) && seen.add(f.taskId)).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, 25)
}

// ── email ────────────────────────────────────────────────────────────────────────────────────────

async function mailSettings() {
  const s = await getSetting<any>(SETTINGS_KEY, {})
  return { fromEmail: str(s?.fromEmail) || DEFAULT_FROM, cc: (Array.isArray(s?.cc) ? s.cc : []).map((x: any) => str(x).trim()).filter(Boolean) as string[], weeklySent: (s && typeof s.weeklySent === 'object' && s.weeklySent) || {} as Record<string, string> }
}

async function send(to: string[], subject: string, html: string, bcc: string[] = []): Promise<{ ok: boolean; to: string[]; error?: string }> {
  const cfg = await mailSettings()
  const list = Array.from(new Set(to.map(x => str(x).trim().toLowerCase()).filter(x => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x))))
  if (!list.length) return { ok: false, to: [], error: 'no recipients — no owner email on the place\'s units and no extra addresses on the program' }
  const g = await sendGmail({ fromEmail: cfg.fromEmail, to: list, cc: cfg.cc, bcc, subject, html })
  if (g.ok) return { ok: true, to: list }
  const r = await sendResendEmail({ to: list.concat(cfg.cc, bcc), subject, html })
  return r.ok ? { ok: true, to: list } : { ok: false, to: [], error: g.error || r.error }
}

const FONT = 'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1c1c1a'
const chip = (txt: string, bg: string, fg: string) => `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:600">${esc(txt)}</span>`

function itemHtml(it: { action: string; note?: string; photos?: string[]; section?: string }, extra = '') {
  const imgs = (it.photos || []).slice(0, 3).map(u => `<a href="${esc(u)}"><img src="${esc(u)}" alt="" style="width:120px;height:90px;object-fit:cover;border-radius:8px;margin:6px 6px 0 0;border:1px solid #e6e4df"></a>`).join('')
  return `<div style="padding:10px 0;border-top:1px solid #ebe9e4">
    <div style="font-size:14px;font-weight:600">${esc(it.action)}${it.section ? ` <span style="font-weight:400;color:#6b6a66">· ${esc(it.section)}</span>` : ''}</div>
    ${it.note ? `<div style="font-size:13px;color:#4a4946;margin-top:2px">${esc(it.note)}</div>` : ''}
    ${extra}${imgs ? `<div>${imgs}</div>` : ''}</div>`
}

/**
 * THE LETTER'S CONTENT, from the walk and the place's list as they are now: the items this walk
 * added that are still open, everything else open with where it stands, and what was done since the
 * last letter. A walk filed before the list existed, and a sample, speak in the lines' own words.
 */
async function letterFor(r: WalkReport): Promise<{ letter: Letter; listLink: string }> {
  const good = goodOrder(r.items)
  const base = {
    programName: r.programName, place: r.place, scheduledDate: r.scheduledDate, walkedOn: !r.unfinished && r.finishedAt ? ymdET(new Date(r.finishedAt)) : '',
    clean: good.clean, sections: good.sections, unfinished: !!r.unfinished, answered: good.answered, unanswered: good.unanswered,
  }
  const sample = r.programId.indexOf('sample:') === 0
  if (!r.plain || sample) {
    const flagged = flaggedLines(r.items)
    const plain = flagged.map(fallbackPlain)
    return { listLink: '', letter: { ...base,
      fresh: plain.filter(p => p.kind === 'attention').map(p => ({ title: p.title, detail: p.detail, photos: (flagged.find(f => f.n === p.n)?.photos || []).slice(0, 3), unsure: !sample })),
      open: [], fixed: plain.filter(p => p.kind === 'fixed').map(p => ({ title: p.title, detail: p.detail })), writer: sample ? 'ai' : 'own words' } }
  }
  const { view, link } = await issuesView(r.programId)
  const order = r.plain.fresh
  const fresh = view.open.filter(i => order.indexOf(i.id) >= 0).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  // Every photo the walker took on an item's line, for the editor to pick from (an item is tagged "<walk code>:<line>").
  const flagged = flaggedLines(r.items)
  const lineShots = (tag: string) => { const n = Number(tag.split(':')[1]); return (flagged.find(f => f.n === n)?.photos || []) }
  const prev = (await listReports({ programId: r.programId, limit: 12 }).catch(() => [] as IndexRow[])).filter(x => x.code !== r.code && x.date < r.scheduledDate)[0]
  const floor = prev ? prev.date : shift(r.scheduledDate, -14)
  return { listLink: link, letter: { ...base,
    fresh: fresh.map(i => ({ id: i.id, title: i.title, detail: i.detail, photos: i.photos, more: Array.from(new Set(i.photos.concat(lineShots(i.reportCode)))), unsure: !!i.unsure })),
    open: view.open.filter(i => order.indexOf(i.id) < 0).map(i => ({ id: i.id, title: i.title, detail: i.detail, photos: i.photos, since: i.raisedOn, status: i.standing.label, note: i.note })),
    fixed: r.plain.fixed.map(f => ({ title: f.title, detail: f.detail })).concat(view.done.filter(i => i.standing.doneOn && i.standing.doneOn >= floor).map(i => ({ title: i.title, detail: i.note, on: i.standing.doneOn }))),
    writer: r.plain.by, writerWhy: r.plain.why } }
}

/**
 * THE OWNER EMAIL: the letter (lib/walk-letter). Once a person has saved it on the editor page it is
 * kept exactly as typed; until then it is drafted afresh from the walk and the list each time.
 * `greeting` is who a fresh draft greets, from the program's report settings.
 */
export async function reportEmailHtml(r: WalkReport, greeting = ''): Promise<{ subject: string; html: string; letter: Letter; doc: LetterDoc; listLink: string }> {
  const sample = r.programId.indexOf('sample:') === 0
  const { letter, listLink } = await letterFor(r)
  const doc = r.letter && r.letter.edited ? cleanDoc(r.letter) : docFromLetter(letter, { greeting })
  return { subject: doc.subject || r.programName, html: letterHtml(doc, { listLink, sign: SIGN, sample }), letter, doc, listLink }
}

async function emailReport(r: WalkReport, to: string[], greeting = '') {
  const { subject, html } = await reportEmailHtml(r, greeting)
  return send(to, subject, html, blind(to))
}

/**
 * APPROVAL FIRST (Jon, 2026-11-02: "let's not send anything without my approval — draft it, send it
 * to me, I will review and then push it"; 2026-11-19: the supervisor reads it first and replies with
 * changes, then Jon approves, then it goes). The owner letter is written as a Gmail DRAFT in the
 * Lighthouse mailbox, addressed to the owners with the Lighthouse address blind-copied (nobody is
 * emailed by it), and the reviewers get the letter itself to read: what to look at before it goes,
 * who it is addressed to, and that sending the draft is the approval. A reviewer without the mailbox
 * replies to that note with changes. In Gmail, sending a draft deletes the draft object, which is how
 * the sweep later tells "sent" from "still waiting" (lib/gmail-send draftStatus). No owner address
 * found = the draft goes to the reviewers alone, so nothing is lost and the gap is visible.
 */
async function draftForReview(r: WalkReport, owners: string[], extra: string[], greeting = '', withNote = true): Promise<{ ok: boolean; draftId?: string; to: string[]; error?: string }> {
  const cfg = await mailSettings()
  const reviewers = Array.from(new Set(extra.map(x => str(x).trim().toLowerCase()).filter(x => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x))))
  if (!reviewers.length) reviewers.push(cfg.fromEmail.toLowerCase())
  const { subject, html, letter, doc, listLink } = await reportEmailHtml(r, greeting)
  // Whoever the editor page addressed it to; else the owners on file; else the reviewers, so nothing is lost.
  const to = doc.to.length ? doc.to : owners.length ? owners : reviewers
  const d = await draftGmail({ fromEmail: cfg.fromEmail, to, bcc: blind(to), subject, html })
  if (!d.ok) return { ok: false, to: [], error: d.error }
  if (!withNote) return { ok: true, draftId: d.draftId, to }
  const link = APP() + '/walks/' + r.code
  const flags = reviewFlags(letter)
  const note = `<div style="${FONT};max-width:660px;margin:0 auto;font-size:14px;line-height:1.5">
    <h1 style="font-size:18px;margin:0 0 8px">For your review: this week&rsquo;s letter to the owners</h1>
    <p style="margin:0 0 10px">It is written from the one walk and the list of open items. It is drafted in the ${esc(cfg.fromEmail)} mailbox${owners.length ? ', addressed to ' + esc(owners.join(', ')) : ' — <b>no owner email is on file for this place</b>, so it is addressed to the reviewers'}, and nothing goes to the owners until that draft is sent.</p>
    <p style="margin:0 0 10px"><b>Reply to this email with any changes.</b> Whoever holds the mailbox opens the draft, makes them, and presses Send.</p>
    ${flags.length ? `<ul style="margin:0 0 10px;padding-left:20px;color:#854f0b">${flags.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    <p style="margin:0 0 14px">${r.fixTasks.length ? r.fixTasks.length + ' fix task' + (r.fixTasks.length === 1 ? '' : 's') + ' raised for maintenance. ' : ''}<a href="${esc(APP() + '/upkeep/letter/' + r.code)}" style="color:#185fa5"><b>Edit the letter</b></a> &nbsp;·&nbsp; <a href="${esc(link)}" style="color:#185fa5">Every line of the walk</a>${listLink ? ` &nbsp;·&nbsp; <a href="${esc(listLink)}" style="color:#185fa5">The open items the owners see</a>` : ''} &nbsp;·&nbsp; <a href="https://mail.google.com/mail/u/0/#drafts" style="color:#185fa5">The drafts</a></p>
    <div style="border:1px solid #e6e4df;border-radius:10px;padding:16px 18px;background:#fff">
      <p style="margin:0 0 10px;font-size:12px;color:#6b6a66">Subject: ${esc(subject)}</p>
      ${html}
    </div>
  </div>`
  const n = await sendGmail({ fromEmail: cfg.fromEmail, to: reviewers, subject: 'Review: ' + subject, html: note })
  if (!n.ok) { const rr = await sendResendEmail({ to: reviewers, subject: 'Review: ' + subject, html: note }); if (!rr.ok) console.error('[walk-reports] review note not sent', n.error || rr.error) }
  return { ok: true, draftId: d.draftId, to }
}

/** Reports whose owner draft is still waiting, checked against Gmail: a draft that is gone was sent. */
export async function settleDrafts(limit = 40): Promise<{ checked: number; sent: string[] }> {
  const out = { checked: 0, sent: [] as string[] }
  const cfg = await mailSettings()
  const rows = await listReports({ limit: 200 })
  for (const row of rows) {
    if (out.checked >= limit) break
    const r = await getReport(row.code)
    if (!r || !r.draftId || r.draftSentAt) continue
    out.checked++
    const s = await draftStatus(cfg.fromEmail, r.draftId).catch(() => 'error' as const)
    if (s === 'gone') { r.draftSentAt = new Date().toISOString(); r.emailedAt = r.draftSentAt; r.emailedTo = r.draftTo || []; await saveReport(r).catch(() => null); out.sent.push(r.code) }
  }
  return out
}

/**
 * A SAMPLE of the owner email, from a real task's own checklist (Jon, 2026-11-02: "complete one as a
 * test and draft and send me the email"). Breezeway takes checklist answers only from the field app,
 * so a task nobody has walked has no answers; the sample fills them in — every line passed, two
 * lines flagged with an illustrative note — so the person sees the email as ownership will get it.
 * A task that HAS answers is shown as it is. Filed under program "sample:<id>" so it never counts
 * as a walk (lists, roll-ups and carried issues all key on the program id), raises no fix task,
 * and goes only to the addresses given. The subject and the page say SAMPLE.
 */
export async function sampleReportForTask(taskId: string, to: string[]): Promise<{ ok: boolean; code?: string; to: string[]; error?: string }> {
  const id = str(taskId).trim()
  if (!/^\d+$/.test(id)) return { ok: false, to: [], error: 'taskId must be a Breezeway task id' }
  if (!breezewayConfigured()) return { ok: false, to: [], error: 'Breezeway not configured' }
  const cur = await retrieveBreezewayTask(id).catch(() => null)
  const t: any = cur && cur.ok && cur.data ? (cur.data.task || cur.data) : null
  if (!t || t.id == null) return { ok: false, to: [], error: 'Breezeway did not return task ' + id }
  const programs = await loadPrograms()
  const hit = programForTask(t.name, programs)
  if (!hit) return { ok: false, to: [], error: 'That task is not a program task (its title does not start with a program name).' }
  const { program, place } = hit
  let items = await requirements(id).catch(() => [] as WalkItem[])
  // Breezeway hands a task's lines back only once it is finished; before that the lines come from
  // our own copy of the checklist (lib/walk-checklists), by the program's template name.
  if (!items.length) {
    const { checklistFor } = await import('./walk-checklists')
    items = checklistFor(program.templateName).flatMap(s => s.lines.map(action => ({ section: s.section, action, type: 'yes_no', response: '', note: '', photos: [] as string[], photoRequired: false, state: 'open' as const })))
  }
  if (!items.length) return { ok: false, to: [], error: 'No checklist lines for "' + program.templateName + '" — Breezeway returns them only for finished tasks, and lib/walk-checklists has no copy of this template.' }
  const answered = items.some(x => x.response || x.photos.length)
  const SAMPLE_ISSUES: [RegExp, string][] = [
    [/gate self-closes|self-latches/i, 'Latch does not catch unless the gate is pushed shut. Pool closed and signed until the latch is adjusted.'],
    [/^Exterior stair/i, 'Light at the bottom landing is out; treads and railing are sound.'],
  ]
  if (!answered) {
    const used = new Set<number>()
    items = items.map(it => {
      const k = SAMPLE_ISSUES.findIndex((s, i) => !used.has(i) && s[0].test(it.action))
      if (k >= 0) { used.add(k); return { ...it, response: 'No', note: SAMPLE_ISSUES[k][1], state: 'issue' as const } }
      return { ...it, response: 'Yes', state: 'pass' as const }
    })
  }
  const passed = items.filter(x => x.state === 'pass').length, issues = items.filter(x => x.state === 'issue').length, open = items.filter(x => x.state === 'open').length
  const now = Date.now()
  const today = ymdET(new Date())
  const report: WalkReport = {
    code: randomBytes(8).toString('hex'), programId: 'sample:' + program.id, programName: program.name, place: place ? place.label : str(t?.home?.name || ''), placeId: place ? place.id : null,
    taskId: 'sample-' + id, taskName: str(t?.name), homeId: Number(t?.home_id ?? t?.home?.id) || null,
    scheduledDate: str(t?.scheduled_date).slice(0, 10) || today, startedAt: new Date(now - 23 * 60_000).toISOString(), finishedAt: new Date(now).toISOString(),
    finishedBy: str(t?.finished_by?.name || (Array.isArray(t?.assignments) && t.assignments[0] && (t.assignments[0].name || t.assignments[0].full_name)) || 'the walker'),
    minutes: 23, items, passed, issues, open, comments: [], photos: photoUrls(t?.photos), reportUrl: str(t?.report_url || t?.task_report_url),
    fixTasks: answered ? [] : items.filter(x => x.state === 'issue').map(x => ({ taskId: 'sample', name: program.name + ' fix: ' + x.action, action: x.action, note: x.note, photos: [], raisedOn: today })),
    carried: [], emailedAt: null, emailedTo: [], emailError: null, createdAt: new Date(now).toISOString(),
  }
  await saveReport(report)
  const { subject, html } = await reportEmailHtml(report, reportOf(program).greeting || '')
  const sent = await send(to, '[SAMPLE] ' + subject, html)
  if (sent.ok) { report.emailedAt = new Date().toISOString(); report.emailedTo = sent.to; await saveReport(report).catch(() => null) }
  return sent.ok ? { ok: true, code: report.code, to: sent.to } : { ok: false, code: report.code, to: [], error: sent.error }
}

export const isSample = (r: Pick<WalkReport, 'programId'>) => r.programId.indexOf('sample:') === 0

/** Re-send a filed report to its owners (or to a tester). */
export async function resendReport(code: string, to?: string[]): Promise<{ ok: boolean; to: string[]; error?: string }> {
  const r = await getReport(code)
  if (!r) return { ok: false, to: [], error: 'no such report' }
  const programs = await loadPrograms()
  const program = programs.find(p => p.id === r.programId)
  const place = program ? program.places.find(pl => pl.id === r.placeId) || null : null
  const rep = reportOf(program)
  const list = to && to.length ? to : (await ownerSide(rep, place)).concat(rep.to)
  const sent = await emailReport(r, list, rep.greeting || '')
  if (sent.ok && !(to && to.length)) { r.emailedAt = new Date().toISOString(); r.emailedTo = sent.to; r.emailError = null; await saveReport(r) }
  return sent
}

// ── the Monday roll-up ───────────────────────────────────────────────────────────────────────────

const shift = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

export function weeklyDigestHtml(program: Program, from: string, to: string, reports: WalkReport[], scheduled: number, openIssues: (FixTask & { code: string; date: string })[]): { subject: string; html: string } {
  const walks = new Set(reports.map(r => r.scheduledDate)).size
  const issues = reports.reduce((n, r) => n + r.issues, 0)
  const missed = Math.max(0, scheduled - walks)
  const subject = `${program.name} — week of ${fmtDate(from)}: ${walks} walk${walks === 1 ? '' : 's'}, ${issues} issue${issues === 1 ? '' : 's'}${openIssues.length ? ', ' + openIssues.length + ' still open' : ''}`
  const rows = reports.slice().sort((a, b) => (a.scheduledDate < b.scheduledDate ? -1 : 1)).map(r =>
    `<tr><td style="padding:6px 8px;border-top:1px solid #ebe9e4">${esc(fmtDate(r.scheduledDate))}</td><td style="padding:6px 8px;border-top:1px solid #ebe9e4">${esc(r.finishedBy || '')}</td><td style="padding:6px 8px;border-top:1px solid #ebe9e4;text-align:right">${r.passed}</td><td style="padding:6px 8px;border-top:1px solid #ebe9e4;text-align:right;${r.issues ? 'color:#a32d2d;font-weight:600' : ''}">${r.issues}</td><td style="padding:6px 8px;border-top:1px solid #ebe9e4"><a href="${esc(APP() + '/walks/' + r.code)}" style="color:#185fa5">report</a></td></tr>`).join('')
  const fixed = reports.flatMap(r => r.fixTasks.map(f => ({ ...f, code: r.code, date: r.scheduledDate }))).filter(f => !openIssues.some(o => o.taskId === f.taskId))
  const html = `<div style="${FONT};max-width:620px;margin:0 auto;font-size:14px;line-height:1.5">
    <h1 style="font-size:20px;margin:0 0 6px">${esc(program.name)} — week of ${esc(fmtDate(from))}</h1>
    <p style="margin:0 0 14px;color:#4a4946">${esc(fmtDate(from))} to ${esc(fmtDate(to))}.</p>
    <p style="margin:0 0 16px">${chip(walks + ' of ' + scheduled + ' walks done', missed ? '#f9eeda' : '#e5f4e4', missed ? '#633806' : '#27500a')} &nbsp;${chip(issues + (issues === 1 ? ' issue found' : ' issues found'), issues ? '#fbebeb' : '#f0efec', issues ? '#791f1f' : '#444441')} &nbsp;${chip(openIssues.length + ' still open', openIssues.length ? '#f9eeda' : '#f0efec', openIssues.length ? '#633806' : '#444441')}</p>
    ${missed ? `<p style="margin:0 0 12px;color:#854f0b">${missed} scheduled walk${missed === 1 ? ' was' : 's were'} not completed this week.</p>` : ''}
    <table style="border-collapse:collapse;width:100%;font-size:13px"><tr><th style="text-align:left;padding:6px 8px;font-size:12px;color:#6b6a66">Walk</th><th style="text-align:left;padding:6px 8px;font-size:12px;color:#6b6a66">By</th><th style="text-align:right;padding:6px 8px;font-size:12px;color:#6b6a66">Passed</th><th style="text-align:right;padding:6px 8px;font-size:12px;color:#6b6a66">Issues</th><th></th></tr>${rows || '<tr><td colspan="5" style="padding:8px;color:#6b6a66">No walks were filed this week.</td></tr>'}</table>
    ${openIssues.length ? `<h2 style="font-size:15px;margin:18px 0 4px">Still open</h2>${openIssues.map(o => itemHtml({ action: o.action, note: o.note, photos: o.photos }, `<div style="font-size:12.5px;color:#854f0b;margin-top:2px">Found ${esc(fmtDate(o.date))}</div>`)).join('')}` : ''}
    ${fixed.length ? `<h2 style="font-size:15px;margin:18px 0 4px">Fixed this week</h2>${fixed.map(f => itemHtml({ action: f.action, note: f.note }, `<div style="font-size:12.5px;color:#0f6e56;margin-top:2px">Found ${esc(fmtDate(f.date))}, closed</div>`)).join('')}` : ''}
    <p style="font-size:12px;color:#8a8984;margin:16px 0 0">Sent by Lighthouse, Stay Hospitality's operations system.</p>
  </div>`
  return { subject, html }
}

/**
 * The week's roll-up for every program that asks for one — once per program per Monday (the
 * settings remember the last week sent). `today` is the ET date the run is for.
 */
export async function sendWeeklyDigests(opts: { force?: boolean; onlyProgram?: string; today?: string; dryRun?: boolean } = {}): Promise<{ ok: boolean; sent: { program: string; to: string[]; subject: string }[]; skipped: string[]; errors: string[] }> {
  const today = opts.today || ymdET(new Date())
  const out = { ok: true, sent: [] as { program: string; to: string[]; subject: string }[], skipped: [] as string[], errors: [] as string[] }
  const programs = (await loadPrograms()).filter(p => (opts.onlyProgram ? p.id === opts.onlyProgram : true))
  const cfg = await mailSettings()
  const weeklySent: Record<string, string> = { ...cfg.weeklySent }
  const to7 = shift(today, -1), from7 = shift(today, -7)
  for (const p of programs) {
    const rep = reportOf(p)
    if (!rep.weekly || !p.active) { out.skipped.push(p.name + ': no weekly report'); continue }
    if (!opts.force && weeklySent[p.id] === today) { out.skipped.push(p.name + ': already sent today'); continue }
    try {
      const rows = await listReports({ programId: p.id, since: from7, limit: 120 })
      const reports = ((await Promise.all(rows.filter(r => r.date <= to7).map(r => getReport(r.code)))).filter(Boolean) as WalkReport[])
      // A program that has never filed a walk has nothing to roll up — the first Monday after it
      // starts would otherwise mail the owners "0 walks, 0 issues" for a week it did not exist.
      // Once a walk has been filed, a week with none IS the finding, and the roll-up still goes.
      if (!reports.length && !(await listReports({ programId: p.id, limit: 1 })).length) { out.skipped.push(p.name + ': no walk filed yet'); continue }
      let scheduled = 0
      for (let d = from7; d <= to7; d = shift(d, 1)) for (const pl of p.places) if (onDays(pl, d)) scheduled++
      const probe: WalkReport = { ...(reports[0] || {} as any), code: '', fixTasks: [] }
      const openIssues = await carriedIssues(p, probe).catch(() => [])
      const { subject, html } = weeklyDigestHtml(p, from7, to7, reports, scheduled, openIssues)
      const place = p.places[0] || null
      const owners = await ownerSide(rep, place)
      const to = owners.concat(rep.to)
      if (opts.dryRun) { out.sent.push({ program: p.name, to, subject: (rep.review ? '[draft for review] ' : '') + subject }); continue }
      if (rep.review) {
        // Same approval rule as the per-walk report: a draft to the owners, a note to the reviewer.
        const cfg = await mailSettings()
        const reviewers = rep.to.length ? rep.to : [cfg.fromEmail]
        const d = await draftGmail({ fromEmail: cfg.fromEmail, to: owners.length ? owners : reviewers, bcc: blind(owners), subject, html })
        if (!d.ok) { out.errors.push(p.name + ': ' + (d.error || 'draft not created')); continue }
        await sendGmail({ fromEmail: cfg.fromEmail, to: reviewers, subject: 'Review: ' + subject, html: `<div style="${FONT};max-width:620px;margin:0 auto;font-size:14px;line-height:1.5"><p><b>${esc(subject)}</b> is drafted in your Gmail Drafts${owners.length ? ', addressed to ' + esc(owners.join(', ')) : ' — no owner email is on file, so it is addressed to you'}. Read it over and press Send when it is right. <a href="https://mail.google.com/mail/u/0/#drafts" style="color:#185fa5">Your drafts</a></p></div>` }).catch(() => null)
        weeklySent[p.id] = today
        out.sent.push({ program: p.name, to: owners.length ? owners : reviewers, subject: '[draft for review] ' + subject })
        continue
      }
      const s = await send(to, subject, html, blind(to))
      if (!s.ok) { out.errors.push(p.name + ': ' + (s.error || 'not sent')); continue }
      weeklySent[p.id] = today
      out.sent.push({ program: p.name, to: s.to, subject })
    } catch (e: any) { out.errors.push(p.name + ': ' + str(e?.message || e).slice(0, 200)) }
  }
  if (!opts.dryRun) { const s = await getSetting<any>(SETTINGS_KEY, {}); await setSetting(SETTINGS_KEY, { ...(s || {}), weeklySent }, 'walk-reports').catch(() => null) }
  out.ok = !out.errors.length
  return out
}

/**
 * The webhook's safety net: finished program tasks from the last few days that have no report yet.
 * Reads the mirror (breezeway_tasks_sync), which the half-hourly sync keeps current.
 */
export async function sweepFinishedWalks(days = 3): Promise<{ checked: number; filed: string[]; errors: string[] }> {
  const out = { checked: 0, filed: [] as string[], errors: [] as string[] }
  const programs = (await loadPrograms()).filter(p => { const r = reportOf(p); return r.mode !== 'off' || r.weekly })
  if (!programs.length) return out
  const since = shift(ymdET(new Date()), -days)
  for (const p of programs) {
    for (const t of await walkRows(p, since, true)) {
      if (!isTaskDone(t.status, t.finished_at) || isTaskGone(t.status)) continue
      out.checked++
      const r = await walkReportForTask({ ...(t.raw || {}), id: t.id, name: t.name, finished_at: t.finished_at, scheduled_date: t.scheduled_date, home_id: t.home_id, type_task_status: t.raw?.type_task_status || { code: t.status } }, { programs })
      if (r.ok && r.code && !r.skipped) out.filed.push(r.code)
      else if (r.error) out.errors.push(str(t.id) + ': ' + r.error)
    }
  }
  return out
}

/**
 * The mirror rows that are a program's walks since a day: its own title ("Eden: …"), and tasks made by
 * hand from its checklist, which carry the template's name (programForWalk decides which are its).
 */
async function walkRows(p: Program, since: string, finishedOnly: boolean): Promise<any[]> {
  const db = supabaseAdmin()
  const safe = (v: string) => v.trim().replace(/[%_]/g, '')
  const patterns = [safe(p.name) + ':%']
  const two = safe(str(p.templateName).split(/\s+/).slice(0, 2).join(' '))
  if (two.split(' ').length === 2) patterns.push(two + '%')
  const seen = new Set<string>(), out: any[] = []
  for (const pat of patterns) {
    let q = db.from('breezeway_tasks_sync').select('id,name,status,finished_at,scheduled_date,home_id,raw').ilike('name', pat).gte('scheduled_date', since)
    if (finishedOnly) q = q.not('finished_at', 'is', null)
    const { data } = await q.order('scheduled_date', { ascending: false }).limit(100)
    for (const t of (data || []) as any[]) if (!seen.has(str(t.id)) && programForWalk(t, [p])) { seen.add(str(t.id)); out.push(t) }
  }
  return out
}

// ── a walk as it stands, and the weekly check ────────────────────────────────────────────────────

/**
 * LOOK at a task as a walk without filing, drafting or sending anything: its lines as Breezeway has
 * them now, and the letter they would make. For checking a walk before it is filed, and for seeing
 * what an unfinished one already holds.
 */
export async function lookAtWalk(taskId: string, opts: { write?: boolean } = {}): Promise<{ ok: boolean; error?: string; task?: { id: string; name: string; status: string; scheduled: string; finished: boolean }; program?: string | null; counts?: { lines: number; answered: number; flagged: number; attention: number; photos: number }; to?: string[]; bcc?: string[]; reviewers?: string[]; subject?: string; flags?: string[]; html?: string; lines?: { section: string; action: string; state: string; note: string; photos: number }[] }> {
  const id = str(taskId).trim()
  if (!/^\d+$/.test(id)) return { ok: false, error: 'taskId must be a Breezeway task id' }
  if (!breezewayConfigured()) return { ok: false, error: 'Breezeway not configured' }
  const cur = await retrieveBreezewayTask(id).catch(() => null)
  const t: any = cur && cur.ok && cur.data ? (cur.data.task || cur.data) : null
  if (!t || t.id == null) return { ok: false, error: 'Breezeway did not return task ' + id }
  const status = str(t?.type_task_status?.code || t?.status?.code || t?.status)
  const finished = isTaskDone(status, t?.finished_at) && !isTaskGone(status)
  const programs = await loadPrograms()
  const hit = programForWalk(t, programs)
  const items = await requirements(id).catch(() => [] as WalkItem[])
  const rep = hit ? reportOf(hit.program) : null
  const good = goodOrder(items)
  const flagged = flaggedLines(items)
  // `write` asks the writer for the plain words (one model call, nothing saved); without it the lines speak for themselves.
  const w = opts.write && hit ? await writePlain({ programName: hit.program.name, place: hit.place ? hit.place.label : '', date: str(t?.scheduled_date).slice(0, 10), facts: rep ? rep.facts || '' : '', flagged, open: [] }) : { plain: flagged.map(fallbackPlain), by: 'own words' as const, why: undefined as string | undefined }
  const letter: Letter = {
    programName: hit ? hit.program.name : str(t?.name), place: hit && hit.place ? hit.place.label : str(t?.home?.name || ''),
    scheduledDate: str(t?.scheduled_date).slice(0, 10), walkedOn: finished && t?.finished_at ? ymdET(new Date(t.finished_at)) : '',
    fresh: w.plain.filter(p => p.kind === 'attention').map(p => ({ title: p.title, detail: p.detail, photos: (flagged.find(f => f.n === p.n)?.photos || []).slice(0, 3), unsure: p.unsure })),
    open: [], fixed: w.plain.filter(p => p.kind === 'fixed').map(p => ({ title: p.title, detail: p.detail })),
    clean: good.clean, sections: good.sections, unfinished: !finished, answered: good.answered, unanswered: good.unanswered, writer: w.by, writerWhy: w.why,
  }
  const to = hit && rep ? await ownerSide(rep, hit.place) : []
  return {
    ok: true, task: { id, name: str(t?.name), status, scheduled: letter.scheduledDate, finished }, program: hit ? hit.program.id : null,
    counts: { lines: items.length, answered: good.answered, flagged: flagged.length, attention: letter.fresh.length, photos: items.reduce((n, x) => n + x.photos.length, 0) },
    to, bcc: blind(to), reviewers: rep ? rep.to : [], subject: docFromLetter(letter).subject, flags: reviewFlags(letter),
    html: letterHtml(docFromLetter(letter, { greeting: rep ? rep.greeting || '' : '' }), { sign: SIGN }),
    lines: items.map(x => ({ section: x.section, action: x.action, state: x.state, note: x.note, photos: x.photos.length })),
  }
}

// ── the letter again, and the list by hand ───────────────────────────────────────────────────────

/**
 * WRITE THE LETTER AGAIN from the list as it is now, into the SAME draft (the draft keeps its id, so
 * there is never a second one beside it). Used after an item is reworded, added, tied to a task or
 * marked done. A report with no draft waiting gets one; a draft that is gone was sent or discarded,
 * and is left alone.
 */
export async function redraftReport(code: string): Promise<{ ok: boolean; how?: 'updated' | 'created'; to?: string[]; subject?: string; error?: string }> {
  const r = await getReport(code)
  if (!r) return { ok: false, error: 'no such report' }
  if (r.emailedAt || r.draftSentAt) return { ok: false, error: 'this letter was already sent' }
  const programs = await loadPrograms()
  const program = programs.find(p => p.id === r.programId)
  if (!program) return { ok: false, error: 'the program is gone' }
  const rep = reportOf(program)
  const place = program.places.find(pl => pl.id === r.placeId) || null
  const owners = await ownerSide(rep, place)
  const cfg = await mailSettings()
  if (r.draftId) {
    const { subject, html, doc } = await reportEmailHtml(r, rep.greeting || '')
    const to = doc.to.length ? doc.to : owners.length ? owners : (r.draftTo && r.draftTo.length ? r.draftTo : [cfg.fromEmail])
    const u = await updateGmailDraft({ fromEmail: cfg.fromEmail, draftId: r.draftId, to, bcc: blind(to), subject, html })
    if (u.ok) {
      r.draftTo = to; r.draftedAt = new Date().toISOString(); r.emailError = null
      await saveReport(r)
      return { ok: true, how: 'updated', to, subject }
    }
    if (!u.gone) return { ok: false, error: u.error }
    // The draft was thrown away in the mailbox. A person asked for the letter, so it gets a new draft.
    r.draftId = null
  }
  const d = await draftForReview(r, owners, rep.to, rep.greeting || '', false)
  if (!d.ok) return { ok: false, error: d.error }
  r.draftId = d.draftId || null; r.draftTo = d.to; r.draftedAt = new Date().toISOString(); r.emailError = null
  await saveReport(r)
  return { ok: true, how: 'created', to: d.to }
}

// ── the letter on the editor page ────────────────────────────────────────────────────────────────

/** What the editor page opens with: the document, who it goes to, where the draft stands, what to look at. */
export async function letterView(code: string): Promise<{ ok: boolean; error?: string; code?: string; programId?: string; programName?: string; doc?: LetterDoc; owners?: string[]; bcc?: string[]; listLink?: string; walkLink?: string; flags?: string[]; state?: 'sent' | 'draft' | 'none'; edited?: boolean; sign?: LetterSign }> {
  const r = await getReport(code)
  if (!r) return { ok: false, error: 'no such report' }
  const program = (await loadPrograms()).find(p => p.id === r.programId)
  const rep = reportOf(program)
  const place = program ? program.places.find(pl => pl.id === r.placeId) || null : null
  const owners = await ownerSide(rep, place)
  const { doc, letter, listLink } = await reportEmailHtml(r, rep.greeting || '')
  const to = doc.to.length ? doc.to : owners
  return {
    ok: true, code: r.code, programId: r.programId, programName: r.programName, doc: { ...doc, to }, owners, bcc: blind(to), listLink, walkLink: APP() + '/walks/' + r.code,
    flags: reviewFlags(letter), state: mailState(r), edited: !!(r.letter && r.letter.edited), sign: SIGN,
  }
}

/**
 * SAVE the letter as typed. The words of an item that is on the place's list go back to the list,
 * so the owners' live page says the same thing as the email. `draft` also writes it into the Gmail
 * draft (the same one when it is still there, a new one when it is not).
 */
export async function saveLetter(code: string, raw: any, by: string, opts: { draft?: boolean } = {}): Promise<{ ok: boolean; error?: string; draft?: string; to?: string[] }> {
  const r = await getReport(code)
  if (!r) return { ok: false, error: 'no such report' }
  if (r.emailedAt || r.draftSentAt) return { ok: false, error: 'this letter was already sent' }
  const doc = cleanDoc({ ...raw, edited: new Date().toISOString(), by })
  if (!doc.subject) return { ok: false, error: 'The email needs a subject.' }
  r.letter = doc
  await saveReport(r)
  // Back to the list: only the words and the photos, and only for items the list knows.
  try {
    let list = await loadIssues(r.programId)
    let changed = false
    for (const x of doc.fresh) {
      const cur = list.items.find(i => i.id === x.id)
      if (!cur || (cur.title === x.title && cur.detail === x.detail && cur.photos.join(' ') === x.photos.join(' '))) continue
      const res = saveIssue(list, { id: x.id, title: x.title, detail: x.detail, photos: x.photos }, todayET()); if (res.issue) { list = res.list; changed = true }
    }
    for (const x of doc.open) {
      const cur = list.items.find(i => i.id === x.id)
      if (!cur || cur.title === x.title) continue
      const res = saveIssue(list, { id: x.id, title: x.title }, todayET()); if (res.issue) { list = res.list; changed = true }
    }
    if (changed) await saveIssues(list, by)
  } catch (e: any) { console.error('[walk-reports] letter words not copied to the list', e?.message || e) }
  if (!opts.draft) return { ok: true }
  const d = await redraftReport(code)
  return d.ok ? { ok: true, draft: d.how, to: d.to } : { ok: false, error: d.error }
}

/** START OVER: forget what was typed and draft the letter again from the walk and the list. */
export async function resetLetter(code: string): Promise<{ ok: boolean; error?: string }> {
  const r = await getReport(code)
  if (!r) return { ok: false, error: 'no such report' }
  if (r.emailedAt || r.draftSentAt) return { ok: false, error: 'this letter was already sent' }
  r.letter = undefined
  await saveReport(r)
  return { ok: true }
}

/** PUT THE WALK INTO PLAIN WORDS AGAIN (a corrected fact about the place, a better writer), then write the letter again into its draft. */
export async function rewriteReport(code: string, opts: { noFix?: boolean } = {}): Promise<{ ok: boolean; by?: string; why?: string; fresh?: number; fixed?: number; draft?: string; error?: string }> {
  const r = await getReport(code)
  if (!r) return { ok: false, error: 'no such report' }
  const program = (await loadPrograms()).find(p => p.id === r.programId)
  if (!program) return { ok: false, error: 'the program is gone' }
  try { await fileIssues(r, program, { noFix: opts.noFix }) } catch (e: any) { return { ok: false, error: str(e?.message || e).slice(0, 200) } }
  await saveReport(r)
  const d = await redraftReport(code)
  return { ok: true, by: r.plain?.by, why: r.plain?.why, fresh: r.plain?.fresh.length, fixed: r.plain?.fixed.length, draft: d.ok ? d.how : d.error }
}

/** A person rewords what the walker said was fixed on one walk (the "Fixed" lines of its letter that are not items on the list). */
export async function saveReportFixed(code: string, fixed: any): Promise<{ ok: boolean; error?: string }> {
  const r = await getReport(code)
  if (!r || !r.plain) return { ok: false, error: 'no such report, or it has no plain words yet' }
  r.plain.fixed = (Array.isArray(fixed) ? fixed : []).map((f: any) => ({ title: str(f?.title).replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '').slice(0, 110), detail: str(f?.detail).replace(/\s+/g, ' ').trim().slice(0, 400) })).filter(f => f.title).slice(0, 12)
  await saveReport(r)
  return { ok: true }
}

/** A person adds an item to a program's list, or changes one. */
export async function saveProgramIssue(programId: string, input: any, by: string): Promise<{ ok: boolean; issue?: Issue; error?: string }> {
  const program = (await loadPrograms()).find(p => p.id === programId)
  if (!program) return { ok: false, error: 'no such program' }
  const list = await loadIssues(programId)
  const res = saveIssue(list, input, todayET())
  if (res.error || !res.issue) return { ok: false, error: res.error || 'not saved' }
  const saved = await saveIssues(res.list, by)
  return saved.ok ? { ok: true, issue: res.issue } : { ok: false, error: saved.error }
}

/** Raise the maintenance task for an item that has none, at the home the program's walks are filed on. */
export async function raiseTaskForIssue(programId: string, issueId: string, by: string): Promise<{ ok: boolean; taskId?: string; error?: string }> {
  const program = (await loadPrograms()).find(p => p.id === programId)
  if (!program) return { ok: false, error: 'no such program' }
  const list = await loadIssues(programId)
  const it = list.items.find(i => i.id === issueId)
  if (!it) return { ok: false, error: 'no such item' }
  if (it.taskId) return { ok: true, taskId: it.taskId }
  const rows = await listReports({ programId, limit: 5 })
  const last = rows[0] ? await getReport(rows[0].code) : null
  if (!last || !last.homeId) return { ok: false, error: 'no walk has been filed for this program yet, so there is no Breezeway property to put the task on' }
  const t = await raiseIssueTask(last.homeId, program, it, 'From the ' + program.name + ' list of open items.')
  if (!t) return { ok: false, error: 'Breezeway did not create the task' }
  it.taskId = t.taskId
  const saved = await saveIssues(list, by)
  return saved.ok ? { ok: true, taskId: t.taskId } : { ok: false, error: saved.error }
}

/**
 * THE WEEKLY CHECK. For every reporting program whose place walks on a fixed weekday: two days after
 * that day, if no letter has been filed this week, the week's open walk is read as it stands. Enough
 * lines answered → the letter is filed and drafted from it (the reviewers are told it was not marked
 * finished). Otherwise the reviewers get one note for the week that there is no walk to write from.
 */
export async function weeklyWalkCheck(opts: { today?: string; dryRun?: boolean } = {}): Promise<{ checked: number; filed: string[]; noted: string[]; lines: string[] }> {
  const today = opts.today || ymdET(new Date())
  const out = { checked: 0, filed: [] as string[], noted: [] as string[], lines: [] as string[] }
  const programs = (await loadPrograms()).filter(p => p.active && reportOf(p).mode !== 'off')
  if (!programs.length || !breezewayConfigured()) return out
  const week = weekStart(today)
  const cfg = await mailSettings()
  const settings = await getSetting<any>(SETTINGS_KEY, {})
  const noted: Record<string, string> = { ...((settings && typeof settings.walkNoted === 'object' && settings.walkNoted) || {}) }
  let changed = false
  for (const p of programs) {
    for (const place of p.places) {
      if (place.afterDays) continue
      const key = p.id + ':' + place.id
      const filedThisWeek = (await listReports({ programId: p.id, since: week, limit: 20 })).length > 0
      // Cheap first: is anything due at all today? (answered is only read when it is.)
      if (weekVerdict({ days: place.days, today, filedThisWeek, answered: 0, alreadyNoted: false }) === 'nothing') continue
      out.checked++
      const open = (await walkRows(p, week, false)).filter(t => !isTaskGone(t.status) && !isTaskDone(t.status, t.finished_at))
      // The walk with the most answered is the week's walk.
      let best: { t: any; answered: number; total: number } | null = null
      for (const t of open.slice(0, 4)) {
        const items = await requirements(str(t.id)).catch(() => [] as WalkItem[])
        const answered = items.filter(x => x.state !== 'open').length
        if (!best || answered > best.answered) best = { t, answered, total: items.length }
      }
      const verdict = weekVerdict({ days: place.days, today, filedThisWeek, answered: best ? best.answered : 0, alreadyNoted: noted[key] === week })
      const tag = p.name + ' · ' + place.label
      if (verdict === 'file' && best) {
        if (opts.dryRun) { out.lines.push(tag + ': would draft the letter from task ' + best.t.id + ' as it stands (' + best.answered + ' answered)'); continue }
        const r = await walkReportForTask({ ...(best.t.raw || {}), id: best.t.id, name: best.t.name, scheduled_date: best.t.scheduled_date, home_id: best.t.home_id }, { programs: [p], asIs: true })
        if (r.ok && r.code && !r.skipped) { out.filed.push(r.code); out.lines.push(tag + ': letter drafted from the unfinished walk ' + best.t.id) }
        else out.lines.push(tag + ': ' + (r.error || r.skipped || 'not filed'))
      } else if (verdict === 'note') {
        const line = best && best.answered ? `The week's walk has ${best.answered} of ${best.total} lines answered and is not finished.` : open.length ? 'The week\'s walk is on the board and has not been started.' : 'There is no open walk on the board this week.'
        if (opts.dryRun) { out.lines.push(tag + ': would tell the reviewers there is no walk yet. ' + line); continue }
        const rep = reportOf(p)
        const reviewers = rep.to.length ? rep.to : [cfg.fromEmail]
        const subject = `${p.name}: no ${place.label.toLowerCase()} this week yet`
        const html = `<div style="${FONT};max-width:620px;margin:0 auto;font-size:14px;line-height:1.5">
          <p style="margin:0 0 10px"><b>No letter to the owners has been drafted for ${esc(p.name)} this week.</b> ${esc(line)}</p>
          <p style="margin:0 0 10px">The letter is written from the walk. Finish the walk in Breezeway and the letter is drafted for review as soon as it is finished. This note is sent once a week.</p>
          ${best ? `<p style="margin:0"><a href="https://app.breezeway.io/task/${esc(best.t.id)}" style="color:#185fa5">The walk in Breezeway</a></p>` : ''}
        </div>`
        const n = await sendGmail({ fromEmail: cfg.fromEmail, to: reviewers, subject, html, source: 'walk-reports' })
        if (n.ok) { noted[key] = week; changed = true; out.noted.push(key); out.lines.push(tag + ': reviewers told there is no walk yet') }
        else out.lines.push(tag + ': note not sent (' + (n.error || 'unknown') + ')')
      }
    }
  }
  if (changed) { const s = await getSetting<any>(SETTINGS_KEY, {}); await setSetting(SETTINGS_KEY, { ...(s || {}), walkNoted: noted }, 'walk-reports').catch(() => null) }
  return out
}
