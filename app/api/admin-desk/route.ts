// THE ADMIN DESK — the data behind /admin (Jon, 2026-10-26).
//
// GET  → one row per listing (channels, score, last optimized, photos, reviews) and when it was
//        built. A saved copy, rebuilt three times a day (lib/desk-sync); ?refresh=1 (edit level) is
//        the page's Sync button: it rebuilds the desk and expires the saved blocked-units walk too.
// POST { op: 'fee-exempt', id, on } (edit level) → marks a listing as having no cleaning fee on purpose
//        (or takes the mark off): it leaves the red "No cleaning fee" list and Eve's Slack message.
// POST { op: 'promo-answer', ids, v: 'keep' | 'optout' | null } and { op: 'promo-done', ids } (edit level) → what a person
//        said about new bookings on a promotion (lib/promo-desk). A note only: nothing changes in Guesty or on a site.
// The GET also carries the Expedia watch's last picture (lib/expedia-watch), drawn on the Desk tab.
// Blocked units are read by the page from /api/blocked-units, so the slow Guesty calendar walk
// never holds up the rest of the desk.
import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { requireLevel } from '@/lib/access'
import { buildAdminDesk, ADMIN_DESK_CACHE_TAG, FEE_EXEMPT_KEY } from '@/lib/admin-desk'
import { expireDesk } from '@/lib/desk-sync'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { expediaDeskView } from '@/lib/expedia-watch'
import { feeDeskView, learnFromDesk } from '@/lib/fee-watch'
import { buildPromoDesk, promoDeskView, answerPromos } from '@/lib/promo-desk'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await requireLevel('admin-desk', 'view')
  if (!g.ok) return g.res
  try {
    if (req.nextUrl.searchParams.get('refresh') === '1') {
      const e = await requireLevel('admin-desk', 'edit')
      if (!e.ok) return e.res
      expireDesk()
      await buildPromoDesk('desk-sync-button')
    }
    const [desk, expedia, fees, promos] = await Promise.all([buildAdminDesk(), expediaDeskView(), feeDeskView(), promoDeskView()])
    return NextResponse.json({ ok: true, ...desk, expedia, fees, promos })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireLevel('admin-desk', 'edit')
  if (!g.ok) return g.res
  try {
    const b: any = await req.json().catch(() => ({}))
    // The booking audit learns: a verdict on one line, or that it was fixed (lib/fee-watch).
    if (b.op === 'audit-learn') {
      const verdict = b.verdict === null ? null : ['real', 'expected', 'false'].indexOf(b.verdict) >= 0 ? b.verdict : undefined
      const r = await learnFromDesk({ key: String(b.key || ''), verdict, note: String(b.note || ''), fixed: typeof b.fixed === 'boolean' ? b.fixed : undefined }, String((g as any).access?.email || '') || 'admin-desk')
      return NextResponse.json(r, { status: r.ok ? 200 : 400 })
    }
    // New bookings on a promotion: "We want it", "Opt out", Undo, or an opt-out done on the booking site.
    if (b.op === 'promo-answer' || b.op === 'promo-done') {
      const ids: string[] = (Array.isArray(b.ids) ? b.ids : []).map((x: any) => String(x || '').trim()).filter((x: string) => /^[a-f0-9]{24}$/i.test(x))
      if (!ids.length || (b.op === 'promo-answer' && b.v !== null && b.v !== 'keep' && b.v !== 'optout')) return NextResponse.json({ ok: false, error: 'Unknown request.' }, { status: 400 })
      const r = await answerPromos(b.op === 'promo-done' ? { ids, done: true } : { ids, v: b.v }, String((g as any).access?.email || '') || 'admin-desk')
      return NextResponse.json(r, { status: r.ok ? 200 : 400 })
    }
    const id = String(b.id || '').trim()
    if (b.op !== 'fee-exempt' || !/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({ ok: false, error: 'Unknown request.' }, { status: 400 })
    const who = String((g as any).access?.email || '') || 'admin-desk'
    const cur = (await getSettingFresh<Record<string, any>>(FEE_EXEMPT_KEY, {})) || {}
    const next: Record<string, any> = { ...cur }
    if (b.on === false) delete next[id]; else next[id] = { by: who, at: new Date().toISOString() }
    const r = await setSetting(FEE_EXEMPT_KEY, next, who)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || 'That did not save.' }, { status: 500 })
    revalidateTag(ADMIN_DESK_CACHE_TAG)
    return NextResponse.json({ ok: true, exempt: Object.keys(next).length })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
