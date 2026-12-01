import 'server-only'
// TEACHING EVE ON SCORECARDS (Jon, 2026-11-30: "This will be a KPI where the team will be required to
// teach Eve"). The Learning tab on Today is where a person teaches; this is where a manager reads the
// KPI: who is at the weekly target, by person and by team, and the week before beside it.
//
// THE SAME COUNT AS THE TAB. Nothing is kept here: the roster, the events and the tally are the tab's
// own (lib/eve/learning-tab, lib/eve/learning-rules), so the two pages cannot disagree.
//
// THE WEEK IS THE TEACHING WEEK, NOT THE PAGE'S ROLLING SEVEN DAYS. The target is "5 a week, Monday
// to Sunday", so under "7 days" this card shows the teaching week that holds the scorecard's day
// (yesterday): from Tuesday on that is the week in progress, and on a Monday it is the week that just
// closed, which is when the KPI is read. The board's own sentence says which week it is.
import { supabaseAdmin } from '@/lib/supabase-admin'
import type { Scorecard, Tile, Row, Leaderboard } from '@/lib/scorecards-core'
import { learningCfg, roster, eventsSince } from './learning-tab'
import { weekOf, dayOf, eventsIn, tally, boardLines, partsText, TEAM_LABEL, type BoardLine, type Tally } from './learning-rules'

const TAB = '/command?tab=learning'
const SETTINGS = '/users?tab=settings&panel=eve&section=teaching'
const day = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const short = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const sum = (t: Tally) => t.people.reduce((a, p) => a + p.total, 0)
const totals = (t: Tally): Record<string, number> => Object.fromEntries(t.people.map(p => [p.email, p.total]))

function failedCard(err: string): Scorecard {
  const board: Leaderboard = { ranksBy: 'What each person taught Eve.', kpiLabel: 'Taught', countLabel: 'Week before', minSample: 1, rows: [], unranked: [], degraded: err }
  return { team: 'learning', label: 'Teaching Eve', completed: [{ key: 'taught', label: 'Taught', value: '—', sub: 'could not read', degraded: err, href: TAB }], leaderboard: board, links: [{ label: 'Learning tab on Today', href: TAB }] }
}

export async function learningScorecards(ymd: string): Promise<{ yesterday: Scorecard; week: Scorecard }> {
  try {
    const cfg = await learningCfg()
    const wk = weekOf(ymd), d = dayOf(ymd)
    const [people, events, openQ] = await Promise.all([
      roster(cfg),
      eventsSince(wk.prevIso),
      supabaseAdmin().from('eve_questions').select('id', { count: 'exact', head: true }).eq('status', 'open').then((r: any) => (r.error ? null : Number(r.count) || 0), () => null),
    ])
    const target = cfg.target
    const tWeek = tally(eventsIn(events, wk.iso, wk.endIso), people, target)
    const tPrev = tally(eventsIn(events, wk.prevIso, wk.iso), people, target)
    const tDay = tally(eventsIn(events, d.iso, d.endIso), people, target)
    const n = people.length
    const asking: Tile = openQ == null
      ? { key: 'open', label: 'She is asking', value: '—', sub: 'could not read', degraded: 'the questions table could not be read', href: TAB }
      : { key: 'open', label: 'She is asking', value: String(openQ), sub: openQ === 1 ? 'open question waiting for an answer' : 'open questions waiting for an answer', href: TAB }
    const links = [{ label: 'Learning tab on Today', href: TAB }, { label: 'Target and teams', href: SETTINGS }]
    const row = (l: BoardLine, kpi: string): Row => ({ rank: l.rank, name: l.name, kpi, value: l.total, count: l.other, secondary: [TEAM_LABEL[l.team], l.parts].filter(Boolean) })
    const off = (t: Tally) => (t.others ? `${t.others} more taught by people who are not on one of the three teams. ` : '')

    // ---- the teaching week ----
    const metW = tWeek.people.filter(p => p.met).length, metP = tPrev.people.filter(p => p.met).length
    const weekTiles: Tile[] = [
      { key: 'taught', label: 'Taught in the week', value: String(sum(tWeek)), sub: `${short(wk.ymd)} to ${short(wk.endYmd)} · target ${n * target}`, href: TAB },
      { key: 'met', label: 'At target', value: `${metW} of ${n}`, sub: `${target} or more each`, href: TAB },
      ...tWeek.teams.map((t): Tile => ({ key: 'team_' + t.team, label: t.label, value: `${t.taught} of ${t.target}`, sub: `${t.met} of ${t.people} at target`, href: TAB })),
      { key: 'prev', label: 'Week before', value: `${metP} of ${n}`, sub: `at target · ${sum(tPrev)} taught`, href: TAB },
      asking,
    ]
    const bw = boardLines(tWeek, totals(tPrev), true)
    const week: Scorecard = {
      team: 'learning', label: 'Teaching Eve', completed: weekTiles,
      leaderboard: {
        ranksBy: `What each person taught Eve in the teaching week of ${short(wk.ymd)} to ${short(wk.endYmd)} (Monday to Sunday), against the target of ${target} a week: answers to her questions, lessons, and checks of what she overheard. The same count as the Learning tab on Today.`,
        kpiLabel: 'Taught', countLabel: 'Week before', minSample: 1,
        rows: bw.ranked.map(l => row(l, `${l.total} of ${target}`)),
        unranked: bw.unranked.map(l => row(l, `0 of ${target}`)),
        note: `${off(tWeek)}Everyone on Customer Care, Ops and Admin is listed, including at zero.`,
      },
      links,
    }

    // ---- one day ----
    const taughtBy = tDay.people.filter(p => p.total > 0)
    const all = taughtBy.reduce((a, p) => ({ answers: a.answers + p.answers, lessons: a.lessons + p.lessons, checks: a.checks + p.checks }), { answers: 0, lessons: 0, checks: 0 })
    const dayTiles: Tile[] = [
      { key: 'taught', label: 'Taught', value: String(sum(tDay)), sub: partsText(all) || undefined, href: TAB },
      { key: 'people', label: 'People who taught', value: `${taughtBy.length} of ${n}`, href: TAB },
      ...tDay.teams.map((t): Tile => ({ key: 'team_' + t.team, label: t.label, value: String(t.taught), sub: `${tDay.people.filter(p => p.team === t.team && p.total > 0).length} of ${t.people} people`, href: TAB })),
      asking,
    ]
    const bd = boardLines(tDay, totals(tWeek), false)
    const yesterday: Scorecard = {
      team: 'learning', label: 'Teaching Eve', completed: dayTiles,
      leaderboard: {
        ranksBy: `What each person taught Eve on ${day(ymd)}: answers to her questions, lessons, and checks of what she overheard.`,
        kpiLabel: 'Taught', countLabel: 'In the week', minSample: 1,
        rows: bd.ranked.map(l => row(l, String(l.total))), unranked: [],
        note: `${off(tDay)}The weekly target is ${target} a person; the 7 days view shows who is at it.`,
      },
      links,
    }
    return { yesterday, week }
  } catch (e: any) {
    const c = failedCard(String(e?.message || e).slice(0, 200))
    return { yesterday: c, week: c }
  }
}
