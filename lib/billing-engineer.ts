// THE BILLING ENGINEER — runner (Jon, 2026-12-09). The rules and the words are
// lib/billing-engineer-rules.ts; this file reads the data, keeps the picture and talks to Slack.
//
// ONE RUN (daily cron app/api/cron/billing-engineer, or "Run now" on Money → Billing engineer):
//   1. Reads the last four weeks of tasks through the same pull the billing desk uses (lib/billing
//      billingRange), so a task's verdict, its cost lines and our overlay are exactly what the desk shows.
//   2. Scores billable capture per week and per person.
//   3. Finds finished maintenance work with no cost, groups it by the person who finished it, picks
//      their language (hand-set → team profile → both) and their Slack user, and writes one draft each.
//   4. Reads the upkeep ledger (lib/pm-calendar) for what is late and due this week.
//   5. Reads the price book for how we charge, and lists the questions it would rather ask than guess.
// The picture is stored in app_settings `billing_engineer` so the page opens instantly.
//
// SENDING. Propose mode (the default) writes drafts only; a draft reaches Slack when an admin presses
// Send on it. Send mode DMs each person straight away. Either way: at most one DM per person per day
// (app_settings `billing_engineer_sent`), never a vendor, never a task that is not ours to price.
import 'server-only'
import { getSettingFresh, setSetting } from './app-settings'
import { cleanText } from './api-v1-text'
import { noCodes } from './briefs/field-recap'
import { recordRun } from './automation-runs'
import {
  normCfg, normName, byPerson, langFor, canSendToday, nudgeText, weeklyScores, personScores, needsRefresher,
  STANDING_QUESTIONS, dataQuestions, addDays, isBillable, inScope, slackEscape,
  type EngineerCfg, type EngTask, type Lang, type WeekScore, type PersonScore,
} from './billing-engineer-rules'

export const CFG_KEY = 'billing_engineer_cfg'
export const STATE_KEY = 'billing_engineer'
export const SENT_KEY = 'billing_engineer_sent'

/** Every name in a crew DM: stored-text scrub, door-code mask, Slack escape (Security 2026-12-11). */
const crewClean = (x: string) => slackEscape(noCodes(cleanText(x) || ''))
const etDay = (d: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)

export type Draft = {
  id: string                 // <normalised name>|<day>
  person: string
  slackId: string | null
  lang: Lang | 'both'
  langFrom: 'set' | 'profile' | 'unknown'
  tasks: { id: string; unit: string; name: string; finishedDay: string | null }[]
  text: string
  status: 'draft' | 'sent' | 'skipped' | 'no_slack' | 'failed' | 'held'
  sentAt: string | null
  sentBy: string | null
  error: string | null
}
export type ChargeLine = { category: string; n: number; median: number; low: number; high: number; perHour: number | null }
export type EngineerState = {
  at: string
  today: string
  mode: EngineerCfg['mode']
  drafts: Draft[]
  weeks: WeekScore[]
  people: PersonScore[]
  refreshers: string[]
  open: { id: string; unit: string; name: string; doer: string | null; finishedDay: string | null; vendor: boolean }[]
  upkeep: { late: number; week: number; unknown: number; scheduled: number; buildings: { building: string; late: number; week: number }[]; error: string | null }
  charge: { houseRate: number | null; builtAt: string | null; lines: ChargeLine[] }
  questions: string[]
  error: string | null
}

export async function readCfg(): Promise<EngineerCfg> { return normCfg(await getSettingFresh<any>(CFG_KEY, null).catch(() => null)) }
export async function saveCfg(patch: Partial<EngineerCfg>, by: string): Promise<EngineerCfg> {
  const cur = await readCfg()
  const next = normCfg({ ...cur, ...patch, lang: patch.lang ? { ...cur.lang, ...patch.lang } : cur.lang })
  await setSetting(CFG_KEY, next, by)
  return next
}
export async function readState(): Promise<EngineerState | null> {
  const v = await getSettingFresh<any>(STATE_KEY, null).catch(() => null)
  return v && typeof v === 'object' && Array.isArray(v.drafts) ? v as EngineerState : null
}

/** BillingTask → the engineer's view of it. */
function toEng(t: import('./billing').BillingTask, typeOf: (x: { name: string; description?: string | null }) => string | null): EngTask {
  const ownerItems = t.items.reduce((s, x) => s + (String(x.bill_to || 'owner') === 'guest' ? 0 : x.amount), 0)
  const finished = /finish|complete|done|closed/i.test(t.status) || !!t.finishedAt
  const human = (s: string | null) => !!s && s !== 'auto'
  return {
    id: t.id, name: t.name, unit: t.unit, department: t.department,
    finishedDay: finished && t.finishedAt ? etDay(new Date(t.finishedAt)) : null,
    doer: t.finishedBy || (t.assignees[0] && t.assignees[0].name) || null,
    vendor: t.crew === 'vendor',
    verdict: t.billable?.verdict || 'maybe',
    costEntered: ownerItems > 0 || (t.overrideAmount != null && t.overrideAmount > 0) || t.laborAmount > 0,
    decided: t.excluded || (t.overrideAmount != null && t.overrideAmount === 0) || (t.reviewState !== 'open' && (human(t.gmBy) || human(t.opsBy))),
    type: typeOf({ name: t.name, description: (t as any).descr ?? null }),
  }
}

/** Build the picture and the drafts. Sends only in send mode, and only when `send` is not false. */
export async function runEngineer(opts: { by: string; send?: boolean } = { by: 'billing-engineer' }): Promise<EngineerState> {
  const t0 = Date.now()
  const today = etDay()
  const cfg = await readCfg()
  const state: EngineerState = {
    at: new Date().toISOString(), today, mode: cfg.mode, drafts: [], weeks: [], people: [], refreshers: [], open: [],
    upkeep: { late: 0, week: 0, unknown: 0, scheduled: 0, buildings: [], error: null },
    charge: { houseRate: null, builtAt: null, lines: [] }, questions: [], error: null,
  }
  let tasks: EngTask[] = []
  try {
    const { billingRange } = await import('./billing')
    const { typeOf } = await import('./task-types')
    const data = await billingRange(addDays(today, -34), today)
    tasks = data.tasks.map(t => toEng(t, x => typeOf(x)))
  } catch (e: any) { state.error = 'Could not read the billing tasks: ' + String(e?.message || e).slice(0, 200) }

  // The score.
  state.weeks = weeklyScores(tasks, today, 4)
  const thisWeek = state.weeks[0]?.week || today
  state.people = personScores(tasks.filter(t => t.finishedDay && t.finishedDay >= addDays(thisWeek, -7)))
  state.refreshers = state.people.filter(needsRefresher).map(p => p.name)
  state.open = tasks.filter(t => t.finishedDay && t.finishedDay >= addDays(today, -14) && isBillable(t) && !t.costEntered && !t.decided)
    .sort((a, b) => String(b.finishedDay).localeCompare(String(a.finishedDay)))
    .slice(0, 80).map(t => ({ id: t.id, unit: t.unit, name: t.name, doer: t.doer, finishedDay: t.finishedDay, vendor: t.vendor }))

  // Who to ask, in which language, on which Slack user.
  // Vendors are never DMed (Gus 12-11: "Opal Works" errored): the vendor directory, plus anyone billing already marks as a vendor.
  const { isVendorName } = await import('./billing-engineer-rules')
  let vendorLabels: string[] = []
  try { const { listVendors } = await import('./project-vendors'); vendorLabels = ((await listVendors()) || []).map((v: any) => String(v.label || '')) } catch { /* the name rule still applies */ }
  const vendorDoers = Array.from(new Set(tasks.filter(t => t.vendor && t.doer).map(t => String(t.doer))))
  const groups = byPerson(tasks, today, cfg)
  const names = Object.keys(groups).filter(n => !isVendorName(n, vendorLabels, vendorDoers))
  let people: { name: string; lang: Lang }[] = []
  try { const { listPeople } = await import('./training'); people = (await listPeople()).map(p => ({ name: p.name, lang: p.lang })) } catch { /* nobody on record: both languages */ }
  let resolve: (n: string) => string | null = () => null
  try {
    const [{ getSlackRules, resolveSlackId }, { getDirectory }] = await Promise.all([import('./slack-rules'), import('./slack')])
    const [rules, dir] = await Promise.all([getSlackRules(), getDirectory()])
    resolve = (n: string) => resolveSlackId(n, dir.users || [], rules)
  } catch { /* no Slack: drafts say so */ }
  const { nameMatches } = await import('./person-name')
  const prev = await readState()
  const prevById: Record<string, Draft> = {}
  for (const d of prev?.drafts || []) prevById[d.id] = d
  const unknownLang: string[] = []
  for (const name of names) {
    const prof = people.find(p => nameMatches(p.name, name))
    const lang = langFor(name, prof ? prof.lang : null, cfg)
    const langFrom: Draft['langFrom'] = cfg.lang[normName(name)] ? 'set' : prof ? 'profile' : 'unknown'
    if (langFrom === 'unknown') unknownLang.push(name)
    const id = normName(name) + '|' + today
    const was = prevById[id]
    const slackId = resolve(name)
    const list = groups[name]
    // A draft already sent or skipped today keeps its state; a waiting one is refreshed with today's list.
    if (was && was.status !== 'draft' && was.status !== 'no_slack') { state.drafts.push(was); continue }
    state.drafts.push({
      id, person: name, slackId, lang, langFrom,
      tasks: list.map(t => ({ id: t.id, unit: t.unit, name: t.name, finishedDay: t.finishedDay })),
      text: nudgeText(name, list, lang, crewClean),
      status: slackId ? 'draft' : 'no_slack', sentAt: null, sentBy: null, error: slackId ? null : 'No Slack user matched this name',
    })
  }
  // People with unknown language who are not in today's drafts still deserve the question.
  for (const p of state.people) if (!p.vendor && !people.some(x => nameMatches(x.name, p.name)) && !cfg.lang[normName(p.name)] && unknownLang.indexOf(p.name) < 0 && p.name !== 'Nobody named') unknownLang.push(p.name)

  // Upkeep: late and due this week, by building.
  try {
    const { buildDueCalendar } = await import('./pm-calendar')
    const cal = await buildDueCalendar(today, { horizonDays: 7, market: 'all' })
    state.upkeep = {
      late: cal.totals.late, week: cal.totals.week, unknown: cal.totals.unknown, scheduled: cal.totals.scheduled,
      buildings: cal.buildings.filter(b => b.late || b.week).sort((a, b) => b.late - a.late || b.week - a.week).slice(0, 12).map(b => ({ building: b.building, late: b.late, week: b.week })),
      error: cal.degraded.length ? cal.degraded.join('; ').slice(0, 200) : null,
    }
  } catch (e: any) { state.upkeep.error = 'Upkeep ledger unavailable: ' + String(e?.message || e).slice(0, 160) }

  // How we charge: the price book, by type of job.
  try {
    const { readPricebook } = await import('./billing-pricebook')
    const b = await readPricebook()
    if (b) {
      state.charge = {
        houseRate: b.houseRate ?? null, builtAt: b.builtAt,
        lines: Object.entries(b.categories || {}).map(([category, e]) => ({ category, n: e.n, median: e.median, low: e.low, high: e.high, perHour: e.perHour }))
          .sort((x, y) => y.n - x.n),
      }
    }
  } catch { /* no book yet */ }

  state.questions = STANDING_QUESTIONS.concat(dataQuestions(unknownLang, state.refreshers))

  // THE CLOSE-OUT GATE (Jon 2026-12-11, Gus's audit): a finished repair missing a photo or logged time joins its person's
  // draft (cost is already the draft's own list). Someone with only close-out gaps gets a draft of their own.
  try {
    const { maintenanceLists } = await import('./maintenance-lists')
    const { closeOutText, closeOutApplies } = await import('./billing-engineer-rules')
    const ml = await maintenanceLists({ today })
    const gaps: Record<string, { unit: string; name: string; missing: string[] }[]> = {}
    for (const c of ml.closeOut) { const miss = c.missing.filter(m => m !== 'cost'); if (!miss.length || !closeOutApplies(c.name)) continue; if (isVendorName(c.assignees[0] || '', vendorLabels, vendorDoers)) continue; (gaps[c.assignees[0] || 'Nobody named'] = gaps[c.assignees[0] || 'Nobody named'] || []).push({ unit: c.unit, name: c.name, missing: miss }) }
    for (const [who, items] of Object.entries(gaps)) {
      if (who === 'Nobody named') continue
      const d = state.drafts.find(x => nameMatches(x.person, who))
      if (d) { if (d.status === 'draft' || d.status === 'no_slack') d.text = d.text + '\n\n' + closeOutText(items, d.lang, crewClean); continue }
      const prof = people.find(p => nameMatches(p.name, who))
      const lang = langFor(who, prof ? prof.lang : null, cfg)
      const slackId = resolve(who)
      const id = normName(who) + '|' + today
      const was = prevById[id]
      if (was && was.status !== 'draft' && was.status !== 'no_slack') { state.drafts.push(was); continue }
      state.drafts.push({ id, person: who, slackId, lang, langFrom: cfg.lang[normName(who)] ? 'set' : prof ? 'profile' : 'unknown', tasks: [], text: closeOutText(items, lang, crewClean), status: slackId ? 'draft' : 'no_slack', sentAt: null, sentBy: null, error: slackId ? null : 'No Slack user matched this name' })
    }
  } catch { /* the cost drafts go out regardless */ }

  // Send mode: straight out, once a day per person.
  if (cfg.mode === 'send' && opts.send !== false) {
    for (const d of state.drafts) if (d.status === 'draft') await sendDraftInto(d, opts.by, today)
  }
  await setSetting(STATE_KEY, state, opts.by)
  const sent = state.drafts.filter(d => d.status === 'sent').length
  recordRun({ name: 'billing-engineer', ok: !state.error, itemCount: state.drafts.length, ms: Date.now() - t0, error: state.error, detail: { mode: cfg.mode, drafts: state.drafts.length, sent, score: state.weeks[0]?.score ?? null, scope: tasks.filter(inScope).length } })
  return state
}

/** DM one draft. Respects the once-a-day log; records the outcome on the draft. */
async function sendDraftInto(d: Draft, by: string, today: string): Promise<void> {
  if (!d.slackId) { d.status = 'no_slack'; d.error = 'No Slack user matched this name'; return }
  const log = await getSettingFresh<Record<string, string>>(SENT_KEY, {}).catch(() => ({} as Record<string, string>))
  const safe = log && typeof log === 'object' ? log : {}
  if (!canSendToday(safe, d.person, today)) { d.status = 'held'; d.error = 'Already sent a nudge to this person today'; return }
  try {
    const { dmUser } = await import('./slack')
    const r = await dmUser(d.slackId, d.text, undefined, { agent: 'Gus, maintenance billing' })
    if (r.ok) {
      d.status = 'sent'; d.sentAt = new Date().toISOString(); d.sentBy = by; d.error = null
      safe[normName(d.person)] = today
      // Keep the log small: only the last two weeks matter.
      const cut = addDays(today, -14)
      for (const k of Object.keys(safe)) if (safe[k] < cut) delete safe[k]
      await setSetting(SENT_KEY, safe, by)
    } else { d.status = 'failed'; d.error = r.error || 'Slack refused it' }
  } catch (e: any) { d.status = 'failed'; d.error = String(e?.message || e).slice(0, 160) }
}

/** A person pressed Send or Skip on one of today's drafts. Only drafts from the stored picture can go. */
export async function decideDraft(id: string, action: 'send' | 'skip', by: string): Promise<{ ok: boolean; draft?: Draft; error?: string }> {
  const state = await readState()
  if (!state) return { ok: false, error: 'No drafts yet. Run the engineer first.' }
  const d = state.drafts.find(x => x.id === id)
  if (!d) return { ok: false, error: 'That draft is not in the current picture.' }
  if (d.status === 'sent') return { ok: false, error: 'Already sent.' }
  const today = etDay()
  if (state.today !== today) return { ok: false, error: 'This draft is from ' + state.today + '. Run the engineer again for today.' }
  if (action === 'skip') { d.status = 'skipped'; d.sentBy = by; d.error = null }
  else await sendDraftInto(d, by, today)
  await setSetting(STATE_KEY, state, by)
  // Read back after the send: sendDraftInto set it, which the compiler cannot see.
  const after = d.status as Draft['status']
  const done = after === 'sent' || after === 'skipped'
  return { ok: done, draft: d, error: done ? undefined : (d.error || 'Not sent') }
}

