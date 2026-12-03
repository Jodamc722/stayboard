// THE DBPR INSPECTION CHECKLIST (Jon, 2026-12-02) — a live checklist per building in Lighthouse, with
// ONE Breezeway task open for the building until every line is checked. The rules, the requirements
// and the words are lib/dbpr-rules.ts; the page is /upkeep/dbpr, also a tab on Upkeep (components/DbprInspection).
//
// Saved in the `dbpr_inspections` app setting (no table of its own): the buildings on the list, who
// gets each building's task, the open round with its marks, and the finished rounds.
//
// The Breezeway side runs with the property programs (app/api/cron/site-programs, four times a day):
//   · a building whose interval is up gets a new round;
//   · an open round has one task, on the building's own Breezeway home, for the people picked. Its
//     note is only the link to that building's checklist. It is filed once; an unfinished one is
//     moved to today with what is left, and how late, in its title;
//   · a round with every line checked is closed and its task completed.
// A task somebody removed or completed in Breezeway today is not filed again today. No-inspection
// buildings (lib/no-service) never get a task. Nobody picked = the checklist is live, no task is filed.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { getNoService, skipsInspectionsIn } from './no-service'
import { isTaskDone, isTaskGone } from './task-categories'
import { breezewayConfigured, createBreezewayTask, updateBreezewayTask, completeBreezewayTask, cancelBreezewayTask, createBreezewayComment, reopenBreezewayTask } from './breezeway'
import { homeForBuilding, placeOptions, ymdET } from './site-programs'
import { DBPR_KEY, DBPR_FORM_URL, cleanState, cleanPlace, itemsOf, progress, step, openRound, markItem, finishRound, lateDays, scheduleInspection, addPhoto, removePhoto, nextDue, taskTitle, taskNote, isOurTitle, slug, DEFAULT_EVERY_DAYS, DEFAULT_WITHIN_DAYS, type DbprState, type DbprPlace, type DbprItem, type MarkState, type Progress } from './dbpr-rules'

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
const str = (v: any) => (v == null ? '' : String(v)).trim()
export const dbprUrl = (placeId: string) => APP_URL + '/upkeep/dbpr?place=' + encodeURIComponent(placeId)
const bzTaskUrl = (id: string) => 'https://app.breezeway.io/task/' + encodeURIComponent(id)
/** A short fingerprint of a task note, so the note is only re-sent when it changed. */
const tag = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h) }

async function load(): Promise<DbprState> {
  const st = cleanState(await getSettingFresh<unknown>(DBPR_KEY, null))
  // Eden is the building Jon asked for. Added once; taking it off the list later sticks.
  if (st.seeded < 1) {
    if (!st.places.some(p => p.id === 'eden')) st.places.push({ id: 'eden', ref: 'Eden', label: 'Eden', on: true, everyDays: DEFAULT_EVERY_DAYS, withinDays: DEFAULT_WITHIN_DAYS, people: [], round: null, history: [] })
    st.seeded = 1
  }
  // WHO GETS EDEN'S TASK (Jon, 2026-12-02: "Guillermo, maintenance"): the Broward supervisor and the
  // maintenance lead, the same two Breezeway people the exterior programs already name. Set once, and
  // only while nobody is picked; changed after that under Settings on the page.
  if (st.seeded < 2) {
    const eden = st.places.find(p => p.id === 'eden')
    if (eden && !eden.people.length) eden.people = [{ id: 283509, name: 'Guillermo Hernandez' }, { id: 203520, name: 'Gehron Regis' }]
    st.seeded = 2
  }
  return st
}
const save = (st: DbprState, by: string) => setSetting(DBPR_KEY, st, by)

export type PlaceView = DbprPlace & { progress: Progress; late: number; nextDue: string | null; taskUrl: string | null; link: string }
export type DbprView = { ok: boolean; day: string; formUrl: string; items: DbprItem[]; places: PlaceView[]; lastRun: string | null; lastError: string | null; error?: string }

function viewOf(st: DbprState, day: string): DbprView {
  const items = itemsOf(st)
  return {
    ok: true, day, formUrl: DBPR_FORM_URL, items, lastRun: st.lastRun, lastError: st.lastError,
    places: st.places.map(p => ({ ...p, progress: progress(items, p.round), late: lateDays(p.round, day), nextDue: p.round ? null : nextDue(p, day), taskUrl: p.round?.taskId ? bzTaskUrl(p.round.taskId) : null, link: dbprUrl(p.id) })),
  }
}

/** The page's read. A building whose round is due gets it opened here, so the checklist is there the moment the page is. */
export async function dbprView(by = 'dbpr'): Promise<DbprView> {
  const st = await load(), day = ymdET(new Date()), items = itemsOf(st)
  let changed = false
  st.places = st.places.map(p => { if (step(p, items, day).open) { changed = true; return { ...p, round: openRound(p, day) } } return p })
  if (changed) await save(st, by)
  return viewOf(st, day)
}

/** Mark one line Completed, Needed or Not applicable (state null clears it). Never closes the round: closing is its own step. */
export async function markDbpr(input: { place: string; item: string; state: MarkState | null; note?: string; initials?: string }, by: string): Promise<DbprView> {
  const st = await load(), day = ymdET(new Date()), items = itemsOf(st)
  const i = st.places.findIndex(p => p.id === slug(input.place))
  if (i < 0) return { ...viewOf(st, day), ok: false, error: 'That building is not on the DBPR list.' }
  const r = markItem(st.places[i], items, slug(input.item), input.state, by, new Date().toISOString(), input.note, input.initials)
  if (!r.ok) return { ...viewOf(st, day), ok: false, error: r.error }
  st.places[i] = r.place
  const w = await save(st, by)
  return w.ok ? viewOf(st, day) : { ...viewOf(st, day), ok: false, error: w.error || 'That did not save.' }
}

/** A photo on one line of the open round (optional), added after the upload or taken off by its address. */
export async function photoDbpr(input: { place: string; item: string; url: string; remove?: boolean }, by: string): Promise<DbprView> {
  const st = await load(), day = ymdET(new Date()), items = itemsOf(st)
  const i = st.places.findIndex(p => p.id === slug(input.place))
  if (i < 0) return { ...viewOf(st, day), ok: false, error: 'That building is not on the DBPR list.' }
  if (input.remove) st.places[i] = removePhoto(st.places[i], slug(input.item), str(input.url))
  else {
    const r = addPhoto(st.places[i], items, slug(input.item), { url: str(input.url), by, at: new Date().toISOString() })
    if (!r.ok) return { ...viewOf(st, day), ok: false, error: r.error }
    st.places[i] = r.place
  }
  const w = await save(st, by)
  return w.ok ? viewOf(st, day) : { ...viewOf(st, day), ok: false, error: w.error || 'That did not save.' }
}

/**
 * AN INSPECTION IS ON THE CALENDAR (Jon, 2026-12-02: "this should be triggered anytime an inspection
 * needs to be scheduled"). Opens the building's round if none is open and sets its finish-by day to
 * the day before the inspection. The caller runs the pass after, so the task is filed at once.
 */
export async function scheduleDbpr(placeId: string, inspectionOn: string, by: string): Promise<DbprView> {
  const st = await load(), day = ymdET(new Date())
  const i = st.places.findIndex(p => p.id === slug(placeId))
  if (i < 0) return { ...viewOf(st, day), ok: false, error: 'That building is not on the DBPR list.' }
  const r = scheduleInspection(st.places[i], day, str(inspectionOn))
  if (!r.ok) return { ...viewOf(st, day), ok: false, error: r.error }
  st.places[i] = r.place
  const w = await save(st, by)
  return w.ok ? viewOf(st, day) : { ...viewOf(st, day), ok: false, error: w.error || 'That did not save.' }
}

/** Close a round whose every line is checked: it goes to the history and its Breezeway task is completed. */
async function closeRound(st: DbprState, i: number, day: string, by: string): Promise<string> {
  const p = st.places[i], items = itemsOf(st)
  if (!p.round || !progress(items, p.round).complete) return ''
  const taskId = p.round.taskId
  st.places[i] = finishRound(p, items, day, by)
  if (!taskId || !breezewayConfigured()) return p.label + ': round closed'
  try { await createBreezewayComment(taskId, 'Every line of the DBPR checklist is checked in Lighthouse (' + dbprUrl(p.id) + '). Closing this task.') } catch { /* the completion below is what matters */ }
  const c = await completeBreezewayTask(taskId).catch((e: any) => ({ ok: false, status: 0, data: null, text: String(e?.message || e) }))
  return p.label + ': round closed' + (c.ok ? ', Breezeway task ' + taskId + ' completed' : ', but Breezeway did not complete task ' + taskId + ' (' + c.status + ')')
}
export async function closeDbpr(placeId: string, by: string): Promise<DbprView> {
  const st = await load(), day = ymdET(new Date())
  const i = st.places.findIndex(p => p.id === slug(placeId))
  if (i < 0) return { ...viewOf(st, day), ok: false, error: 'That building is not on the DBPR list.' }
  if (!st.places[i].round || !progress(itemsOf(st), st.places[i].round).complete) return { ...viewOf(st, day), ok: false, error: 'Some lines are still open.' }
  const line = await closeRound(st, i, day, by)
  if (/did not complete/.test(line)) st.lastError = line
  await save(st, by)
  return viewOf(st, day)
}

/** Add a building, or change who gets its task, how often it repeats, how long a round may take, and whether it is on. */
export async function saveDbprPlace(input: any, by: string): Promise<DbprView> {
  const st = await load(), day = ymdET(new Date())
  const id = slug(str(input?.id) || str(input?.ref))
  const i = st.places.findIndex(p => p.id === id)
  const cur = i >= 0 ? st.places[i] : null
  const next = cleanPlace({ ...(cur || {}), ...input, id, ref: cur ? cur.ref : str(input?.ref), label: cur ? cur.label : str(input?.label) || str(input?.ref), round: cur ? cur.round : null, history: cur ? cur.history : [] })
  if (!next) return { ...viewOf(st, day), ok: false, error: 'Pick a building.' }
  // A changed finish-by window moves the open round's date with it.
  if (next.round && cur && cur.withinDays !== next.withinDays) next.round = { ...next.round, dueOn: new Date(Date.parse(next.round.startedOn + 'T12:00:00Z') + next.withinDays * 86400000).toISOString().slice(0, 10) }
  if (i >= 0) st.places[i] = next; else st.places.push(next)
  const w = await save(st, by)
  return w.ok ? viewOf(st, day) : { ...viewOf(st, day), ok: false, error: w.error || 'That did not save.' }
}

/** Take a building off the list. Its open Breezeway task is cancelled (not completed: the work was not done). */
export async function removeDbprPlace(placeId: string, by: string): Promise<DbprView> {
  const st = await load(), day = ymdET(new Date())
  const p = st.places.find(x => x.id === slug(placeId))
  if (!p) return { ...viewOf(st, day), ok: false, error: 'That building is not on the DBPR list.' }
  if (p.round?.taskId && breezewayConfigured()) { try { await cancelBreezewayTask(p.round.taskId) } catch { /* left open; it can be removed in Breezeway */ } }
  st.places = st.places.filter(x => x.id !== p.id)
  await save(st, by)
  return viewOf(st, day)
}

/** Open a round now, whatever the interval says (an inspection is announced, or the last round is stale). */
export async function startDbpr(placeId: string, by: string): Promise<DbprView> {
  const st = await load(), day = ymdET(new Date())
  const i = st.places.findIndex(p => p.id === slug(placeId))
  if (i < 0) return { ...viewOf(st, day), ok: false, error: 'That building is not on the DBPR list.' }
  if (!st.places[i].round) { st.places[i] = { ...st.places[i], on: true, round: openRound(st.places[i], day) }; await save(st, by) }
  return viewOf(st, day)
}

export type DbprRun = { ok: boolean; day: string; created: number; moved: number; updated: number; closed: number; opened: number; lines: string[]; error?: string }

/** One pass over every building on the list. `dryRun` says what it would do and changes nothing. */
export async function runDbpr(opts: { dryRun?: boolean; only?: string; by?: string } = {}): Promise<DbprRun> {
  const day = ymdET(new Date()), by = opts.by || 'dbpr'
  const out: DbprRun = { ok: true, day, created: 0, moved: 0, updated: 0, closed: 0, opened: 0, lines: [] }
  try {
    const st = await load(), items = itemsOf(st)
    const noSvc = await getNoService().catch(() => null)
    const db = supabaseAdmin()
    for (let i = 0; i < st.places.length; i++) {
      let p = st.places[i]
      if (opts.only && p.id !== slug(opts.only)) continue
      // Every line checked: close it (the page asks first; a round left checked is closed by the next run).
      if (p.round && progress(items, p.round).complete) {
        if (opts.dryRun) { out.lines.push(p.label + ': would close the round' + (p.round.taskId ? ' and complete task ' + p.round.taskId : '')); continue }
        const line = await closeRound(st, i, day, by)
        out.closed++; out.lines.push(line)
        if (/did not complete/.test(line)) st.lastError = line
        continue
      }
      const s = step(p, items, day)
      if (s.open) {
        out.opened++
        if (!opts.dryRun) { p = { ...p, round: openRound(p, day) }; st.places[i] = p }
        out.lines.push(p.label + ': ' + (opts.dryRun ? 'would open' : 'opened') + ' a round (' + s.why + ')')
      }
      if (!s.wantTask) { if (!s.open) out.lines.push(p.label + ': ' + s.why); continue }
      if (!breezewayConfigured()) { out.lines.push(p.label + ': Breezeway is not configured, so no task'); continue }
      if (skipsInspectionsIn(noSvc, p.label, p.ref)) { out.lines.push(p.label + ': no-inspection building, no task'); continue }
      if (!p.people.length) { out.lines.push(p.label + ': nobody is picked for the task yet, so none is filed'); continue }
      const want = p.people.map(x => x.id)
      const round = p.round || openRound(p, day)
      const note = taskNote(p, dbprUrl(p.id)), noteTag = tag(note)

      // The task this round already has, as the mirror knows it.
      let t: any = null
      if (round.taskId) {
        const { data } = await db.from('breezeway_tasks_sync').select('id,name,status,finished_at,scheduled_date,assignees,upd:raw->>updated_at').eq('id', round.taskId).limit(1)
        t = ((data || []) as any[])[0] || null
      }
      const etDay = (v: any) => { const d = v ? new Date(str(v)) : null; return d && !isNaN(d.getTime()) ? ymdET(d) : '' }
      // THE TASK CANNOT BE FINISHED WHILE LINES ARE OPEN (Jon, 2026-12-02: "the task can't be completed
      // unless everything on that list has been marked"). Breezeway lets anyone tap Complete, so a
      // task finished early is put back: reopened when Breezeway takes it, and otherwise replaced by
      // a new one in this same run. A task somebody REMOVED is different: that is a person saying
      // "not today", so it is not filed again until tomorrow.
      if (t && !isTaskGone(t.status) && isTaskDone(t.status, t.finished_at)) {
        const left = progress(items, round).left
        if (opts.dryRun) { out.lines.push(p.label + ': task ' + round.taskId + ' was completed in Breezeway with ' + left + ' lines open; would reopen it'); continue }
        const back = await reopenBreezewayTask(round.taskId as string).catch((e: any) => ({ ok: false, status: 0, data: null, text: String(e?.message || e) }))
        if (back.ok) {
          try { await createBreezewayComment(round.taskId as string, 'Reopened: ' + left + ' line' + (left === 1 ? ' is' : 's are') + ' still open on the checklist in Lighthouse (' + dbprUrl(p.id) + '). This task closes by itself when every line is marked.') } catch { /* the reopen is what matters */ }
          out.lines.push(p.label + ': task ' + round.taskId + ' was completed in Breezeway with ' + left + ' lines open; reopened')
          // The mirror still says finished until its next sync; say so here, or the next run would reopen (and comment) again.
          try { await db.from('breezeway_tasks_sync').update({ status: 'created', finished_at: null }).eq('id', round.taskId) } catch { /* the sync catches up */ }
          t = { ...t, status: 'created', finished_at: null }
        } else {
          out.lines.push(p.label + ': task ' + round.taskId + ' was completed in Breezeway with ' + left + ' lines open and could not be reopened; a new one is filed')
          p = { ...p, round: { ...round, taskId: null, taskDay: null, taskNote: null } }; st.places[i] = p
          t = null
        }
      } else if (t && isTaskGone(t.status)) {
        const today = str(t.scheduled_date).slice(0, 10) === day || etDay(t.upd) === day || round.taskDay === day
        if (today) { out.lines.push(p.label + ': task ' + round.taskId + ' was removed in Breezeway today with ' + progress(items, round).left + ' lines open; not filed again today'); continue }
        out.lines.push(p.label + ': task ' + round.taskId + ' was removed in Breezeway with lines still open; a new one is filed')
        if (!opts.dryRun) { p = { ...p, round: { ...round, taskId: null, taskDay: null, taskNote: null } }; st.places[i] = p }
        t = null
      }
      if (t && p.round?.taskId) {
        const body: any = {}
        const has: number[] = (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => Number(a?.id)).filter((n: number) => Number.isFinite(n))
        const moving = str(t.scheduled_date).slice(0, 10) < day
        if (moving) body.scheduled_date = day
        if (isOurTitle(t.name, p) && str(t.name).replace(/^\s*\[Moved to [^\]]+\]\s*/i, '').trim() !== s.title) body.name = s.title
        if (want.some(id => has.indexOf(id) < 0)) body.assignments = Array.from(new Set(has.concat(want)))
        if (round.taskNote !== noteTag) body.description = note
        if (!Object.keys(body).length) { out.lines.push(p.label + ': task ' + round.taskId + ' is up to date (' + s.why + ')'); continue }
        if (opts.dryRun) { out.lines.push(p.label + ': would ' + (moving ? 'move task ' + round.taskId + ' to today' : 'update task ' + round.taskId) + ' (' + s.title + ')'); continue }
        const r = await updateBreezewayTask(round.taskId as string, body)
        if (!r.ok) { out.lines.push(p.label + ': Breezeway said ' + r.status + ' ' + str(r.text).slice(0, 120)); st.lastError = p.label + ': Breezeway ' + r.status; continue }
        if (moving) out.moved++; else out.updated++
        st.places[i] = { ...p, round: { ...(p.round || round), taskDay: moving ? day : round.taskDay, taskNote: noteTag } }
        out.lines.push(p.label + ': ' + (moving ? 'moved task ' + round.taskId + ' to today' : 'updated task ' + round.taskId) + ' (' + s.title + ')')
        continue
      }
      // None open: file the one task.
      const home = await homeForBuilding(p.ref, p.label)
      if (home.homeId == null) { out.lines.push(p.label + ': no Breezeway home found for the building, so no task'); st.lastError = p.label + ': no Breezeway home'; continue }
      if (opts.dryRun) { out.lines.push(p.label + ': would file "' + s.title + '" at ' + home.where + ' for ' + p.people.map(x => x.name).join(', ')); continue }
      const res = await createBreezewayTask({ home_id: home.homeId, name: s.title, type_department: 'inspection', scheduled_date: day, source: 'dbpr', by, template_id: null, description: note, assignments: want })
      const id = res.ok && res.data ? str(res.data.id) : str((res as any).reused?.id)
      if (!id) { out.lines.push(p.label + ': Breezeway said ' + res.status + ' ' + str(res.text).slice(0, 120)); st.lastError = p.label + ': Breezeway ' + res.status; continue }
      out.created++
      st.places[i] = { ...p, round: { ...(p.round || round), taskId: id, taskDay: day, taskNote: noteTag } }
      out.lines.push(p.label + ': filed task ' + id + ' at ' + home.where + ' for ' + p.people.map(x => x.name).join(', '))
    }
    if (!opts.dryRun) { st.lastRun = new Date().toISOString(); if (!out.lines.some(l => /Breezeway said|did not complete|no Breezeway home/.test(l))) st.lastError = null; await save(st, by) }
    return out
  } catch (e: any) {
    return { ...out, ok: false, error: String(e?.message || e).slice(0, 200) }
  }
}

/** The buildings the page offers to add. */
export async function dbprBuildings(): Promise<{ key: string; units: number }[]> {
  try { return (await placeOptions()).buildings.map(b => ({ key: b.key, units: b.units })) } catch { return [] }
}
