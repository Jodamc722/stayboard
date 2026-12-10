// THE OPS BOARD, server side (rules: lib/ops-board-rules.ts). Fail-open before migration 202: an empty board.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { siteOrigin } from './site-origin'
import { cleanText } from './api-v1-text'
import { runsFor, nextStep, stepText, addDays, type Duty, type Run, type Step } from './ops-board-rules'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const DUTY_COLS = 'id,task,cadence,weekday,due_time,owner_email,owner_name,backup_email,backup_name,tool,done_when,notes,active,sort'
const RUN_COLS = 'id,duty_id,day,due_at,done_at,done_by,note,prewarned_at,reminded_at,escalated_backup_at,escalated_channel_at'

/** The reminder switch. Ships OFF and in dry run: nothing reaches Slack until Jon says so. */
export type OpsReminders = { on: boolean; dryRun: boolean; channel: string | null; log: { at: string; key: string; line: string }[]; lastRun: string | null }
const KEY = 'ops_reminders'
const EMPTY: OpsReminders = { on: false, dryRun: true, channel: null, log: [], lastRun: null }
export async function remindersState(): Promise<OpsReminders> {
  const v: any = await getSettingFresh<any>(KEY, EMPTY).catch(() => EMPTY)
  return { on: v?.on === true, dryRun: v?.dryRun !== false, channel: typeof v?.channel === 'string' && /^[CG][A-Z0-9]{6,}$/.test(v.channel) ? v.channel : null, log: Array.isArray(v?.log) ? v.log.slice(0, 100) : [], lastRun: v?.lastRun || null }
}
export async function setReminders(patch: Partial<Pick<OpsReminders, 'on' | 'dryRun' | 'channel'>>, by: string) {
  const s = await remindersState()
  const next = { ...s, ...patch }
  await setSetting(KEY, next, by)
  return next
}

export async function listDuties(): Promise<{ ready: boolean; duties: Duty[] }> {
  const { data, error } = await supabaseAdmin().from('ops_duties').select(DUTY_COLS).order('sort').order('due_time', { nullsFirst: false }).limit(500)
  if (error) return { ready: false, duties: [] }
  return { ready: true, duties: (data || []) as any }
}

/** Make sure today's runs (and tomorrow's weekly ones) exist. Idempotent: (duty_id, day) is unique. */
export async function ensureRuns(day = todayET()): Promise<void> {
  const { duties } = await listDuties()
  const rows = runsFor(duties.filter(d => d.active), day)
  if (rows.length) await supabaseAdmin().from('ops_duty_runs').upsert(rows, { onConflict: 'duty_id,day', ignoreDuplicates: true })
}

export async function board(day = todayET()) {
  const { ready, duties } = await listDuties()
  if (!ready) return { ready, day, duties: [], runs: [], week: [] }
  await ensureRuns(day).catch(() => null)
  const { data } = await supabaseAdmin().from('ops_duty_runs').select(RUN_COLS).gte('day', day).lte('day', addDays(day, 6)).order('due_at', { nullsFirst: false }).limit(1000)
  const all = (data || []) as any[]
  // This week's weekly duties that are not today: the "coming up" list (from the matrix, not from runs).
  const week = duties.filter(d => d.active && d.cadence === 'weekly').map(d => ({ duty_id: d.id, weekday: d.weekday }))
  return { ready, day, duties, runs: all.filter(r => r.day === day), upcoming: all.filter(r => r.day > day), week }
}

export async function tick(runId: string, done: boolean, by: string, note?: string) {
  const patch = done ? { done_at: new Date().toISOString(), done_by: by, note: note ? String(note).slice(0, 300) : null } : { done_at: null, done_by: null }
  const { error } = await supabaseAdmin().from('ops_duty_runs').update(patch).eq('id', runId)
  return { ok: !error, error: error?.message }
}

/** One reminders pass (the cron, every 10 minutes). Dry run writes only the log; live drafts into the Slack outbox. */
export async function remindersPass(origin?: string): Promise<{ ok: boolean; steps: number; dryRun: boolean; note?: string }> {
  const s = await remindersState()
  const today = todayET()
  await ensureRuns(today).catch(() => null)
  if (!s.on && !s.dryRun) return { ok: true, steps: 0, dryRun: false, note: 'off' }
  const { duties } = await listDuties()
  const byId = new Map(duties.map(d => [d.id, d]))
  const { data } = await supabaseAdmin().from('ops_duty_runs').select(RUN_COLS).gte('day', today).lte('day', addDays(today, 1)).is('done_at', null).limit(1000)
  const runs = (data || []) as Run[]
  const link = siteOrigin(origin) + '/ops-board'
  const seen = new Set(s.log.map(l => l.key))
  let steps = 0
  let users: { id: string; email: string | null; deleted: boolean }[] = []
  if (s.on && !s.dryRun) { try { const { getDirectory } = await import('./slack'); users = (await getDirectory()).users as any } catch { users = [] } }
  const slackOf = (email: string | null) => email ? users.find(u => !u.deleted && String(u.email || '').toLowerCase() === email.toLowerCase())?.id || null : null
  for (const run of runs) {
    const duty = byId.get(run.duty_id)
    if (!duty || !duty.active) continue
    const step: Step = nextStep(run, duty, Date.now(), today)
    if (!step) continue
    const key = run.id + ':' + step
    const to = step === 'channel' ? (s.channel ? 'the approvals room' : 'no room set') : step === 'backup' ? (duty.backup_name || duty.backup_email || 'no backup') : (duty.owner_name || duty.owner_email || 'Owner TBD')
    // Rows can be seeded outside the page, so scrub codes again before Slack (Security, PR 226).
    const text = stepText(step, { ...duty, task: cleanText(duty.task) || '', done_when: duty.done_when ? cleanText(duty.done_when) : null }, link)
    const stamp = step === 'prewarn' ? 'prewarned_at' : step === 'remind' ? 'reminded_at' : step === 'backup' ? 'escalated_backup_at' : 'escalated_channel_at'
    if (!s.on || s.dryRun) {
      if (!seen.has(key)) { s.log.unshift({ at: new Date().toISOString(), key, line: `Would send to ${to}: ${text}` }); seen.add(key); steps++ }
      continue
    }
    const target = step === 'channel' ? { channelId: s.channel } : { dmUserIds: [slackOf(step === 'backup' ? duty.backup_email : duty.owner_email)].filter(Boolean) as string[] }
    if (!('channelId' in target ? target.channelId : target.dmUserIds.length)) {
      if (!seen.has(key)) { s.log.unshift({ at: new Date().toISOString(), key, line: `Not sent (no Slack match for ${to}): ${duty.task}` }); seen.add(key) }
      continue
    }
    const { draft } = await import('./slack-queue')
    const r = await draft({ eventKey: 'ops_duty', groupKey: 'ops:' + key, body: text, summary: `Ops board · ${step} · ${duty.task}`.slice(0, 160), ...target })
    if (r.ok) { await supabaseAdmin().from('ops_duty_runs').update({ [stamp]: new Date().toISOString() }).eq('id', run.id); steps++ }
    if (!seen.has(key)) { s.log.unshift({ at: new Date().toISOString(), key, line: r.ok ? `Queued for ${to}: ${duty.task}` : `Not queued (${r.reason}): ${duty.task}` }); seen.add(key) }
  }
  s.log = s.log.slice(0, 100); s.lastRun = new Date().toISOString()
  await setSetting(KEY, s, 'ops-board').catch(() => null)
  return { ok: true, steps, dryRun: !s.on || s.dryRun }
}
