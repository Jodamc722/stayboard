// TASK LANGUAGE (lib/task-lang): the default for tasks Lighthouse creates in Breezeway, and who on the roster reads
// Spanish. GET → { cfg, people } · POST { mode, def, es, en } (schedule edit).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { getTaskLang, saveTaskLang } from '@/lib/task-lang'
import { breezewayPeopleLite } from '@/lib/breezeway'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireLevel('schedule', 'view'); if (!g.ok) return g.res
  const [cfg, people] = await Promise.all([getTaskLang(), breezewayPeopleLite().catch(() => [])])
  return NextResponse.json({ ok: true, cfg, people })
}
export async function POST(req: NextRequest) {
  const g = await requireLevel('schedule', 'edit'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({}))
  const r = await saveTaskLang(b, String((g as any).access?.email || 'schedule'))
  return NextResponse.json(r.ok ? { ok: true, cfg: await getTaskLang() } : r, { status: r.ok ? 200 : 500 })
}
