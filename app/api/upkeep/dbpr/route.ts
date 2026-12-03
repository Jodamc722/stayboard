// THE DBPR INSPECTION CHECKLIST on the Upkeep page (lib/dbpr; Jon, 2026-12-02).
// GET  → every building on the list with its open round, line by line, and what the page may add.
// POST { op }:
//   mark    { place, item, state: 'done' | 'needed' | 'na' | null, note, initials }  one line, signed (edit)
//   photo   { place, item, url, remove }   a photo on a line, after /api/upkeep/dbpr/photo stored it (edit)
//   schedule { place, date }          an inspection is on the calendar: open the round, finish by the day before (full)
//   close   { place }                 every line is checked: close the round, complete the Breezeway task (edit)
//   place   { id | ref, on, everyDays, withinDays, people }   add a building or change its settings (full)
//   start   { place }                 open a round now (full)
//   remove  { place }                 take a building off the list (full)
//   run     { dry, place }            the same pass the scheduler makes (full)
// Gated by the 'dbpr' key (lib/features.ts): view reads, edit does the inspection, full runs the list.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { dbprView, markDbpr, closeDbpr, saveDbprPlace, removeDbprPlace, startDbpr, runDbpr, dbprBuildings, photoDbpr, scheduleDbpr } from '@/lib/dbpr'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const levelOf = (access: any) => { const lv = String(access?.levels?.dbpr || ''); return { canMark: lv === 'edit' || lv === 'full', canEdit: lv === 'full' } }

export async function GET(req: NextRequest) {
  const gate = await requireLevel('dbpr', 'view')
  if (!gate.ok) return gate.res
  const by = String(gate.access.email || 'dbpr')
  const [view, buildings] = await Promise.all([dbprView(by), req.nextUrl.searchParams.get('options') === '1' ? dbprBuildings() : Promise.resolve(null)])
  return NextResponse.json({ ...view, buildings, ...levelOf(gate.access), me: by })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({} as any))
  const op = String(body?.op || '')
  const gate = await requireLevel('dbpr', op === 'mark' || op === 'close' || op === 'photo' ? 'edit' : 'full')
  if (!gate.ok) return gate.res
  const by = String(gate.access.email || 'dbpr')
  const done = (v: any) => NextResponse.json({ ...v, ...levelOf(gate.access), me: by }, { status: v.ok === false ? 400 : 200 })
  if (op === 'mark') {
    const state = body.state === 'done' || body.state === 'needed' || body.state === 'na' ? body.state : null
    return done(await markDbpr({ place: String(body.place || ''), item: String(body.item || ''), state, note: String(body.note || ''), initials: String(body.initials || '') }, by))
  }
  if (op === 'photo') return done(await photoDbpr({ place: String(body.place || ''), item: String(body.item || ''), url: String(body.url || ''), remove: body.remove === true }, by))
  if (op === 'schedule') {
    const v = await scheduleDbpr(String(body.place || ''), String(body.date || ''), by)
    let run = null
    if (v.ok) { try { run = await runDbpr({ only: String(body.place || ''), by }) } catch { run = null } }
    return done(run ? { ...(await dbprView(by)), run } : v)
  }
  if (op === 'close') return done(await closeDbpr(String(body.place || ''), by))
  if (op === 'place') {
    const v = await saveDbprPlace(body.place_settings || {}, by)
    // Somebody was just picked, or the building was just added: file its task now, not at the next run.
    let run = null
    if (v.ok) { try { run = await runDbpr({ only: String(body.place_settings?.id || body.place_settings?.ref || ''), by }) } catch { run = null } }
    return done(run ? { ...(await dbprView(by)), run } : v)
  }
  if (op === 'start') {
    const v = await startDbpr(String(body.place || ''), by)
    let run = null
    if (v.ok) { try { run = await runDbpr({ only: String(body.place || ''), by }) } catch { run = null } }
    return done(run ? { ...(await dbprView(by)), run } : v)
  }
  if (op === 'remove') return done(await removeDbprPlace(String(body.place || ''), by))
  if (op === 'run') {
    const run = await runDbpr({ dryRun: body.dry === true, only: body.place ? String(body.place) : undefined, by })
    return done({ ...(await dbprView(by)), run })
  }
  return NextResponse.json({ ok: false, error: 'unknown op' }, { status: 400 })
}
