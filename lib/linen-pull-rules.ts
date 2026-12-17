// LINEN PULL LIST (pure rules; lib/__tests__/linen-pull-rules.test.mjs). The port of Ivy's pull_list.py
// (/mnt/project-files/inventory/pull-lists/, Jon 12-12: "per-cleaner linen counts for operators", "ALWAYS add a buffer")
// into Lighthouse, so the 6:43 AM Claude run and Ivy's 5:52 AM linen check stop costing Claude usage (restart plan, Jon
// 12-17). Same arithmetic as the script Jon and Ivy accepted:
//   per real bed:   fitted × qty, flat × qty, duvet cover × qty, one pillowcase per pillow on that bed size
//   per guest:      bath towels × qty, washcloths × qty           (next booking's guest count, 2 when none)
//   per bathroom:   hand towels × qty, makeup towels × qty, bath mat × qty   (bathrooms rounded up)
//   per unit:       kitchen towels × qty
//   sofa bed:       one sofa set per sofa, only while the group is bigger than the real beds sleep (2 per bed, 1 twin)
//   buffer:         +10% per line, at least 1, on every count shown per cleaner and in the totals (never per unit)
// Amounts come from the live linen standard (app_settings linen_standard); an inactive item counts 0.
// Duvet inserts and mattress protectors are swapped only when soiled, so they are never on the list.

export type BedSize = 'K' | 'Q' | 'F' | 'T' | 'S'
export type PullUnit = { cleaner: string; unit: string; hub: string; baths: number | null; beds: BedSize[]; nextGuests: number | null; nextArrival: string | null }
export type PullQty = { fit: number; flat: number; cover: number; bath: number; wash: number; hand: number; makeup: number; mat: number; kit: number; pillows: Record<'K' | 'Q' | 'F' | 'T', number> }
export const COLS = ['Fitted K', 'Fitted Q', 'Fitted F', 'Fitted T', 'Flat K', 'Flat Q', 'Flat F', 'Flat T', 'Duvet cvr K', 'Duvet cvr Q', 'Duvet cvr F', 'Duvet cvr T', 'Pillowcase K', 'Pillowcase Std', 'Sofa bed set (Q)', 'Bath towel', 'Washcloth', 'Hand towel', 'Makeup towel', 'Bath mat', 'Kitchen towel'] as const
export type Col = typeof COLS[number]
export type Counts = Partial<Record<Col, number>>

const CAP: Record<'K' | 'Q' | 'F' | 'T', number> = { K: 2, Q: 2, F: 2, T: 1 }
const s = (v: any) => (v == null ? '' : String(v))

/** Per-turn amounts from a (normalised) linen standard. Falls back to the script's defaults per missing item. */
export function qtyFromStandard(std: { items?: any[] } | null | undefined): PullQty {
  const items = Array.isArray(std?.items) ? std!.items : null
  const q = (id: string, d: number) => {
    if (!items) return d
    const it = items.find((x: any) => x && x.id === id)
    if (!it) return 0
    if (it.active === false) return 0
    const n = Number(it.qty)
    return Number.isFinite(n) && n >= 0 ? n : d
  }
  const pil = items ? items.find((x: any) => x && x.id === 'pillows') : null
  const by = (pil && pil.qtyBySize) || {}
  const p = (k: string, d: number) => { const n = Number(by[k]); return Number.isFinite(n) && n >= 0 ? n : d }
  return {
    fit: q('fitted-sheet', 1), flat: q('flat-sheet', 2), cover: q('duvet-cover', 1),
    bath: q('bath-towels', 2), wash: q('washcloths', 2), hand: q('hand-towels', 2), makeup: q('makeup-cloths', 2), mat: q('bath-mat', 1), kit: q('kitchen-towels', 2),
    pillows: { K: p('King', 5), Q: p('Queen', 5), F: p('Full', 4), T: p('Twin', 2) },
  }
}

const BED_TYPE: Record<string, BedSize | 'BUNK'> = {
  KING_BED: 'K', QUEEN_BED: 'Q', DOUBLE_BED: 'F', FULL_BED: 'F', SINGLE_BED: 'T', TWIN_BED: 'T', BUNK_BED: 'BUNK',
  SOFA_BED: 'S', AIR_MATTRESS: 'S', FLOOR_MATTRESS: 'S',
}
/** Guesty listingRooms → bed sizes (a bunk is two twins; an unknown type counts as a queen; none at all = one queen). */
export function bedsFromRooms(rooms: any): BedSize[] {
  const out: BedSize[] = []
  for (const r of Array.isArray(rooms) ? rooms : []) for (const b of Array.isArray(r?.beds) ? r.beds : []) {
    const t = BED_TYPE[s(b?.type).toUpperCase()] ?? 'Q'
    const n = Math.max(1, Math.min(20, Math.floor(Number(b?.quantity) || 1)))
    for (let i = 0; i < n; i++) { if (t === 'BUNK') out.push('T', 'T'); else out.push(t) }
  }
  return out.length ? out : ['Q']
}

export function unitNeed(u: PullUnit, Q: PullQty): { n: Counts; guests: number } {
  const real = u.beds.filter(b => b !== 'S') as ('K' | 'Q' | 'F' | 'T')[]
  const sofas = u.beds.length - real.length
  const g = u.nextGuests && u.nextGuests > 0 ? Math.min(50, Math.floor(u.nextGuests)) : 2
  const n: Counts = {}
  const add = (k: Col, v: number) => { if (v) n[k] = (n[k] || 0) + v }
  for (const b of real) {
    add(`Fitted ${b}` as Col, Q.fit); add(`Flat ${b}` as Col, Q.flat); add(`Duvet cvr ${b}` as Col, Q.cover)
    add(b === 'K' ? 'Pillowcase K' : 'Pillowcase Std', Q.pillows[b])
  }
  const sleeps = real.reduce((a, b) => a + CAP[b], 0)
  add('Sofa bed set (Q)', Math.min(sofas, Math.ceil(Math.max(0, g - sleeps) / 2)))
  const B = Math.max(1, Math.ceil(Number(u.baths) || 1))
  add('Bath towel', Q.bath * g); add('Washcloth', Q.wash * g)
  add('Hand towel', Q.hand * B); add('Makeup towel', Q.makeup * B); add('Bath mat', Q.mat * B); add('Kitchen towel', Q.kit)
  return { n, guests: g }
}

export const buffer = (v: number) => (v ? v + Math.max(1, Math.ceil(v * 0.10)) : 0)

export type CleanerPull = { hub: string; cleaner: string; units: string[]; inToday: string[]; need: Counts; withBuffer: Counts }
export type PullList = { day: string; cleans: number; cleaners: CleanerPull[]; totals: Counts; hubs: Record<string, { cleans: number; totals: Counts }> }

export function pullList(day: string, units: PullUnit[], Q: PullQty): PullList {
  const by = new Map<string, CleanerPull>()
  const sorted = [...units].sort((a, b) => a.hub.localeCompare(b.hub) || a.cleaner.localeCompare(b.cleaner) || a.unit.localeCompare(b.unit))
  for (const u of sorted) {
    const cleaner = u.cleaner.trim().replace(/\s+/g, ' ') || 'Unassigned'
    const k = u.hub + '\u0000' + cleaner
    const a = by.get(k) || { hub: u.hub, cleaner, units: [], inToday: [], need: {}, withBuffer: {} }
    const { n } = unitNeed(u, Q)
    for (const c of COLS) if (n[c]) a.need[c] = (a.need[c] || 0) + (n[c] as number)
    a.units.push(u.unit)
    if (u.nextArrival === day) a.inToday.push(u.unit)
    by.set(k, a)
  }
  const cleaners = Array.from(by.values())
  const totals: Counts = {}
  const hubs: PullList['hubs'] = {}
  for (const c of cleaners) {
    for (const col of COLS) { const v = buffer(c.need[col] || 0); if (v) c.withBuffer[col] = v }
    const h = hubs[c.hub] || (hubs[c.hub] = { cleans: 0, totals: {} })
    h.cleans += c.units.length
    for (const col of COLS) {
      const v = c.withBuffer[col] || 0
      if (v) { h.totals[col] = (h.totals[col] || 0) + v; totals[col] = (totals[col] || 0) + v }
    }
  }
  return { day, cleans: units.length, cleaners, totals, hubs }
}

/** "K 3 fitted / 5 flat / 3 duvet · Q …" for one count set. */
export function sheetLine(n: Counts, es = false): string {
  const parts: string[] = []
  for (const z of ['K', 'Q', 'F', 'T'] as const) {
    const f = n[`Fitted ${z}` as Col] || 0, fl = n[`Flat ${z}` as Col] || 0, d = n[`Duvet cvr ${z}` as Col] || 0
    if (f || fl || d) parts.push(es ? `${z}: ${f} ajustable / ${fl} plana / ${d} funda nórdica` : `${z}: ${f} fitted / ${fl} flat / ${d} duvet`)
  }
  return parts.join(' · ')
}
export function towelLine(n: Counts, es = false): string {
  const v = (k: Col) => n[k] || 0
  return es
    ? `toallas de baño ${v('Bath towel')}, toallitas ${v('Washcloth')}, de mano ${v('Hand towel')}, desmaquillar ${v('Makeup towel')}, alfombras ${v('Bath mat')}, cocina ${v('Kitchen towel')}`
    : `bath towels ${v('Bath towel')}, washcloths ${v('Washcloth')}, hand ${v('Hand towel')}, makeup ${v('Makeup towel')}, mats ${v('Bath mat')}, kitchen ${v('Kitchen towel')}`
}
export function caseLine(n: Counts, es = false): string {
  const k = n['Pillowcase K'] || 0, st = n['Pillowcase Std'] || 0, so = n['Sofa bed set (Q)'] || 0
  const p: string[] = []
  if (k || st) p.push(es ? `fundas de almohada ${k} K + ${st} estándar` : `pillowcases ${k} K + ${st} std`)
  if (so) p.push(es ? `juegos de sofá cama ${so}` : `sofa bed sets ${so}`)
  return p.join(', ')
}

/** One hub's Slack summary (EN then ES): totals with buffer, then the 5 biggest cleaner lists by units. Names = first names. */
export function hubSlackText(list: PullList, hub: string, link: string | null): string | null {
  const h = list.hubs[hub]
  if (!h || !h.cleans) return null
  const cs = list.cleaners.filter(c => c.hub === hub).sort((a, b) => b.units.length - a.units.length || a.cleaner.localeCompare(b.cleaner))
  const first = (n: string) => n.split(' ')[0].replace(/[<>&`*_~]/g, '')
  const top = cs.slice(0, 5)
  const more = cs.length - top.length
  const clean = (u: string) => u.replace(/[<>&`*_~]/g, '').trim()
  const en = top.map(c => `- ${first(c.cleaner)}: ${c.units.length} clean${c.units.length === 1 ? '' : 's'}${c.inToday.length ? ` (pull first: ${c.inToday.map(clean).join(', ')})` : ''}`)
  const es = top.map(c => `- ${first(c.cleaner)}: ${c.units.length} limpieza${c.units.length === 1 ? '' : 's'}${c.inToday.length ? ` (primero: ${c.inToday.map(clean).join(', ')})` : ''}`)
  const T = h.totals
  return [
    `*${hub.toUpperCase()} linen to pull today* (${h.cleans} departure cleans, +10% buffer):`,
    `Sheets ${sheetLine(T)}; ${caseLine(T)}`, `Towels: ${towelLine(T)}`,
    ...en, ...(more > 0 ? [`+${more} more cleaners.`] : []), ...(link ? [`Per cleaner: ${link}`] : []),
    `ES: *${hub.toUpperCase()} ropa de cama para hoy* (${h.cleans} limpiezas de salida, +10% extra):`,
    `Sábanas ${sheetLine(T, true)}; ${caseLine(T, true)}`, `Toallas: ${towelLine(T, true)}`,
    ...es, ...(more > 0 ? [`+${more} más.`] : []),
  ].join('\n')
}
