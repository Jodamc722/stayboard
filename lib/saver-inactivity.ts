// INACTIVITY FLAGS: the loader and the Slack hand-off (rules + wording: lib/saver-inactivity-rules.ts, tested).
// Every 15 minutes from /api/cron/saver-inactivity, 9 AM–6 PM ET. LIVE ON MERGE (Jon 12-11): app_settings
// saver_inactivity.mode 'off' is the only stop; 'calibration' sends to Jon only. DMs go through the Eve bot's outbox (event 'saver_inactivity') to Jon
// plus the person's market supervisor, never a channel, never HR. One DM per person per day, claimed in saver_inactivity_log before it is queued.
// Only people CLOCKED IN in Homebase are ever sent. The board read (/api/command/bulletin/inactivity) shows the same
// flags to Jon and leaders and never sends.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting } from './app-settings'
import { etDay } from './bulletin'
import { etStartMs } from './bulletin-today'
import { kindOfTask } from './labor-econ'
import { marketOf } from './segments'
import { cleanText } from './api-v1-text'
import { noCodes } from './briefs/field-recap'
import { JON_SLACK_ID } from './slack-rules'
import { nameMatches, nameMatchesRoster } from './person-name'
import { settingsFrom, flagsFor, crewRollup, mediansOf, toSend, claimKey, recipientsFor, inHours, type PIn, type PTask, type Flag, type Settings } from './saver-inactivity-rules'

export const SAVER_INACTIVITY_KEY = 'saver_inactivity'
const LOG = 'saver_inactivity_log'
const MAX_DMS_PER_RUN = 12
const safe = <T,>(p: PromiseLike<T>, fb: T) => Promise.resolve(p).then(r => r, () => fb)
const etMin = (ms: number) => { const p = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).formatToParts(new Date(ms)); const g = (t: string) => Number(p.find(x => x.type === t)?.value || 0); return g('hour') * 60 + g('minute') }

export async function inactivitySettings(): Promise<Settings> {
  const [s, hk] = await Promise.all([safe(getSetting<any>(SAVER_INACTIVITY_KEY, null), null), safe(getSetting<any>('hk_kpi_alerts', null), null)])
  return settingsFrom(s, hk, JON_SLACK_ID)
}

/** Everyone with Breezeway tasks today, with their Homebase clock-in and shift. Agency crews share Breezeway
 *  accounts, so their tasks can't be pinned on one person and they are left out. */
/** opts (the housekeeping time alerts, Nico 12-30): keepAgency keeps named agency people (only shared logins are left
 *  out, and those are on hk_kpi_alerts.excludeStaff); rosterMatch also matches a Breezeway name to a Homebase card when
 *  only the first names are close and unique (lib/person-name nameMatchesRoster). The inactivity check-ins use neither. */
export async function peopleToday(now = Date.now(), opts: { keepAgency?: boolean; rosterMatch?: boolean } = {}): Promise<{ people: PIn[]; medians: Record<string, number>; homebaseOk: boolean }> {
  const sb: any = supabaseAdmin()
  const today = etDay()
  const [tasksR, histR, staffR, hkR] = await Promise.all([
    safe(sb.from('breezeway_tasks_sync').select('id,name,type_department,status,reference_property_id,started_at,finished_at,assignees').eq('scheduled_date', today).neq('status', 'deleted').limit(2000), { data: [] } as any),
    safe(sb.from('breezeway_tasks_sync').select('name,type_department,reference_property_id,total_minutes').gte('finished_at', new Date(now - 30 * 86400000).toISOString()).neq('status', 'deleted').gt('total_minutes', 0).limit(8000), { data: [] } as any),
    safe(sb.from('staff').select('name,agency,active'), { data: [] } as any),
    safe(getSetting<any>('hk_kpi_alerts', null), null),
  ])
  // Supervisors who work mostly off Breezeway (Hazel 12-14): the same name list the KPI alert skips, kept in the DB.
  const outsideBz: string[] = Array.isArray(hkR?.outsideBreezeway) ? hkR.outsideBreezeway.map((n: any) => String(n || '')).filter(Boolean).slice(0, 50) : []
  const tasks = (tasksR.data || []) as any[], hist = (histR.data || []) as any[]
  const ids = Array.from(new Set([...tasks, ...hist].map(t => String(t.reference_property_id || '')).filter(Boolean)))
  const L: Record<string, { name: string; market: string; size: string }> = {}
  for (let k = 0; k < ids.length; k += 300) {
    const { data } = await safe(sb.from('guesty_listings').select('id,nickname,title,building,bedrooms').in('id', ids.slice(k, k + 300)), { data: [] } as any)
    for (const l of (data || []) as any[]) L[String(l.id)] = { name: String(cleanText(String(l.nickname || l.title || '').slice(0, 40)) || 'a unit'), market: marketOf(l.building, null, l.nickname), size: String(l.bedrooms ?? '?') }
  }
  const medians = mediansOf(hist.map(t => ({ kind: kindOfTask(t), size: L[String(t.reference_property_id)]?.size || '?', minutes: Number(t.total_minutes) })))
  let cards: { name: string; clockIn: string | null; open: boolean }[] = [], shifts: { name: string; startAt: string | null }[] = [], homebaseOk = true
  // Breezeway names can carry double spaces ('Gehron  Regis'): the shared matcher collapses whitespace + case.
  let same = (a: string, b: string) => nameMatches(a, b)
  try {
    const hb = await import('./homebase')
    if (typeof (hb as any).nameMatches === 'function') same = (hb as any).nameMatches
    shifts = (await hb.getShifts(today)).filter(s => !s.open && s.name).map(s => ({ name: s.name, startAt: s.startAt }))
  } catch { homebaseOk = false }
  try {
    const { getTimecards } = await import('./homebase-labor')
    // ONLY names and times: Timecard also carries wage and cost, which never leave this function.
    cards = (await getTimecards(today, today)).map(c => ({ name: c.name, clockIn: c.clockIn, open: !!c.open }))
  } catch { homebaseOk = false }
  const agency = ((staffR.data || []) as any[]).filter(r => r?.agency && r.active !== false).map(r => String(r.name || ''))
  const by: Record<string, { name: string; tasks: PTask[]; markets: string[] }> = {}
  for (const t of tasks) for (const p of (Array.isArray(t.assignees) ? t.assignees : [])) {
    const name = String(p?.name || '').trim()
    if (!name || (!opts.keepAgency && agency.some(a => a && same(a, name)))) continue
    const l = L[String(t.reference_property_id)]
    const r = (by[name.toLowerCase()] ||= { name, tasks: [], markets: [] })
    r.tasks.push({ id: String(t.id), kind: kindOfTask(t), size: l?.size || '?', unit: l?.name || 'a unit', name: noCodes(String(cleanText(String(t.name || 'a task').slice(0, 60)) || 'a task')), started_at: t.started_at || null, finished_at: t.finished_at || null, status: t.status })
    if (l?.market) r.markets.push(l.market)
  }
  const people: PIn[] = Object.values(by).map(r => {
    let mine0 = cards.filter(c => same(c.name, r.name))
    let fuzzy = false
    if (!mine0.length && opts.rosterMatch) { const hit = nameMatchesRoster(r.name, Array.from(new Set(cards.map(c => c.name)))); if (hit) { mine0 = cards.filter(c => c.name === hit); fuzzy = true } }
    const mine = mine0.sort((a, b) => String(a.clockIn || '').localeCompare(String(b.clockIn || '')))
    const last = mine[mine.length - 1]
    const sh = shifts.filter(s => same(s.name, r.name)).map(s => s.startAt).filter(Boolean).sort()[0] || null
    const counts: Record<string, number> = {}; for (const m of r.markets) counts[m] = (counts[m] || 0) + 1
    const market = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null
    return { name: r.name, market, clockIn: mine[0]?.clockIn || null, open: !!last?.open, shiftStart: sh, tasks: r.tasks, outside: outsideBz.some(n => same(n, r.name)), ...(fuzzy ? { fuzzy: true } : {}) }
  })
  return { people, medians, homebaseOk }
}

/** For the board: every flag (the not-clocked-in one included) and the crew roll-up. Never sends. */
export async function inactivityBoard(now = Date.now()) {
  const s = await inactivitySettings()
  const { people, medians, homebaseOk } = await peopleToday(now)
  const flags = people.flatMap(p => flagsFor(p, now, medians, s.thresholds, etStartMs(etDay()))).sort((a, b) => b.minutes - a.minutes)
  return { homebaseOk, flags: flags.map(f => ({ kind: f.kind, line: f.line, minutes: f.minutes, market: f.market })), crews: crewRollup(people, now) }
}

/** The cron pass: in hours, mode live (Jon + market supervisor) or calibration (Jon only); at most one DM per
 *  clocked-in person per day, claimed in the log before it is queued. */
export async function inactivityPass(now = Date.now()): Promise<{ ok: boolean; reason: string; sent?: number; flags?: number }> {
  const s = await inactivitySettings()
  if (s.mode === 'off') return { ok: true, reason: 'mode off' }
  if (!inHours(etMin(now), s.thresholds)) return { ok: true, reason: 'outside 9 AM–6 PM ET' }
  const { people, medians, homebaseOk } = await peopleToday(now)
  if (!homebaseOk) return { ok: true, reason: 'Homebase not reachable: nothing sent (only clocked-in people are ever flagged)' }
  const flags = people.flatMap(p => flagsFor(p, now, medians, s.thresholds, etStartMs(etDay())))
  const db: any = supabaseAdmin()
  const day = etDay()
  const { data: said, error } = await db.from(LOG).select('flag_key').eq('day', day).limit(5000)
  if (error) return { ok: false, reason: 'log table: ' + String(error.message || error).slice(0, 120) }
  const fresh = toSend(flags, new Set(((said || []) as any[]).map(r => String(r.flag_key)))).slice(0, MAX_DMS_PER_RUN)
  const { draft } = await import('./slack-queue')
  const { quietSettings, stashDm } = await import('./jon-digest')
  const quietDm = (await quietSettings().catch(() => ({ dm: false }))).dm
  // ONE ALERT, NOT TWO (Nico's time alerts, Jon 12-30): while app_settings hk_time_alerts is in calibration or live,
  // the flags are still claimed in the log (so Hazel sees them) but no DM is queued. Turning it off brings them back.
  const htaOn = await import('./hk-time-alerts').then(x => x.timeAlertsOn()).catch(() => false)
  let sent = 0
  const why: string[] = []
  for (const f of fresh) {
    const to = recipientsFor(s, f.market)
    if (!to.length) { why.push('no recipient'); continue }
    // CLAIM FIRST (Vic 12-12): the log row is written before the DM is queued. A conflict means someone already
    // sent it; any other error stops the run, so a broken log can never turn into a DM every 15 minutes.
    const ck = claimKey(f)
    const { error: ce } = await db.from(LOG).insert({ day, flag_key: ck, kind: f.kind, market: f.market, recipients: to.length, line: f.line })
    if (ce) {
      if (String((ce as any).code) === '23505') { why.push('already sent'); continue }
      return { ok: false, reason: 'log claim failed, run stopped: ' + String(ce.message || ce).slice(0, 120), sent, flags: flags.length }
    }
    if (htaOn) { why.push('held: time alerts on'); continue }
    // JON'S QUIET PLAN (Jon 12-14): Jon's copy waits for his 1 PM / 5 PM digest; a supervisor (live mode) still gets it now.
    let others = to
    if (quietDm && s.jon && to.includes(s.jon)) {
      const st = await stashDm('saver_inactivity', [{ key: ck, rank: f.kind === 'long' ? 30 : 40, line: f.line }], now)
      if (st.ok && st.held) others = to.filter(u => u !== s.jon)
    }
    if (!others.length) { sent++; continue }
    const q = await draft({ eventKey: 'saver_inactivity', groupKey: 'saver_inactivity:' + ck.slice(0, 160) + ':' + day, dmUserIds: others, body: f.line, summary: 'Board · check in' + (f.kind === 'long' ? ' · task running long' : ' · no task activity') + (f.market ? ' · ' + f.market : ''), itemCount: 1 })
    if (!q.ok) {
      // Not queued: release the claim so the next pass can retry. If the release fails the row stays (held, no DM).
      why.push(q.reason)
      await db.from(LOG).delete().eq('day', day).eq('flag_key', ck)
      continue
    }
    sent++
  }
  return { ok: true, reason: `${flags.length} flags, ${fresh.length} new, ${sent} sent` + (why.length ? ' (held: ' + Array.from(new Set(why)).join(', ') + ')' : ''), sent, flags: flags.length }
}
