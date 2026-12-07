// schedule_plan — "are we staffed next week?" in one call (owner, 2026-11-10: preemptive scheduling).
// Core, not behind a domain: it is the question the owner wants answered fastest, and it is one small
// schema. The plan itself is lib/forecast/plan.ts — the same one the Scheduler's "Next 7 days" panel
// and the Sunday shadow readout show. Read-only.
import 'server-only'
import type { EveTool } from './types'
import { obj, S } from './types'

export const SCHEDULE_PLAN_TOOLS: EveTool[] = [
  {
    name: 'schedule_plan',
    description: 'THE NEXT-WEEK STAFFING PLAN. For "are we staffed next week?", "do we need more cleaners Saturday?", "what should we change on the schedule?": per in-house market (Miami, Broward, North) per day — cleans booked and likely (bookings + learned pickup + the weekday\'s history), KPI hours (each clean\'s expected labor cost ÷ pay, the Scheduler rail\'s basis), people needed at one shift, people Working in Homebase so far, the gap — and one to three concrete moves (call in on-call, move deep cleans to a day with room, add a cleaner, publish Homebase). Params: days (default 7, max 14), market ("Miami" or "Broward"; empty = both), from (YYYY-MM-DD, default tomorrow). Answer with the headline, then the moves with who does them (the scheduler for moves, whoever publishes Homebase for rosters), then one line on the KPI basis (expected hours vs scheduled hours). Point people to Schedule → Next 7 days for the grid. North and vendor buildings are not in it.',
    input_schema: obj({ days: S.num, market: S.str, from: S.str }),
    run: async (input) => {
      const { buildNextWeekPlan } = await import('@/lib/forecast/plan')
      const p = await buildNextWeekPlan({ days: Number(input?.days) || 7, market: input?.market ? String(input.market) : null, from: input?.from ? String(input.from) : undefined })
      return {
        headline: p.summary.headline,
        moves: p.moves.map(m => ({ do: m.text, why: m.why, market: m.market, date: m.date })),
        days: p.days.map(d => ({
          date: d.date, day: d.dow, market: d.market, booked: d.booked, likely: d.likely,
          kpi_hours: Math.round(d.targetH * 10) / 10, needed: d.need,
          working: d.rosterKnown ? d.working : null, on_call: d.onCall,
          scheduled_hours: d.rosterKnown ? d.schedH : null, gap_hours: d.rosterKnown ? Math.round(d.gapH * 10) / 10 : null,
          verdict: d.verdict, deep_cleans_movable: d.deferrable || 0,
        })),
        kpi: { expected_hours: p.summary.kpiH, scheduled_hours: p.summary.schedH, note: 'Summed over the days Homebase has published.' },
        basis: p.basis,
        track_record: p.track ? (p.track.withinPct != null ? `within one person on ${p.track.withinPct}% of ${p.track.n} graded days` : `${p.track.n} graded days — too few to call`) : 'not graded yet',
        roster_published_through: p.rosterPublishedThrough,
        partial: p.notes.length ? p.notes : undefined,
        window: `${p.from} → ${p.to}`, as_of: p.generatedAt,
        where: 'Schedule page → Next 7 days (the grid); Week plan for who works which day.',
      }
    },
  },
  // THE DRAFTS AND THE STUDY (Jon, 2026-11-30: "start to understand so Eve can draft the weekly schedule
  // and daily schedule when asked"). Core for the same reason as schedule_plan: before this, nobody had
  // called a schedule tool in two months because they sat behind a domain. Read-only, drafts only.
  {
    name: 'draft_day_schedule',
    description: 'DRAFT ONE DAY\'S CLEANING SCHEDULE. For "draft tomorrow\'s schedule", "who should clean what Saturday", "build the day for Broward": every in-house departure clean on that day placed with a person on shift (their own buildings, Broward staff never in Miami), each person\'s units in the order the team actually runs a day (one building at a time, same-day turns first, cleans from 11:00 AM) with a start and finish per unit, and any same-day turn that would land after its guest. Params: date (YYYY-MM-DD, default tomorrow), market ("Miami" or "Broward"; empty = both). Show `text` as it is, in a code block, then the late turns and the notes, then `basis` in one line. Say it is a DRAFT: nothing was assigned in Breezeway, and give the link in `where`. Vendor buildings are not in it.',
    input_schema: obj({ date: S.str, market: S.str }),
    run: async (input) => {
      const { draftDay } = await import('./schedule-draft')
      const d = await draftDay(input?.date ? String(input.date) : null, input?.market ? String(input.market) : null)
      return { ...d, rows: d.rows.map(r => ({ name: r.name, market: r.market, usual_day: r.usualDay, cleans: r.cleans, from: r.from, to: r.to, usually_before_11: r.before11 })), where: `Scheduler → Suggest a schedule opens this day as a draft you can change and push: /schedule?suggest=${d.date}. This draft assigned nothing.` }
    },
  },
  {
    name: 'draft_week_schedule',
    description: 'DRAFT THE WEEK\'S ROSTER — who works which day. For "draft next week\'s schedule", "build the weekly schedule", "who should be on each day": per in-house market per day the cleans expected and the people needed (the next-week plan), filled with the cleaners who usually work that weekday (learned from twelve weeks of finished work), five days a person at most, roster marks already made kept; supervisors and maintenance on their own usual weekdays. "W?" = drafted on a day they do not usually work. Each day carries need (the people the KPI asks for), usuallyOn (how many actually cleaned on that weekday, on average) and homebase (people published, null when not yet). Params: from (YYYY-MM-DD, the Sunday the week starts; default the coming Sunday), market ("Miami" or "Broward"; empty = both). Show `text` as it is, in a code block, then one line per short day and the notes. Who is suggested comes from three sources named in `sources`: Breezeway (work finished by weekday), Homebase (days clocked in, and shifts already published) and Slack (days somebody said were off). Say it is a DRAFT: nothing was changed in Homebase or the roster, and give the link in `where`.',
    input_schema: obj({ from: S.str, market: S.str }),
    run: async (input) => {
      const { draftWeekSchedule } = await import('./schedule-draft')
      const w = await draftWeekSchedule(input?.from ? String(input.from) : null, input?.market ? String(input.market) : null)
      // The pop-up needs each person's day-by-day cells and evidence; the conversation does not — `text`
      // already carries the grid — so they are left out of what the model reads.
      const people = w.people.map(p => ({ name: p.name, role: p.role, market: p.market, days: p.days, on: p.on, usual: p.usual, said_off: p.saidOff.map(s => s.date) }))
      return { ...w, people, where: `Scheduler → Suggest the week opens this week as a draft you can change and save to the roster: /schedule?week=${w.from}. Homebase shifts are published in Homebase. This draft changed neither.` }
    },
  },
  {
    name: 'schedule_study',
    description: 'HOW THE TEAM ACTUALLY WORKS, from twelve weeks of finished Breezeway tasks of every department, by who finished each one: per person — the weekdays they work and are off, days a week, role (cleaner, supervisor, maintenance, vendor crew), cleans a day, what else they do (unit checks, exterior cleans, arrival inspections, repairs), their buildings, when their day starts and ends; and the practice — heavy and light weekdays per market with the people on, the order a day runs in, minutes a clean by size, time between cleans, how many same-day turns finish by 4:00 PM, which buildings are worked together. Use it for "what days does X work", "who is off Wednesdays", "what does X do all day", "who works Sundays in Broward", "how do we run a day". Param about: a person\'s name, "team" (everyone, one line each), a market, or empty for the practice.',
    input_schema: obj({ about: S.str }),
    run: async (input) => {
      const { scheduleStudy } = await import('./schedule-study')
      const { personLine, whoKey, DOW } = await import('@/lib/schedule-study-rules')
      const s = await scheduleStudy()
      const head = { learnedFrom: `${s.tasks} finished tasks, ${s.from} → ${s.to}`, asOf: s.asOf }
      const q = String(input?.about || '').trim()
      if (!q || /^(practice|how|order)/i.test(q)) return { ...head, practice: s.lines, numbers: s.practice }
      const mk = ['Miami', 'Broward', 'North'].find(m => m.toLowerCase() === q.toLowerCase())
      if (/^(team|everyone|all|people)/i.test(q) || mk) return { ...head, people: s.people.filter(p => p.active && (!mk || p.market === mk)).map(personLine) }
      const wd = DOW.findIndex(d => q.toLowerCase().startsWith(d.toLowerCase()))
      if (wd >= 0) return { ...head, weekday: DOW[wd], usually_working: s.people.filter(p => p.active && p.role !== 'vendor' && p.weekdays[wd] >= 0.5).map(p => `${p.name} (${p.role}, ${p.market || '?'})`), usually_off: s.people.filter(p => p.active && p.role !== 'vendor' && p.weekdays[wd] < 0.2).map(p => p.name) }
      const k = whoKey(q)
      const p = s.people.find(x => whoKey(x.name) === k) || s.people.find(x => whoKey(x.name).includes(k)) || s.people.find(x => whoKey(x.name).split(' ')[0] === k.split(' ')[0])
      if (p) return { ...head, person: personLine(p), detail: p }
      return { ...head, error: `Nobody called "${q}" finished three days of work in the window — try "team", a market, a weekday, or leave it empty for the practice.` }
    },
  },
]
