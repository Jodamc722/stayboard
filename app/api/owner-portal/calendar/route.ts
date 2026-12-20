// THE OWNER'S MULTI-CALENDAR, BUILT BUT NOT OPEN TO OWNERS (lib/owner-portal-calendar-rules; Jon, 2026-12-20: "Don't
// make the multi calendar active, but you can build it. Don't give them access to view it, only me for now.").
// Superadmin only (requireAdmin('owner')): no owner session, no team role and no read-everything grant opens it.
//   GET                          → every onboarding portal, its units and whether each is linked to a Guesty listing
//   GET ?code=<oo code>&from=YYYY-MM-DD&days=N → that owner's units, night by night, as the owner would see them
//   PATCH { overviewOn } | { ownersCanSee } → the switches for the owners' Overview tab and its calendar (both off)
// What it returns is only what an owner may see: booked, owner stay, maintenance, blocked or open, with the channel and
// the arrival and departure days. No guest names or contacts, no money, no block notes, no other owner's units.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { listRecords, readRecord } from '@/lib/owner-onboard-server'
import { portalUnits } from '@/lib/owner-portal-calendar-rules'
import { ownerCalendar, calendarOpenToOwners, setCalendarOpenToOwners, overviewOpenToOwners, setOverviewOpenToOwners, todayET } from '@/lib/owner-portal-calendar'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: NextRequest) {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  const db = supabaseAdmin()
  const code = String(req.nextUrl.searchParams.get('code') || '').trim()

  if (!code) {
    // THE LINK CHECK: every portal and its units, linked or not
    const index = await listRecords()
    const portals: any[] = []
    for (const x of index) {
      const r = await readRecord(x.code)
      if (!r) continue
      const units = portalUnits(r as any)
      portals.push({ code: r.code, owner: String(r.custom?.ownerName || ''), property: String(r.attach?.property || ''), archived: !!r.archived, completed: !!(r as any).completedAt, units })
    }
    const ids = Array.from(new Set(portals.flatMap(p => p.units.map((u: any) => u.listingId)).filter(Boolean)))
    const { data } = ids.length ? await db.from('guesty_listings').select('id,nickname,status').in('id', ids) : { data: [] as any[] }
    const by = new Map(((data || []) as any[]).map(l => [String(l.id), l]))
    for (const p of portals) p.units = p.units.map((u: any) => { const l: any = u.listingId ? by.get(u.listingId) : null; return { ...u, nickname: l?.nickname || '', listingStatus: u.listingId ? (l ? String(l.status || '') : 'missing') : '' } })
    portals.sort((a, b) => Number(a.archived) - Number(b.archived) || a.owner.localeCompare(b.owner))
    return NextResponse.json({ ok: true, portals, ownersCanSee: await calendarOpenToOwners(true), overviewOn: await overviewOpenToOwners(true) }, { headers: NO_STORE })
  }

  const r = await readRecord(code)
  if (!r) return NextResponse.json({ ok: false, error: 'No such onboarding link.' }, { status: 404, headers: NO_STORE })
  const fromQ = String(req.nextUrl.searchParams.get('from') || '')
  const start = /^\d{4}-\d{2}-\d{2}$/.test(fromQ) ? fromQ : todayET()
  const n = Math.min(Math.max(Number(req.nextUrl.searchParams.get('days')) || 31, 7), 62)
  let cal
  try { cal = await ownerCalendar(r, start, n) } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500, headers: NO_STORE }) }
  return NextResponse.json({
    ok: true,
    portal: { code: r.code, owner: String(r.custom?.ownerName || ''), property: String(r.attach?.property || ''), completed: !!(r as any).completedAt },
    ...cal,
  }, { headers: NO_STORE })
}

// THE SWITCHES, superadmin only: { overviewOn } shows or hides the Overview tab on live owners' portals; { ownersCanSee }
// shows or hides the calendar on it. Both are off until Jon turns them on.
export async function PATCH(req: NextRequest) {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  if (typeof b.ownersCanSee !== 'boolean' && typeof b.overviewOn !== 'boolean') return NextResponse.json({ ok: false, error: 'Say on or off.' }, { status: 400, headers: NO_STORE })
  const w = typeof b.overviewOn === 'boolean' ? await setOverviewOpenToOwners(b.overviewOn, g.access.email || null) : await setCalendarOpenToOwners(b.ownersCanSee, g.access.email || null)
  if (!w.ok) return NextResponse.json(w, { status: 500, headers: NO_STORE })
  return NextResponse.json({ ok: true, ownersCanSee: await calendarOpenToOwners(true), overviewOn: await overviewOpenToOwners(true) }, { headers: NO_STORE })
}
