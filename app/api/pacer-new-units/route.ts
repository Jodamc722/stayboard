// NEW UNITS TO PACER: preview and switch (lib/pacer-new-units).
//   GET  ?ids=a,b          → the email as Pacer would get it for those listings (HTML), nothing sent
//   GET                    → the setting and what tonight's email would hold
//   POST { op:'on' | 'off' } → Jon only. Turning it on starts from now: listings created before are never sent.
//   POST { op:'send', ids }  → Jon only. Send those listings' brief to Pacer now (one created before it was on).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { setSetting } from '@/lib/app-settings'
import { getPacerCfg, buildPacerUnits, pendingPacerIds, sendPacerNow, PACER_KEY } from '@/lib/pacer-new-units'
import { pacerHtml, pacerSubject } from '@/lib/pacer-new-units-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function GET(req: NextRequest) {
  const g = await requireLevel('listings', 'view'); if (!g.ok) return g.res
  const ids = String(req.nextUrl.searchParams.get('ids') || '').split(',').map(s => s.trim()).filter(s => /^[0-9a-f]{24}$/i.test(s)).slice(0, 10)
  if (ids.length) {
    const units = await buildPacerUnits(ids)
    if (!units.length) return NextResponse.json({ ok: false, error: 'No such listings.' }, { status: 404 })
    return new NextResponse(`<!doctype html><title>${pacerSubject(units, today()).replace(/</g, '&lt;')}</title>` + pacerHtml(units, today()), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
  const cfg = await getPacerCfg()
  const pending = await pendingPacerIds(cfg)
  return NextResponse.json({ ok: true, on: cfg.on, to: cfg.to, cc: cfg.cc, hour: cfg.hour, since: cfg.since, lastRun: cfg.lastRun || null, sentCount: Object.keys(cfg.sent).length, pending })
}

export async function POST(req: NextRequest) {
  const g = await requireLevel('listings', 'edit'); if (!g.ok) return g.res
  if (!isSuperadmin(g.access.email)) return NextResponse.json({ ok: false, error: 'Only Jon turns this on or off.' }, { status: 403 })
  const b = await req.json().catch(() => ({} as any))
  if (b.op === 'send') {
    const ids = (Array.isArray(b.ids) ? b.ids : []).map((s: any) => String(s)).filter((s: string) => /^[0-9a-f]{24}$/i.test(s))
    if (!ids.length) return NextResponse.json({ ok: false, error: 'Which listings?' }, { status: 400 })
    const r = await sendPacerNow(ids)
    return NextResponse.json({ ok: r.sent > 0 && !r.error, ...r }, { status: r.sent > 0 ? 200 : 502 })
  }
  if (b.op !== 'on' && b.op !== 'off') return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
  const cfg = await getPacerCfg()
  const next = { ...cfg, on: b.op === 'on', since: b.op === 'on' && !cfg.on ? new Date().toISOString() : cfg.since }
  const r = await setSetting(PACER_KEY, next, String(g.access.email || 'jon'))
  return NextResponse.json({ ok: r.ok, on: next.on, since: next.since, error: r.error }, { status: r.ok ? 200 : 500 })
}
