// NEW UNITS TO PACER: preview and switch (lib/pacer-new-units).
//   GET  ?ids=a,b          → the emails as Pacer would get them for those listings (HTML, one per property), nothing sent
//   GET                    → the setting, what tonight's emails would hold and what the other new listings still need
//   POST { op:'on' | 'off' } → Jon only. Turning it on starts from now: listings created before are never sent. To include
//                            some, pass since (ISO); alreadySent (ids) are ones Pacer has been told about another way.
//   POST { op:'send', ids }  → Jon only. Send those listings to Pacer now, one email per property.
//   POST { op:'test', ids }  → Jon only. The same email to Jon alone, marked [TEST]; nothing is written down as sent.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { setSetting } from '@/lib/app-settings'
import { getPacerCfg, buildPacerUnits, planTonight, pacerEmail, sendPacerNow, sendPacerTest, ymdET, PACER_KEY } from '@/lib/pacer-new-units'
import { planPacer } from '@/lib/pacer-new-units-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const isId = (s: string) => /^[0-9a-f]{24}$/i.test(s)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

export async function GET(req: NextRequest) {
  const g = await requireLevel('listings', 'view'); if (!g.ok) return g.res
  const ids = String(req.nextUrl.searchParams.get('ids') || '').split(',').map(s => s.trim()).filter(isId).slice(0, 20)
  if (ids.length) {
    const units = await buildPacerUnits(ids)
    if (!units.length) return NextResponse.json({ ok: false, error: 'No such listings.' }, { status: 404 })
    const emails = planPacer(units.map(u => ({ ...u, holds: [] })), ymdET()).emails.map(e => pacerEmail(e))
    return new NextResponse(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pacer email preview</title><body style="margin:0">` + emails.map(e => `<p style="font:14px Arial;margin:16px">Subject: <b>${esc(e.subject)}</b></p>` + e.html).join(''), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
  const cfg = await getPacerCfg()
  const plan = await planTonight(cfg)
  return NextResponse.json({ ok: true, on: cfg.on, to: cfg.to, cc: cfg.cc, hour: cfg.hour, since: cfg.since, lastRun: cfg.lastRun || null, sentCount: Object.keys(cfg.sent).length, tonight: plan.emails.map(e => e.map(u => u.name)), waiting: plan.waiting })
}

export async function POST(req: NextRequest) {
  const g = await requireLevel('listings', 'edit'); if (!g.ok) return g.res
  if (!isSuperadmin(g.access.email)) return NextResponse.json({ ok: false, error: 'Only Jon turns this on or off.' }, { status: 403 })
  const b = await req.json().catch(() => ({} as any))
  if (b.op === 'send' || b.op === 'test') {
    const ids = (Array.isArray(b.ids) ? b.ids : []).map((s: any) => String(s)).filter(isId)
    if (!ids.length) return NextResponse.json({ ok: false, error: 'Which listings?' }, { status: 400 })
    const r = b.op === 'test' ? await sendPacerTest(ids) : await sendPacerNow(ids)
    return NextResponse.json({ ok: r.sent > 0 && !r.error, ...r }, { status: r.sent > 0 ? 200 : 502 })
  }
  if (b.op !== 'on' && b.op !== 'off') return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
  const cfg = await getPacerCfg()
  const since = typeof b.since === 'string' && !isNaN(Date.parse(b.since)) ? new Date(b.since).toISOString() : new Date().toISOString()
  const told = (Array.isArray(b.alreadySent) ? b.alreadySent : []).map((s: any) => String(s)).filter(isId)
  const next = { ...cfg, on: b.op === 'on', since: b.op === 'on' && !cfg.on ? since : cfg.since, sent: { ...cfg.sent, ...Object.fromEntries(told.map((id: string) => [id, cfg.sent[id] || ymdET()])) } }
  const r = await setSetting(PACER_KEY, next, String(g.access.email || 'jon'))
  return NextResponse.json({ ok: r.ok, on: next.on, since: next.since, error: r.error }, { status: r.ok ? 200 : 500 })
}
