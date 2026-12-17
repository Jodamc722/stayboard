// CRON FAILURES (pure; lib/__tests__/cron-failures.test.mjs). The part of Dana's and Vic's daily Claude checks that
// was only ever reading automation_runs for red (restart plan, Jon 12-17): it moves into the nightly self-audit
// (lib/eve/audit, /system-health) as findings, and a critical one pings the agent desk (lib/eve/audit-red).
//   latest receipt in the window failed            → critical  cron_failing:<name>
//   latest receipt ok, but 3+ failures in the window → warn      cron_flaky:<name>
// A job that has not run at all is the watchdog's and the feed audit's question, not this one: several crons only
// write a receipt when they did something, so silence alone is not red.

export type RunRow = { name: string; ok: boolean; ran_at: string; error?: string | null }
export type CronFinding = { id: string; severity: 'critical' | 'warn'; name: string; fails: number; runs: number; lastAt: string; lastError: string | null }

export const FLAKY_MIN = 3

export function cronFailures(rows: RunRow[]): CronFinding[] {
  const by = new Map<string, RunRow[]>()
  for (const r of rows) {
    const n = String(r?.name || '').trim()
    if (!n || !r.ran_at || !Number.isFinite(Date.parse(r.ran_at))) continue
    ;(by.get(n) || by.set(n, []).get(n)!).push(r)
  }
  const out: CronFinding[] = []
  for (const name of Array.from(by.keys())) {
    const list = by.get(name) as RunRow[]
    list.sort((a, b) => Date.parse(b.ran_at) - Date.parse(a.ran_at))
    const fails = list.filter(r => r.ok === false).length
    if (!fails) continue
    const last = list[0]
    const lastFail = list.find(r => r.ok === false)!
    const base = { name, fails, runs: list.length, lastAt: last.ran_at, lastError: lastFail.error ? String(lastFail.error).slice(0, 300) : null }
    if (last.ok === false) out.push({ id: 'cron_failing:' + name, severity: 'critical', ...base })
    else if (fails >= FLAKY_MIN) out.push({ id: 'cron_flaky:' + name, severity: 'warn', ...base })
  }
  return out.sort((a, b) => (a.severity === b.severity ? b.fails - a.fails : a.severity === 'critical' ? -1 : 1) || a.name.localeCompare(b.name))
}

// ── RED PING ────────────────────────────────────────────────────────────────────────────────────────────────────────
// Which agent's desk a newly opened CRITICAL finding goes to. Pipeline/data → Dana ('data'); the app's own jobs and
// code → Max ('builder'); guests/reviews → the guests desk; ops → properties; the rest → Eve.
export function deskAgentFor(f: { id: string; area: string }): string {
  if (/^(cron_failing|cron_flaky|cron_missing|code_)/.test(f.id)) return 'builder'
  if (/^aw_/.test(f.id)) return 'security'   // automation writes (Vic 12-17)
  switch (f.area) {
    case 'pipeline': return 'data'
    case 'guests': case 'reviews': return 'guests'
    case 'ops': return 'properties'
    case 'money': return 'money'
    case 'listings': return 'listings'
    default: return 'eve'
  }
}

export type RedPingSettings = { on: boolean; max: number }
export function mergeRedPing(v: any): RedPingSettings {
  const o = v && typeof v === 'object' ? v : {}
  const m = Math.floor(Number(o.max))
  return { on: o.on === true, max: Number.isFinite(m) && m >= 1 && m <= 20 ? m : 8 }
}

/** The desk area (lib/agent-desk DESK_AREAS) for an audit area. */
export function deskAreaFor(f: { id: string; area: string }): string {
  if (/^(cron_|code_|aw_)/.test(f.id)) return 'app'
  switch (f.area) {
    case 'pipeline': case 'eve': return 'app'
    case 'guests': case 'reviews': return 'guests'
    case 'ops': case 'listings': return 'ops'
    case 'money': return 'statements'
    default: return 'other'
  }
}

/** The desk events for this run: newly opened critical findings only, at most `max`, one per finding. */
/** `scrub` runs over the title and detail before they reach the desk (Vic 12-17: a job's error text can carry a
 *  code or a name, and Eric's key can read the desk). The server passes the shared redactor + noCodes. */
export function redPingEvents(opened: { id: string; area: string; severity: string; title: string; detail?: string | null; fix?: string | null }[], max: number, link: string | null, scrub: (s: string) => string = s => s) {
  return opened.filter(f => f.severity === 'critical').slice(0, max).map(f => ({
    agent: deskAgentFor(f), kind: 'alert' as const, area: deskAreaFor(f),
    title: scrub(String(f.title || f.id)).slice(0, 300),
    detail: scrub([f.detail, f.fix ? 'Fix: ' + f.fix : null].filter(Boolean).join(' ')).slice(0, 1500) || null,
    link: link && /^https:\/\/[^\s]+$/.test(link) ? link : null,
  }))
}
