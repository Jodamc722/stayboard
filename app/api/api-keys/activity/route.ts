// WHAT A KEY PULLED (Jon via Security, 2026-12-09; lib/api-key-log). Jon only. GET ?id=<key id>: the last 500 calls
// (time, endpoint, query, status, rows) and a 7-day summary per endpoint (calls, rows, refusals).
import { NextRequest, NextResponse } from 'next/server'
import { requireOwnerRead } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await requireOwnerRead(); if (!g.ok) return g.res
  const id = String(req.nextUrl.searchParams.get('id') || '').trim()
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: false, error: 'id (a key id) is required' }, { status: 400 })
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 7 * 86400_000).toISOString()
  const [last, week] = await Promise.all([
    db.from('api_key_requests').select('at,method,path,query,status,rows,ms,ip').eq('key_id', id).order('at', { ascending: false }).limit(500),
    db.from('api_key_requests').select('path,status,rows').eq('key_id', id).gte('at', since).limit(20000),
  ])
  if (last.error) {
    const ready = !/api_key_requests|does not exist|schema cache/i.test(last.error.message)
    return NextResponse.json({ ok: ready, ready, calls: [], summary: [], error: ready ? last.error.message : undefined })
  }
  const by: Record<string, { path: string; calls: number; rows: number; refused: number }> = {}
  for (const r of (week.data || []) as any[]) {
    const p = String(r.path || '?'); const x = (by[p] = by[p] || { path: p, calls: 0, rows: 0, refused: 0 })
    x.calls++; x.rows += Number(r.rows) || 0; if (Number(r.status) >= 400) x.refused++
  }
  return NextResponse.json({ ok: true, ready: true, calls: last.data || [], summary: Object.values(by).sort((a, b) => b.calls - a.calls) })
}
