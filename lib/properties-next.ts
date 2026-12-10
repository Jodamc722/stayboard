// PROPERTIES, READ AS A TO-FIX LIST (Lighthouse revamp PR 5, 2026-12-10). Rules only, pure (no imports), tested in
// lib/__tests__/properties-next.test.mjs. The Optimize Score already knows every unit's gaps (lib/optimize-score
// scoreGaps); this turns them into: each unit's weakest factor in plain words, whether a drafted fix can open with it,
// and the facts for the summary on top (with the same number guard as the Glitches and Owners summaries).

export type Pillar = 'title' | 'description' | 'photos' | 'amenities' | 'settings'
export type Gap = { unitId: string; unitName: string; building: string; pillar: Pillar; label: string; note: string; points: number; severity: 'good' | 'warn' | 'bad' }
export type UnitLite = { id: string; building: string; dead: boolean; isNew?: boolean }

/** The photo target the score uses (20+ photos is "a full set" in lib/optimize-score). */
export const PHOTO_TARGET = 20

/** "Photo count: 18 of 20 needed", else the label, then what the score saw ("Title length: 38 characters, ..."). */
export function plainWrong(g: Pick<Gap, 'label' | 'note'>): string {
  const raw = String(g.note || '').trim()
  if (g.label === 'Photo count') {
    const n = Number((raw.match(/^(\d+)\s+photos/) || [])[1])
    if (Number.isFinite(n) && n > 0 && n < PHOTO_TARGET) return 'Photo count: ' + n + ' of ' + PHOTO_TARGET + ' needed'
  }
  const note = raw.replace(/\s+-\s+/g, ', ').replace(/\s+—\s+/g, ', ')
  return note ? g.label + ': ' + note : g.label
}

/** The fix as a win, for the summary: "more photos", "adding the missing safety amenity", "fixing the title length". */
export function winPhrase(label: string): string {
  const l = String(label || '').trim()
  if (l === 'Photo count') return 'more photos'
  if (l === 'Amenities your photos show') return 'listing the amenities your photos show'
  if (l === 'Amenity listed that is not true') return 'removing an amenity that is not true'
  if (l === 'Recommended amenities') return 'adding recommended amenities'
  const low = l.charAt(0).toLowerCase() + l.slice(1)
  if (/^missing\b/i.test(l)) return 'adding the ' + low
  return 'fixing the ' + low
}

/** A fix the listing AI can draft (title and description copy). The push to Guesty stays a person's click. */
export const canDraft = (p: Pillar) => p === 'title' || p === 'description'

/** Where the button goes. Drafting pillars carry ?draft= so the Content panel starts the draft on open. */
export function fixHref(g: Pick<Gap, 'unitId' | 'pillar' | 'label'>): string {
  const panel = g.pillar === 'photos' ? 'photos' : g.pillar === 'amenities' ? 'amenities' : g.pillar === 'settings' ? 'settings-panel' : 'content'
  return '/listings/' + encodeURIComponent(g.unitId) + (canDraft(g.pillar) ? '?draft=' + encodeURIComponent(g.label) : '') + '#' + panel
}

/** One row per unit: its single biggest gap, biggest first. */
export function weakestByUnit(gaps: Gap[]): Gap[] {
  const m = new Map<string, Gap>()
  for (const g of gaps) { const cur = m.get(g.unitId); if (!cur || g.points > cur.points) m.set(g.unitId, g) }
  return Array.from(m.values()).sort((a, b) => b.points - a.points || a.unitName.localeCompare(b.unitName))
}

// ── THE SUMMARY ON TOP ──────────────────────────────────────────────────────────────────────────
export type PropFacts = {
  active: number; toFix: number; points: number
  /** the biggest clusters: one fix at one building, by units */
  clusters: { building: string; fix: string; units: number }[]
  /** buildings with new units still being set up */
  fresh: { building: string; units: number }[]
}
export function summaryFacts(gaps: Gap[], units: UnitLite[], minPoints = 1): PropFacts {
  const act = units.filter(u => !u.dead)
  const real = gaps.filter(g => g.points >= minPoints)
  const toFix = new Set(real.map(g => g.unitId)).size
  const m = new Map<string, { building: string; fix: string; units: Set<string>; pts: number }>()
  for (const g of real) {
    const k = g.building + '|' + g.label
    const c = m.get(k) || { building: g.building, fix: g.label, units: new Set<string>(), pts: 0 }
    c.units.add(g.unitId); c.pts += g.points; m.set(k, c)
  }
  const clusters = Array.from(m.values()).filter(c => c.units.size >= 2).sort((a, b) => b.units.size - a.units.size || b.pts - a.pts).slice(0, 3)
    .map(c => ({ building: c.building, fix: c.fix, units: c.units.size }))
  const fb = new Map<string, number>()
  for (const u of act) if (u.isNew) fb.set(u.building, (fb.get(u.building) || 0) + 1)
  const fresh = Array.from(fb.entries()).map(([building, n]) => ({ building, units: n })).sort((a, b) => b.units - a.units).slice(0, 2)
  return { active: act.length, toFix, points: Math.round(real.reduce((s, g) => s + g.points, 0)), clusters, fresh }
}
export function plainSummary(f: PropFacts): string {
  const out: string[] = []
  out.push(f.toFix ? f.toFix + ' of ' + f.active + ' active units could gain a point or more on their Optimize Score.' : 'No active unit could gain a point or more on its Optimize Score right now.')
  if (f.clusters.length) {
    const wins = f.clusters.map(c => winPhrase(c.fix) + ' at ' + c.building + ' (' + c.units + ' units)')
    out.push('Biggest wins: ' + (wins.length > 1 ? wins.slice(0, -1).join(', ') + ', and ' + wins[wins.length - 1] : wins[0]) + '.')
  }
  for (const x of f.fresh) out.push(x.units + ' new ' + x.building + ' ' + (x.units === 1 ? 'unit is' : 'units are') + ' still being set up.')
  return out.join(' ')
}
/** Only numbers the facts carry (and digits inside building or fix names), nothing harsh, short. */
export function summaryOk(text: string, f: PropFacts): boolean {
  const t = String(text || '').trim()
  if (!t || t.length > 480) return false
  if (/\b(fail|failed|terrible|awful|lazy|neglect\w*)\b/i.test(t)) return false
  const allowed = new Set([f.active, f.toFix, f.points, ...f.clusters.map(c => c.units), ...f.fresh.map(x => x.units), 1].map(String))
  for (const s of [...f.clusters.map(c => c.building + ' ' + c.fix), ...f.fresh.map(x => x.building)]) for (const d of s.match(/\d+/g) || []) allowed.add(d)
  for (const n of t.match(/\d+/g) || []) if (!allowed.has(n)) return false
  return true
}

/** The building row's rating trend: up, down or flat against the window before (0.05★ either way is flat). */
export function trendOf(now: number | null | undefined, prev: number | null | undefined): 'up' | 'down' | 'flat' | null {
  if (now == null || prev == null) return null
  const d = now - prev
  return d >= 0.05 ? 'up' : d <= -0.05 ? 'down' : 'flat'
}
