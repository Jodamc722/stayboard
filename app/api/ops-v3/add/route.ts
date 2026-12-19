// OPS BOARD v3.3 · + Add tasks (owner-only preview, build list 5). New tasks are STAGED, never written here:
// /api/one-page/push sends them (guard again, never-assign, create, mirror). plan:edit + superadmin while in preview.
//   GET ?market=            → { ok, items: StagedCreate[] } (staged creates for that market; names masked)
//   POST { name, department, priority, presetId?, date, time?, listingIds[≤40], assigneeId?, assignee?, note?, confirm? }
//        → task guard per unit: block = not staged (reason); warn = staged only with confirm (else needsConfirm);
//          { ok, staged:[{id,unit}], blocked:[{id,unit,reason}], warn:[{id,unit,reason}], needsConfirm }
//   DELETE { key }          → take back one staged create (it never reached Breezeway).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { liveListings } from '@/lib/multical-data'
import { checkTasks } from '@/lib/task-guard'
import { resolveGuardType } from '@/lib/task-guard-rules'
import { neverAssignRefusal } from '@/lib/never-assign'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanText } from '@/lib/api-v1-text'
import { getSetting, getSettingFresh, setSetting } from '@/lib/app-settings'
import { BULK_PRESETS_KEY, readBulkPresets } from '@/lib/one-page-rules'
import { DESK_CREATES_KEY, ADD_MAX, readCreates, addCreates, createsFor } from '@/lib/ops-v3-add-rules'

export const dynamic = 'force-dynamic'
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const DEPTS = ['housekeeping', 'inspection', 'maintenance']
const PRIOS = ['urgent', 'high', 'normal', 'low']
const MARKETS = ['All', 'Miami', 'Broward', 'North', 'NorthAll']
const mkKey = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
const safe = (n: string) => (noCodes(cleanText(n) || '') || '').slice(0, 120)

async function gate(need: 'view' | 'edit') {
  const g = await requireLevel('plan', need)
  if (!g.ok) return { ok: false as const, res: g.res }
  if (!isSuperadmin(str(g.access.email))) return { ok: false as const, res: NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 }) }
  return { ok: true as const, by: str(g.access.email).toLowerCase() }
}

export async function GET(req: NextRequest) {
  const g = await gate('view'); if (!g.ok) return g.res
  const m = str(req.nextUrl.searchParams.get('market'))
  const items = createsFor(readCreates(await getSettingFresh<unknown>(DESK_CREATES_KEY, null).catch(() => null)), MARKETS.includes(m) ? m : 'All')
  return NextResponse.json({ ok: true, items: items.map(({ by: _by, ...e }) => ({ ...e, name: safe(e.name), note: safe(e.note) })) })
}

export async function POST(req: Request) {
  const g = await gate('edit'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const name = str(b?.name).trim().slice(0, 120), note = str(b?.note).trim().slice(0, 300)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(b?.date)) ? str(b.date) : ''
  const time = /^\d{2}:\d{2}$/.test(str(b?.time)) ? str(b.time) : null
  const department = DEPTS.includes(b?.department) ? b.department : 'maintenance'
  const priority = PRIOS.includes(b?.priority) ? b.priority : 'normal'
  const ids: string[] = Array.from(new Set<string>((Array.isArray(b?.listingIds) ? b.listingIds : []).map(str).filter((x: string) => /^[A-Za-z0-9]{6,40}$/.test(x)))).slice(0, ADD_MAX + 1)
  const assigneeId = Number(b?.assigneeId) > 0 ? Number(b.assigneeId) : null
  if (!name || !date || !ids.length) return NextResponse.json({ ok: false, error: 'A task name, a day and at least one unit are needed.' }, { status: 400 })
  if (ids.length > ADD_MAX) return NextResponse.json({ ok: false, error: `At most ${ADD_MAX} units at a time.` }, { status: 400 })
  // Breezeway report pages are public: no codes in a task name or note (same rule as the bulk bar).
  if (noCodes(name) !== name || noCodes(note) !== note) return NextResponse.json({ ok: false, error: 'The name or note looks like it holds a code. Take it out and try again.' }, { status: 400 })
  if (assigneeId) { const no = await neverAssignRefusal({ ids: [assigneeId] }); if (no) return NextResponse.json({ ok: false, error: no }, { status: 400 }) }
  try {
    const presets = readBulkPresets(await getSetting<unknown>(BULK_PRESETS_KEY, null).catch(() => null))
    const preset = presets.find(p => p.id === str(b?.presetId)) || null
    const guardType = resolveGuardType(name, preset)
    const verdicts = await checkTasks(ids.map(listingId => ({ listingId, name, date, type: guardType })))
    const units = new Map((await liveListings()).map(u => [u.listingId, u]))
    const staged: { id: string; unit: string }[] = [], blocked: { id: string; unit: string; reason: string }[] = [], warn: { id: string; unit: string; reason: string }[] = []
    const items: any[] = []
    const at = new Date().toISOString()
    ids.forEach((id, i) => {
      const u = units.get(id), v = verdicts[i], unit = u?.unit || id
      if (!u) { blocked.push({ id, unit, reason: 'Not a live unit.' }); return }
      if (v.level === 'block') { blocked.push({ id, unit, reason: v.reason }); return }
      if (v.level === 'warn') { warn.push({ id, unit, reason: v.reason }); if (b?.confirm !== true) return }
      items.push({ listingId: id, unit, market: u.market, name, department, priority, date, time, assigneeId, assignee: assigneeId ? str(b?.assignee).slice(0, 80) || null : null, note, warn: v.level === 'warn' ? v.reason : null, by: g.by, at, guardType })
      staged.push({ id, unit })
    })
    if (warn.length && b?.confirm !== true) return NextResponse.json({ ok: true, staged: [], blocked, warn, needsConfirm: true })
    if (items.length) {
      const store = readCreates(await getSettingFresh<unknown>(DESK_CREATES_KEY, null).catch(() => null))
      const w = await setSetting(DESK_CREATES_KEY, addCreates(store, items, mkKey), g.by)
      if (!w.ok) return NextResponse.json({ ok: false, error: 'Could not stage them. Try again.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, staged, blocked, warn, needsConfirm: false })
  } catch (e) {
    console.error('ops-v3 add', e)
    return NextResponse.json({ ok: false, error: 'Could not check the units. Try again.' }, { status: 500 })
  }
}

export async function DELETE(req: Request) {
  const g = await gate('edit'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const key = str(b?.key)
  const store = readCreates(await getSettingFresh<unknown>(DESK_CREATES_KEY, null).catch(() => null))
  if (!store[key]) return NextResponse.json({ ok: false, error: 'Nothing staged under that key.' }, { status: 404 })
  delete store[key]
  const w = await setSetting(DESK_CREATES_KEY, store, g.by)
  return NextResponse.json({ ok: w.ok, ...(w.ok ? {} : { error: 'Could not remove it. Try again.' }) })
}
