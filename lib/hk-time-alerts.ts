// HOUSEKEEPING TIME ALERTS: the loader and the Slack hand-off (rules + wording: lib/hk-time-alerts-rules.ts, tested;
// spec /mnt/project-files/housekeeping/time-alerts/spec.md). Every 15 minutes from /api/cron/hk-time-alerts.
//
// SAFE BY DEFAULT: app_settings hk_time_alerts is unset → mode 'off' → nothing is sent and the older check-ins keep
// running. 'calibration' sends to Jon only (recipientFor never returns a manager id then). 'live' needs Jon's second
// yes. DMs only, through the Eve bot's outbox (event 'hk_time_alerts'), never a channel, never a cleaner.
// Every alert AND every held one is written to hk_time_alerts_log with the reason and the inputs (Hazel audits).
// A send is CLAIMED in the log (unique day + key) before it is queued, so a repeated cron run can't send twice.
// The dry run (signed-in admin, /api/hk-time-alerts?dry=1) shows what would send now and what was held. No writes.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting } from './app-settings'
import { etDay } from './bulletin'
import { etStartMs } from './bulletin-today'
import { nameMatches, nameMatchesRoster } from './person-name'
import { JON_SLACK_ID } from './slack-rules'
import { peopleToday } from './saver-inactivity'
import { getTaskAutomation } from './auto-inspections'
import { notFieldOf } from './expected-hours-rules'
import { HTA_KEY, HTA_LIMITS, readHta, recipientFor, managerOf, notStarted, notStartedText, hoursCheck, hoursText, topRows, inWindow, hoursSlot, notStartedKey, hoursKey, underCap, bodyOf, heldKey, displayNames, hhmm, headAllowed, fuzzyAction, withFuzzyNote, FUZZY_REASON, COVERED_REASON, coveredByArrival, arrivalUnits, arrivalMatch, type ArrivalPost, type HtaSettings, type Vacancy, type HtaClean, type HoursRow } from './hk-time-alerts-rules'

const LOG = 'hk_time_alerts_log'
const str = (x: any) => (x == null ? '' : String(x).trim())
const etMin = (ms: number) => { const p = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).formatToParts(new Date(ms)); const g = (t: string) => Number(p.find(x => x.type === t)?.value || 0); return g('hour') * 60 + g('minute') }

export async function htaSettings(): Promise<HtaSettings & { names: { miami: string; broward: string } }> {
  const raw = await getSetting<any>(HTA_KEY, null).catch(() => null)
  const nm = (k: string) => (/^[A-Za-zÀ-ÿ' .-]{2,30}$/.test(str(raw?.names?.[k])) ? str(raw.names[k]) : 'team')
  return { ...readHta(raw, JON_SLACK_ID), names: { miami: nm('miami'), broward: nm('broward') } }
}
/** For lib/hk-kpi and lib/saver-inactivity: true while this replaces their per-person lines and inactivity DMs. */
export async function timeAlertsOn(): Promise<boolean> {
  const raw = await getSetting<any>(HTA_KEY, null).catch(() => null)
  return raw?.mode === 'calibration' || raw?.mode === 'live'
}

type Candidate = { rule: 'not_started' | 'hours'; key: string; manager: 'miami' | 'broward' | null; market: string | null; person?: string; send: boolean; reason: string; inputs: any; text?: { en: string; es: string }; taskIds?: string[]; fuzzy?: string[] }

/** Everything the two rules decide right now, sent or held, with the reason. Reads only. */
export async function evaluateNow(nowMs = Date.now(), o: { forceHours?: boolean } = {}): Promise<{ day: string; homebaseOk: boolean; candidates: Candidate[]; noMatch: string[]; dropped: { name: string; reason: string }[]; error?: string }> {
  const day = etDay()
  const dayStartMs = etStartMs(day)
  const now = etMin(nowMs)
  const s = await htaSettings()
  const [{ people, homebaseOk }, auto, kpiCfg] = await Promise.all([
    peopleToday(nowMs, { keepAgency: true, rosterMatch: true }),
    getTaskAutomation().catch(() => null),
    getSetting<any>('hk_kpi_alerts', null).catch(() => null),
  ])
  if (!homebaseOk) return { day, homebaseOk, candidates: [], noMatch: [], dropped: [], error: 'Homebase not reachable: nothing is sent' }
  // Never tracked: supervisors, people who work mostly off Breezeway, accounts that are not staff, and hidden people.
  const list = (x: any): string[] => (Array.isArray(x) ? x.map(str).filter(Boolean).slice(0, 50) : [])
  const notField = notFieldOf({ sup: Object.values((auto as any)?.supervisors || {}).map(str).filter(Boolean), list: [...list(kpiCfg?.outsideBreezeway), ...list(kpiCfg?.excludeStaff)] }, nameMatches)
  const hidden = await getSetting<any>('brief_hide_people', null).then(v => list(v?.names)).catch(() => [] as string[])
  // Everyone left out, with why (Nico 12-30: a dropped person must never be silent).
  const dropped: { name: string; reason: string }[] = []
  const tracked = people.filter(p => {
    if (notField(p.name)) { dropped.push({ name: p.name, reason: 'supervisor or on the not-tracked lists' }); return false }
    if (hidden.some(h => nameMatches(h, p.name))) { dropped.push({ name: p.name, reason: 'hidden (brief_hide_people)' }); return false }
    return true
  })
  const out: Candidate[] = []
  const shown = displayNames(tracked.map(p => p.name))
  // CLOCKED IN, NO BREEZEWAY MATCH (Nico 12-30: Homebase and Breezeway spell some names differently). Such a person would
  // drop out silently, so they are listed (first names only) for the dry run and the held log.
  const { getTimecards } = await import('./homebase-labor')
  const cards = await getTimecards(day, day)
  // Breezeway name ↔ Homebase card, with the roster fallback ("shaany espinoza" ↔ "Shaany Christian").
  const cardNames = Array.from(new Set(cards.map(c => str(c.name)).filter(Boolean)))
  const cardOf = (bzName: string): string | null => cardNames.find(n => nameMatches(n, bzName)) || nameMatchesRoster(bzName, cardNames)
  const cardFuzzy = (bzName: string): boolean => !cardNames.some(n => nameMatches(n, bzName)) && !!nameMatchesRoster(bzName, cardNames)
  const matched = new Set(people.map(p => cardOf(p.name)).filter(Boolean) as string[])
  // ALL of today's cards (Nico 12-30: open-only was empty once people clocked out).
  const noMatch = cardNames.filter(n => { const c = cards.find(x => str(x.name) === n); return (!c?.role || /housekeep|clean|turn/i.test(str(c.role))) && !matched.has(n) && !notField(n) && !hidden.some(h => nameMatches(h, n)) })
  for (const n of noMatch) out.push({ rule: 'not_started', key: 'nomatch:' + n, manager: null, market: null, person: n, send: false, reason: 'on Homebase today, no Breezeway match', inputs: {} })

  // ---- Rule 1: vacancy of each waiting clean, from its linked reservation (unknown = not vacant).
  const waitIds = tracked.flatMap(p => p.tasks.filter(t => t.kind === 'clean' && !t.started_at && !t.finished_at).map(t => t.id))
  const vacancy: Record<string, Vacancy> = {}
  const departMin: Record<string, number> = {}
  if (waitIds.length) {
    const db = supabaseAdmin()
    const { data: tk } = await db.from('breezeway_tasks_sync').select('id,linked_reservation_id').in('id', waitIds.slice(0, 500))
    const resIds = Array.from(new Set(((tk || []) as any[]).map(t => str(t.linked_reservation_id)).filter(Boolean)))
    // Only the planned departure out of raw (Nico 12-30: a late checkout), never the guest's details.
    const { data: rs } = resIds.length ? await db.from('guesty_reservations').select('id,check_in,check_out,status,planned:raw->>plannedDeparture').in('id', resIds) : { data: [] as any[] }
    const byRes: Record<string, any> = {}
    for (const r of (rs || []) as any[]) byRes[str(r.id)] = r
    for (const t of (tk || []) as any[]) {
      const r = byRes[str(t.linked_reservation_id)]
      if (!r || /cancel/i.test(str(r.status))) { vacancy[str(t.id)] = 'unknown'; continue }
      const co = str(r.check_out).slice(0, 10), ci = str(r.check_in).slice(0, 10)
      vacancy[str(t.id)] = co && co < day ? 'vacant' : ci && ci <= day && co > day ? 'guest' : 'unknown'
      const pd = co === day ? hhmm(r.planned) : null
      if (pd != null) departMin[str(t.id)] = pd
    }
  }
  if (inWindow(now)) {
    for (const p of tracked) {
      const x = notStarted({ ...p, outside: !!p.outside }, nowMs, { dayStartMs, vacancy, departMin })
      const mgr = managerOf(p.market)
      const fa = fuzzyAction(s.mode, !!p.fuzzy)
      const inputs = p.fuzzy ? { ...x.inputs, fuzzy: true } : x.inputs
      if (x.fire && fa === 'hold') { out.push({ rule: 'not_started', key: notStartedKey(p.name), manager: mgr, market: p.market, person: p.name, send: false, reason: FUZZY_REASON, inputs }); continue }
      const t0 = x.fire ? notStartedText(mgr ? s.names[mgr] : 'team', p.name, x, p.clockIn, shown[p.name]) : null
      out.push({ rule: 'not_started', key: notStartedKey(p.name), manager: mgr, market: p.market, person: p.name, send: x.fire, reason: x.reason, inputs,
        ...(t0 ? { text: fa === 'label' ? withFuzzyNote(t0, [shown[p.name] || p.name]) : t0, taskIds: p.tasks.filter(t => !t.finished_at && !t.started_at).map(t => t.id), ...(p.fuzzy ? { fuzzy: [p.name] } : {}) } : {}) })
    }
  }

  // ---- Rule 2: at 1 PM, clocked so far + minutes left vs Eric's minutes (lib/expected-hours, as they are).
  if (o.forceHours || hoursSlot(now)) {
    const { expectedHours } = await import('./expected-hours')
    const eh = await expectedHours(day, 'All')
    if (!eh.drrOk) out.push({ rule: 'hours', key: 'hours:all', manager: null, market: null, send: false, reason: 'Eric\'s feed is not current', inputs: {} })
    else {
      const dupIds = new Set(eh.dups.map(d => d.id))
      const rows: Record<'miami' | 'broward', HoursRow[]> = { miami: [], broward: [] }
      const fuzzyRow = new Set<string>()
      for (const p of tracked) {
        const cn = cardOf(p.name)
        const mine = cn ? cards.filter(c => str(c.name) === cn) : []
        // Names and hours only: the timecard's wage and cost never leave here.
        const clockedMin = mine.length ? Math.round(mine.reduce((a, c) => a + (Number(c.hours) || 0), 0) * 60) : null
        const ehExact = eh.people.find(x => nameMatches(x.name, p.name))
        const ehp = ehExact || eh.people.find(x => x.name === nameMatchesRoster(p.name, eh.people.map(y => y.name)))
        const fz = !!cn && cardFuzzy(p.name) || (!ehExact && !!ehp)
        const cleans: HtaClean[] = (ehp?.cleans || []).map(c => ({ id: c.id, unit: c.unit, min: c.min, share: c.share, done: c.done, est: !!c.est, dup: !!c.dup }))
        const runningMin: Record<string, number> = {}
        for (const t of p.tasks) if (t.kind === 'clean' && t.started_at && !t.finished_at) runningMin[t.id] = Math.max(0, Math.round((nowMs - Date.parse(t.started_at)) / 60000))
        const laundry = p.tasks.some(t => /laundry|lavander/i.test(str(t.name)))
        const h = hoursCheck({ name: p.name, outside: !!p.outside, clockedMin, cleans, runningMin, laundry, dupIds: p.tasks.map(t => t.id).filter(id => dupIds.has(id)) })
        const mgr = managerOf(p.market)
        const fa = fuzzyAction(s.mode, fz)
        if (h.fire && h.row && mgr && fa === 'hold') out.push({ rule: 'hours', key: 'hours-person:' + p.name, manager: mgr, market: p.market, person: p.name, send: false, reason: FUZZY_REASON, inputs: { ...h.inputs, fuzzy: true } })
        else if (h.fire && h.row && mgr) { rows[mgr].push({ ...h.row, display: shown[p.name] }); if (fz) fuzzyRow.add(p.name) }
        else out.push({ rule: 'hours', key: 'hours-person:' + p.name, manager: mgr, market: p.market, person: p.name, send: false, reason: h.fire ? 'no manager for this market' : h.reason, inputs: h.inputs })
      }
      for (const mgr of ['miami', 'broward'] as const) {
        const top = topRows(rows[mgr])
        for (const r of rows[mgr].filter(r => !top.includes(r))) out.push({ rule: 'hours', key: 'hours-person:' + r.name, manager: mgr, market: null, person: r.name, send: false, reason: 'not in the top 3', inputs: { overMin: Math.round(r.over) } })
        if (!top.length) continue
        const fzTop = top.filter(r => fuzzyRow.has(r.name))
        const ht = hoursText(s.names[mgr], top)
        out.push({ rule: 'hours', key: hoursKey(mgr), manager: mgr, market: null, send: true, reason: 'over', inputs: { people: top.map(r => ({ name: r.name, overMin: Math.round(r.over), clockedMin: r.clockedMin, allottedMin: Math.round(r.allottedMin), cleans: r.n, ...(fuzzyRow.has(r.name) ? { fuzzy: true } : {}) })) },
          text: fzTop.length ? withFuzzyNote(ht, fzTop.map(r => r.display || r.name)) : ht, ...(fzTop.length ? { fuzzy: fzTop.map(r => r.name) } : {}) })
      }
    }
  }
  return { day, homebaseOk, candidates: out, noMatch, dropped }
}

/** The dry run: what would send now and what was held, with the text. Never writes, never calls Slack. */
export async function htaDryRun(nowMs = Date.now(), o: { forceHours?: boolean } = {}) {
  const s = await htaSettings()
  const r = await evaluateNow(nowMs, o)
  const show = (c: Candidate) => ({ rule: c.rule, person: c.person || null, manager: c.manager, wouldGoTo: c.send ? (recipientFor(s, c.market || (c.manager === 'miami' ? 'Miami' : c.manager === 'broward' ? 'Broward' : null)) ? (s.mode === 'calibration' ? 'Jon (test)' : 'manager') : 'nobody (mode ' + s.mode + ')') : null, reason: c.reason, inputs: c.inputs, ...(c.text ? { text: bodyOf(s, c.manager ? s.names[c.manager] : 'team', c.text) } : {}) })
  return { ok: true, dryRun: true, mode: s.mode, at: new Date(nowMs).toISOString(), day: r.day, homebaseOk: r.homebaseOk, ...(r.error ? { error: r.error } : {}), clockedInNoBreezewayMatch: r.noMatch, leftOut: r.dropped,
    wouldSend: r.candidates.filter(c => c.send).map(show), held: r.candidates.filter(c => !c.send && c.reason !== 'no departure cleans').map(show) }
}

/** The cron pass. */
export async function htaPass(nowMs = Date.now()): Promise<{ ok: boolean; reason: string; sent?: number }> {
  const s = await htaSettings()
  if (s.mode === 'off') return { ok: true, reason: 'mode off' }
  const now = etMin(nowMs)
  if (!inWindow(now)) return { ok: true, reason: 'outside 9 AM–4 PM ET' }
  const r = await evaluateNow(nowMs)
  if (!r.homebaseOk) return { ok: true, reason: r.error || 'Homebase not reachable' }
  const db: any = supabaseAdmin()
  const day = r.day
  await db.from(LOG).delete().lt('day', etDay(new Date(nowMs - 30 * 86400000))).then(() => null, () => null)
  const { data: said, error } = await db.from(LOG).select('key,manager,sent').eq('day', day).limit(5000)
  if (error) return { ok: false, reason: 'log table: ' + String(error.message || error).slice(0, 120) }
  const claimed = new Set(((said || []) as any[]).map(x => str(x.key)))
  const sentTo: Record<string, number> = {}
  for (const x of (said || []) as any[]) if (x.sent) sentTo[str(x.manager)] = (sentTo[str(x.manager)] || 0) + 1
  // Held ones: one row per person, rule and KIND of reason per day (Nico 12-30), so a later reason isn't hidden by an
  // earlier one. Upsert ignoring duplicates, so one repeated key can't drop the batch; a failure is reported, not swallowed.
  const why: string[] = []
  const hold = async (rows: any[]) => {
    if (!rows.length) return
    const { error: he } = await db.from(LOG).upsert(rows, { onConflict: 'day,key', ignoreDuplicates: true })
    if (he) why.push('held log: ' + String(he.message || he).slice(0, 80))
  }
  const heldRows = r.candidates.filter(c => !c.send && !/no departure clean|not on the clock|works mostly off/.test(c.reason)).map(c => ({ day, key: heldKey(c.rule, c.key, c.reason), rule: c.rule, manager: c.manager, mode: s.mode, sent: false, reason: c.reason, inputs: c.inputs }))
  const seen = new Set<string>()
  await hold(heldRows.filter(x => !claimed.has(x.key) && !seen.has(x.key) && (seen.add(x.key), true)).slice(0, 200))
  let sent = 0
  // LIVE ONLY (Vic 12-30): the manager's Slack id must belong to an email on desk_heads_kpi, or the alert is held.
  const headsKpi = s.mode === 'live' ? await getSetting<any>('desk_heads_kpi', null).catch(() => null) : null
  const headOk: Record<string, boolean> = {}
  const isHead = async (slackId: string): Promise<boolean> => {
    if (s.mode !== 'live') return true
    if (slackId in headOk) return headOk[slackId]
    const { slackGet } = await import('./slack')
    const j = await slackGet('users.info', { user: slackId }).catch(() => null)
    return (headOk[slackId] = headAllowed(j?.user?.profile?.email, headsKpi))
  }
  // Today's sent 3-hour arrival alerts (late_cleans): the doors each named and who it reached (tagged or DM'd). Read once.
  // A failed read = none (fail open: a second line is better than no line).
  let arrivalCache: ArrivalPost[] | null = null
  const arrivalPosts = async (): Promise<ArrivalPost[]> => {
    if (arrivalCache) return arrivalCache
    try {
      const { data, error } = await db.from('slack_outbox').select('group_key,audience,dm_user_ids').eq('event_key', 'late_cleans').eq('status', 'sent')
        .gte('sent_at', new Date(Date.now() - 24 * 3600_000).toISOString()).limit(200)
      if (error) throw error
      const ids = (v: any): string[] => (Array.isArray(v) ? v.map((x: any) => String(x)) : [])
      arrivalCache = ((data || []) as any[]).map(x => ({ units: arrivalUnits(String(x.group_key || ''), day) || [], to: ids(x.audience).concat(ids(x.dm_user_ids)) })).filter(x => x.units.length)
    } catch { arrivalCache = [] }
    return arrivalCache
  }
  const { draft } = await import('./slack-queue')
  for (const c of r.candidates.filter(c => c.send && c.text)) {
    if (claimed.has(c.key)) { why.push('already today'); continue }
    const to = recipientFor(s, c.market || (c.manager === 'miami' ? 'Miami' : c.manager === 'broward' ? 'Broward' : null))
    if (!to || !c.manager) { why.push('no recipient'); continue }
    if (!(await isHead(to))) {
      why.push('manager not on desk_heads_kpi')
      await hold([{ day, key: heldKey(c.rule, c.key, 'not a head'), rule: c.rule, manager: c.manager, mode: s.mode, sent: false, reason: 'manager not on desk_heads_kpi', inputs: c.inputs }])
      continue
    }
    const capKey = c.manager
    if (!underCap(sentTo[capKey] || 0)) {
      await hold([{ day, key: heldKey(c.rule, c.key, 'daily cap'), rule: c.rule, manager: c.manager, mode: s.mode, sent: false, reason: 'daily cap (3 per manager)', inputs: c.inputs }])
      why.push('cap'); continue
    }
    // NO DOUBLE ALERT (Hazel 12-31): the 3-hour arrival alert already named this clean to this same person today.
    if (c.rule === 'not_started' && coveredByArrival(c.inputs?.clean, to, await arrivalPosts())) {
      why.push(COVERED_REASON)
      await hold([{ day, key: heldKey(c.rule, c.key, 'covered'), rule: c.rule, manager: c.manager, mode: s.mode, sent: false, reason: COVERED_REASON, inputs: c.inputs }])
      continue
    }
    // READ LIVE FIRST: the Breezeway copy can be 30 min old. The person's not-started tasks are read again: one now running or
    // finished means activity since → silent. Breezeway not answering → silent.
    if (c.rule === 'not_started' && c.taskIds?.length) {
      const { liveTasks } = await import('./eve/still-open')
      const live = await liveTasks(c.taskIds.slice(0, 20)).catch(() => null)
      const st = live ? c.taskIds.slice(0, 20).map(id => live[id]?.state || 'unread') : ['unread']
      if (st.includes('unread')) { why.push('Breezeway did not answer'); continue }
      if (st.some(x => x === 'running' || x === 'done')) {
        why.push('checked live: activity since')
        await hold([{ day, key: heldKey(c.rule, c.key, 'checked live'), rule: c.rule, manager: c.manager, mode: s.mode, sent: false, reason: 'checked live: activity since', inputs: c.inputs }])
        continue
      }
    }
    // For the audit (Nico 12-31): note when an arrival post already named this clean, and whom it tagged (Slack ids only).
    if (c.rule === 'not_started') { const am = arrivalMatch(c.inputs?.clean, await arrivalPosts()); if (am) c.inputs = { ...c.inputs, arrivalAlert: am } }
    // CLAIM FIRST: a conflict means another run already has it; any other error stops the run.
    const { error: ce } = await db.from(LOG).insert({ day, key: c.key, rule: c.rule, manager: c.manager, mode: s.mode, sent: true, reason: c.reason, inputs: c.inputs })
    if (ce) {
      if (String((ce as any).code) === '23505') { why.push('already today'); continue }
      return { ok: false, reason: 'log claim failed, run stopped: ' + String(ce.message || ce).slice(0, 120), sent }
    }
    const q = await draft({ eventKey: 'hk_time_alerts', groupKey: `hk_time_alerts:${day}:${c.key}`.slice(0, 200), dmUserIds: [to], body: bodyOf(s, s.names[c.manager], c.text as any), summary: c.rule === 'hours' ? 'Housekeeping time · hours' : 'Housekeeping time · not started', itemCount: 1 })
    if (!q.ok) { why.push(q.reason); await db.from(LOG).delete().eq('day', day).eq('key', c.key); continue }
    sentTo[capKey] = (sentTo[capKey] || 0) + 1
    sent++
  }
  return { ok: true, reason: `${r.candidates.filter(c => c.send).length} due, ${sent} sent` + (why.length ? ' (held: ' + Array.from(new Set(why)).join(', ') + ')' : ''), sent }
}
export { HTA_LIMITS }
