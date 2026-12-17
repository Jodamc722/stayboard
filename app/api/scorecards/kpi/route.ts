// THE HOUSEKEEPER SCORECARD (Jon 2026-12-17: one score, Eric's DRR kpi-scorecard; "I just want a template").
//
//   GET  ?market=Miami[&person=<full name>]  → that market's leaderboard (first name + initial, score + rank)
//                                               and, with person, that person's own six bars
//
// Reads the newest copy the hourly revenue-sync landed in rev_feed_row (feed 'kpi-scorecard'). Lighthouse
// computes nothing: no copy yet, or a feed the DRR key can't read, is { connected: false } and the page says
// "Not connected yet". Names people, so it sits behind the `scorecards` key like /scoreboard. Read-only.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { scorecardOf, leaderboard, ownCard, periodLabel, type ScLang } from '@/lib/kpi-scorecard'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const gate = await requireLevel('scorecards', 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const market = String(sp.get('market') || '').slice(0, 40)
  const person = String(sp.get('person') || '').slice(0, 120)
  const lang: ScLang = sp.get('lang') === 'es' ? 'es' : 'en'
  try {
    const db = supabaseAdmin()
    const [{ data: rows }, { data: st }] = await Promise.all([
      db.from('rev_feed_row').select('row, synced_at').eq('feed', 'kpi-scorecard').order('synced_at', { ascending: false }).limit(1),
      db.from('rev_sync_status').select('status, http_status, last_ok_at, last_error').eq('feed', 'kpi-scorecard').maybeSingle(),
    ])
    const doc = scorecardOf(rows?.[0]?.row)
    if (!doc) {
      const http = (st as any)?.http_status ?? null
      const reason = http === 401 || http === 403 ? 'not_shared' : st ? 'no_data' : 'not_synced'
      return NextResponse.json({ ok: true, connected: false, reason, http })
    }
    return NextResponse.json({
      ok: true, connected: true, builtAt: doc.builtAt || null, period: periodLabel(doc, lang), syncedAt: rows?.[0]?.synced_at || null,
      teamScore: doc.meta.team?.score ?? null,
      board: market ? leaderboard(doc, market).map(({ key, ...r }) => r) : [],
      me: person ? ownCard(doc, person, lang) : null,
    })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
