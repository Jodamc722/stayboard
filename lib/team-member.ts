// TEAM ONBOARDING + EVERY PERSON'S OWN PAGE (Jon, 2026-11-25).
//
//   "The goal is simple: get them on apps, get them understanding how we use Breezeway, get them on
//    Homebase, Breezeway, Slack, Lighthouse. Understand red-button issues, and how to change door
//    locks." · "We need to follow that process, and be able to quiz or resend quiz after an issue to
//    make sure they are retrained. We also need to track all they do, keep a profile for them. Where
//    they can see their stats, hours worked, tasks assigned, training and profile. And schedule when
//    pushed." · "Once approved they can also see their inspections from us about cleans, and we can
//    track overall performance." · "They get an email."
//
// ONE PERSON, ONE PAGE, TWO VIEWERS. /learn/<code> (no login — the code is the key, emailed to them)
// and the manager's profile sheet on Training → People read the SAME bundle from `profileFor`. The
// only difference is what the person may see: their inspections appear once a supervisor has SENT
// the report (that is the approval), and the manager also sees the activity log and issues.
//
// THE PROCESS (one fixed order, so everyone is onboarded the same way):
//   1. Invited    the person row exists with a role track and an email; the invite email went out
//   2. Apps       Homebase, Breezeway, Slack, Lighthouse — the person ticks each from their page once
//                 they are in (a manager can tick for them)
//   3. Training   every item on their track watched / read, and every quiz on it passed (100%)
//   4. Handbook   they type their full name to sign the acknowledgment
//   → Onboarded   stamped the moment all four are true, never by hand
//
// RETRAINING (Jon did not pick when it fires; the reading taken, said in the session): a manager
// logs the issue on the person (red-button, inspection, guest, other) and picks the training to
// redo. Those items are re-opened, their quizzes must be passed again, the person is emailed, and
// the issue closes itself once every item is done again. Inspection weak areas already SUGGEST
// training on Training → Inspections; nothing is sent without a person pressing the button.
//
// FAIL-OPEN: before migration 182 runs, every read degrades (no onboarding block, no quizzes) and
// the writes answer "run migration 182".
import 'server-only'
import { ROLES, roleOf, storedValuesFor, isReserved, type Role } from './team-roles'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { nameMatches } from './person-name'
import { isDepartureCleanName } from './breezeway'
import { getTimecards } from './homebase-labor'
import { weekRoster } from './team-roster'
import { getShifts } from './homebase'
import { MARKETS } from './segments'
import { sendResendEmail } from './resend-send'
import { sendGmail } from './gmail-send'
import { stayEmail, escHtml } from './email-layout'
import { listModules, moduleItemIds, roleModules } from './training-modules'
import {
  listItems, playableUrls, assignmentsFor, personByKey, ensurePerson, complete as completeItem,
  type Person, type TrainingItem, type Assignment, type Lang,
  crewKey,
} from './training'
import { readHistory, type MonthCard } from './team-scorecard'
import { getPaths, accessFor, type AccessRow } from './team-admin'
import { primeAliases, isPerson, cleansFor, kpisFor, signalsFor, detailsFor, docsFor, inspectionReportsFor, cached, teamCards, aboutFor, storyFor, companyYear, type CleanRow, type Kpis, type Signal, type Details, type DocRow, type ReportRow, type About, type Story, type CompanyYear } from './team-portal'

export const MIGRATION = '182_team_onboarding.sql'
export const HANDBOOK_VERSION = '2026-11'

// ---------------------------------------------------------------- tracks + steps
// A person's track is their ROLE (Jon 12-14: one course per role, inside their Team portal). lib/team-roles.ts;
// old stored tracks (housekeeping, ops...) read as their role.
export type Track = Role
export const TRACKS: { key: Track; label: { en: string; es: string }; audience: string[] }[] = ROLES.map(r => ({ key: r.key, label: r.label, audience: r.audience }))
export const trackOf = (v: any): Track | null => roleOf(v)

export type AppStep = 'homebase' | 'breezeway' | 'slack' | 'lighthouse'
export const APPS: { key: AppStep; label: string; how: { en: string; es: string } }[] = [
  { key: 'homebase', label: 'Homebase', how: { en: 'Your schedule and your hours. Clock in when you start, clock out when you finish.', es: 'Tu horario y tus horas. Marca entrada al empezar y salida al terminar.' } },
  { key: 'breezeway', label: 'Breezeway', how: { en: 'Your tasks: every clean, inspection and job, with the unit and the time.', es: 'Tus tareas: cada limpieza, inspección y trabajo, con la unidad y la hora.' } },
  { key: 'slack', label: 'Slack', how: { en: 'How the team talks. Add your photo, role, email and phone to your profile.', es: 'Cómo se comunica el equipo. Agrega tu foto, puesto, correo y teléfono a tu perfil.' } },
  { key: 'lighthouse', label: 'Lighthouse', how: { en: 'This page: your training, schedule, hours and inspections. Save it to your home screen.', es: 'Esta página: tu capacitación, horario, horas e inspecciones. Guárdala en tu pantalla de inicio.' } },
]
const isApp = (v: any): v is AppStep => APPS.some(a => a.key === v)

// ---------------------------------------------------------------- quizzes
export type QuizQuestion = { q: { en: string; es: string | null }; options: { en: string[]; es: string[] | null }; answer: number }
export type Quiz = { itemId: string; questions: QuizQuestion[] }

const str = (v: any) => (v == null ? '' : String(v))
const clean = (v: any, max: number) => str(v).replace(/\s+/g, ' ').trim().slice(0, max)
const ymdET = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const sunOf = (ymd: string) => { const d = new Date(ymd + 'T12:00:00Z'); return addDays(ymd, -d.getUTCDay()) }
export const isMissing = (e: any) => /does not exist|schema cache|could not find the (table|column)|42P01|42703|PGRST20[45]/i.test(str(e?.message || e))
export const siteOrigin = () => (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/$/, '')
export const pageUrl = (code: string) => siteOrigin() + '/learn/' + code

function normQuestions(raw: any): QuizQuestion[] {
  const arr = Array.isArray(raw) ? raw : []
  const out: QuizQuestion[] = []
  for (const r of arr.slice(0, 12)) {
    const qEn = clean(r?.q?.en ?? r?.qEn, 300)
    const optsEn = (Array.isArray(r?.options?.en) ? r.options.en : Array.isArray(r?.optionsEn) ? r.optionsEn : []).map((o: any) => clean(o, 200)).filter(Boolean).slice(0, 5)
    if (!qEn || optsEn.length < 2) continue
    const qEs = clean(r?.q?.es ?? r?.qEs, 300) || null
    const optsEsRaw = (Array.isArray(r?.options?.es) ? r.options.es : Array.isArray(r?.optionsEs) ? r.optionsEs : []).map((o: any) => clean(o, 200))
    const optsEs = optsEsRaw.length === optsEn.length && optsEsRaw.every(Boolean) ? optsEsRaw : null
    const answer = Math.max(0, Math.min(optsEn.length - 1, Math.round(Number(r?.answer) || 0)))
    out.push({ q: { en: qEn, es: qEs }, options: { en: optsEn, es: optsEs }, answer })
  }
  return out
}

// ANSWER ORDER PER PERSON (audit 2026-12-09: 17 of 27 right answers sat in B). Each person sees each question's
// options in their own fixed order — the same every time they open it, different from the next person — and
// their answers are mapped back before grading. order[k] = the stored option shown at position k.
export function optionOrder(personKey: string, itemId: string, qi: number, n: number): number[] {
  let h = 2166136261
  for (const ch of personKey + '|' + itemId + '|' + qi) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0 }
  const order = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; const j = h % (i + 1); const t = order[i]; order[i] = order[j]; order[j] = t }
  return order
}

export async function quizzesFor(itemIds: string[]): Promise<Record<string, QuizQuestion[]>> {
  const ids = itemIds.filter(Boolean)
  if (!ids.length) return {}
  try {
    const { data, error } = await supabaseAdmin().from('training_quizzes').select('item_id,questions').in('item_id', ids)
    if (error) return {}
    const out: Record<string, QuizQuestion[]> = {}
    for (const r of (data || []) as any[]) { const qs = normQuestions(r.questions); if (qs.length) out[str(r.item_id)] = qs }
    return out
  } catch { return {} }
}
export async function saveQuiz(itemId: string, questions: any, by: string): Promise<{ ok: boolean; error?: string; questions?: QuizQuestion[] }> {
  const qs = normQuestions(questions)
  const db = supabaseAdmin()
  const { error } = qs.length
    ? await db.from('training_quizzes').upsert({ item_id: itemId, questions: qs, updated_by: by, updated_at: new Date().toISOString() })
    : await db.from('training_quizzes').delete().eq('item_id', itemId)
  if (error) return { ok: false, error: isMissing(error) ? `Run migration ${MIGRATION} in Supabase first.` : error.message }
  return { ok: true, questions: qs }
}

// ---------------------------------------------------------------- the activity log
export async function logActivity(personKey: string, kind: string, detail: Record<string, any> = {}, by: string | null = null): Promise<void> {
  try { await supabaseAdmin().from('team_activity').insert({ person_key: personKey, kind, detail, by }) } catch { /* trail only */ }
}

// ---------------------------------------------------------------- the person row (182 columns)
export type Onboarding = {
  track: Track | null; startDate: string | null; phone: string | null; active: boolean
  apps: Record<AppStep, string | null>             // when each app was confirmed
  ack: { name: string; at: string; version: string } | null
  invitedAt: string | null; inviteError: string | null; onboardedAt: string | null
}
async function onboardingRow(key: string): Promise<{ row: any | null; migrated: boolean }> {
  const { data, error } = await supabaseAdmin().from('training_people').select('key,role_track,start_date,onboarding,ack_name,ack_at,ack_version,invited_at,invite_error,onboarded_at,phone,active').eq('key', key).maybeSingle()
  if (error) return { row: null, migrated: !isMissing(error) }
  return { row: data, migrated: true }
}
function onboardingOf(r: any): Onboarding {
  const ob = r?.onboarding && typeof r.onboarding === 'object' ? r.onboarding : {}
  const apps = {} as Record<AppStep, string | null>
  for (const a of APPS) apps[a.key] = ob?.apps?.[a.key] ? str(ob.apps[a.key]) : null
  return {
    track: trackOf(r?.role_track), startDate: r?.start_date ?? null, phone: r?.phone ?? null, active: r?.active !== false,
    apps, ack: r?.ack_at ? { name: str(r.ack_name), at: str(r.ack_at), version: str(r.ack_version) } : null,
    invitedAt: r?.invited_at ?? null, inviteError: r?.invite_error ?? null, onboardedAt: r?.onboarded_at ?? null,
  }
}

/** Items on a track, in course order: every lesson of every module on the track, plus required items.
 *  No module on the track → the older rule (the track's audience + every required item). */
export function trackItems(items: TrainingItem[], track: Track | null, modIds?: string[] | null): TrainingItem[] {
  const active = items.filter(i => i.status === 'active')
  if (modIds) {
    const byId: Record<string, TrainingItem> = {}
    for (const i of active) byId[i.id] = i
    const out = modIds.map(id => byId[id]).filter(Boolean)
    for (const i of active) if (i.required && out.indexOf(i) < 0) out.push(i)
    return out
  }
  const aud = TRACKS.find(t => t.key === track)?.audience || []
  return active.filter(i => i.required || i.audience.some(a => aud.indexOf(a) >= 0))
}
export type ModuleRow = { id: string; title: { en: string; es: string | null }; summary: { en: string | null; es: string | null }; itemIds: string[]; done: number; total: number }

// ---------------------------------------------------------------- work, hours, schedule, inspections
export type TaskRow = { id: string; date: string; unit: string; name: string; status: 'done' | 'in progress' | 'scheduled'; clean: boolean; finishedAt: string | null; listingId: string | null; cleaner?: string | null }
const taskCache: { at: number; from: string; rows: any[] } = { at: 0, from: '', rows: [] }
async function windowTasks(from: string, to: string): Promise<any[]> {
  if (taskCache.from === from + to && Date.now() - taskCache.at < 5 * 60 * 1000) return taskCache.rows
  const got = await pageRows((a, b) => supabaseAdmin().from('breezeway_tasks_sync')
    .select('id,reference_property_id,name,status,scheduled_date,assignees,finished_at')
    .gte('scheduled_date', from).lte('scheduled_date', to).order('scheduled_date').order('id').range(a, b), 15)
  const rows = got.rows.filter((t: any) => str(t.status).toLowerCase() !== 'deleted')
  taskCache.at = Date.now(); taskCache.from = from + to; taskCache.rows = rows
  return rows
}
const assigneesOf = (t: any): string[] => (Array.isArray(t.assignees) ? t.assignees : []).map((x: any) => str(x && typeof x === 'object' ? (x.name || [x.first_name, x.last_name].filter(Boolean).join(' ')) : x).trim()).filter(Boolean)
const statusOf = (t: any): TaskRow['status'] => (/complet|finish|close|approv/i.test(str(t.status)) || t.finished_at ? 'done' : /progress|start/i.test(str(t.status)) ? 'in progress' : 'scheduled')

/** One person's tasks in the window. Two short reads (who is assigned to anything in the window, then the tasks
 *  under this person's spellings) instead of paging every task of the last five weeks; the old way stays as the
 *  fallback until migration 186 is in. */
async function personTasks(name: string, from: string, to: string): Promise<any[]> {
  try {
    const names = await cached<string[]>(`assignees_${from}_${to}`, 10 * 60 * 1000, async () => {
      const { data, error } = await supabaseAdmin().rpc('team_assignee_names', { p_from: from, p_to: to }).limit(5000)
      if (error) throw new Error(error.message)
      return ((data || []) as any[]).map(r => str(r.name)).filter(Boolean)
    })
    const mine = names.filter(n => isPerson(n, name))
    if (!mine.length) return []
    const { data, error } = await supabaseAdmin().rpc('team_tasks_by_names', { p_names: mine, p_from: from, p_to: to }).limit(2000)
    if (error) throw new Error(error.message)
    return (data || []) as any[]
  } catch {
    return (await windowTasks(from, to)).filter(t => assigneesOf(t).some(a => isPerson(a, name)))
  }
}
/** Every task one person was on in the window (lib/training-inspections reads their first cleans). */
export const personTasksExport = personTasks
async function tasksFor(name: string, from: string, to: string): Promise<TaskRow[]> {
  const rows = await personTasks(name, from, to)
  const ids = Array.from(new Set(rows.map(t => str(t.reference_property_id)).filter(Boolean)))
  const names: Record<string, string> = {}
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,title').in('id', ids.slice(i, i + 300))
    for (const l of (data || []) as any[]) names[str(l.id)] = str(l.nickname || l.title)
  }
  return rows.map(t => ({ id: str(t.id), date: str(t.scheduled_date).slice(0, 10), unit: names[str(t.reference_property_id)] || '', name: str(t.name), status: statusOf(t), clean: isDepartureCleanName(t.name), finishedAt: t.finished_at ?? null, listingId: str(t.reference_property_id) || null }))
}

/** SUPERVISORS SEE WHOSE CLEAN THEY INSPECT (Mia, portal v2 review 12-17: "Crosby 606 · Ana R."). For today's
 *  inspection tasks only: the departure clean on the same unit and day, its first assignee as "First L.".
 *  Supervisors already see cleaner names on the inspections they file; nothing else about the cleaner is added. */
async function withCleaners(rows: TaskRow[], today: string): Promise<TaskRow[]> {
  const insp = rows.filter(t => t.date === today && t.listingId && /inspect/i.test(t.name))
  if (!insp.length) return rows
  const ids = Array.from(new Set(insp.map(t => t.listingId as string)))
  const { data } = await supabaseAdmin().from('breezeway_tasks_sync').select('reference_property_id,name,assignees,status')
    .in('reference_property_id', ids).eq('scheduled_date', today).limit(500)
  const by: Record<string, string> = {}
  for (const t of (data || []) as any[]) {
    if (str(t.status).toLowerCase() === 'deleted' || !isDepartureCleanName(t.name)) continue
    const who = assigneesOf(t)[0]
    if (!who || by[str(t.reference_property_id)]) continue
    const [first, ...rest] = who.split(/\s+/)
    const last = rest.length ? rest[rest.length - 1] : ''
    by[str(t.reference_property_id)] = last ? `${first} ${last[0].toUpperCase()}.` : first
  }
  return rows.map(t => insp.indexOf(t) >= 0 ? { ...t, cleaner: by[t.listingId as string] || null } : t)
}

type DayHours = { date: string; hours: number; clockIn: string | null; clockOut: string | null; open: boolean }
async function hoursFor(name: string, from: string, to: string): Promise<{ ok: boolean; days: DayHours[]; error?: string }> {
  try {
    const cards = (await teamCards(to)).filter(c => c.date >= from && c.date <= to && isPerson(c.name, name))
    const days = cards.map(c => ({ date: str(c.date), hours: Math.round((c.hours || 0) * 100) / 100, clockIn: c.clockIn, clockOut: c.clockOut, open: c.open }))
      .sort((a, b) => b.date.localeCompare(a.date))
    return { ok: true, days }
  } catch (e: any) { return { ok: false, days: [], error: 'Homebase did not answer: ' + str(e?.message || e).slice(0, 120) } }
}

export type ScheduleDay = { date: string; status: string; shift: string | null }
export type ScheduleWeek = { weekStart: string; market: string; pushedAt: string; days: ScheduleDay[] }
/** THE WEEK COMES FROM HOMEBASE (Jon, 2026-12-07: "the weekly schedule is in Homebase"). This week and next,
 *  read straight from their Homebase shifts: no push needed. A week with no shifts for anyone is not posted yet. */
async function homebaseSchedule(name: string, market: string | null): Promise<ScheduleWeek[] | null> {
  const today = ymdET()
  const out: ScheduleWeek[] = []
  try {
    for (const ws of [sunOf(today), addDays(sunOf(today), 7)]) {
      const dates = Array.from({ length: 7 }, (_, i) => addDays(ws, i))
      // The whole team's week, kept ten minutes: every person's page reads the same seven days.
      const got = await cached<{ name: string; label: string }[][]>(`shifts_${ws}`, 10 * 60 * 1000, async () =>
        (await Promise.all(dates.map(d => getShifts(d)))).map(list => list.filter(x => !x.open && x.name).map(x => ({ name: str(x.name), label: str(x.label) }))))
      if (!got.some(list => list.length)) continue
      out.push({
        weekStart: ws, market: market || '', pushedAt: '',
        days: dates.map((d, i) => { const mine = got[i].filter(x => isPerson(x.name, name)); return mine.length ? { date: d, status: 'Working', shift: mine.map(x => x.label).join(' · ') } : { date: d, status: 'OFF', shift: null } }),
      })
    }
    // Not on the Homebase schedule at all (a new hire not added yet): show nothing rather than two weeks of
    // "Off", so the page says "no shifts in Homebase yet" instead of "you are off today".
    return out.some(w => w.days.some(d => d.status === 'Working')) ? out : []
  } catch { return null }
}
async function scheduleFor(name: string, market: string | null): Promise<ScheduleWeek[]> {
  const hb = await homebaseSchedule(name, market)
  if (hb) return hb
  // Homebase did not answer: fall back to a week someone posted from the Turnover Schedule.
  const today = ymdET()
  const weeks = [sunOf(today), addDays(sunOf(today), 7)]
  let pushes: any[] = []
  try {
    const { data, error } = await supabaseAdmin().from('schedule_pushes').select('week_start,market,pushed_at').in('week_start', weeks)
    if (error) return []
    pushes = (data || []) as any[]
  } catch { return [] }
  const mine = pushes.filter(p => !market || str(p.market).toLowerCase() === market.toLowerCase())
  const out: ScheduleWeek[] = []
  for (const p of mine) {
    const ws = str(p.week_start).slice(0, 10), mk = str(p.market)
    const { data: row } = await supabaseAdmin().from('team_schedule').select('doc').eq('week_start', ws).eq('market', mk).maybeSingle()
    const roster = await weekRoster(ws, mk, (row as any)?.doc ?? null).catch(() => null)
    const person = roster?.people.find(rp => nameMatches(rp.name, name))
    if (!person) continue
    out.push({ weekStart: ws, market: mk, pushedAt: str(p.pushed_at), days: roster!.dates.map(d => ({ date: d, status: person.days[d]?.status || 'OFF', shift: person.days[d]?.shift || null })) })
  }
  return out.sort((a, b) => a.weekStart.localeCompare(b.weekStart))
}

export type InspectionRow = { taskId: string; date: string | null; unit: string | null; score: number | null; passRate: number | null; misses: number; reportCode: string | null }
async function inspectionsFor(key: string, sentOnly: boolean): Promise<{ reports: { code: string; createdAt: string; sentAt: string | null; avgScore: number | null; avgPassRate: number | null; count: number }[]; rows: InspectionRow[] }> {
  const db = supabaseAdmin()
  let reports: any[] = []
  try {
    let q = db.from('inspection_reports').select('code,task_ids,summary,status,created_at,sent_at').eq('person_key', key).order('created_at', { ascending: false }).limit(20)
    if (sentOnly) q = q.eq('status', 'sent')
    const { data } = await q
    reports = (data || []) as any[]
  } catch { /* 175 not run */ }
  const reportOf: Record<string, string> = {}
  for (const r of reports) for (const t of (Array.isArray(r.task_ids) ? r.task_ids : [])) reportOf[str(t)] = str(r.code)
  let rows: any[] = []
  try {
    const since = new Date(Date.now() - 90 * 864e5).toISOString()
    const { data } = await db.from('inspection_results').select('task_id,unit,finished_at,scheduled_date,score,pass_rate,misses').eq('subject_key', key).gte('finished_at', since).order('finished_at', { ascending: false }).limit(60)
    rows = (data || []) as any[]
  } catch { /* 174 not run */ }
  if (sentOnly) rows = rows.filter(r => reportOf[str(r.task_id)])
  return {
    reports: reports.map(r => ({ code: str(r.code), createdAt: str(r.created_at), sentAt: r.sent_at ?? null, avgScore: r.summary?.avgScore ?? null, avgPassRate: r.summary?.avgPassRate ?? null, count: Number(r.summary?.count) || (Array.isArray(r.task_ids) ? r.task_ids.length : 0) })),
    rows: rows.map(r => ({ taskId: str(r.task_id), date: str(r.finished_at || r.scheduled_date).slice(0, 10) || null, unit: r.unit ?? null, score: r.score == null ? null : Number(r.score), passRate: r.pass_rate == null ? null : Number(r.pass_rate), misses: Array.isArray(r.misses) ? r.misses.length : 0, reportCode: reportOf[str(r.task_id)] || null })),
  }
}

// ---------------------------------------------------------------- the bundle
export type TrainingRow = {
  id: string; kind: TrainingItem['kind']; title: { en: string; es: string | null }; summary: { en: string | null; es: string | null }; body: { en: string | null; es: string | null }
  durationSec: number | null; url: { en: string | null; es: string | null }; onTrack: boolean
  assignment: { dueOn: string | null; completedAt: string | null; reason: string | null; round: number } | null
  quiz: { questions: { q: { en: string; es: string | null }; options: { en: string[]; es: string[] | null } }[]; passedAt: string | null; lastScore: string | null; attempts: number } | null
}
export type Issue = { id: string; kind: string; note: string | null; ref: string | null; itemIds: string[]; status: string; createdBy: string | null; createdAt: string; closedAt: string | null }
export type Activity = { kind: string; detail: any; by: string | null; at: string }
export type Profile = {
  ok: true; migrated: boolean; today: string
  person: { key: string; name: string; email: string | null; phone: string | null; lang: Lang; dept: string | null; market: string | null; code: string }
  onboarding: Onboarding & { appsNeeded: AppStep[]; inspectFirst: number; trackLabel: string | null; steps: { key: 'invited' | 'apps' | 'training' | 'handbook'; done: boolean; label: { en: string; es: string } }[]; percent: number; handbookVersion: string }
  training: TrainingRow[]
  modules: ModuleRow[]
  schedule: ScheduleWeek[]
  tasks: { today: TaskRow[]; upcoming: TaskRow[]; recent: TaskRow[] }
  hours: { ok: boolean; error?: string; days: DayHours[]; thisWeek: number; lastWeek: number; last14: number }
  inspections: { reports: { code: string; createdAt: string; sentAt: string | null; avgScore: number | null; avgPassRate: number | null; count: number }[]; rows: InspectionRow[] }
  stats: { cleans30: number; tasks30: number; hours14: number; hoursPerClean: number | null; avgScore: number | null; avgPassRate: number | null; inspections: number; trainingDone: number; trainingTotal: number; quizzesPassed: number; openIssues: number }
  issues: Issue[]
  activity: Activity[]
  /** Manager only: what they hold (keys, fobs…) and their first cleans with the training inspection on each. */
  access?: AccessRow[]
  trainingCleans?: { inspectFirst: number; rows: { n: number; taskId: string; date: string; unit: string; status: string; inspectionTaskId: string | null; inspectedBy: string[]; state: 'filed' | 'due' | 'missed' | 'later' }[] }
  portal: { details: Details; cleans: CleanRow[]; kpis: Kpis; signals: Signal[]; docs: DocRow[]; reports: { ofTheirCleans: ReportRow[]; theyDid: ReportRow[] }; about: About; story: Story | null; company: CompanyYear | null; history: MonthCard[] }
  ms?: number
}

type TrainingPart = { appsNeeded: AppStep[]; inspectFirst: number; migrated: boolean; ob: Onboarding; training: TrainingRow[]; modules: ModuleRow[]; steps: Profile['onboarding']['steps']; trainingDone: number; trainingTotal: number }
/** The onboarding + training half of a profile — cheap (no Homebase, no task scan), so progress checks can use it. */
async function trainingPart(p: Person): Promise<TrainingPart> {
  const db = supabaseAdmin()
  const [{ row, migrated }, items, assigned, mods, paths] = await Promise.all([onboardingRow(p.key), listItems(false), assignmentsFor(p.key), listModules().catch(() => []), getPaths().catch(() => null)])
  const ob = onboardingOf(row)
  // The role decides which apps count (Training → Course → Role paths); no role yet → all four.
  const path = ob.track && paths ? paths[ob.track] : null
  const appsNeeded: AppStep[] = path ? APPS.map(a => a.key).filter(k => path.apps.indexOf(k) >= 0) : APPS.map(a => a.key)
  const byItem: Record<string, Assignment & { reason?: string | null; round?: number }> = {}
  if (migrated) {
    try {
      const { data } = await db.from('training_assignments').select('item_id,reason,round').eq('person_key', p.key)
      const extra: Record<string, any> = {}
      for (const r of (data || []) as any[]) extra[str(r.item_id)] = r
      for (const a of assigned) byItem[a.itemId] = { ...a, reason: extra[a.itemId]?.reason ?? null, round: Number(extra[a.itemId]?.round) || 1 }
    } catch { for (const a of assigned) byItem[a.itemId] = a }
  } else for (const a of assigned) byItem[a.itemId] = a
  const onTrack = trackItems(items, ob.track, moduleItemIds(mods, ob.track))
  const onTrackIds = onTrack.map(i => i.id)
  // Course order first (module by module), then anything else assigned to them.
  const mine = onTrack.concat(items.filter(i => byItem[i.id] && onTrackIds.indexOf(i.id) < 0))
  const [urls, quizzes] = await Promise.all([playableUrls(mine), quizzesFor(mine.map(i => i.id))])

  let attempts: any[] = []
  if (migrated) { try { const { data } = await db.from('training_quiz_attempts').select('item_id,score,total,passed,at').eq('person_key', p.key).order('at', { ascending: false }).limit(200); attempts = (data || []) as any[] } catch {} }

  const training: TrainingRow[] = mine.map(i => {
    const a = byItem[i.id]
    const qs = quizzes[i.id]
    let quiz: TrainingRow['quiz'] = null
    if (qs) {
      // A pass only counts for the CURRENT round: a retraining re-opens the item and its quiz with it.
      const since = a?.completedAt ? null : a?.assignedAt || null
      const mineA = attempts.filter(x => str(x.item_id) === i.id)
      const pass = mineA.find(x => x.passed && (!since || str(x.at) >= str(since)))
      quiz = { questions: qs.map((q, qi) => { const o = optionOrder(p.key, i.id, qi, q.options.en.length); return { q: q.q, options: { en: o.map(k => q.options.en[k]), es: q.options.es ? o.map(k => q.options.es![k]) : null } } }), passedAt: pass ? str(pass.at) : null, lastScore: mineA[0] ? `${mineA[0].score}/${mineA[0].total}` : null, attempts: mineA.length }
    }
    return {
      id: i.id, kind: i.kind, title: i.title, summary: i.summary, body: i.body, durationSec: i.durationSec, url: urls[i.id] || { en: null, es: null },
      onTrack: onTrackIds.indexOf(i.id) >= 0,
      assignment: a ? { dueOn: a.dueOn, completedAt: a.completedAt, reason: (a as any).reason ?? null, round: (a as any).round || 1 } : null,
      quiz,
    }
  }).sort((x, y) => (x.assignment?.completedAt ? 1 : 0) - (y.assignment?.completedAt ? 1 : 0) || (x.assignment?.dueOn || '9999').localeCompare(y.assignment?.dueOn || '9999'))

  const trainingDone = training.filter(t => t.onTrack && t.assignment?.completedAt && (!t.quiz || t.quiz.passedAt)).length
  const trainingTotal = training.filter(t => t.onTrack).length
  const appsDone = appsNeeded.every(k => !!ob.apps[k])
  const steps = [
    { key: 'invited' as const, done: !!ob.invitedAt, label: { en: 'Invited', es: 'Invitado' } },
    { key: 'apps' as const, done: appsDone, label: { en: 'Apps set up', es: 'Apps listas' } },
    { key: 'training' as const, done: trainingTotal > 0 && trainingDone === trainingTotal, label: { en: 'Training + quizzes', es: 'Capacitación + pruebas' } },
    { key: 'handbook' as const, done: !!ob.ack, label: { en: 'Standards signed', es: 'Estándares firmados' } },
  ]
  const isDone = (t: TrainingRow) => !!t.assignment?.completedAt && (!t.quiz || !!t.quiz.passedAt)
  const rowById: Record<string, TrainingRow> = {}
  for (const t of training) rowById[t.id] = t
  // The Training tab = the person's ROLE course, in course order (Jon 12-14). A module outside the role shows only
  // when a manager assigned them something in it (retraining), after the course.
  const course = roleModules(mods, ob.track)
  const extraMods = mods.filter(m => m.status === 'active' && course.indexOf(m) < 0 && m.itemIds.some(id => rowById[id]?.assignment))
  const modules: ModuleRow[] = course.concat(extraMods)
    .map(m => { const ids = m.itemIds.filter(id => rowById[id]); return { id: m.id, title: m.title, summary: m.summary, itemIds: ids, done: ids.filter(id => isDone(rowById[id])).length, total: ids.length } })
    .filter(m => m.total > 0)
  return { appsNeeded, inspectFirst: path?.inspectFirst || 0, migrated, ob, training, modules, steps, trainingDone, trainingTotal }
}

export async function profileFor(p: Person, opts: { manager: boolean }): Promise<Profile> {
  await primeAliases()
  const db = supabaseAdmin()
  const today = ymdET()
  const t0 = Date.now()
  const hoursFrom = addDays(sunOf(today), -7) < addDays(today, -13) ? addDays(sunOf(today), -7) : addDays(today, -13)
  // Everything that does not depend on anything else, read side by side; any one failing leaves a hole, not an error.
  const [tp, tasks, hours, schedule, insp, details, docs, about, company, history] = await Promise.all([
    trainingPart(p),
    tasksFor(p.name, addDays(today, -30), addDays(today, 7)).then(r => withCleaners(r, today).catch(() => r)).catch(() => [] as TaskRow[]),
    hoursFor(p.name, hoursFrom, today),
    scheduleFor(p.name, p.market).catch(() => [] as ScheduleWeek[]),
    inspectionsFor(p.key, !opts.manager),
    detailsFor(p.key, opts.manager), docsFor(p.key, opts.manager), aboutFor(p.key, opts.manager ? 'manager' : 'self'), companyYear(),
    // Their stored month-by-month scorecard (lib/team-scorecard). The person's own page leaves out the score.
    // Jon, 2026-12-08: the score and anything from guest reviews are for managers only — not on her portal.
    readHistory(p.key).then(h => opts.manager ? h : h.map(c => ({
      ...c, score: null, parts: [], guestN: 0, guestAvg: null, guestLow: 0, guestVsUnit: null, guestAdj: null, lowStays: [], guestExcluded: [], byBuilding: [],
    }))).catch(() => [] as MonthCard[]),
  ])
  const { appsNeeded, inspectFirst, migrated, ob, training, modules, steps, trainingDone, trainingTotal } = tp
  const cleans30 = tasks.filter(t => t.clean && t.status === 'done' && t.date <= today).length
  const tasks30 = tasks.filter(t => t.status === 'done' && t.date <= today).length
  const sumH = (from: string, to: string) => Math.round(hours.days.filter(d => d.date >= from && d.date <= to).reduce((s, d) => s + d.hours, 0) * 10) / 10
  const thisWeek = sumH(sunOf(today), today), lastWeek = sumH(addDays(sunOf(today), -7), addDays(sunOf(today), -1))
  const hours14 = sumH(addDays(today, -13), today)
  const cleans14 = tasks.filter(t => t.clean && t.status === 'done' && t.date >= addDays(today, -13) && t.date <= today).length
  const scored = insp.rows.filter(r => r.score != null), passed = insp.rows.filter(r => r.passRate != null)

  let issues: Issue[] = [], activity: Activity[] = []
  if (migrated) {
    try {
      const { data } = await db.from('team_issues').select('*').eq('person_key', p.key).order('created_at', { ascending: false }).limit(30)
      issues = ((data || []) as any[]).map(r => ({ id: str(r.id), kind: str(r.kind), note: r.note ?? null, ref: r.ref ?? null, itemIds: Array.isArray(r.item_ids) ? r.item_ids.map(str) : [], status: str(r.status), createdBy: r.created_by ?? null, createdAt: str(r.created_at), closedAt: r.closed_at ?? null }))
    } catch {}
    if (opts.manager) {
      try { const { data } = await db.from('team_activity').select('kind,detail,by,at').eq('person_key', p.key).order('at', { ascending: false }).limit(80); activity = (data || []) as any[] } catch {}
    }
  }

  // The portal half (lib/team-portal): the cleans with the inspection after each, KPIs counted from them,
  // what a manager should notice, their details and their files. A person sees an inspection only once it
  // has been sent to them.
  const managerExtras = opts.manager ? Promise.all([
    accessFor(p.key).then(r => r.rows).catch(() => [] as AccessRow[]),
    import('./training-inspections').then(m => m.trainingCleansFor(p.key)).catch(() => ({ inspectFirst: 0, rows: [] })),
  ]) : Promise.resolve(null)
  const [cleans, reports, story] = await Promise.all([
    cleansFor(tasks, today, opts.manager ? null : insp.rows.map(r => r.taskId)).catch(() => [] as CleanRow[]),
    inspectionReportsFor(p.name, opts.manager ? null : insp.rows.map(r => r.taskId)).catch(() => ({ ofTheirCleans: [] as ReportRow[], theyDid: [] as ReportRow[] })),
    storyFor(p.name, details.hiredOn),
  ])
  const trainingLate = training.filter(t => t.onTrack && !(t.assignment?.completedAt && (!t.quiz || t.quiz.passedAt)) && !!t.assignment?.dueOn && t.assignment.dueOn < today).length
  const kpis = kpisFor({ tasks, cleans, today, hours: { ok: hours.ok, days: hours.days, thisWeek, lastWeek, last14: hours14 }, training: { done: trainingDone, total: trainingTotal, late: trainingLate } })
  const signals = opts.manager ? signalsFor(kpis, { email: p.email, phone: ob.phone, invitedAt: ob.invitedAt, track: ob.track, hiredOn: details.hiredOn, title: details.title }, issues.filter(i => i.status === 'retraining').length) : []

  return {
    ok: true, migrated, today,
    person: { key: p.key, name: p.name, email: p.email, phone: ob.phone, lang: p.lang, dept: p.dept, market: p.market, code: p.code },
    onboarding: { ...ob, appsNeeded, inspectFirst, trackLabel: TRACKS.find(t => t.key === ob.track)?.label.en || null, steps, percent: Math.round(steps.filter(s => s.done).length / steps.length * 100), handbookVersion: HANDBOOK_VERSION },
    training,
    modules,
    schedule,
    tasks: {
      today: tasks.filter(t => t.date === today),
      upcoming: tasks.filter(t => t.date > today).slice(0, 30),
      recent: tasks.filter(t => t.date < today).reverse().slice(0, 40),
    },
    hours: { ok: hours.ok, error: hours.error, days: hours.days, thisWeek, lastWeek, last14: hours14 },
    inspections: insp,
    stats: {
      cleans30, tasks30, hours14, hoursPerClean: cleans14 && hours14 ? Math.round(hours14 / cleans14 * 10) / 10 : null,
      avgScore: scored.length ? Math.round(scored.reduce((s, r) => s + (r.score || 0), 0) / scored.length * 10) / 10 : null,
      avgPassRate: passed.length ? passed.reduce((s, r) => s + (r.passRate || 0), 0) / passed.length : null,
      inspections: insp.rows.length, trainingDone, trainingTotal,
      quizzesPassed: training.filter(t => t.quiz?.passedAt).length,
      openIssues: issues.filter(i => i.status === 'retraining').length,
    },
    issues,
    activity,
    ...(await managerExtras.then(x => x ? { access: x[0], trainingCleans: x[1] } : {})),
    portal: { details, cleans, kpis, signals, docs, reports, about, story, company, history },
    ms: Date.now() - t0,
  }
}

// ---------------------------------------------------------------- the person's own actions
/** Grade a quiz. 100% passes; the item is marked done on a pass when it was watched (or is quiz-only). */
export async function submitQuiz(p: Person, itemId: string, answers: number[], lang: Lang): Promise<{ ok: true; passed: boolean; score: number; total: number; wrong: number[] } | { ok: false; error: string }> {
  const qs = (await quizzesFor([itemId]))[itemId]
  if (!qs) return { ok: false, error: 'This item has no quiz.' }
  const wrong: number[] = []
  // The answer is the position they tapped in THEIR order; map it back to the stored option.
  const stored = qs.map((q, i) => { const pos = Number(answers?.[i]); const o = optionOrder(p.key, itemId, i, q.options.en.length); return Number.isInteger(pos) && pos >= 0 && pos < o.length ? o[pos] : -1 })
  qs.forEach((q, i) => { if (stored[i] !== q.answer) wrong.push(i) })
  const score = qs.length - wrong.length, passed = wrong.length === 0
  const { error } = await supabaseAdmin().from('training_quiz_attempts').insert({ item_id: itemId, person_key: p.key, score, total: qs.length, passed, answers: stored, lang })
  if (error) return { ok: false, error: isMissing(error) ? 'Quizzes are not switched on yet.' : error.message }
  await logActivity(p.key, 'quiz', { itemId, score, total: qs.length, passed })
  if (passed) { await completeItem(itemId, p.key, lang, 'link'); await afterProgress(p.key) }
  return { ok: true, passed, score, total: qs.length, wrong }
}
/** Done on an item: an item with a quiz is done only through its quiz. */
export async function markDone(p: Person, itemId: string, lang: Lang): Promise<{ ok: boolean; error?: string; needsQuiz?: boolean }> {
  if ((await quizzesFor([itemId]))[itemId]) return { ok: false, needsQuiz: true, error: 'Take the quiz to finish this one.' }
  const r = await completeItem(itemId, p.key, lang, 'link')
  if (!r.ok) return { ok: false, error: r.error }
  await logActivity(p.key, 'completed', { itemId })
  await afterProgress(p.key)
  return { ok: true }
}
export async function setApp(p: Person, app: string, on: boolean, by: string | null): Promise<{ ok: boolean; error?: string }> {
  if (!isApp(app)) return { ok: false, error: 'Unknown app.' }
  const { row, migrated } = await onboardingRow(p.key)
  if (!migrated) return { ok: false, error: `Run migration ${MIGRATION} in Supabase first.` }
  const ob = row?.onboarding && typeof row.onboarding === 'object' ? { ...row.onboarding } : {}
  ob.apps = { ...(ob.apps || {}), [app]: on ? new Date().toISOString() : null }
  const { error } = await supabaseAdmin().from('training_people').update({ onboarding: ob }).eq('key', p.key)
  if (error) return { ok: false, error: error.message }
  await logActivity(p.key, 'step', { app, on }, by)
  await afterProgress(p.key)
  return { ok: true }
}
export async function signHandbook(p: Person, typedName: string): Promise<{ ok: boolean; error?: string }> {
  const name = clean(typedName, 80)
  if (name.length < 4 || name.split(' ').length < 2) return { ok: false, error: 'Type your first and last name.' }
  const { error } = await supabaseAdmin().from('training_people').update({ ack_name: name, ack_at: new Date().toISOString(), ack_version: HANDBOOK_VERSION }).eq('key', p.key)
  if (error) return { ok: false, error: isMissing(error) ? `Run migration ${MIGRATION} in Supabase first.` : error.message }
  await logActivity(p.key, 'signed', { name, version: HANDBOOK_VERSION })
  await afterProgress(p.key)
  return { ok: true }
}

/** After any progress: close retraining issues whose items are all done again, stamp Onboarded once every step is true. */
async function afterProgress(key: string): Promise<void> {
  const db = supabaseAdmin()
  try {
    const p = await personByKey(key)
    if (!p) return
    const [{ data: open }, assigned] = await Promise.all([db.from('team_issues').select('id,item_ids').eq('person_key', key).eq('status', 'retraining'), assignmentsFor(key)])
    const doneIds = assigned.filter(a => a.completedAt).map(a => a.itemId)
    for (const i of (open || []) as any[]) {
      const ids: string[] = Array.isArray(i.item_ids) ? i.item_ids.map(str) : []
      if (ids.length && ids.every(id => doneIds.indexOf(id) >= 0)) {
        await db.from('team_issues').update({ status: 'retrained', closed_at: new Date().toISOString() }).eq('id', i.id)
        await logActivity(key, 'retrained', { issueId: i.id })
      }
    }
    const part = await trainingPart(p)
    if (part.migrated && !part.ob.onboardedAt && part.steps.every(s => s.done)) {
      await db.from('training_people').update({ onboarded_at: new Date().toISOString() }).eq('key', key)
      await logActivity(key, 'onboarded', {})
    }
  } catch { /* the next read catches up */ }
}

// ---------------------------------------------------------------- the manager's actions
/** Onboard someone: their row, track, email, start date; every track item assigned. The invite email goes
 *  ONLY when `invite` is true (Jon, 2026-12-02: "do not send login emails yet") — adding a person and
 *  emailing them are two separate decisions. `apps` ticks the apps we already know they are on. */
export async function onboard(inp: { key?: string; name: string; email?: string | null; phone?: string | null; track: string; market?: string | null; lang?: Lang; startDate?: string | null; dept?: string | null; invite?: boolean; apps?: string[] }, by: string): Promise<{ ok: true; person: Person; assigned: number; emailed: boolean; emailError?: string } | { ok: false; error: string }> {
  const track = trackOf(inp.track)
  if (!track || isReserved(track)) return { ok: false, error: 'Pick a role track.' }
  const name = clean(inp.name, 80)
  if (!name) return { ok: false, error: 'Their name is required.' }
  const email = clean(inp.email, 160).toLowerCase() || null
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'That email does not look right.' }
  const key = clean(inp.key, 120).toLowerCase() || ('crew:' + name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
  const person = await ensurePerson({ key, name, email, dept: inp.dept || track, market: inp.market || null, lang: inp.lang })
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(str(inp.startDate)) ? str(inp.startDate) : ymdET()
  const db = supabaseAdmin()
  const patch: Record<string, any> = { role_track: track, start_date: startDate, active: true }
  if (email) patch.email = email
  if (inp.phone != null) patch.phone = clean(inp.phone, 40) || null
  if (inp.market) patch.market = inp.market
  if (inp.lang) patch.lang = inp.lang === 'es' ? 'es' : 'en'
  const { error } = await db.from('training_people').update(patch).eq('key', person.key)
  if (error) return { ok: false, error: isMissing(error) ? `Run migration ${MIGRATION} in Supabase first.` : error.message }
  const items = trackItems(await listItems(false), track, moduleItemIds(await listModules(true).catch(() => []), track))
  let assignedN = 0
  if (items.length) {
    const rows = items.map(i => ({ item_id: i.id, person_key: person.key, assigned_by: by, due_on: addDays(startDate, 7), reason: 'onboarding' }))
    const { data } = await db.from('training_assignments').upsert(rows, { onConflict: 'item_id,person_key', ignoreDuplicates: true }).select('id')
    assignedN = Array.isArray(data) ? data.length : 0
  }
  const known = (inp.apps || []).filter(isApp)
  if (known.length) {
    const { row } = await onboardingRow(person.key)
    const ob = row?.onboarding && typeof row.onboarding === 'object' ? { ...row.onboarding } : {}
    const apps: Record<string, any> = { ...(ob.apps || {}) }
    for (const a of known) if (!apps[a]) apps[a] = new Date().toISOString()
    await db.from('training_people').update({ onboarding: { ...ob, apps } }).eq('key', person.key)
  }
  await logActivity(person.key, 'onboard', { track, startDate, assigned: assignedN, invite: inp.invite === true }, by)
  const fresh = (await personByKey(person.key)) || person
  let emailed = false, emailError: string | undefined
  if (inp.invite === true && fresh.email) { const r = await sendInvite(fresh, by); emailed = r.ok; emailError = r.error }
  return { ok: true, person: fresh, assigned: assignedN, emailed, emailError }
}

/** Add several people at once. NEVER emails: invites are sent later, on purpose, with inviteMany. */
export async function onboardMany(list: { key?: string; name: string; email?: string | null; track: string; market?: string | null; lang?: Lang; apps?: string[] }[], by: string): Promise<{ ok: true; added: { key: string; name: string; email: string | null; assigned: number }[]; failed: { name: string; error: string }[] }> {
  const added: { key: string; name: string; email: string | null; assigned: number }[] = []
  const failed: { name: string; error: string }[] = []
  for (const x of (list || []).slice(0, 80)) {
    try {
      const r = await onboard({ ...x, key: x.key || crewKey(str(x.name)), invite: false }, by)
      if (r.ok) added.push({ key: r.person.key, name: r.person.name, email: r.person.email, assigned: r.assigned })
      else failed.push({ name: str(x.name), error: r.error })
    } catch (e: any) { failed.push({ name: str(x.name), error: str(e?.message || e) }) }
  }
  return { ok: true, added, failed }
}
/** Send the invite to everyone listed who has an email and has not been invited yet. */
export async function inviteMany(keys: string[], by: string): Promise<{ ok: true; sent: string[]; failed: { name: string; error: string }[]; skipped: number }> {
  const sent: string[] = [], failed: { name: string; error: string }[] = []
  let skipped = 0
  for (const k of Array.from(new Set((keys || []).map(str))).slice(0, 80)) {
    const p = await personByKey(k)
    const { row } = await onboardingRow(k)
    if (!p || !p.email || row?.invited_at) { skipped++; continue }
    const r = await sendInvite(p, by)
    if (r.ok) sent.push(p.name); else failed.push({ name: p.name, error: r.error || 'not sent' })
  }
  return { ok: true, sent, failed, skipped }
}

/** Log an issue against a person and send the retraining: items re-opened, quizzes re-taken, an email. */
export async function retrain(inp: { personKey: string; kind: string; note?: string | null; ref?: string | null; itemIds: string[]; dueOn?: string | null }, by: string): Promise<{ ok: true; issueId: string; reopened: number; emailed: boolean; emailError?: string } | { ok: false; error: string }> {
  const p = await personByKey(inp.personKey)
  if (!p) return { ok: false, error: 'That person is not on file.' }
  const kind = ['red_button', 'inspection', 'guest', 'other'].indexOf(inp.kind) >= 0 ? inp.kind : 'other'
  const itemIds = Array.from(new Set((inp.itemIds || []).map(str).filter(Boolean)))
  const db = supabaseAdmin()
  const { data: issue, error } = await db.from('team_issues').insert({ person_key: p.key, kind, note: clean(inp.note, 600) || null, ref: clean(inp.ref, 120) || null, item_ids: itemIds, status: itemIds.length ? 'retraining' : 'logged', created_by: by }).select('id').single()
  if (error || !issue) return { ok: false, error: isMissing(error) ? `Run migration ${MIGRATION} in Supabase first.` : (error?.message || 'could not log it') }
  const issueId = str((issue as any).id)
  const due = /^\d{4}-\d{2}-\d{2}$/.test(str(inp.dueOn)) ? str(inp.dueOn) : addDays(ymdET(), 3)
  const now = new Date().toISOString()
  let reopened = 0
  for (const id of itemIds) {
    const { data: have } = await db.from('training_assignments').select('id,round').eq('item_id', id).eq('person_key', p.key).maybeSingle()
    const r = have
      ? await db.from('training_assignments').update({ completed_at: null, completed_lang: null, completed_via: null, assigned_at: now, assigned_by: by, due_on: due, reason: 'retraining', issue_id: issueId, round: (Number((have as any).round) || 1) + 1 }).eq('id', (have as any).id)
      : await db.from('training_assignments').insert({ item_id: id, person_key: p.key, assigned_by: by, assigned_at: now, due_on: due, reason: 'retraining', issue_id: issueId })
    if (!r.error) reopened++
  }
  await logActivity(p.key, 'issue', { issueId, kind, items: itemIds.length }, by)
  let emailed = false, emailError: string | undefined
  const invited = !!(await onboardingRow(p.key)).row?.invited_at
  if (itemIds.length && p.email && !invited) emailError = 'Not invited yet, so nothing was emailed. It is on their page.'
  else if (itemIds.length && p.email) {
    const items = (await listItems(true)).filter(i => itemIds.indexOf(i.id) >= 0)
    const r = await sendRetrain(p, items, kind, due)
    emailed = r.ok; emailError = r.error
  } else if (itemIds.length) emailError = 'No email on file — share their page link instead.'
  return { ok: true, issueId, reopened, emailed, emailError }
}

/** Push a market's week: from now on it shows on everyone's page, and each person in it is emailed. */
export async function pushSchedule(weekStart: string, market: string, by: string): Promise<{ ok: true; emailed: number; people: number; missingEmail: string[] } | { ok: false; error: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return { ok: false, error: 'Which week?' }
  if (!(MARKETS as string[]).some(m => m.toLowerCase() === market.toLowerCase())) return { ok: false, error: 'Which market?' }
  const db = supabaseAdmin()
  const ws = sunOf(weekStart)
  const { data: row } = await db.from('team_schedule').select('doc').eq('week_start', ws).eq('market', market).maybeSingle()
  const roster = await weekRoster(ws, market, (row as any)?.doc ?? null)
  const working = roster.people.filter(rp => roster.dates.some(d => rp.days[d]?.status === 'Working' || rp.days[d]?.status === 'On Call'))
  const { data: ppl } = await db.from('training_people').select('*')
  const everyone = ((ppl || []) as any[])
  let emailed = 0
  const missingEmail: string[] = []
  for (const rp of working) {
    const tp = everyone.find(x => nameMatches(str(x.name), rp.name))
    if (!tp?.email) { missingEmail.push(rp.name); continue }
    // Nobody hears from us before their invite (Jon, 2026-12-02): the week still shows on their page.
    if (!tp.invited_at) { missingEmail.push(rp.name + ' (not invited yet)'); continue }
    const lang: Lang = tp.lang === 'es' ? 'es' : 'en'
    const days = roster.dates.map(d => ({ date: d, status: rp.days[d]?.status || 'OFF', shift: rp.days[d]?.shift || null }))
    const r = await sendSchedule({ name: str(tp.name), email: str(tp.email), code: str(tp.code), lang }, ws, market, days)
    if (r.ok) { emailed++; await logActivity(str(tp.key), 'schedule', { weekStart: ws, market }, by) }
  }
  const { error } = await db.from('schedule_pushes').upsert({ week_start: ws, market, pushed_at: new Date().toISOString(), pushed_by: by, emailed })
  if (error) return { ok: false, error: isMissing(error) ? `Run migration ${MIGRATION} in Supabase first.` : error.message }
  return { ok: true, emailed, people: working.length, missingEmail }
}
export async function pushesFor(weekStart: string): Promise<{ market: string; pushedAt: string; pushedBy: string | null; emailed: number }[]> {
  try {
    const { data } = await supabaseAdmin().from('schedule_pushes').select('*').eq('week_start', sunOf(weekStart))
    return ((data || []) as any[]).map(r => ({ market: str(r.market), pushedAt: str(r.pushed_at), pushedBy: r.pushed_by ?? null, emailed: Number(r.emailed) || 0 }))
  } catch { return [] }
}

/** One line per person for the People list: track, onboarding %, open issues. */
export async function onboardingSummary(): Promise<Record<string, { track: Track | null; startDate: string | null; invitedAt: string | null; onboardedAt: string | null; apps: number; ack: boolean; openIssues: number; title: string | null; agency: string | null }>> {
  const out: Record<string, any> = {}
  try {
    const db = supabaseAdmin()
    const [{ data, error }, { data: iss }] = await Promise.all([
      db.from('training_people').select('*'),
      db.from('team_issues').select('person_key').eq('status', 'retraining'),
    ])
    if (error) return {}
    const open: Record<string, number> = {}
    for (const i of (iss || []) as any[]) open[str(i.person_key)] = (open[str(i.person_key)] || 0) + 1
    for (const r of (data || []) as any[]) {
      const ob = onboardingOf(r)
      out[str(r.key)] = { track: ob.track, startDate: ob.startDate, invitedAt: ob.invitedAt, onboardedAt: ob.onboardedAt, apps: APPS.filter(a => ob.apps[a.key]).length, ack: !!r.ack_at, openIssues: open[str(r.key)] || 0, title: r.title ?? null, agency: r.agency ?? null }
    }
  } catch {}
  return out
}

// ---------------------------------------------------------------- email
const EM = {
  en: {
    inviteSub: 'Welcome to Stay Hospitality — your onboarding',
    inviteHead: (n: string) => `Welcome to the team, ${n}`,
    inviteP: ['This is your own page at Stay Hospitality. It has your training, your schedule, your hours, your tasks and your inspections, all in one place.', 'Start with your onboarding. It takes about 30 minutes:'],
    inviteList: ['Set up your apps: Homebase, Breezeway, Slack and Lighthouse', 'Watch your training videos and pass each short quiz', 'Read the Stay standards and sign them'],
    open: 'Open my page', keep: 'Save this email. The link is yours; do not share it.',
    retrainSub: 'Training to redo', retrainHead: (n: string) => `${n}, please redo this training`,
    retrainP: (due: string) => [`After a recent issue, we want to make sure the steps are clear. Please watch these again and pass the quiz by ${due}.`],
    schedSub: (wk: string) => `Your schedule for the week of ${wk}`, schedHead: (n: string) => `${n}, here is your week`,
    schedP: ['Your schedule is posted. It is also on your page any time.'],
    off: 'Off', kinds: { red_button: 'a red-button issue', inspection: 'an inspection', guest: 'a guest issue', other: 'an issue' } as Record<string, string>,
  },
  es: {
    inviteSub: 'Bienvenido a Stay Hospitality — tu incorporación',
    inviteHead: (n: string) => `Bienvenido al equipo, ${n}`,
    inviteP: ['Esta es tu página en Stay Hospitality. Tiene tu capacitación, tu horario, tus horas, tus tareas y tus inspecciones, todo en un lugar.', 'Empieza con tu incorporación. Toma unos 30 minutos:'],
    inviteList: ['Configura tus apps: Homebase, Breezeway, Slack y Lighthouse', 'Mira tus videos de capacitación y aprueba cada prueba corta', 'Lee los estándares de Stay y fírmalos'],
    open: 'Abrir mi página', keep: 'Guarda este correo. El enlace es tuyo; no lo compartas.',
    retrainSub: 'Capacitación para repetir', retrainHead: (n: string) => `${n}, por favor repite esta capacitación`,
    retrainP: (due: string) => [`Después de un problema reciente, queremos asegurarnos de que los pasos estén claros. Por favor mira esto otra vez y aprueba la prueba antes del ${due}.`],
    schedSub: (wk: string) => `Tu horario para la semana del ${wk}`, schedHead: (n: string) => `${n}, esta es tu semana`,
    schedP: ['Tu horario está publicado. También está en tu página en todo momento.'],
    off: 'Libre', kinds: { red_button: 'un problema de botón rojo', inspection: 'una inspección', guest: 'un problema con un huésped', other: 'un problema' } as Record<string, string>,
  },
}
const dayLabel = (ymd: string, lang: Lang) => new Date(ymd + 'T12:00:00').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric' })
const first = (n: string) => escHtml(str(n).split(' ')[0] || n)

// HOW TEAM EMAIL GOES OUT (2026-11-25). The first real approval of a new hire form answered
// "RESEND_API_KEY not set": these three emails were written for Resend alone, and production has no
// Resend key (the same thing owner onboarding found on 2026-11-13). So they go the way the briefs and
// the owner emails go: from a connected Google mailbox first, Resend only if that fails. When both
// fail the reason for each is kept, so the person on Training → People can see why.
const TEAM_SENDER = 'jon@stay-hospitality.com'
export async function teamMail(to: string[], subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  let gmail = ''
  try {
    const g: { ok: boolean; error?: string } = await sendGmail({ fromEmail: TEAM_SENDER, to, subject, html, source: 'team-onboarding' })
    if (g.ok) return { ok: true }
    gmail = str(g.error) || 'not sent'
  } catch (e: any) { gmail = str(e?.message || e) }
  const r = await sendResendEmail({ to, subject, html })
  return r.ok ? { ok: true } : { ok: false, error: `Gmail: ${gmail} · Resend: ${r.error || 'not sent'}`.slice(0, 300) }
}

export async function sendInvite(p: Person, by: string | null): Promise<{ ok: boolean; error?: string }> {
  if (!p.email) return { ok: false, error: 'No email on file.' }
  const t = EM[p.lang]
  const html = stayEmail({
    origin: siteOrigin(), preheader: t.inviteP[0], eyebrow: 'Stay Hospitality', heading: t.inviteHead(first(p.name)),
    paragraphs: t.inviteP.map(escHtml), list: t.inviteList.map(escHtml), ordered: true,
    cta: { label: t.open, url: pageUrl(p.code) }, ctaNote: escHtml(t.keep),
  })
  const r = await teamMail([p.email], t.inviteSub, html)
  try { await supabaseAdmin().from('training_people').update({ invited_at: r.ok ? new Date().toISOString() : null, invite_error: r.ok ? null : (r.error || 'send failed') }).eq('key', p.key) } catch {}
  await logActivity(p.key, 'invited', { ok: r.ok, error: r.error || null }, by)
  return r
}
async function sendRetrain(p: Person, items: TrainingItem[], kind: string, due: string): Promise<{ ok: boolean; error?: string }> {
  const t = EM[p.lang]
  const html = stayEmail({
    origin: siteOrigin(), preheader: t.retrainP(dayLabel(due, p.lang))[0], eyebrow: t.kinds[kind] ? escHtml(t.kinds[kind]) : 'Stay Hospitality', heading: t.retrainHead(first(p.name)),
    paragraphs: t.retrainP(dayLabel(due, p.lang)).map(escHtml), list: items.map(i => escHtml(p.lang === 'es' && i.title.es ? i.title.es : i.title.en)),
    cta: { label: t.open, url: pageUrl(p.code) },
  })
  return teamMail([p.email!], t.retrainSub, html)
}
async function sendSchedule(p: { name: string; email: string; code: string; lang: Lang }, weekStart: string, market: string, days: ScheduleDay[]): Promise<{ ok: boolean; error?: string }> {
  const t = EM[p.lang]
  const html = stayEmail({
    origin: siteOrigin(), preheader: t.schedP[0], eyebrow: escHtml(market), heading: t.schedHead(first(p.name)),
    paragraphs: t.schedP.map(escHtml),
    table: { head: [p.lang === 'es' ? 'Día' : 'Day', p.lang === 'es' ? 'Turno' : 'Shift'], rows: days.map(d => [escHtml(dayLabel(d.date, p.lang)), escHtml(d.status === 'OFF' || d.status === 'REQ OFF' ? t.off : (d.shift || d.status))]) },
    cta: { label: t.open, url: pageUrl(p.code) },
  })
  return teamMail([p.email], t.schedSub(dayLabel(weekStart, p.lang)), html)
}

export { personByKey, ymdET }

// ---------------------------------------------------------------- modules: who has them, and catching people up
export type ModuleStat = { people: number; assigned: number; finished: number; inProgress: number; notStarted: number; missing: number }
/** Per module: the people on its tracks, how many have every lesson assigned, and how many finished them all. */
export async function moduleStats(): Promise<Record<string, ModuleStat>> {
  const out: Record<string, ModuleStat> = {}
  try {
    const db = supabaseAdmin()
    const [mods, { data: ppl, error }, assigned] = await Promise.all([
      listModules(true),
      db.from('training_people').select('key,role_track,active'),
      pageRows((a, b) => db.from('training_assignments').select('item_id,person_key,completed_at').order('id').range(a, b), 20).then(r => r.rows).catch(() => [] as any[]),
    ])
    if (error) return {}
    const byPerson: Record<string, Record<string, boolean>> = {}
    for (const a of assigned as any[]) { const k = str(a.person_key); (byPerson[k] = byPerson[k] || {})[str(a.item_id)] = !!a.completed_at }
    for (const m of mods) {
      const s: ModuleStat = { people: 0, assigned: 0, finished: 0, inProgress: 0, notStarted: 0, missing: 0 }
      for (const p of ((ppl || []) as any[]).filter(x => { const r = roleOf(x.role_track); return x.active !== false && !!r && m.tracks.indexOf(r) >= 0 })) {
        s.people++
        const mine = byPerson[str(p.key)] || {}
        const has = m.itemIds.filter(id => id in mine)
        if (has.length < m.itemIds.length) s.missing++
        if (!has.length) continue
        s.assigned++
        const done = has.filter(id => mine[id]).length
        if (m.itemIds.length && done === m.itemIds.length) s.finished++
        else if (done) s.inProgress++
        else s.notStarted++
      }
      out[m.id] = s
    }
  } catch { /* stats are a convenience */ }
  return out
}
/** Give everyone on a module's tracks any of its lessons they don't have yet (new lessons, new modules). Never re-opens a finished one. */
export async function syncModule(moduleId: string, by: string): Promise<{ ok: true; people: number; created: number } | { ok: false; error: string }> {
  const m = (await listModules(true)).find(x => x.id === moduleId)
  if (!m) return { ok: false, error: 'That module is not on file.' }
  if (!m.itemIds.length) return { ok: false, error: 'This module has no lessons yet.' }
  if (!m.tracks.length) return { ok: false, error: 'Pick at least one role for this module.' }
  const db = supabaseAdmin()
  const { data: ppl, error } = await db.from('training_people').select('key,role_track,active').in('role_track', storedValuesFor(m.tracks))
  if (error) return { ok: false, error: isMissing(error) ? `Run migration ${MIGRATION} in Supabase first.` : error.message }
  const people = ((ppl || []) as any[]).filter(p => { const r = roleOf(p.role_track); return p.active !== false && !!r && m.tracks.indexOf(r) >= 0 })
  const due = addDays(ymdET(), 7)
  let created = 0
  for (const p of people) {
    const rows = m.itemIds.map(id => ({ item_id: id, person_key: str(p.key), assigned_by: by, due_on: due, reason: 'onboarding' }))
    const { data } = await db.from('training_assignments').upsert(rows, { onConflict: 'item_id,person_key', ignoreDuplicates: true }).select('id')
    const n = Array.isArray(data) ? data.length : 0
    created += n
    if (n) await logActivity(str(p.key), 'assigned', { module: m.id, items: n }, by)
  }
  return { ok: true, people: people.length, created }
}
