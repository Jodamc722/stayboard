// BOTANICA SLACK: CHECKOUTS & STAYOVERS (lib/garden/botanica-turnover; Jon, 2026-12-16). The panel on Garden Hotel → Users
// & admin → Settings. Same gate as the hotel's other settings (app/api/garden/settings): anyone with 'settings' view
// sees the switch and the preview; changing it or posting needs 'settings' full.
//   GET  ?date=YYYY-MM-DD             → { settings, channels, preview: { date, counts, text, syncAt }, today: [outbox rows], bot }
//   POST { op: 'save', on?, time?, channel? }
//        { op: 'send', again? }       → posts today's message now through the outbox (lib/slack-queue)
import { NextRequest, NextResponse } from 'next/server'
import { requireGarden } from '@/lib/garden/access'
import { botanicaSlackSettings, saveBotanicaSlackSettings, loadTurnover, postsToday, botanicaTurnoverSendNow, CHANNEL_CHOICES } from '@/lib/garden/botanica-turnover'
import { todayET } from '@/lib/garden/sync'
import { withLabel, EVENT_AGENT } from '@/lib/slack-label'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Is the Lighthouse bot in the channel? From the cached Slack directory; null when unknown. */
async function botIn(channel: string): Promise<boolean | null> {
  try { const { getDirectory } = await import('@/lib/slack'); const ch = (await getDirectory()).channels.find(c => c.id === channel); return ch ? !!ch.isMember : null } catch { return null }
}

export async function GET(req: NextRequest) {
  const gate = await requireGarden('settings', 'view')
  if (!gate.ok) return gate.res
  try {
    const date = req.nextUrl.searchParams.get('date') || undefined
    const settings = await botanicaSlackSettings()
    const [t, today, bot] = await Promise.all([loadTurnover(date), postsToday(todayET(0)), botIn(settings.channel)])
    return NextResponse.json({ ok: true, settings, channels: CHANNEL_CHOICES, preview: { date: t.model.date, counts: t.model.counts, text: withLabel(t.text, EVENT_AGENT.botanica_turnover), syncAt: t.syncAt }, today, bot })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }) }
}

export async function POST(req: NextRequest) {
  const gate = await requireGarden('settings', 'full')
  if (!gate.ok) return gate.res
  const b: any = await req.json().catch(() => ({}))
  const by = gate.access.email || 'owner'
  try {
    if (b?.op === 'save') {
      const patch: any = {}
      if (typeof b.on === 'boolean') patch.on = b.on
      if (typeof b.time === 'string') patch.time = b.time
      if (typeof b.channel === 'string') patch.channel = b.channel
      return NextResponse.json({ ok: true, settings: await saveBotanicaSlackSettings(patch, by) })
    }
    if (b?.op === 'send') return NextResponse.json(await botanicaTurnoverSendNow({ again: !!b.again, by }))
    return NextResponse.json({ ok: false, error: 'unknown op' }, { status: 400 })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }) }
}
