import 'server-only'
// THE OTHER TWO SOURCES FOR "WHO SHOULD WORK" (Jon, 2026-11-30: "make suggestions on who should work
// based on their historical working schedule. Use different data points like Breezeway, Homebase, and
// Slack to make those determinations").
//
//   Breezeway  the work a person FINISHED, by weekday            → lib/eve/schedule-study
//   Homebase   the days a person CLOCKED IN, by weekday          → clockedDays() here, eight weeks of
//              timecards (the payroll record of a day worked)
//   Slack      the days somebody SAID were off                   → slackDaysOff() here, thirty days of
//              the housekeeping, maintenance and ops rooms, read for "day off", "PTO", "día libre"
//
// Both are kept for hours in app_settings, because Homebase timecards are fetched a week at a time and
// Slack a room at a time. Reads only. A source that fails is left out and named, never guessed.
import { getSetting, setSetting } from '@/lib/app-settings'
import { clockedPattern, dayOffMentions, shiftYmd, type DayOffMention, type SlackLine } from '@/lib/schedule-study-rules'
import { todayET } from './schedule-study'

export const HB_KEY = 'eve_schedule_homebase'
export const SLACK_KEY = 'eve_schedule_slack'
const HB_FRESH = 20 * 3600_000
const SLACK_FRESH = 6 * 3600_000
const HB_WEEKS = 8
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const etDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso))

export type Clocked = { asOf: string; from: string; to: string; people: Record<string, { name: string; weekdays: number[]; days: number }>; note: string | null }
export async function clockedDays(opts: { force?: boolean } = {}): Promise<Clocked> {
  if (!opts.force) {
    const c = await getSetting<Clocked | null>(HB_KEY, null)
    if (c && c.asOf && c.people && Date.now() - Date.parse(c.asOf) < HB_FRESH) return c
  }
  const to = shiftYmd(todayET(), -1), from = shiftYmd(to, -(HB_WEEKS * 7 - 1))
  try {
    const { getTimecardsAudited } = await import('@/lib/homebase-labor')
    const a = await getTimecardsAudited(from, to)
    const cards = a.cards.filter(c => c.date && (Number(c.hours) || 0) > 0.5).map(c => ({ name: str(c.name), date: str(c.date) }))
    const out: Clocked = { asOf: new Date().toISOString(), from, to, people: clockedPattern(cards, from, to), note: a.complete ? null : `Homebase did not return ${a.failedWeeks.length} of ${a.weeks} weeks, so the clocked days are from the weeks it did.` }
    if (Object.keys(out.people).length) await setSetting(HB_KEY, out, 'eve')
    return out
  } catch (e: any) {
    return { asOf: new Date().toISOString(), from, to, people: {}, note: `Homebase could not be read (${str(e?.message || e).slice(0, 120)}), so the suggestion is from Breezeway alone.` }
  }
}

export type SaidOff = { asOf: string; days: number; rooms: string[]; mentions: DayOffMention[]; note: string | null }
export async function slackDaysOff(team: string[], opts: { force?: boolean } = {}): Promise<SaidOff> {
  if (!opts.force) {
    const c = await getSetting<SaidOff | null>(SLACK_KEY, null)
    if (c && c.asOf && Array.isArray(c.mentions) && Date.now() - Date.parse(c.asOf) < SLACK_FRESH) return c
  }
  const days = 30
  try {
    const [{ getSlackRules }, { channelHistory }] = await Promise.all([import('@/lib/slack-rules'), import('./slack-read')])
    const rules = await getSlackRules()
    const ids = new Set<string>()
    for (const g of (rules.groups || [])) { if (g.vendor) continue; if (g.housekeeping) ids.add(g.housekeeping); if (g.maintenance) ids.add(g.maintenance) }
    if (rules.opsChannel) ids.add(rules.opsChannel)
    const lines: SlackLine[] = [], rooms: string[] = [], failed: string[] = []
    for (const id of Array.from(ids).slice(0, 14)) {
      const h = await channelHistory(id, { days, limit: 200 }).catch((e: any) => ({ error: str(e?.message || e) }))
      if (h?.error) { failed.push(str(h.channel || id)); continue }
      rooms.push(str(h.channel))
      for (const m of (h.messages || [])) lines.push({ who: str(m.who), text: str(m.text), date: etDay(str(m.at)), channel: str(m.channel) })
    }
    const out: SaidOff = { asOf: new Date().toISOString(), days, rooms, mentions: dayOffMentions(lines, team).slice(0, 80), note: failed.length ? `Slack rooms not read: ${failed.join(', ')}.` : rooms.length ? null : 'No Slack rooms could be read.' }
    if (rooms.length) await setSetting(SLACK_KEY, out, 'eve')
    return out
  } catch (e: any) {
    return { asOf: new Date().toISOString(), days, rooms: [], mentions: [], note: `Slack could not be read (${str(e?.message || e).slice(0, 120)}).` }
  }
}
