// PTE NEEDED (Jon, 2026-12-17: "flag it in the Breezeway tasks and notify the team to please confirm PTE with customer
// service"). After the Ops board's prompt pushes tasks onto units with a guest in them (each confirmed on the page), one
// message goes to the customer care room and one to each market's housekeeping room. POST { day, rows: [...] }.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSlackRules, groupForBuilding, channelFor, EVE_CHANNELS } from '@/lib/slack-rules'
import { draft } from '@/lib/slack-queue'
import { rollupBuilding } from '@/lib/optimize-score'

export const dynamic = 'force-dynamic'
const str = (v: any) => (v == null ? '' : String(v)).trim()
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export async function POST(req: NextRequest) {
  const g = await requireLevel('plan', 'edit')
  if (!g.ok) return g.res
  const b: any = await req.json().catch(() => ({}))
  const day = /^\d{4}-\d{2}-\d{2}$/.test(str(b.day)) ? str(b.day) : ''
  const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 40).map((r: any) => ({ listingId: str(r.listingId), unit: str(r.unit).slice(0, 60), task: str(r.task).slice(0, 80), guest: str(r.guest).slice(0, 100), who: str(r.who).slice(0, 60), taskId: str(r.taskId).slice(0, 20) })).filter((r: any) => r.unit)
  if (!day || !rows.length) return NextResponse.json({ ok: false, error: 'day and rows are required' }, { status: 400 })
  const rules = await getSlackRules()
  const ids = Array.from(new Set(rows.map((r: any) => r.listingId).filter(Boolean)))
  const { data: ls } = ids.length ? await supabaseAdmin().from('guesty_listings').select('id, nickname, title, building').in('id', ids) : { data: [] as any[] }
  const bld = new Map<string, string>((ls || []).map((l: any) => [str(l.id), rollupBuilding(l.building, str(l.nickname) || str(l.title))]))
  const by = str((g as any).access?.email).split('@')[0]
  const line = (r: any) => '• *' + esc(r.unit) + '* · ' + esc(r.task) + ' · ' + esc(r.guest) + (r.who ? ' · ' + esc(r.who) : ' · not assigned') + (r.taskId ? ' · #' + r.taskId : '')
  const head = ':warning: *Guest in unit — please confirm PTE with customer service* before going in (' + day + ')'
  const rooms = new Map<string, any[]>()
  const add = (ch: string | null, r: any) => { if (!ch) return; const a = rooms.get(ch) || []; a.push(r); rooms.set(ch, a) }
  for (const r of rows) { add(EVE_CHANNELS.ccsJon, r); add(channelFor(rules, groupForBuilding(rules, bld.get(r.listingId) || null), 'housekeeping'), r) }
  let sent = 0
  for (const [ch, list] of Array.from(rooms.entries())) {
    const res = await draft({ eventKey: 'pte_needed', groupKey: 'pte:' + ch + ':' + day + ':' + list.map((r: any) => r.taskId || r.unit).sort().join(',').slice(0, 120), channelId: ch,
      body: [head, ...list.map(line), '_Pushed from the Ops board' + (by ? ' by ' + by : '') + '. The Breezeway task is flagged too._'].join('\n'), summary: 'PTE needed: ' + list.map((r: any) => r.unit).join(', '), itemCount: list.length }, rules).catch(() => null)
    if (res && (res as any).ok) sent++
  }
  return NextResponse.json({ ok: true, rooms: rooms.size, sent })
}
