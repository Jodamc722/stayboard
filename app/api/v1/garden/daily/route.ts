// GARDEN HOTEL BY DAY for the read API (Jon 12-11, Eric's DRR app). Feature scope 'garden'.
//   ?from=YYYY-MM-DD&to=YYYY-MM-DD   at most 366 days (default today → +30)
//   &scope=all (default) | garden | botanica
// The same counting as the Garden's nightly report (lib/garden/nightly): rooms available, sold, occupancy, ADR and
// RevPAR (room revenue incl. cleaning, before taxes), plus rooms out of service that day (Cloudbeds blocks of kind
// out_of_service; plain date blocks are booking holds and are not counted).
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { v1Gate, todayET } from '@/lib/api-v1'
import { gardenRange, oooByDay, dailyRow } from '@/lib/garden/v1-feed'
import { gardenNightly } from '@/lib/garden/nightly'
import { gardenRoomIndex } from '@/lib/garden/v1-data'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'garden'); if (!g.ok) return g.res
  const q = req.nextUrl.searchParams
  const r = gardenRange({ from: q.get('from'), to: q.get('to') }, todayET())
  if ('error' in r) return g.refuse(NextResponse.json({ error: 'bad_range', message: r.error }, { status: 400 }))
  const scope = q.get('scope') === 'botanica' ? 'botanica' : q.get('scope') === 'garden' ? 'garden' : 'all'
  const [n, idx, { data: blocks }] = await Promise.all([
    gardenNightly({ from: r.from, to: r.to }),
    gardenRoomIndex(),
    supabaseAdmin().from('garden_room_blocks').select('room_ids,kind,start_date,end_date').lte('start_date', r.to).gte('end_date', r.from).limit(2000),
  ])
  const virtual = new Set(Array.from(idx.rooms.values()).filter(x => x.virtual).map(x => x.id))
  // OOO by side: a block's rooms are split by the side each room is on.
  const side = (id: string) => idx.rooms.get(id)?.side || 'garden'
  const bl = ((blocks || []) as any[]).map(b => ({ ...b, room_ids: (Array.isArray(b.room_ids) ? b.room_ids : []).map(String).filter((id: string) => scope === 'all' || side(id) === scope) }))
  const ooo = oooByDay(bl, r.from, r.to, virtual)
  const rows = (n.days[scope] || []).map(d => dailyRow(d, ooo[d.date] || 0, g.canMoney))
  return g.send(rows, { from: r.from, to: r.to, scope, rooms: n.rooms[scope], partial: n.partial, lastSync: n.lastSync, count: rows.length, dollars: g.canMoney })
}
