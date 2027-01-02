// THE HOUSEKEEPER SCORECARD TEMPLATE (Jon 2026-12-17: "just pull and as we modify it we will modify our reports. I just
// want a template"). ONE score, Eric's DRR document `kpi-scorecard`, pulled by the hourly revenue-sync into
// rev_feed_row (feed 'kpi-scorecard', newest copy only). Lighthouse never computes a second score: these rules only read
// the document, name people the leaderboard way (first name + last initial) and lay out a person's six part bars.
// Spec: market-dashboards/scorecard/scorecard-feed.md. Pure: no I/O, so the tests run in node.
//
// Rules from the incentives thread (pay not approved): the leaderboard is per market, ranked and not shared logins
// only, score + rank only. A person's six bars are their own. No pay or prize amounts. Untimed cleans are a nudge
// ("start your timer"), never red.

export type ScLang = 'en' | 'es'
export type ScPoints = { budget?: number; norm?: number; reviews?: number; noTask?: number; timer?: number; turns?: number }
export type ScHousekeeper = {
  name: string; region: string; shared?: boolean; ranked?: boolean
  cleans?: number; minutesPerClean?: number; efficiency?: number; vsBudget?: number
  turns?: number; turnsOnTime?: number; untimed?: number; untimedShare?: number; noTaskShare?: number
  reviews?: number; measureStars?: number; points?: ScPoints; score?: number
}
export type ScTeam = { score?: number; minutesPerClean?: number; noTaskShare?: number; untimedShare?: number }
export type ScMeta = { weights?: Record<string, number>; minCleans?: number; team?: ScTeam; teamPoints?: ScPoints }
/** Eric's supervisor grade (guide: grade = the county team's clean-weighted score + 1 point per own clean a week, ≤ 5). */
export type ScSupervisor = {
  name: string; region: string; score?: number; teamScore?: number; bonus?: number; ownPerWeek?: number
  ranked?: number; cleaners?: number; cleans?: number; lowSample?: boolean; points?: ScPoints
}
export type ScDoc = { version?: string; builtAt?: string; from?: string; to?: string; housekeepers: ScHousekeeper[]; supervisors: ScSupervisor[]; meta: ScMeta }

export const SC_PARTS = ['budget', 'norm', 'reviews', 'noTask', 'timer', 'turns'] as const
export type ScPart = typeof SC_PARTS[number]
export const SC_DEFAULT_WEIGHTS: Record<ScPart, number> = { budget: 20, norm: 20, reviews: 30, noTask: 15, timer: 10, turns: 5 }
export const SC_PART_LABEL: Record<ScPart, { en: string; es: string; help: { en: string; es: string } }> = {
  budget: { en: 'Speed vs budget', es: 'Velocidad vs presupuesto', help: { en: 'Minutes per clean against the clean budget', es: 'Minutos por limpieza contra el presupuesto' } },
  norm: { en: 'Speed vs the unit', es: 'Velocidad vs la unidad', help: { en: 'Against what that unit normally takes', es: 'Contra lo que esa unidad suele tomar' } },
  reviews: { en: 'Cleanliness reviews', es: 'Reseñas de limpieza', help: { en: 'Guest cleanliness stars on your cleans', es: 'Estrellas de limpieza de los huéspedes' } },
  noTask: { en: 'Time on tasks', es: 'Tiempo en tareas', help: { en: 'Clocked time with a task open', es: 'Tiempo marcado con una tarea abierta' } },
  timer: { en: 'Timer started', es: 'Temporizador iniciado', help: { en: 'Start the timer on every clean', es: 'Inicia el temporizador en cada limpieza' } },
  turns: { en: 'Ready by check-in', es: 'Lista para la llegada', help: { en: 'Same-day turns done before check-in', es: 'Cambios del mismo día listos antes de la llegada' } },
}

const num = (v: unknown): number | undefined => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(n) ? n : undefined }
const parse = (v: unknown): any => { if (typeof v !== 'string') return v; try { return JSON.parse(v) } catch { return undefined } }
const bool = (v: unknown) => v === true || v === 'true'

/** The rev_feed_row.row the sync landed (keys snake_cased, nested values JSON strings) or the raw document → ScDoc.
 *  null when it isn't a scorecard (no housekeepers list), so the page says "Not connected yet" instead of guessing. */
export function scorecardOf(row: any): ScDoc | null {
  if (!row || typeof row !== 'object') return null
  const hk = parse(row.housekeepers)
  if (!Array.isArray(hk)) return null
  const meta = parse(row.meta) || {}
  const pointsOf = (raw: any): ScPoints => {
    const p = raw && typeof raw === 'object' ? raw : {}
    const points: ScPoints = {}
    for (const k of SC_PARTS) { const v = num(p[k]); if (v != null) points[k] = v }
    return points
  }
  const housekeepers: ScHousekeeper[] = hk.filter((h: any) => h && typeof h.name === 'string' && h.name.trim()).map((h: any) => {
    const points = pointsOf(h.points)
    return {
      name: String(h.name).trim(), region: String(h.region || ''), shared: bool(h.shared), ranked: bool(h.ranked),
      cleans: num(h.cleans), minutesPerClean: num(h.minutesPerClean), efficiency: num(h.efficiency), vsBudget: num(h.vsBudget),
      turns: num(h.turns), turnsOnTime: num(h.turnsOnTime), untimed: num(h.untimed), untimedShare: num(h.untimedShare),
      noTaskShare: num(h.noTaskShare), reviews: num(h.reviews), measureStars: num(h.measureStars), points, score: num(h.score),
    }
  })
  const supRaw = parse(row.supervisors)
  const supervisors: ScSupervisor[] = (Array.isArray(supRaw) ? supRaw : []).filter((s: any) => s && typeof s.name === 'string' && s.name.trim()).map((s: any) => ({
    name: String(s.name).trim(), region: String(s.region || ''), score: num(s.score), teamScore: num(s.teamScore), bonus: num(s.bonus),
    ownPerWeek: num(s.ownPerWeek), ranked: num(s.ranked), cleaners: num(s.cleaners), cleans: num(s.cleans), lowSample: bool(s.lowSample),
    points: pointsOf(s.parts),
  }))
  const t = meta.team && typeof meta.team === 'object' ? meta.team : {}
  const team: ScTeam = { score: num(t.score), minutesPerClean: num(t.minutesPerClean), noTaskShare: num(t.noTaskShare), untimedShare: num(t.untimedShare) }
  return {
    version: row.version != null ? String(row.version) : undefined,
    builtAt: row.built_at || row.builtAt || undefined, from: row.from || undefined, to: row.to || undefined,
    housekeepers, supervisors, meta: { weights: meta.weights, minCleans: num(meta.minCleans), team, teamPoints: pointsOf(meta.teamPoints) },
  }
}

/** Eric's index colours (guide, Dec 17 update): time taken ÷ what it should take, lower is better.
 *  0.90 or under is good, 1.10 or over is bad, anything within 10% has no colour. */
export function indexTone(x: number | null | undefined): 'good' | 'bad' | null {
  if (x == null || !Number.isFinite(x)) return null
  if (x <= 0.9 + 1e-9) return 'good'
  if (x >= 1.1 - 1e-9) return 'bad'
  return null
}

/** Eric's share bands for "clocked but not in a task" (guide, Trends heat map): ≤20% good, 20–30% mid, >30% bad. */
export function noTaskTone(share: number | null | undefined): 'good' | 'mid' | 'bad' | null {
  if (share == null || !Number.isFinite(share)) return null
  return share <= 0.2 ? 'good' : share <= 0.3 ? 'mid' : 'bad'
}

export type ScMarketKpis = {
  market: string; score: number | null; minutesPerClean: number | null; noTaskShare: number | null; untimedShare: number | null
  cleaners: number; cleans: number; points: ScPoints
  supervisor: null | { name: string; grade: number | null; teamScore: number | null; bonus: number | null; ownPerWeek: number | null }
}
/** The team KPIs for one market as Eric's scorecard has them. 'All' (or '') is his whole-team line; a market is its
 *  supervisor's team score where he grades one (Broward, Miami), else the clean-weighted mean of the market's ranked,
 *  non-shared cleaners, the same way he builds a team score. Minutes / shares are clean-weighted over those cleaners. */
export function marketKpis(doc: ScDoc | null, market: string): ScMarketKpis | null {
  if (!doc) return null
  const all = !market || /^all$/i.test(market)
  const pool = doc.housekeepers.filter(h => h.ranked && !h.shared && (all || sameMarket(h.region, market)))
  const wmean = (pick: (h: ScHousekeeper) => number | undefined) => {
    let s = 0, w = 0
    for (const h of pool) { const v = pick(h), c = h.cleans ?? 0; if (v != null && c > 0) { s += v * c; w += c } }
    return w ? s / w : null
  }
  const points: ScPoints = {}
  for (const k of SC_PARTS) { const v = wmean(h => h.points?.[k]); if (v != null) points[k] = v }
  const sup = all ? null : doc.supervisors.find(s => sameMarket(s.region, market)) || null
  const cleans = pool.reduce((s, h) => s + (h.cleans ?? 0), 0)
  if (all) {
    const t = doc.meta.team || {}
    return {
      market: 'All', score: t.score ?? wmean(h => h.score), minutesPerClean: t.minutesPerClean ?? wmean(h => h.minutesPerClean),
      noTaskShare: t.noTaskShare ?? wmean(h => h.noTaskShare), untimedShare: t.untimedShare ?? wmean(h => h.untimedShare),
      cleaners: pool.length, cleans, points: Object.keys(doc.meta.teamPoints || {}).length ? doc.meta.teamPoints! : points, supervisor: null,
    }
  }
  return {
    market: marketOfRegion(market), score: sup?.teamScore ?? wmean(h => h.score),
    minutesPerClean: wmean(h => h.minutesPerClean), noTaskShare: wmean(h => h.noTaskShare), untimedShare: wmean(h => h.untimedShare),
    cleaners: pool.length, cleans, points: sup && Object.keys(sup.points || {}).length ? sup.points! : points,
    supervisor: sup ? { name: sup.name, grade: sup.score ?? null, teamScore: sup.teamScore ?? null, bonus: sup.bonus ?? null, ownPerWeek: sup.ownPerWeek ?? null } : null,
  }
}

export type ScPerson = { name: string; market: string; ranked: boolean; rank: number | null; score: number | null; cleans: number; vsNorm: number | null; vsBudget: number | null; noTaskShare: number | null; untimedShare: number | null }
/** Every non-shared person in a market (or 'All') with Eric's score, rank in their market and the two speed indexes.
 *  Full names: this list is for owner/admin screens only (the route never sends it to anyone else). */
export function peopleOf(doc: ScDoc | null, market: string): ScPerson[] {
  if (!doc) return []
  const all = !market || /^all$/i.test(market)
  const ranks = new Map<string, number>()
  for (const m of Array.from(new Set(doc.housekeepers.map(h => marketOfRegion(h.region))))) for (const r of leaderboard(doc, m)) ranks.set(r.key, r.rank)
  return doc.housekeepers.filter(h => !h.shared && (all || sameMarket(h.region, market))).map(h => ({
    name: h.name, market: marketOfRegion(h.region), ranked: !!h.ranked, rank: ranks.get(h.name) ?? null,
    score: scoreOf(h, doc.meta), cleans: h.cleans ?? 0, vsNorm: h.efficiency ?? null, vsBudget: h.vsBudget ?? null,
    noTaskShare: h.noTaskShare ?? null, untimedShare: h.untimedShare ?? null,
  })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name))
}

/** MIAMI / BROWARD / PALMBEACH (the DRR's regions) → the Lighthouse market names. */
export function marketOfRegion(region: string): string {
  const r = String(region || '').toUpperCase().replace(/[^A-Z]/g, '')
  if (r === 'MIAMI') return 'Miami'
  if (r === 'BROWARD') return 'Broward'
  if (r === 'PALMBEACH' || r === 'WESTPALM' || r === 'NORTH') return 'Palm Beach'
  return region ? region.charAt(0).toUpperCase() + region.slice(1).toLowerCase() : ''
}
const sameMarket = (a: string, b: string) => {
  const k = (s: string) => marketOfRegion(s).toLowerCase()
  // Lighthouse's "North" market is Palm Beach in the DRR.
  const n = (s: string) => (k(s) === 'north' ? 'palm beach' : k(s))
  return n(a) === n(b)
}

/** "Maria Fernanda Soto" → "Maria S." · "Vilma" → "Vilma". Already "Vilma M." stays. */
export function displayName(name: string): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return parts[0] || ''
  const last = parts[parts.length - 1]
  if (/^[A-Za-zÀ-ÿ]\.$/.test(last)) return parts.join(' ')
  return `${parts[0]} ${last.charAt(0).toUpperCase()}.`
}

/** The score as the DRR shows it: its own `score`, else sum(points × weight) / 100 (spec: verified 74.2 vs 74). */
export function scoreOf(h: ScHousekeeper, meta?: ScMeta): number | null {
  if (h.score != null) return Math.round(h.score)
  const w = { ...SC_DEFAULT_WEIGHTS, ...(meta?.weights || {}) } as Record<string, number>
  const p = h.points || {}
  if (!SC_PARTS.some(k => p[k] != null)) return null
  return Math.round(SC_PARTS.reduce((s, k) => s + (p[k] ?? 0) * (w[k] ?? 0), 0) / 100)
}

export type ScRow = { rank: number; name: string; score: number; cleans: number; key: string }
/** One market's leaderboard: ranked people only, never a shared (agency) login, first name + initial, score + rank.
 *  Ties share a rank. */
export function leaderboard(doc: ScDoc | null, market: string): ScRow[] {
  if (!doc) return []
  const rows = doc.housekeepers
    .filter(h => h.ranked && !h.shared && sameMarket(h.region, market))
    .map(h => ({ name: displayName(h.name), score: scoreOf(h, doc.meta), cleans: h.cleans ?? 0, key: h.name }))
    .filter((r): r is Omit<ScRow, 'rank'> & { score: number } => r.score != null)
    .sort((a, b) => b.score - a.score || b.cleans - a.cleans || a.name.localeCompare(b.name))
  let rank = 0, last: number | null = null
  return rows.map((r, i) => { if (r.score !== last) { rank = i + 1; last = r.score } return { ...r, rank } })
}

export type ScBar = { part: ScPart; en: string; es: string; help: { en: string; es: string }; points: number | null; weight: number; tone: 'good' | 'mid' | 'low' | 'nudge' }
/** A person's own six bars (0-100 each). Timer is a nudge colour whatever its points: it is a habit, not a fault. */
export function partBars(h: ScHousekeeper, meta?: ScMeta): ScBar[] {
  const w = { ...SC_DEFAULT_WEIGHTS, ...(meta?.weights || {}) } as Record<string, number>
  return SC_PARTS.map(part => {
    const v = h.points?.[part]
    const points = v == null ? null : Math.max(0, Math.min(100, Math.round(v)))
    const tone: ScBar['tone'] = part === 'timer' && points != null && points < 100 ? 'nudge' : points == null ? 'mid' : points >= 70 ? 'good' : points >= 40 ? 'mid' : 'low'
    return { part, ...SC_PART_LABEL[part], points, weight: w[part] ?? 0, tone }
  })
}

/** The person's own card: score, rank in their market (null when not ranked or shared), and the next-step line. */
export function ownCard(doc: ScDoc | null, name: string, lang: ScLang = 'en'): null | { name: string; market: string; score: number | null; rank: number | null; of: number; ranked: boolean; cleans: number; minClean: number; bars: ScBar[]; nudge: string | null } {
  if (!doc) return null
  const key = String(name || '').trim().toLowerCase()
  const h = doc.housekeepers.find(x => x.name.toLowerCase() === key)
  if (!h) return null
  const market = marketOfRegion(h.region)
  const board = leaderboard(doc, market)
  const me = board.find(r => r.key === h.name)
  const minClean = doc.meta.minCleans ?? 10
  const es = lang === 'es'
  const nudge = h.untimed && h.untimed > 0
    ? (es ? `Inicia tu temporizador: ${h.untimed} ${h.untimed === 1 ? 'limpieza' : 'limpiezas'} sin tiempo` : `Start your timer: ${h.untimed} ${h.untimed === 1 ? 'clean' : 'cleans'} without one`)
    : !h.ranked && !h.shared ? (es ? `Necesitas ${minClean} limpiezas para entrar en el ranking` : `${minClean} cleans to join the ranking`) : null
  return { name: displayName(h.name), market, score: scoreOf(h, doc.meta), rank: me ? me.rank : null, of: board.length, ranked: !!me, cleans: h.cleans ?? 0, minClean, bars: partBars(h, doc.meta), nudge }
}

/** "Nov 15 – Dec 16" for the card's period line. */
export function periodLabel(doc: ScDoc | null, lang: ScLang = 'en'): string {
  if (!doc || !doc.from || !doc.to) return ''
  const f = (d: string) => new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return `${f(doc.from)} – ${f(doc.to)}`
}

export const SC_ES: Record<string, string> = {
  'Team score': 'Puntaje del equipo', 'Top of the team': 'Top del equipo', 'Not connected yet': 'Sin conexión todavía', 'Shown to Jon only for now.': 'Por ahora solo lo ve Jon.',
  'Score': 'Puntaje', 'Rank': 'Puesto', 'Cleans': 'Limpiezas', 'Not ranked yet': 'Aún sin ranking',
  "Eric's scorecard isn't shared with Lighthouse yet.": 'La tabla de Eric aún no está compartida con Lighthouse.',
  'Nobody ranked in this market yet.': 'Aún no hay nadie en el ranking de este mercado.', 'Pick a person to see their bars.': 'Elige a una persona para ver sus barras.',
}
export const scT = (lang: ScLang) => (s: string) => (lang === 'es' ? SC_ES[s] || s : s)
