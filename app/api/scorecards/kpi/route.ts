// THE HOUSEKEEPER SCORECARD (Jon 2026-12-17: one score, Eric's DRR kpi-scorecard; "I just want a template").
//
//   GET  ?market=Miami[&person=<full name>]  → that market's leaderboard (first name + initial, score + rank)
//                                               and, with person, that person's own six bars
//                                               owner/admin also get Eric's team KPIs for the market (team score,
//                                               minutes per clean, no-task and untimed shares), the supervisor's
//                                               grade, and `people` (full names, score, rank, vs unit norm, vs budget)
//   GET  ?market=All                         → the whole team: Eric's team line + every person (owner/admin only)
//
// Jon 2026-12-17 ("use that on the dashboards and we will use that as kpis"): Eric's scorecard is THE team KPI
// everywhere in Lighthouse. Names, scores and supervisor grades stay owner/admin only, as on Eric's own tab.
//
// Reads the one copy the hourly revenue-sync keeps (rev_feed_row 'doc:kpi-scorecard'). Lighthouse computes nothing:
// no copy yet, or a feed the DRR key can't read, is { connected: false } and the page says "Not connected yet".
//
// WHO SEES IT (Jon's 12-13 rule: per-cleaner KPI is Jon's only until he says otherwise; Vic 12-17):
//   • owner/admin: every market, any person.
//   • everyone else: nothing until market_dash_v2.kpiToTeam is on (Jon's card). Then a market head gets only the
//     markets app_settings.market_heads gives them, and only people in those markets. Not a head: nothing.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh } from '@/lib/app-settings'
import { scorecardOf, leaderboard, ownCard, periodLabel, marketOfRegion, marketKpis, peopleOf, type ScLang } from '@/lib/kpi-scorecard'
import { DASH_V2_KEY, mergeDashV2, kpiVisible } from '@/lib/dispatch-rules'
import { MARKET_HEADS_KEY, cleanHeads } from '@/lib/market-heads-rules'

export const dynamic = 'force-dynamic'

/** Lighthouse market (Miami / Broward / North) ↔ the DRR's region names. */
const deskOf = (m: string) => { if (/^all$/i.test(m.trim())) return 'All'; const k = marketOfRegion(m); return k === 'Palm Beach' ? 'North' : k }

export async function GET(req: NextRequest) {
  const gate = await requireLevel('scorecards', 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const market = deskOf(String(sp.get('market') || '').slice(0, 40))
  const person = String(sp.get('person') || '').slice(0, 120)
  const lang: ScLang = sp.get('lang') === 'es' ? 'es' : 'en'
  try {
    const email = String(gate.access.email || '').toLowerCase()
    const admin = isSuperadmin(email) || gate.access.role === 'admin'
    const [cfg, headsRaw] = await Promise.all([
      getSettingFresh<unknown>(DASH_V2_KEY, null).catch(() => null),
      admin ? Promise.resolve(null) : getSettingFresh<unknown>(MARKET_HEADS_KEY, null).catch(() => null),
    ])
    if (!kpiVisible(admin, mergeDashV2(cfg))) return NextResponse.json({ ok: true, connected: false, reason: 'jon_only', board: [], me: null })
    const allowed = admin ? null : new Set<string>(cleanHeads(headsRaw)[email] || [])

    const db = supabaseAdmin()
    const [{ data: rows }, { data: st }] = await Promise.all([
      db.from('rev_feed_row').select('row, synced_at').eq('feed', 'doc:kpi-scorecard').eq('month', '').eq('row_key', 'doc').limit(1),
      db.from('rev_sync_status').select('http_status').eq('feed', 'kpi-scorecard').maybeSingle(),
    ])
    const doc = scorecardOf(rows?.[0]?.row)
    if (!doc) {
      const http = (st as any)?.http_status ?? null
      return NextResponse.json({ ok: true, connected: false, reason: http === 401 || http === 403 ? 'not_shared' : st ? 'no_data' : 'not_synced', board: [], me: null })
    }
    const marketOk = !!market && market !== 'All' && (!allowed || allowed.has(market))
    let me = null
    if (person) {
      const card = ownCard(doc, person, lang)
      if (card && (!allowed || allowed.has(deskOf(card.market)))) me = card
    }
    return NextResponse.json({
      ok: true, connected: true, builtAt: doc.builtAt || null, period: periodLabel(doc, lang), syncedAt: rows?.[0]?.synced_at || null,
      board: marketOk ? leaderboard(doc, market).map(({ key, ...r }) => r) : [],
      me,
      // Owner/admin only: the team KPIs, the supervisor grade and full-name rows (Eric: visible to Eric and Jon only).
      ...(admin && market ? { team: marketKpis(doc, market), people: peopleOf(doc, market) } : {}),
    })
  } catch (e: any) {
    console.error('scorecards/kpi', e)
    return NextResponse.json({ ok: false, error: 'The scorecard did not load.' }, { status: 500 })
  }
}
