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
import { nameMatches } from './person-name'
import { JON_SLACK_ID } from './slack-rules'
import { peopleToday } from './saver-inactivity'
import { getTaskAutomation } from './auto-inspections'
import { notFieldOf } from './expected-hours-rules'
import { HTA_KEY, HTA_LIMITS, readHta, recipientFor, managerOf, notStarted, notStartedText, hoursCheck, hoursText, topRows, inWindow, hoursSlot, notStartedKey, hoursKey, underCap, bodyOf, type HtaSettings, type Vacancy, type HtaClean, type HoursRow } from './hk-time-alerts-rules'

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

type Candidate = { rule: 'not_started' | 'hours'; key: string; manager: 'miami' | 'broward' | null; market: string | null; person?: string; send: boolean; reason: string; inputs: any; text?: { en: string; es: string }; taskIds?: string[] }

/** Everything the two rules decide right now, sent or held, with the reason. Reads only. */
export async function evaluateNow(nowMs = Date.now(), o: { forceHours?: boolean } = {}): Promise<{ day: string; homebaseOk: boolean; candidates: Candidate[]; error?: string }> {
  const day = etDay()
  const dayStartMs = etStartMs(day)
  const now = etMin(nowMs)
  const s = await htaSettings()
  const [{ people, homebaseOk }, auto, kpiCfg] = await Promise.all([
    peopleToday(nowMs),
    getTaskAutomation().catch(() => null),
    getSetting<any>('hk_kpi_alerts', null).catch(() => null),
  ])
  if (!homebaseOk) return { day, homebaseOk, candidates: [], error: 'Homebase not reachable: nothing is sent' }
  // Never tracked: supervisors, people who work mostly off Breezeway, accounts that are not staff, and hidden people.
  const list = (x: any): string[] => (Array.isArray(x) ? x.map(str).filter(Boolean).slice(0, 50) : [])
  const notField = notFieldOf({ sup: Object.values((auto as any)?.supervisors || {}).map(str).filter(Boolean), list: [...list(kpiCfg?.outsideBreezeway), ...list(kpiCfg?.excludeStaff)] }, nameMatches)
  const hidden = await getSetting<any>('brief_hide_people', null).then(v => list(v?.names)).catch(() => [] as string[])
  const tracked = people.filter(p => !notField(p.name) && !hidden.some(h => nameMatches(h, p.name)))
  const out: Candidate[] = []

  // ---- Rule 1: vacancy of each waiting clean, from its linked reservation (unknown = not vacant).
  const waitIds = tracked.flatMap(p => p.tasks.filter(t => t.kind === 'clean' && !t.started_at && !t.finished_at).map(t => t.id))
  const vacancy: Record<string, Vacancy> = {}
  if (waitIds.length) {
    const db = supabaseAdmin()
    const { data: tk } = await db.from('breezeway_tasks_sync').select('id,linked_reservation_id').in('id', waitIds.slice(0, 500))
    const resIds = Array.from(new Set(((tk || []) as any[]).map(t => str(t.linked_reservation_id)).filter(Boolean)))
    const { data: rs } = resIds.length ? await db.from('guesty_reservations').select('id,check_in,check_out,status').in('id', resIds) : { data: [] as any[] }
    const byRes: Record<string, any> = {}
    for (const r of (rs || []) as any[]) byRes[str(r.id)] = r
    for (const t of (tk || []) as any[]) {
      const r = byRes[str(t.linked_reservation_id)]
      if (!r || /cancel/i.test(str(r.status))) { vacancy[str(t.id)] = 'unknown'; continue }
      const co = str(r.check_out).slice(0, 10), ci = str(r.check_in).slice(0, 10)
      vacancy[str(t.id)] = co && co < day ? 'vacant' : ci && ci <= day && co > day ? 'guest' : 'unknown'
    }
  }
  if (inWindow(now)) {
    for (const p of tracked) {
      const x = notStarted({ ...p, outside: !!p.outside }, nowMs, { dayStartMs, vacancy })
      const mgr = managerOf(p.market)
      out.push({ rule: 'not_started', key: notStartedKey(p.name), manager: mgr, market: p.market, person: p.name, send: x.fire, reason: x.reason, inputs: x.inputs,
        ...(x.fire ? { text: notStartedText(mgr ? s.names[mgr] : 'team', p.name, x, p.clockIn), taskIds: p.tasks.filter(t => !t.finished_at && !t.started_at).map(t => t.id) } : {}) })
    }
  }

  // ---- Rule 2: at 1 PM, clocked so far + minutes left vs Eric's minutes (lib/expected-hours, as they are).
  if (o.forceHours || hoursSlot(now)) {
    const { expectedHours } = await import('./expected-hours')
    const { getTimecards } = await import('./homebase-labor')
    const [eh, cards] = await Promise.all([expectedHours(day, 'All'), getTimecards(day, day)])
    if (!eh.drrOk) out.push({ rule: 'hours', key: 'hours:all', manager: null, market: null, send: false, reason: 'Eric\'s feed is not current', inputs: {} })
    else {
      const dupIds = new Set(eh.dups.map(d => d.id))
      const rows: Record<'miami' | 'broward', HoursRow[]> = { miami: [], broward: [] }
      for (const p of tracked) {
        const mine = cards.filter(c => nameMatches(c.name, p.name))
        // Names and hours only: the timecard's wage and cost never leave here.
        const clockedMin = mine.length ? Math.round(mine.reduce((a, c) => a + (Number(c.hours) || 0), 0) * 60) : null
        const ehp = eh.people.find(x => nameMatches(x.name, p.name))
        const cleans: HtaClean[] = (ehp?.cleans || []).map(c => ({ id: c.id, unit: c.unit, min: c.min, share: c.share, done: c.done, est: !!c.est, dup: !!c.dup }))
        const runningMin: Record<string, number> = {}
        for (const t of p.tasks) if (t.kind === 'clean' && t.started_at && !t.finished_at) runningMin[t.id] = Math.max(0, Math.round((nowMs - Date.parse(t.started_at)) / 60000))
        const laundry = p.tasks.some(t => /laundry|lavander/i.test(str(t.name)))
        const h = hoursCheck({ name: p.name, outside: !!p.outside, clockedMin, cleans, runningMin, laundry, dupIds: p.tasks.map(t => t.id).filter(id => dupIds.has(id)) })
        const mgr = managerOf(p.market)
        if (h.fire && h.row && mgr) rows[mgr].push(h.row)
        else out.push({ rule: 'hours', key: 'hours-person:' + p.name, manager: mgr, market: p.market, person: p.name, send: false, reason: h.fire ? 'no manager for this market' : h.reason, inputs: h.inputs })
      }
      for (const mgr of ['miami', 'broward'] as const) {
        const top = topRows(rows[mgr])
        for (const r of rows[mgr].filter(r => !top.includes(r))) out.push({ rule: 'hours', key: 'hours-person:' + r.name, manager: mgr, market: null, person: r.name, send: false, reason: 'not in the top 3', inputs: { overMin: Math.round(r.over) } })
        if (!top.length) continue
        out.push({ rule: 'hours', key: hoursKey(mgr), manager: mgr, market: null, send: true, reason: 'over', inputs: { people: top.map(r => ({ name: r.name, overMin: Math.round(r.over), clockedMin: r.clockedMin, allottedMin: Math.round(r.allottedMin), cleans: r.n })) }, text: hoursText(s.names[mgr], top) })
      }
    }
  }
  return { day, homebaseOk, candidates: out }
}

/** The dry run: what would send now and what was held, with the text. Never writes, never calls Slack. */
export async function htaDryRun(nowMs = Date.now(), o: { forceHours?: boolean } = {}) {
  const s = await htaSettings()
  const r = await evaluateNow(nowMs, o)
  const show = (c: Candidate) => ({ rule: c.rule, person: c.person || null, manager: c.manager, wouldGoTo: c.send ? (recipientFor(s, c.market || (c.manager === 'miami' ? 'Miami' : c.manager === 'broward' ? 'Broward' : null)) ? (s.mode === 'calibration' ? 'Jon (test)' : 'manager') : 'nobody (mode ' + s.mode + ')') : null, reason: c.reason, inputs: c.inputs, ...(c.text ? { text: bodyOf(s, c.manager ? s.names[c.manager] : 'team', c.text) } : {}) })
  return { ok: true, dryRun: true, mode: s.mode, at: new Date(nowMs).toISOString(), day: r.day, homebaseOk: r.homebaseOk, ...(r.error ? { error: r.error } : {}),
    wouldSend: r.candidates.filter(c => c.send).map(show), held: r.candidates.filter(c => !c.send).map(show) }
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
  // Held ones are logged once per key per day (the first reason seen), so Hazel can audit without a row every 15 min.
  const heldRows = r.candidates.filter(c => !c.send && !claimed.has('held:' + c.rule + ':' + c.key) && !/no departure clean waiting|not on the clock|works mostly off/.test(c.reason))
  if (heldRows.length) await db.from(LOG).insert(heldRows.slice(0, 200).map(c => ({ day, key: 'held:' + c.rule + ':' + c.key, rule: c.rule, manager: c.manager, mode: s.mode, sent: false, reason: c.reason, inputs: c.inputs }))).then(() => null, () => null)
  let sent = 0
  const why: string[] = []
  const { draft } = await import('./slack-queue')
  for (const c of r.candidates.filter(c => c.send && c.text)) {
    if (claimed.has(c.key)) { why.push('already today'); continue }
    const to = recipientFor(s, c.market || (c.manager === 'miami' ? 'Miami' : c.manager === 'broward' ? 'Broward' : null))
    if (!to || !c.manager) { why.push('no recipient'); continue }
    const capKey = c.manager
    if (!underCap(sentTo[capKey] || 0)) {
      await db.from(LOG).insert({ day, key: c.key, rule: c.rule, manager: c.manager, mode: s.mode, sent: false, reason: 'daily cap (3 per manager)', inputs: c.inputs }).then(() => null, () => null)
      why.push('cap'); continue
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
        await db.from(LOG).insert({ day, key: 'held:live:' + c.key, rule: c.rule, manager: c.manager, mode: s.mode, sent: false, reason: 'checked live: activity since', inputs: c.inputs }).then(() => null, () => null)
        continue
      }
    }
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
