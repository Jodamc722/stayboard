// GUESTY V3 — THE SWITCHES AND THE SIDE-BY-SIDE AUDIT (Jon, 2026-12-16: "make sure you fully understand the
// API and how to gather and gain the same data … audit and triple audit this before implementing any changes").
//
//   GET                       the four switches (all OFF by default) and the shadow tally so far
//   GET ?audit=1&n=10         owner only: reads the 10 (at most 20) most recently synced bookings from the LEGACY API and from v3,
//   GET ?audit=1&ids=a,b      rebuilds the legacy shape from v3 and lists every field that differs.
//                             Reads only — nothing is written to Guesty or to our tables. Costs about
//                             2 calls per booking against Guesty's shared 120/minute budget, so n ≤ 20.
//                             The latest report is kept in app_settings `guesty_v3_audit` (contact values redacted).
//   GET ?rehearsal=run        owner only: runs the nightly rehearsal now (every booking in the window, read-only on
//                             Guesty; summary kept in app_settings `guesty_v3_rehearsal`, also shown on plain GET).
//   POST {customFields?, payments?, sync?, webhooks?}
//                             owner only: flips a switch. Each one moves ONE piece to v3; off returns it
//                             to the legacy path at once (the legacy code is untouched).
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, isSuperadmin } from '@/lib/access'
import { V3_SWITCHES_KEY, V3_SHADOW_KEY, V3_REHEARSAL_KEY, readSwitches } from '@/lib/guesty-v3-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const gate = await requireAdmin('admin')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const { getSettingFresh } = await import('@/lib/app-settings')
  if (sp.get('audit') === '1') {
    // Owner only: each booking costs about two calls against the 120-a-minute budget everyone shares.
    if (!isSuperadmin(gate.access.email)) return NextResponse.json({ error: 'Only the owner can run the audit.' }, { status: 403 })
    const { auditV3 } = await import('@/lib/guesty-v3')
    const ids = String(sp.get('ids') || '').split(',').map(s => s.trim()).filter(s => /^[a-f0-9]{24}$/i.test(s))
    try {
      const report = await auditV3({ ids, n: Number(sp.get('n')) || 10 })
      // The latest report is kept (app_settings `guesty_v3_audit`) so it can be read back later without
      // calling Guesty again. Guest contact values are not kept, only that they differ.
      const { setSetting } = await import('@/lib/app-settings')
      const hide = (f: string) => /^guest\.(email|phone|fullName|firstName|lastName)$|^customFields$/.test(f)
      const keep = {
        ...report,
        summary: report.summary.map(x => hide(x.field) && x.example ? { ...x, example: { ...x.example, legacy: '(differs)', v3: '(differs)' } } : x),
        bookings: report.bookings.map(b => ({ ...b, diffs: b.diffs.map(d => hide(d.field) ? { field: d.field, legacy: '(differs)', v3: '(differs)' } : d) })),
      }
      await setSetting('guesty_v3_audit', keep, gate.access.email || null).catch(() => null)
      return NextResponse.json({ ok: true, report })
    } catch (e: any) {
      return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 502 })
    }
  }
  if (sp.get('rehearsal') === 'run') {
    // Owner only: the whole nightly rehearsal now (reads Guesty, about 3 calls per 100 bookings; writes only its summary).
    if (!isSuperadmin(gate.access.email)) return NextResponse.json({ error: 'Only the owner can run the rehearsal.' }, { status: 403 })
    // Only while the old feed still writes our rows: with sync 'on' there is nothing independent to compare with.
    if (readSwitches(await getSettingFresh<any>(V3_SWITCHES_KEY, null)).sync !== 'shadow') return NextResponse.json({ error: 'The rehearsal only runs while guesty_v3.sync is shadow.' }, { status: 409 })
    const { rehearsalV3 } = await import('@/lib/guesty-v3')
    // 60 s of this route's 120: one slow Guesty call can take 40 s, and a killed run saves nothing.
    try { return NextResponse.json({ ok: true, rehearsal: await rehearsalV3({ budgetMs: 60_000 }) }) }
    catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 502 }) }
  }
  const [sw, shadow, rehearsal] = await Promise.all([getSettingFresh<any>(V3_SWITCHES_KEY, null), getSettingFresh<any>(V3_SHADOW_KEY, null), getSettingFresh<any>(V3_REHEARSAL_KEY, null)])
  return NextResponse.json({ ok: true, switches: readSwitches(sw), shadow, rehearsal })
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin('owner')
  if (!gate.ok) return gate.res
  if (!isSuperadmin(gate.access.email)) return NextResponse.json({ error: 'Only the owner can change these.' }, { status: 403 })
  const body: any = await req.json().catch(() => ({}))
  const { getSettingFresh, setSetting } = await import('@/lib/app-settings')
  const cur = readSwitches(await getSettingFresh<any>(V3_SWITCHES_KEY, null))
  const next = readSwitches({
    customFields: typeof body.customFields === 'boolean' ? body.customFields : cur.customFields,
    payments: typeof body.payments === 'boolean' ? body.payments : cur.payments,
    sync: ['off', 'shadow', 'on'].includes(body.sync) ? body.sync : cur.sync,
    webhooks: typeof body.webhooks === 'boolean' ? body.webhooks : cur.webhooks,
  })
  const w = await setSetting(V3_SWITCHES_KEY, next, gate.access.email || null)
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error || 'could not save' }, { status: 500 })
  try { const { logAdmin } = await import('@/lib/activity'); await logAdmin({ email: gate.access.email || '', area: 'guesty', action: 'guesty-v3-switches', target: V3_SWITCHES_KEY, detail: { from: cur, to: next } }) } catch { /* the log never blocks the switch */ }
  return NextResponse.json({ ok: true, switches: next })
}
