// ONE-PAGE DESK, PIECE 5: the GM split (Jon 2026-12-17 20:24Z: "GM home: All -> GM toggle, Miami | North split with
// briefs + KPIs"). On All, a "Markets" view puts the two desks side by side: each market's brief tiles, the top three
// things that need attention, PM / deep-clean draft tiles, and a button into that desk. North = Broward + Palm Beach,
// so its pane adds the two briefs together. Pure: no I/O.

export type BriefTile = { label: string; value: string; tone?: string; note?: string }
export type BriefRow = { id: string; title: string; meta?: string; tone?: string; hidden?: boolean }
export type BriefPlanLite = { tiles?: BriefTile[]; sections?: { key?: string; title?: string; rows?: BriefRow[] }[] }
export type GmPane = { tiles: { label: string; value: string; now: boolean }[]; attention: { id: string; title: string; meta: string; now: boolean }[]; missing: number }

const num = (v: string) => (/^\d+$/.test(String(v).trim()) ? Number(v) : null)
/** Red on the GM card only for "nobody on it" counts (Mia 12-18): a same-day turn alone is normal work, not an alarm. */
const NOW_LABEL = /not assigned|unassigned|delayed/i

/**
 * Tiles: the same label across briefs adds up when both are whole numbers; otherwise the first one's value stands.
 * "now" only where a brief marked it red (Mia: red only for "needs someone now"). Capped at 4.
 */
export function gmTiles(plans: (BriefPlanLite | null)[]): GmPane['tiles'] {
  const out: { label: string; value: string; now: boolean }[] = []
  for (const p of plans) for (const t of (p?.tiles || [])) {
    const have = out.find(x => x.label === t.label)
    if (!have) { out.push({ label: t.label, value: String(t.value), now: t.tone === 'red' && NOW_LABEL.test(t.label) && num(String(t.value)) !== 0 }); continue }
    const a = num(have.value), b = num(String(t.value))
    if (a !== null && b !== null) have.value = String(a + b)
    have.now = (have.now || (t.tone === 'red' && NOW_LABEL.test(t.label))) && num(have.value) !== 0
  }
  return out.slice(0, 4)
}

/** Top three rows across the briefs: red rows first, then each brief's first rows in turn. Hidden rows never. */
export function gmAttention(plans: (BriefPlanLite | null)[], prefixes: string[] = []): GmPane['attention'] {
  const red: GmPane['attention'] = [], rest: GmPane['attention'][] = []
  plans.forEach((p, i) => {
    const mine: GmPane['attention'] = []
    for (const s of (p?.sections || [])) for (const r of (s.rows || [])) {
      if (r.hidden) continue
      const row = { id: i + ':' + r.id, title: (prefixes[i] ? prefixes[i] + ' · ' : '') + r.title, meta: [s.title, r.meta].filter(Boolean).join(' · '), now: r.tone === 'red' }
      if (row.now) red.push(row); else mine.push(row)
    }
    rest.push(mine)
  })
  const out = red.slice(0, 3)
  for (let k = 0; out.length < 3 && rest.some(l => l.length > k); k++) for (const l of rest) if (out.length < 3 && l[k]) out.push(l[k])
  return out
}

export function gmPane(plans: (BriefPlanLite | null)[], prefixes: string[] = []): GmPane {
  return { tiles: gmTiles(plans), attention: gmAttention(plans, prefixes), missing: plans.filter(p => !p).length }
}

/** PM / deep-clean draft tiles for a pane that spans markets: % weighted by units; a market with no number adds nothing. */
export function gmUpkeep(lists: { key: string; label: string; pct: number | null; late: number; units: number }[][]): { key: string; label: string; pct: number | null; late: number }[] {
  const keys: { key: string; label: string }[] = []
  for (const l of lists) for (const t of l) if (!keys.some(k => k.key === t.key)) keys.push({ key: t.key, label: t.label })
  return keys.map(k => {
    const xs = lists.map(l => l.find(t => t.key === k.key)).filter((t): t is NonNullable<typeof t> => !!t && t.pct !== null && t.units > 0)
    const units = xs.reduce((a, t) => a + t.units, 0)
    return { key: k.key, label: k.label, pct: units ? Math.round(xs.reduce((a, t) => a + (t.pct as number) * t.units, 0) / units) : null, late: xs.reduce((a, t) => a + t.late, 0) }
  })
}
