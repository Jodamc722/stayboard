// BREEZEWAY TASKS, one day or a range (Eric's DRR KPI tab, 2026-12-09: which units were cleaned, on
// which day, by whom and for how long). Lighthouse's mirror of Breezeway (breezeway_tasks_sync), kept
// fresh every 30 minutes and by Breezeway's webhooks.
//   ?date=YYYY-MM-DD                  one day (default today, New York)
//   ?from=YYYY-MM-DD&to=YYYY-MM-DD    a range, at most 31 days
//   &kind=clean|maintenance|inspection   only that kind
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { v1Gate, todayET } from '@/lib/api-v1'
import { dayRange, taskKind } from '@/lib/api-v1-range'
import { cleanText } from '@/lib/api-v1-text'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'schedule'); if (!g.ok) return g.res
  const q = req.nextUrl.searchParams
  const r = dayRange({ date: q.get('date'), from: q.get('from'), to: q.get('to') }, todayET())
  if ('error' in r) return g.refuse(NextResponse.json({ error: "bad_range", message: r.error }, { status: 400 }))
  const kind = String(q.get('kind') || '').toLowerCase()
  const db = supabaseAdmin()
  const { data } = await db.from('breezeway_tasks_sync')
    .select('id,name,type_department,status,scheduled_date,started_at,finished_at,finished_by_id,finished_by_name,assignees,total_time,total_minutes,reference_property_id,linked_reservation_id')
    .gte('scheduled_date', r.from).lte('scheduled_date', r.to).order('scheduled_date').limit(5000) // deliberate cap: 31 days × ~150 tasks a day
  let rows = (data as any[]) || []
  if (kind) rows = rows.filter(t => taskKind(t.type_department, t.name) === kind)
  // the unit's Guesty nickname and the stay's confirmation code, so the caller needs no second lookup
  const lids = Array.from(new Set(rows.map(t => t.reference_property_id).filter(Boolean).map(String)))
  const rids = Array.from(new Set(rows.map(t => t.linked_reservation_id).filter(Boolean).map(String)))
  const nick = new Map<string, string>(), conf = new Map<string, string>()
  for (let i = 0; i < lids.length; i += 300) { const { data: l } = await db.from('guesty_listings').select('id,nickname').in('id', lids.slice(i, i + 300)); for (const x of (l as any[]) || []) nick.set(String(x.id), String(x.nickname || '')) }
  for (let i = 0; i < rids.length; i += 300) { const { data: c } = await db.from('guesty_reservations').select('id,confirmation_code').in('id', rids.slice(i, i + 300)); for (const x of (c as any[]) || []) conf.set(String(x.id), String(x.confirmation_code || '')) }
  const out = rows.map(t => ({
    id: t.id, name: cleanText(t.name), kind: taskKind(t.type_department, t.name), department: t.type_department, status: t.status, date: t.scheduled_date,
    startedAt: t.started_at, finishedAt: t.finished_at, minutes: t.total_minutes, finishedBy: t.finished_by_name, finishedById: t.finished_by_id,
    assignees: Array.isArray(t.assignees) ? t.assignees.map((a: any) => a?.name).filter(Boolean) : [],
    assigneeIds: Array.isArray(t.assignees) ? t.assignees.map((a: any) => a?.id).filter((x: any) => x != null) : [],
    listingId: t.reference_property_id, unit: t.reference_property_id ? nick.get(String(t.reference_property_id)) || null : null,
    reservationId: t.linked_reservation_id, confirmation: t.linked_reservation_id ? conf.get(String(t.linked_reservation_id)) || null : null,
  }))
  return g.send(out, { from: r.from, to: r.to, ...(r.from === r.to ? { date: r.from } : {}), count: out.length })
}
