// ONE-PAGE DESK BULK BAR: the dry run. For one task name + date, judges every chosen unit with the task guard
// (lib/task-guard) before anything is created. Read-only, plan:view.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { checkTasks } from '@/lib/task-guard'
import { resolveGuardType } from '@/lib/task-guard-rules'
import { getSetting } from '@/lib/app-settings'
import { BULK_PRESETS_KEY, readBulkPresets, type BulkPreset } from '@/lib/one-page-rules'

export const dynamic = 'force-dynamic'

/** The preset a bulk run came from, read from the server's own list (never trusted from the page). */
async function presetOf(id: unknown): Promise<BulkPreset | null> {
  const want = String(id || '')
  if (!want) return null
  const list = readBulkPresets(await getSetting<unknown>(BULK_PRESETS_KEY, null).catch(() => null))
  return list.find(p => p.id === want) || null
}

export async function POST(req: Request) {
  const gate = await requireLevel('plan', 'view')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const name = String(body?.name || '').slice(0, 120)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.date || '')) ? String(body.date) : ''
  const ids: string[] = (Array.isArray(body?.listingIds) ? body.listingIds : []).map((x: any) => String(x)).filter((x: string) => /^[A-Za-z0-9]{6,40}$/.test(x)).slice(0, 300)
  if (!name || !date || !ids.length) return NextResponse.json({ ok: false, error: 'name, date and units are needed' }, { status: 400 })
  try {
    const type = resolveGuardType(name, await presetOf(body?.presetId))
    const v = await checkTasks(ids.map(listingId => ({ listingId, name, date, type })))
    return NextResponse.json({ ok: true, verdicts: ids.map((id, i) => ({ id, level: v[i].level, reason: v[i].reason })) })
  } catch (e: any) {
    console.error('one-page guard', e)
    return NextResponse.json({ ok: false, error: 'Could not check the bookings.' }, { status: 500 })
  }
}
