// DAILY TIME CARD REVIEW (lib/timecard-review). GET = the rows the signed-in person may see: an admin every market
// (?place= to pick one), a market's manager their own market only. POST = approve / approve all clean / note / reopen;
// an admin may also rebuild one day from Homebase ({ action: 'snapshot', day }). Nobody else sees anything.
import { NextRequest, NextResponse } from 'next/server'
import { requireVrUser } from '@/lib/vr-gate'
import { whoIs, listRows, review, snapshotDay, tcSettings } from '@/lib/timecard-review'
import { TC_MARKETS, forViewer, homebaseLink, type TcPlace } from '@/lib/timecard-review-rules'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { nameMatches } from '@/lib/homebase'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function gate() {
  const g = await requireVrUser()
  if (!g.ok) return { res: g.res }
  const admin = g.access.role === 'admin' || g.access.bootstrap
  const who = await whoIs(g.access.email, admin)
  if (!who.admin && !who.market) return { res: NextResponse.json({ ok: false, error: 'The time card review is for the market managers and Jon.' }, { status: 403 }) }
  return { who }
}

export async function GET(req: NextRequest) {
  const g = await gate()
  if ('res' in g) return g.res
  const q = String(req.nextUrl.searchParams.get('place') || '')
  const place: TcPlace | null = g.who.admin ? ((([...TC_MARKETS, 'Unplaced'] as string[]).includes(q) ? q : null) as TcPlace | null) : g.who.market
  const s = await tcSettings()
  const rows = await listRows({ place, recentDays: 7 })
  // which rows this person may approve (the manager's own card is Jon's)
  const own = (name: string, p: TcPlace) => p !== 'Unplaced' && !!s.managers[p]?.name && nameMatches(name, s.managers[p]!.name)
  return NextResponse.json({ ok: true, admin: g.who.admin, market: g.who.market, place, on: s.enabled, test: s.test,
    rows: rows.map(r => (g.who.admin ? r : forViewer(r, s.kpiToManagers))).map(({ hbUserId, ...r }) => ({ ...r, hbLink: homebaseLink(s.homebaseLink, r.day, hbUserId), canApprove: g.who.admin || (r.place === g.who.market && !!s.managers[g.who.market as 'Broward' | 'Miami']?.name && !own(r.name, r.place)) })) })
}

export async function POST(req: NextRequest) {
  const g = await gate()
  if ('res' in g) return g.res
  const body = await req.json().catch(() => ({}))
  if (body?.action === 'snapshot') {
    if (!g.who.admin) return NextResponse.json({ ok: false, error: 'admins only' }, { status: 403 })
    const day = String(body?.day || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NextResponse.json({ ok: false, error: 'day must be YYYY-MM-DD' }, { status: 400 })
    return NextResponse.json(await snapshotDay(day))
  }
  // REFRESH FROM HOMEBASE (Jon 12-15): after fixing a card in Homebase, re-read that day so the page shows the fix
  // ("Edited in Homebase: was …"). Admins and market managers; the last 14 days; at most once per 2 minutes per day.
  if (body?.action === 'refresh') {
    const day = String(body?.day || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NextResponse.json({ ok: false, error: 'day must be YYYY-MM-DD' }, { status: 400 })
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    if (day >= today || Date.parse(day) < Date.parse(today) - 14 * 86400000) return NextResponse.json({ ok: false, error: 'Only the last two weeks can be refreshed.' }, { status: 400 })
    const { data: last } = await supabaseAdmin().from('timecard_reviews').select('snapshot_at').eq('day', day).order('snapshot_at', { ascending: false }).limit(1)
    const at = Date.parse(String(last?.[0]?.snapshot_at || ''))
    if (Number.isFinite(at) && Date.now() - at < (body?.auto ? 10 : 2) * 60000) return NextResponse.json({ ok: true, skipped: 'read less than 2 minutes ago' })
    const snap = await snapshotDay(day)
    // a Homebase error string is for admins only (Vic 12-15)
    return NextResponse.json(snap.ok || g.who.admin ? snap : { ok: false, error: 'Homebase could not be read just now. Try again in a few minutes.' })
  }
  const r = await review(g.who, body)
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
