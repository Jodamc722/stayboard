// THE UNPAID WATCH (Jon, 2026-12-02): reservations with money owed are said in the customer care room,
// tagging the CCS group and Bernadette, so each is collected within 48 hours. The rules and the words
// are lib/unpaid-watch-rules.ts; the list itself is the Unpaid page's (lib/unpaid), so the page and
// the message can never disagree about what is unpaid.
//
// Runs every hour (app/api/cron/unpaid-watch) and does its reading only inside the sending hours.
// Posts through the Slack outbox as the event `unpaid_reservations`, with its own switch in Users →
// Slack alerts. Jon asked for it by name, so it speaks through the master mute. No model is called.
import 'server-only'
import { loadUnpaid, shiftDay, ymdET } from './unpaid'
import { getSettingFresh, setSetting } from './app-settings'
import { getSlackRules, EVE_CHANNELS, BERNADETTE_SLACK_ID, CCS_SLACK_GROUP_ID } from './slack-rules'
import { draft } from './slack-queue'
import { mention, slackGet } from './slack'
import { recordRun } from './automation-runs'
import { sayUnit } from './eve/teammate-voice'
import { UNPAID_WATCH_KEY, UNPAID_CONFIG_KEY, cleanUnpaidConfig, safeUnpaidChannel, withinDays, cleanWatchState, watchItems, decide, dailyItems, nextWatchState, watchMessage, type WatchRow, type WatchItem } from './unpaid-watch-rules'

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
const hourET = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
/** The CCS group and Bernadette. A user group is tagged as <!subteam^ID>; a person as <@ID>. */
const TAGS = '<!subteam^' + CCS_SLACK_GROUP_ID + '> ' + mention(BERNADETTE_SLACK_ID)

export type UnpaidWatchRun = {
  ok: boolean; posted: boolean; why: string
  counts?: { unpaid: number; overdue: number; collect: number; scheduled: number; owed: number }
  items?: { unit: string; state: string; why: string; balance: number; deadline: string | null; checkIn: string }[]
  preview?: string; error?: string
  /** Where it posts and how many unpaid reservations arrive after the window (unpaid_watch_config). */
  channelId?: string; later?: number
}

/** One pass. `dry` posts nothing and saves nothing: it returns the list and the message as they would read now. */
export async function runUnpaidWatch(opts: { dry?: boolean; by?: string } = {}): Promise<UnpaidWatchRun> {
  const started = Date.now(), by = opts.by || 'unpaid-watch'
  try {
    const hour = hourET()
    // Outside the sending hours nothing could be said anyway, so nothing is read.
    if (!opts.dry && (hour < 8 || hour >= 20)) return { ok: true, posted: false, why: 'outside the sending hours' }
    const today = ymdET(new Date()), nowIso = new Date().toISOString()
    // A year ahead, not the page's thirty days: a booking made today for next summer is on the 48-hour clock too.
    const [rep, rules, raw, cfgRaw] = await Promise.all([loadUnpaid({ to: shiftDay(today, 365) }), getSlackRules(), getSettingFresh<unknown>(UNPAID_WATCH_KEY, null), getSettingFresh<unknown>(UNPAID_CONFIG_KEY, null)])
    const cfg = cleanUnpaidConfig(cfgRaw)
    // The configured room only if Slack confirms it is private and not shared; else the customer care room.
    const target = cfg.channelId && safeUnpaidChannel(await slackGet('conversations.info', { channel: cfg.channelId }).catch(() => null), cfg.channelId) ? cfg.channelId : EVE_CHANNELS.ccsJon
    const rows: WatchRow[] = rep.rows.map(r => ({
      id: r.id, unit: r.unit, guest: r.guest, source: r.source, checkIn: r.checkIn, balance: r.balance, paid: r.paid,
      bookedAt: r.bookedAt, bucket: r.bucket, tracking: r.tracking.status, payments: r.payments || [],
    }))
    // Only what arrives within the configured days is said (the rest stays on the Unpaid page and is counted).
    const win = withinDays(watchItems(rows, nowIso), today, cfg.days)
    const items: WatchItem[] = win.near
    const over = items.filter(i => i.due.state === 'overdue').length
    const counts = { unpaid: rows.length, overdue: over, collect: items.length - over, scheduled: rows.length - items.length, owed: Math.round(items.reduce((a, i) => a + i.balance, 0)) }
    const state = cleanWatchState(raw)
    const d = decide(items, state, today, hour)
    const { shown, held } = dailyItems(items, d, today)
    const { body, summary } = watchMessage(shown, d, APP_URL, TAGS, held, { count: win.later, until: win.until }, sayUnit)
    if (d.post && !shown.length) { d.post = false; d.why = 'only group blocks today; they are listed Mondays' }
    if (opts.dry) {
      return { ok: true, posted: false, why: d.post ? 'would post: ' + d.why : d.why, counts, channelId: target, later: win.later, preview: shown.length ? body : '',
        items: items.slice(0, 40).map(i => ({ unit: i.unit, state: i.due.state, why: i.due.why, balance: i.balance, deadline: i.due.deadline, checkIn: i.checkIn })) }
    }
    let posted = false, why = d.why
    if (d.post) {
      const res = await draft({
        eventKey: 'unpaid_reservations',
        // What is new gets its own message; the morning list is one per day.
        groupKey: 'unpaid:' + today + ':' + (d.fresh.length || d.crossed.length ? 'new:' + d.fresh.concat(d.crossed).sort().join(',').slice(0, 120) : 'morning'),
        channelId: target, body, summary, audience: [BERNADETTE_SLACK_ID], itemCount: items.length,
      }, rules)
      posted = !!(res as any).ok
      if (!posted) why = String((res as any).reason || 'not sent')
    }
    await setSetting(UNPAID_WATCH_KEY, nextWatchState(items, state, today, nowIso, posted), by)
    recordRun({ name: 'unpaid-watch', ok: true, itemCount: items.length, detail: { ...counts, posted, why }, error: null, ms: Date.now() - started })
    return { ok: true, posted, why, counts }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    if (!opts.dry) recordRun({ name: 'unpaid-watch', ok: false, itemCount: 0, detail: null, error, ms: Date.now() - started })
    return { ok: false, posted: false, why: '', error }
  }
}
