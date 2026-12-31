// SHE STUDIES LIGHTHOUSE ITSELF — the pure half (no database; tested in practice.test.mjs).
//
// Jon, 2026-12-03: "We should also have an agent that studies Lighthouse the app, makes improvements,
// ensures everything is working, and uses the learning to make it better: visually, operationally,
// usefulness." And: "It should study the briefs: how it writes, layouts and usefulness for the audience."
//
// The first night this was looked at by hand, one scheduled job had failed every hour for three weeks
// ("Run migration 174_inspection_results.sql", 504 runs) and nobody had been told. So the first thing
// this agent owns is plain: what is broken, what nobody opens, and whether the briefs are read by the
// people they are written for. All of it is counted from the app's own logs; no model is asked.

export type RunRow = { name: string; ok: boolean; error?: string | null; ran_at: string }
export type Broken = { name: string; fails: number; lastError: string; since: string; lastOk: string | null; always: boolean; /** Its latest runs all worked: it broke and was fixed. Shown, never recommended. */ recovered?: boolean }

/** A held Slack post, a quiet-hours wait, or a listings pull giving way to the booking feed is the job working as designed, not a failure. */
const BY_DESIGN = /held until|quiet hours|too soon|skipp?ed|nothing to do|Guesty is busy/i

/** Jobs that are failing, worst first. `lastOk` is the last success per job in the window (null = none). */
export function brokenJobs(fails: RunRow[], lastOk: Record<string, string | null>, lastThreeOk: Record<string, boolean> = {}): Broken[] {
  const by = new Map<string, RunRow[]>()
  for (const r of fails) { if (r.ok || BY_DESIGN.test(String(r.error || ''))) continue; const a = by.get(r.name) || []; a.push(r); by.set(r.name, a) }
  const out: Broken[] = []
  by.forEach((rows, name) => {
    const sorted = rows.slice().sort((a, b) => Date.parse(b.ran_at) - Date.parse(a.ran_at))
    const ok = lastOk[name] || null
    // One stray failure with a success after it is noise.
    if (sorted.length < 2 && ok && Date.parse(ok) > Date.parse(sorted[0].ran_at)) return
    out.push({ name, fails: sorted.length, lastError: String(sorted[0].error || 'no error text was recorded').replace(/\s+/g, ' ').slice(0, 180), since: sorted[sorted.length - 1].ran_at, lastOk: ok, always: !ok, recovered: !!lastThreeOk[name] && !!ok && Date.parse(ok) > Date.parse(sorted[0].ran_at) })
  })
  // THE DAY AFTER A FIX IT STILL SAID BROKEN (2026-12-04): inspection-results had 160 failures in the
  // week and three clean runs since its table was created. A job whose last three runs worked is
  // listed last, as fixed.
  return out.sort((a, b) => Number(!!a.recovered) - Number(!!b.recovered) || Number(b.always) - Number(a.always) || b.fails - a.fails)
}

export type Visit = { email: string; path: string; at: string }
export type PageUse = { page: string; visits: number; people: number; days: number }

/** "/schedule/2026-12-03?x=1" and "/schedule" are the same page. Share links and ids are folded away. */
export function pageOf(path: string): string {
  const p = String(path || '').split('?')[0].split('#')[0]
  const parts = p.split('/').filter(Boolean)
  if (!parts.length) return '/'
  const second = parts[1] && !/\d/.test(parts[1]) && parts[1].length < 24 ? '/' + parts[1] : ''
  return '/' + parts[0] + second
}

export function pageUse(visits: Visit[]): PageUse[] {
  const by = new Map<string, { n: number; people: Set<string>; days: Set<string> }>()
  for (const v of visits) {
    const k = pageOf(v.path)
    const e = by.get(k) || { n: 0, people: new Set<string>(), days: new Set<string>() }
    e.n++; e.people.add(String(v.email || '').toLowerCase()); e.days.add(String(v.at).slice(0, 10))
    by.set(k, e)
  }
  return Array.from(by.entries()).map(([page, e]) => ({ page, visits: e.n, people: e.people.size, days: e.days.size })).sort((a, b) => b.visits - a.visits)
}

/** Pages that exist in the menu and almost nobody opens: at most one person in the window. */
export function quietPages(use: PageUse[], known: string[]): { page: string; people: number; visits: number }[] {
  const by = new Map(use.map(u => [u.page, u]))
  return known.map(k => ({ page: k, people: by.get(k)?.people || 0, visits: by.get(k)?.visits || 0 })).filter(x => x.people <= 1).sort((a, b) => a.visits - b.visits)
}

export type BriefUse = { page: string; people: number; days: number; visits: number; perDay: number }
/** The briefs: who opens them and on how many of the days. A daily brief opened on 3 days of 14 is not being read. */
export function briefUse(use: PageUse[], windowDays: number): BriefUse[] {
  return use.filter(u => /^\/briefs?(\/|$)|^\/day(\/|$)|^\/field(\/|$)|^\/plan(\/|$)|^\/command(\/|$)/.test(u.page))
    .map(u => ({ page: u.page, people: u.people, days: u.days, visits: u.visits, perDay: Math.round((10 * u.visits) / Math.max(1, windowDays)) / 10 }))
}

export type AppStudy = { at: string; windowDays: number; broken: Broken[]; top: PageUse[]; quiet: { page: string; people: number; visits: number }[]; briefs: BriefUse[]; people: number }
