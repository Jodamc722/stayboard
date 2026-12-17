// AUTOMATION WRITES CHECK (Vic, review of PR 437, 2026-12-17). The restart plan moves daily Claude jobs into
// Lighthouse crons, so the nightly self-audit also watches what those jobs WRITE, not just whether they ran.
// Pure: the audit reads the rows (last 36 hours) and hands them here; tests feed plain values.
//   critical  1 agent_ops rows left 'unknown' or stuck 'running', and the same live op + args run twice
//             2 a Guesty listing created through the API with no approved agent_op and no intake row behind it
//             3 the same email sent twice (source + to + subject), and any email to an HR / payroll address
//   warn      4 slack_outbox rows failed or stuck pending
//             5 slack_post now:true in quiet hours, Slack ops refused by a guard (caps), and an edit or delete
//               of a message by an agent other than the one that posted it
//             6 eve_agent_log rows allowed above the rung set for that action
// Findings never carry an email address, a message body or a code: counts, op names and row ids only.

export type AwFinding = { id: string; severity: 'critical' | 'warn'; title: string; detail: string; count: number; evidence: Record<string, any> }

export const AW_WINDOW_H = 36
export const AW_STUCK_MIN = 15
export const AW_PENDING_MIN = 60
export const AW_DUP_MAIL_H = 6
// Same list the staff-day and time-card emails refuse (lib/staff-day.ts, lib/timecard-review.ts).
export const NEVER_TO = /monarch|(^|[._-])hr@|^hr[._-]|human.?resources|benefits|payroll/i

type Op = { id: number | string; op: string; args: any; dry: boolean; status: string; requested_by?: string | null; approved_by?: string | null; result?: any; created_at: string }
type Listing = { id: string; createdAt?: string | null; source?: string | null }
type Email = { source?: string | null; to_emails?: string[] | null; cc_emails?: string[] | null; subject?: string | null; ok?: boolean | null; sent_at: string }
type Outbox = { id: string; status: string; created_at: string; error?: string | null }
type EveLog = { id: number | string; action: string; rung: number | null; allowed: boolean | null; at: string }

export type AwInput = {
  now: Date
  ops: Op[]
  listings: Listing[]
  intakeListingIds: string[]
  emails: Email[]
  outbox: Outbox[]
  eveLog: EveLog[]
  rungs: Record<string, number>
  quiet?: { start: number; end: number }   // ET hours, default 20 -> 7
}

const ms = (s: string) => new Date(s).getTime()
const ids = (xs: any[], n = 10) => xs.slice(0, n).map(x => String(x))

/** Stable JSON (sorted keys) so the same args written in a different key order still match. */
export function stableJson(v: any): string {
  if (Array.isArray(v)) return '[' + v.map(stableJson).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableJson(v[k])).join(',') + '}'
  return JSON.stringify(v ?? null)
}

/** Hour of the day in New York for an ISO time. */
export function etHour(iso: string): number {
  const h = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso))
  return Number(h) % 24
}

export function automationWriteFindings(x: AwInput): AwFinding[] {
  const out: AwFinding[] = []
  const now = x.now.getTime()
  const inWindow = (s: string) => now - ms(s) <= AW_WINDOW_H * 3600_000
  const ops = (x.ops || []).filter(o => inWindow(o.created_at))

  // 1 · unknown / stuck / duplicate live ops
  const unknown = ops.filter(o => o.status === 'unknown')
  if (unknown.length) out.push({ id: 'ops_unknown', severity: 'critical', count: unknown.length, title: `${unknown.length} agent op(s) ended "unknown"`, detail: 'The write may or may not have happened. Check the target system before anyone queues it again.', evidence: { rows: ids(unknown.map(o => o.id)) } })
  const stuck = ops.filter(o => o.status === 'running' && now - ms(o.created_at) > AW_STUCK_MIN * 60_000)
  if (stuck.length) out.push({ id: 'ops_stuck', severity: 'critical', count: stuck.length, title: `${stuck.length} agent op(s) stuck "running"`, detail: `Running for more than ${AW_STUCK_MIN} minutes. The runner probably timed out mid-write.`, evidence: { rows: ids(stuck.map(o => o.id)) } })
  const seen = new Map<string, (string | number)[]>()
  for (const o of ops) {
    if (o.dry || !['done', 'running', 'unknown'].includes(o.status)) continue
    const k = o.op + '|' + stableJson(o.args)
    seen.set(k, [...(seen.get(k) || []), o.id])
  }
  const dups = Array.from(seen.entries()).filter(([, v]) => v.length > 1)
  if (dups.length) out.push({ id: 'ops_duplicate', severity: 'critical', count: dups.length, title: `${dups.length} live op(s) ran twice with the same arguments`, detail: 'Same op and same arguments, live, in the last 36 hours: a retry or a double queue.', evidence: { groups: dups.slice(0, 5).map(([k, v]) => ({ op: k.split('|')[0], rows: ids(v) })) } })

  // 2 · API-created Guesty listings with nothing approved behind them
  const created = new Set<string>()
  for (const o of x.ops || []) if (o.op === 'guesty_listing_create' && !o.dry && o.approved_by && o.result?.listingId) created.add(String(o.result.listingId))
  for (const id of x.intakeListingIds || []) if (id) created.add(String(id))
  const orphan = (x.listings || []).filter(l => l.createdAt && inWindow(l.createdAt) && /oapi|api/i.test(String(l.source || '')) && !created.has(l.id))
  if (orphan.length) out.push({ id: 'listing_unapproved', severity: 'critical', count: orphan.length, title: `${orphan.length} Guesty listing(s) created by the API with no approved op or intake`, detail: 'New listings need Jon\'s yes first and must stay calendar-blocked (rule 12-14). Check who made them.', evidence: { listings: ids(orphan.map(l => l.id)) } })

  // 3 · duplicate emails and HR / payroll recipients
  const emails = (x.emails || []).filter(e => inWindow(e.sent_at) && e.ok !== false)
  // A daily email keeps its subject, so "twice" means two sends of the same key under AW_DUP_MAIL_H apart
  // (the 12-16 and 12-17 7:13 AM sends of one daily email are not a duplicate).
  const byKey = new Map<string, number[]>()
  for (const e of emails) {
    const k = [String(e.source || ''), (e.to_emails || []).map(s => String(s).toLowerCase().trim()).sort().join(','), String(e.subject || '').trim()].join('|')
    byKey.set(k, [...(byKey.get(k) || []), ms(e.sent_at)])
  }
  const dupMail = Array.from(byKey.entries()).filter(([, ts]) => { const s = ts.slice().sort((a, b) => a - b); return s.some((v, i) => i > 0 && v - s[i - 1] < AW_DUP_MAIL_H * 3600_000) })
  if (dupMail.length) out.push({ id: 'email_duplicate', severity: 'critical', count: dupMail.length, title: `${dupMail.length} email(s) went out more than once`, detail: `Same source, recipients and subject, sent less than ${AW_DUP_MAIL_H} hours apart.`, evidence: { sources: Array.from(new Set(dupMail.map(([k]) => k.split('|')[0]))).slice(0, 5) } })
  const hr = emails.filter(e => [...(e.to_emails || []), ...(e.cc_emails || [])].some(a => NEVER_TO.test(String(a || ''))))
  if (hr.length) out.push({ id: 'email_never_to', severity: 'critical', count: hr.length, title: `${hr.length} email(s) went to an HR or payroll address`, detail: 'Staff reports must never go to HR (Monarch). Find the source and remove that recipient.', evidence: { sources: Array.from(new Set(hr.map(e => String(e.source || '')))).slice(0, 5) } })

  // 4 · Slack outbox failed or stuck
  const ob = (x.outbox || []).filter(o => inWindow(o.created_at))
  const obBad = ob.filter(o => o.status === 'failed' || (!['sent', 'skipped', 'expired', 'failed'].includes(o.status) && now - ms(o.created_at) > AW_PENDING_MIN * 60_000))
  if (obBad.length) out.push({ id: 'slack_outbox', severity: 'warn', count: obBad.length, title: `${obBad.length} Slack outbox message(s) failed or stuck`, detail: `Failed, or still waiting after ${AW_PENDING_MIN} minutes.`, evidence: { rows: ids(obBad.map(o => o.id)) } })

  // 5 · Slack ops: quiet-hours now:true, guard refusals, someone else's message edited
  const q = x.quiet || { start: 20, end: 7 }
  const quietNow = ops.filter(o => o.op === 'slack_post' && !o.dry && o.args?.now === true && (() => { const h = etHour(o.created_at); return h >= q.start || h < q.end })())
  if (quietNow.length) out.push({ id: 'slack_quiet_now', severity: 'warn', count: quietNow.length, title: `${quietNow.length} Slack post(s) forced out in quiet hours`, detail: 'now:true skips the morning hold. Only guest safety or a system failure should use it.', evidence: { rows: ids(quietNow.map(o => o.id)) } })
  const refused = ops.filter(o => /^slack_/.test(o.op) && o.status === 'refused')
  if (refused.length) out.push({ id: 'slack_refused', severity: 'warn', count: refused.length, title: `${refused.length} Slack op(s) refused by a guard`, detail: 'Over a tag, item or money cap, or a quiet-hours post. The job that queued it needs its text fixed.', evidence: { rows: ids(refused.map(o => o.id)) } })
  const posterByTs = new Map<string, string>()
  for (const o of x.ops || []) if (o.op === 'slack_post' && o.result?.ts) posterByTs.set(String(o.result.ts), String(o.requested_by || ''))
  const foreign = ops.filter(o => (o.op === 'slack_update' || o.op === 'slack_delete') && !o.dry && o.args?.ts && posterByTs.has(String(o.args.ts)) && posterByTs.get(String(o.args.ts)) !== String(o.requested_by || ''))
  if (foreign.length) out.push({ id: 'slack_foreign_edit', severity: 'warn', count: foreign.length, title: `${foreign.length} Slack message(s) edited or deleted by a different agent`, detail: 'Each agent edits only its own posts.', evidence: { rows: ids(foreign.map(o => o.id)) } })

  // 6 · Eve acting above her rung
  const over = (x.eveLog || []).filter(e => inWindow(e.at) && e.allowed === true && typeof e.rung === 'number' && typeof x.rungs?.[e.action] === 'number' && e.rung > x.rungs[e.action])
  if (over.length) out.push({ id: 'eve_over_rung', severity: 'warn', count: over.length, title: `${over.length} Eve action(s) allowed above the rung set for them`, detail: 'The log shows a higher rung than the agent settings allow. Check the gate.', evidence: { rows: ids(over.map(e => e.id)), actions: Array.from(new Set(over.map(e => e.action))).slice(0, 5) } })

  return out
}
