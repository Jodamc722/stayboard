// THE OWNER'S MULTI-CALENDAR, BUILT BUT NOT OPEN TO OWNERS (lib/owner-portal-calendar-rules; Jon, 2026-12-20: "Don't
// make the multi calendar active, but you can build it. Don't give them access to view it, only me for now.").
// Superadmin only (requireAdmin('owner')): no owner session, no team role and no read-everything grant opens it.
//   GET                          → every onboarding portal, its units and whether each is linked to a Guesty listing
//   GET ?code=<oo code>&from=YYYY-MM-DD&days=N → that owner's units, night by night, as the owner would see them
// What it returns is only what an owner may see: booked, owner stay, maintenance, blocked or open, with the channel and
// the arrival and departure days. No guest names or contacts, no money, no block notes, no other owner's units.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { listRecords, readRecord } from '@/lib/owner-onboard-server'
import { getMultiCalendar } from '@/lib/guesty'
import { isLiveStay } from '@/lib/stay-status'
import { portalUnits, channelName, blockKind, buildRows, nextDay, daysFrom, type OwnerStay, type OwnerBlock } from '@/lib/owner-portal-calendar-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const NO_STORE = { 'Cache-Control': 'no-store' }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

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
    return NextResponse.json({ ok: true, portals }, { headers: NO_STORE })
  }

  const r = await readRecord(code)
  if (!r) return NextResponse.json({ ok: false, error: 'No such onboarding link.' }, { status: 404, headers: NO_STORE })
  const fromQ = String(req.nextUrl.searchParams.get('from') || '')
  const start = /^\d{4}-\d{2}-\d{2}$/.test(fromQ) ? fromQ : today()
  const n = Math.min(Math.max(Number(req.nextUrl.searchParams.get('days')) || 31, 7), 62)
  const days = daysFrom(start, n), end = nextDay(days[days.length - 1])

  const units = portalUnits(r as any)
  const ids = units.map(u => u.listingId).filter(Boolean)
  const { data: ls } = ids.length ? await db.from('guesty_listings').select('id,nickname').in('id', ids) : { data: [] as any[] }
  const nick = new Map(((ls || []) as any[]).map(l => [String(l.id), String(l.nickname || '')]))
  const labeled = units.map(u => ({ ...u, label: (u.listingId && nick.get(u.listingId)) || u.label }))

  // GUEST STAYS, from the reservations mirror. Only the dates and the channel leave this function.
  let stays: OwnerStay[] = []
  if (ids.length) {
    const { data, error } = await db.from('guesty_reservations').select('listing_id,check_in,check_out,status,source').in('listing_id', ids).lt('check_in', end).gt('check_out', start).limit(2000)
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500, headers: NO_STORE })
    stays = ((data || []) as any[]).filter(s => isLiveStay(s.status) && s.check_in && s.check_out).map(s => {
      const ci = String(s.check_in).slice(0, 10), co = String(s.check_out).slice(0, 10)
      return { listingId: String(s.listing_id), checkIn: ci, checkOut: co, nights: Math.max(0, Math.round((Date.parse(co) - Date.parse(ci)) / 86_400_000)), channel: /owner/i.test(String(s.source || '')) ? 'Owner' : channelName(s.source) }
    })
  }

  // BLOCKS, live from Guesty's multi-calendar. Only the kind of block leaves this function, never its note.
  let blocks: OwnerBlock[] = [], blocksOk = true
  if (ids.length) {
    try {
      const cal = await getMultiCalendar(ids, start, days[days.length - 1])
      for (const d of cal) {
        if (d.reservationId) continue
        const st = d.status
        if (!(st === 'unavailable' || st === 'blocked' || st === 'booked')) continue
        const flags = Object.keys(d.blocks || {}).filter(k => { const v = (d.blocks as any)[k]; return v === true || (v && typeof v === 'object') })
        const kind = blockKind(d.refs.map(x => x.reason), flags)
        if (kind) blocks.push({ listingId: d.listingId, date: d.date, kind })
      }
    } catch { blocksOk = false }
  }

  const rows = buildRows(labeled, stays, blocks, start, n)
  return NextResponse.json({
    ok: true,
    portal: { code: r.code, owner: String(r.custom?.ownerName || ''), property: String(r.attach?.property || ''), completed: !!(r as any).completedAt },
    start, days, rows, blocksOk,
    stays: stays.map(s => ({ listingId: s.listingId, checkIn: s.checkIn, checkOut: s.checkOut, nights: s.nights, channel: s.channel })),
  }, { headers: NO_STORE })
}
