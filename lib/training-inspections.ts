// TRAINING INSPECTIONS (Jon, 2026-12-09): "first few cleans must be inspected and auto assigned to supervisor
// with note training inspection."
//
// WHO. A team member on a role whose path inspects first cleans (Training → Course → Role paths; housekeeping
// inspects the first 3 by default). Test accounts are skipped.
//
// WHICH CLEANS. Their first N departure cleans, counted from their start date (or the first 400 days back when
// none is on file), in schedule order. A clean of those N that is scheduled from yesterday to three days out
// gets "HK post-clean inspection — <unit>" for the market's supervisor, dated the clean's day, with the
// description opening TRAINING INSPECTION. A first clean already further in the past is left alone: an
// inspection days later would not see the clean. So an old hand onboarded now gets none, and a new hire gets
// one on each of their first N cleans as they are put on the schedule.
//
// EXACTLY ONCE: auto_inspections keyed 'tr:<clean task id>' (no row on a failed creation → retried next run).
// The person's key is in `reason` so their profile can list them. Rides /api/cron/auto-inspections.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { createBreezewayTask, updateBreezewayTask, matchBreezewayPerson, breezewayConfigured, isDepartureCleanName } from './breezeway'
import { getTaskAutomation } from './auto-inspections'
import { neverAssignGuard } from './never-assign'
import { getNoService, skipsInspectionsIn } from './no-service'
import { getPaths, type Track } from './team-admin'
import { roleOf, storedValuesFor } from './team-roles'
import { personTasksExport } from './team-member'

const str = (v: any) => (v == null ? '' : String(v))
const ymdET = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const KEY = (taskId: string) => 'tr:' + taskId
const isTest = (p: any) => /^test\b/i.test(str(p.name)) || /\+[^@]*test[^@]*@/i.test(str(p.email))

export type TrainingClean = { n: number; taskId: string; date: string; unit: string; status: string; inspectionTaskId: string | null; inspectedBy: string[]; state: 'filed' | 'due' | 'missed' | 'later' }

/** The first N departure cleans of one person and where each stands. */
async function firstCleans(p: { key: string; name: string; start_date?: string | null; hired_on?: string | null }, n: number, today: string): Promise<{ clean: any; n: number }[]> {
  if (n <= 0) return []
  const start = str(p.start_date || p.hired_on).slice(0, 10)
  const floor = addDays(today, -400)
  const from = start && start > floor ? start : floor
  const tasks = await personTasksExport(p.name, from, addDays(today, 7))
  const cleans = tasks.filter((t: any) => isDepartureCleanName(t.name) && !/cancel|delet/i.test(str(t.status)))
    .sort((a: any, b: any) => str(a.scheduled_date).localeCompare(str(b.scheduled_date)) || str(a.id).localeCompare(str(b.id)))
  return cleans.slice(0, n).map((c: any, i: number) => ({ clean: c, n: i + 1 }))
}

export async function trainingCleansFor(personKey: string): Promise<{ inspectFirst: number; rows: TrainingClean[] }> {
  const db = supabaseAdmin()
  const today = ymdET()
  const { data: p } = await db.from('training_people').select('key,name,role_track,start_date,hired_on').eq('key', personKey).maybeSingle()
  if (!p) return { inspectFirst: 0, rows: [] }
  const paths = await getPaths()
  const n = paths[roleOf((p as any).role_track) as Track]?.inspectFirst || 0
  if (!n) return { inspectFirst: 0, rows: [] }
  const first = await firstCleans(p as any, n, today)
  const ids = first.map(f => KEY(str(f.clean.id)))
  const { data: filed } = ids.length ? await db.from('auto_inspections').select('reservation_id,task_id,assignees').in('reservation_id', ids) : { data: [] as any[] }
  const byKey: Record<string, any> = {}
  for (const r of (filed || []) as any[]) byKey[str(r.reservation_id)] = r
  const lids = Array.from(new Set(first.map(f => str(f.clean.reference_property_id)).filter(Boolean)))
  const { data: ls } = lids.length ? await db.from('guesty_listings').select('id,nickname,title').in('id', lids) : { data: [] as any[] }
  const unitOf: Record<string, string> = {}
  for (const l of (ls || []) as any[]) unitOf[str(l.id)] = str(l.nickname || l.title)
  return {
    inspectFirst: n,
    rows: first.map(({ clean, n }) => {
      const f = byKey[KEY(str(clean.id))]
      const date = str(clean.scheduled_date).slice(0, 10)
      const state: TrainingClean['state'] = f?.task_id ? 'filed' : date < addDays(today, -1) ? 'missed' : date > addDays(today, 3) ? 'later' : 'due'
      return { n, taskId: str(clean.id), date, unit: unitOf[str(clean.reference_property_id)] || '', status: str(clean.status), inspectionTaskId: f?.task_id ? str(f.task_id) : null, inspectedBy: Array.isArray(f?.assignees) ? f.assignees : [], state }
    }),
  }
}

export async function runTrainingInspections(opts: { dryRun?: boolean } = {}): Promise<{ ok: boolean; people: number; candidates: any[]; created: number; failed: number; error?: string }> {
  const db = supabaseAdmin()
  const today = ymdET()
  const paths = await getPaths()
  const tracks = (Object.keys(paths) as Track[]).filter(t => paths[t].inspectFirst > 0)
  if (!tracks.length) return { ok: true, people: 0, candidates: [], created: 0, failed: 0 }
  const { data: people, error } = await db.from('training_people').select('key,name,email,market,role_track,active,start_date,hired_on').in('role_track', storedValuesFor(tracks))
  if (error) return { ok: false, people: 0, candidates: [], created: 0, failed: 0, error: error.message }
  const team = ((people || []) as any[]).filter(p => p.active !== false && !isTest(p) && tracks.indexOf(roleOf(p.role_track) as Track) >= 0)

  const candidates: any[] = []
  for (const p of team) {
    const first = await firstCleans(p, paths[roleOf(p.role_track) as Track].inspectFirst, today).catch(() => [])
    for (const f of first) {
      const date = str(f.clean.scheduled_date).slice(0, 10)
      if (date < addDays(today, -1) || date > addDays(today, 3)) continue
      candidates.push({ personKey: str(p.key), name: str(p.name), market: str(p.market) || 'Miami', n: f.n, of: paths[roleOf(p.role_track) as Track].inspectFirst, cleanId: str(f.clean.id), listingId: str(f.clean.reference_property_id), date })
    }
  }
  if (!candidates.length) return { ok: true, people: team.length, candidates, created: 0, failed: 0 }
  const { data: filed } = await db.from('auto_inspections').select('reservation_id,task_id').in('reservation_id', candidates.map(c => KEY(c.cleanId)))
  const done = new Set(((filed || []) as any[]).filter(r => r.task_id).map(r => str(r.reservation_id)))
  const todo = candidates.filter(c => !done.has(KEY(c.cleanId)))
  if (opts.dryRun || !breezewayConfigured() || !todo.length) return { ok: true, people: team.length, candidates: todo, created: 0, failed: 0 }

  const lids = Array.from(new Set(todo.map(c => c.listingId).filter(Boolean)))
  const [{ data: ls }, { data: props }, cfg] = await Promise.all([
    db.from('guesty_listings').select('id,nickname,title,building').in('id', lids),
    db.from('breezeway_properties').select('reference_property_id,home_id').in('reference_property_id', lids),
    getTaskAutomation(),
  ])
  const unitOf: Record<string, string> = {}, homeOf: Record<string, number> = {}, metaOf: Record<string, any> = {}
  for (const l of (ls || []) as any[]) { unitOf[str(l.id)] = str(l.nickname || l.title); metaOf[str(l.id)] = l }
  const ns = await getNoService()
  for (const r of (props || []) as any[]) homeOf[str(r.reference_property_id)] = Number(r.home_id)
  let guard: Awaited<ReturnType<typeof neverAssignGuard>> | null = null
  try { guard = await neverAssignGuard() } catch { guard = null }
  const idCache: Record<string, number | null> = {}
  const idOf = async (name: string) => {
    if (name in idCache) return idCache[name]
    if (guard && guard.blocks(name)) return (idCache[name] = null)
    let id: number | null = null
    try { id = await matchBreezewayPerson(name) } catch { id = null }
    return (idCache[name] = id != null && guard && guard.ids.has(Number(id)) ? null : id)
  }

  let created = 0, failed = 0
  for (const c of todo) {
    const home = homeOf[c.listingId]
    if (!Number.isFinite(home)) continue
    const m = metaOf[c.listingId] || {}
    if (skipsInspectionsIn(ns, m.building, m.nickname, m.title)) continue
    const unit = unitOf[c.listingId] || c.listingId
    const sup = cfg.supervisors[c.market] || cfg.supervisors.Miami
    const supId = sup ? await idOf(sup) : null
    const scheduled = c.date >= today ? c.date : today
    const name = `HK post-clean inspection — ${unit}`
    const description =
      `TRAINING INSPECTION. ${c.name} is new: this is their clean ${c.n} of ${c.of} (departure clean, Breezeway task #${c.cleanId}, ${c.date}).\n\n` +
      `Walk the unit right after their clean, before the guest arrives. Score it with the checklist and take your own photos. ` +
      `Show them what was missed in person if you can; anything missed is coaching, not a write-up.\n\n` +
      `Created automatically by Lighthouse (training inspections — Training → Course → Role paths).`
    try {
      const r = await createBreezewayTask({ name, type_department: 'inspection', type_priority: 'high', scheduled_date: scheduled, description, home_id: home, source: 'insp-training' })
      if (!r.ok || !r.data?.id) throw new Error('Breezeway ' + r.status)
      const taskId = str(r.data.id)
      const reused = !!r.reused
      if (!reused && supId != null) { try { await updateBreezewayTask(taskId, { assignments: [supId] }) } catch { /* shows unassigned */ } }
      if (!reused) try {
        await db.from('breezeway_tasks_sync').upsert({ id: taskId, reference_property_id: c.listingId, name, status: 'created', scheduled_date: scheduled, type_department: 'inspection', assignees: supId != null ? [sup] : [], raw: r.data && typeof r.data === 'object' ? r.data : {}, synced_at: new Date().toISOString() }, { onConflict: 'id' })
      } catch { /* sync catches up */ }
      await db.from('auto_inspections').upsert({
        reservation_id: KEY(c.cleanId), listing_id: c.listingId, unit_name: unit, guest_name: 'Training: ' + c.name, check_in: scheduled,
        reason: `training inspection ${c.n}/${c.of} · ${c.personKey} · clean #${c.cleanId}`, market: c.market, task_id: taskId, assignees: supId != null ? [sup] : [],
      }, { onConflict: 'reservation_id' })
      try { await db.from('team_activity').insert({ person_key: c.personKey, kind: 'training_inspection', detail: { n: c.n, of: c.of, unit, cleanId: c.cleanId, inspectionId: taskId, supervisor: supId != null ? sup : null }, by: 'Lighthouse' }) } catch {}
      if (!reused) created++
    } catch (e) {
      failed++
      console.error('training inspections: create failed for clean', c.cleanId, e)
    }
  }
  return { ok: true, people: team.length, candidates: todo, created, failed }
}
