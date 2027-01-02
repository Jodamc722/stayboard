// EXPECTED HOURS PER CLEANER (Jon, 2026-12-30 call): "give an indication to Guillermo and Yoslenis that based on the
// hours or the cleans that are scheduled, it should give them how many hours those girls should be working. For the
// day so that they can communicate on the front end." / "that data should be all coming from Eric's app."
//
// Rules (Hazel, 12-30, /mnt/project-files/housekeeping/expected-hours/):
//  1. Source: Eric's DRR kpi-scorecard units[].budgetMinutes only. A unit with no DRR number is MISSING; no fallback.
//  2. Eric's budget is the unit's labor dollars over the rate, LESS 20% (meta.budgetAllow, 0.2). Jon 12-30: the labor
//     dollars already include travel. Expected = budget ÷ (1 − 0.2) = ÷ 0.8, which only undoes that cut; nothing is
//     added on top. The allowance can be overridden in a setting (none is set).
//  3. Departure and turnover cleans only. Inspections, maintenance and supervisor tasks don't count.
//  4. A shared clean splits evenly over the field cleaners on it. Supervisors and people who work off Breezeway
//     are shown on it but never credited.
//  5. A person's day is rounded to the nearest 15 minutes.
// Pure: no imports, so node tests it directly.

export const EXPECTED_HOURS_KEY = 'expected_hours'
export type ExpectedCfg = {
  /** The allowance to add back, 0..0.5. null = Eric's own meta.budgetAllow. */
  allow: number | null
  /** The Slack send to supervisors. Off until Jon has seen the sample. */
  send: boolean
  /** The "Expected time" block in each departure clean's Breezeway description. Off until Jon has seen the sample. */
  taskLine: boolean
  /** Cleans first (Jon 12-30, Hazel's rules): the Scheduler's staffing line + same-day turns first. Off until Jon OKs it. */
  cleansFirst: boolean
  /** County pay per hour for the "est." dollars (Hazel 12-30, from the P&L table). null = not confirmed, no dollars shown. */
  rates: Record<string, number | null>
}
export const DEFAULT_RATES: Record<string, number | null> = { Miami: 21.23, Broward: 20.76, North: null }
/** A listing a departure clean can be priced on: any status but inactive/disabled/archived/deleted. Combined "Full"
 *  lock-off listings count (Hazel 12-30), unlike the calendar's live list. */
export function isWorkListing(status: unknown): boolean {
  return ['inactive', 'disabled', 'archived', 'deleted'].indexOf(String(status ?? '').toLowerCase()) < 0
}
export function readExpectedCfg(raw: any): ExpectedCfg {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const a = Number(v.allow)
  const rates: Record<string, number | null> = { ...DEFAULT_RATES }
  const vr = v.rates && typeof v.rates === 'object' ? v.rates : {}
  for (const m of Object.keys(DEFAULT_RATES)) if (m in vr) { const n = Number(vr[m]); rates[m] = vr[m] != null && Number.isFinite(n) && n > 0 && n < 100 ? n : null }
  return { allow: v.allow != null && Number.isFinite(a) && a >= 0 && a <= 0.5 ? a : null, send: v.send === true, taskLine: v.taskLine === true, cleansFirst: v.cleansFirst === true, rates }
}
/** Estimated labor dollars for expected minutes at a county rate; null when the rate isn't set. Whole dollars. */
export const dollars = (expectedMin: number, rate: number | null | undefined) => (rate != null && rate > 0 ? Math.round((expectedMin / 60) * rate) : null)

/** The allowance in use: the setting's, else Eric's meta.budgetAllow, else 0.2 (Eric's guide). Never outside 0..0.5. */
export function allowOf(cfg: ExpectedCfg, drrMeta: any): number {
  if (cfg.allow != null) return cfg.allow
  const m = Number(drrMeta?.budgetAllow)
  return Number.isFinite(m) && m >= 0 && m <= 0.5 ? m : 0.2
}

/**
 * Who is never credited. Supervisors are stored by first name, so a first-name match counts for them. The
 * outsideBreezeway / excludeStaff lists match on the full name only (Hazel 12-30: a list entry "George" must not drop
 * every other George who cleans). `full(a, b)` is the full-name matcher (lib/person-name nameMatches).
 */
export function notFieldOf(skip: { sup: string[]; list: string[] }, full: (a: string, b: string) => boolean): (name: string) => boolean {
  const low = (x: string) => x.trim().toLowerCase().replace(/\s+/g, ' ')
  const first = (x: string) => low(x).split(' ')[0]
  return (name: string) => {
    const n = low(name)
    if (!n) return false
    if (skip.sup.some(x => x.trim() && first(name) === first(x))) return true
    return skip.list.some(x => { const e = low(x); if (!e) return false; return e.includes(' ') ? full(name, x) : n === e })
  }
}

/** Cleaning minutes → expected minutes on the clock: ÷ (1 − allowance). */
export const withAllow = (min: number, allow: number) => min / (1 - allow)
/** Nearest 15 minutes. */
export const round15 = (min: number) => Math.round(min / 15) * 15
/** "6 h 45 m", "3 h", "45 m". */
export function hm(min: number): string {
  const m = Math.max(0, Math.round(min))
  const h = Math.floor(m / 60), r = m % 60
  return h && r ? `${h} h ${r} m` : h ? `${h} h` : `${r} m`
}
/** "1h21" for a unit's cleaning time, the way Hazel's sample writes it. */
export function short(min: number): string {
  const m = Math.max(0, Math.round(min))
  return Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0')
}

export type EhCard = { id: string; unit: string; listingId: string | null; kind: string; done: boolean; assignees: string[]; linked?: boolean }
export type EhClean = { id: string; unit: string; min: number | null; share: number; done: boolean; held?: string; dup?: boolean; est?: boolean; estFrom?: string }
export type EhPerson = { name: string; cleans: EhClean[]; cleanMin: number; expectedMin: number }
export type EhDay = {
  allow: number
  people: EhPerson[]
  unassigned: { cleans: EhClean[]; cleanMin: number; expectedMin: number }
  /** Departure cleans with no DRR number (shown, never guessed). */
  missing: { id: string; unit: string }[]
  /** Every departure clean has a field cleaner. */
  complete: boolean
  total: { cleans: number; cleanMin: number; expectedMin: number }
  /** Extra departure cleans on a unit that already has one that day (left out of every count; Bree 12-30). */
  dups: { id: string; unit: string; listingId: string; keptId: string }[]
}

// ---- LOCK-OFFS (Hazel 12-30: Arya 1705 2BR departed and a stray clean on its part 1705/1 doubled the turn) ------------
/** The name a combined unit and its parts share: "Arya 1705 - 2BR" and "Arya 1002 Full - 2BR" → "arya 1705" / "arya 1002". */
const loBase = (name: string) => String(name || '').split(/\s*-\s+/)[0].replace(/\bfull\b/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
/** A part's parent base: "Arya 1705/1 - Suite" or "Arya 1002-1 - Studio" → "arya 1705" / "arya 1002". Capri 109/110 is not a part. */
const loPartOf = (name: string): string | null => { const m = loBase(name).match(/^(.*\d{2,})\s*[\/-]\s*(\d)$/); return m ? m[1].trim() : null }
/** listingId of a lock-off part → listingId of its combined listing (only when exactly one combined listing has that base). */
export function lockOffParents(units: { listingId: string; unit: string }[]): Record<string, string> {
  const byBase = new Map<string, string[]>()
  for (const u of units) { if (loPartOf(u.unit)) continue; const b = loBase(u.unit); byBase.set(b, [...(byBase.get(b) || []), u.listingId]) }
  const out: Record<string, string> = {}
  for (const u of units) { const p = loPartOf(u.unit); const c = p ? byBase.get(p) : undefined; if (c && c.length === 1 && c[0] !== u.listingId) out[u.listingId] = c[0] }
  // SLASH PAIRS (Hazel 12-30: Capri 109/110, 115/116): "Capri 109/110" is the two rooms "Capri 109" and "Capri 110" booked
  // as one. Each room listing is a part of the pair, when exactly one listing has that room's name.
  for (const u of units) {
    const m = loBase(u.unit).match(/^(.*?)(\d{2,})\/(\d{2,})$/)
    if (!m) continue
    for (const room of [m[1] + m[2], m[1] + m[3]]) {
      const c = byBase.get(room.replace(/\s+/g, ' ').trim())
      if (c && c.length === 1 && c[0] !== u.listingId && !out[c[0]]) out[c[0]] = u.listingId
    }
  }
  return out
}
/** Eric's minutes for a combined listing he has no time for (Nico/Hazel 12-30: "Arya 1418 Full" has none, its two sides do):
 *  the sum of its parts' minutes, only when every part has one. A listing with its own time keeps it. */
export function withCombinedMinutes(parentOf: Record<string, string>, direct: (lid: string) => number | null): ((lid: string) => number | null) & { estimated: (lid: string) => boolean } {
  const parts = new Map<string, string[]>()
  for (const [part, par] of Object.entries(parentOf)) parts.set(par, [...(parts.get(par) || []), part])
  const sum = (lid: string): number | null => {
    const ps = parts.get(lid)
    if (!ps || ps.length < 2) return null
    let t = 0
    for (const p of ps) { const m = direct(p); if (m == null) return null; t += m }
    return t
  }
  const f = ((lid: string) => { const own = direct(lid); return own != null ? own : sum(lid) }) as ((lid: string) => number | null) & { estimated: (lid: string) => boolean }
  /** True when the time is our sides-added estimate (Hazel 12-30: label it, keep it out of Breezeway and over-hours alerts). */
  f.estimated = (lid: string) => direct(lid) == null && sum(lid) != null
  return f
}
/** Same-size fallback (Jon 1-2: "use intuition... make an assumption", never 0). For a unit with no time of its own, the
 *  median minutes of comparable units that have one, in this order: same building + bedrooms, same market + bedrooms,
 *  anywhere + bedrooms. Bedrooms come from Guesty, else the name ("Studio", "Suite", "1BR", "2br"). A unit whose size is
 *  unknown takes its market's median over every size, then everyone's. */
export function bedroomsFromName(name: string): number | null {
  const s = String(name || '').toLowerCase()
  if (/\b(studio|suite)\b/.test(s)) return 0
  const m = s.match(/\b(\d)\s*-?\s*(br|bd|bed|bedroom)s?\b/)
  return m ? Number(m[1]) : null
}
export function sameSizeMinutes(units: { listingId: string; building: string; bedrooms: number | null; market?: string; unit?: string }[], minOf: (lid: string) => number | null): Map<string, { min: number; from: string }> {
  const med = (g: number[]) => { const s = [...g].sort((a, b) => a - b); const i = Math.floor(s.length / 2); return s.length % 2 ? s[i] : Math.round((s[i - 1] + s[i]) / 2) }
  const bedsOf = (u: { bedrooms: number | null; unit?: string }) => (u.bedrooms != null ? u.bedrooms : bedroomsFromName(u.unit || ''))
  const size = (b: number) => (b === 0 ? 'studio' : b + 'BR')
  const groups = new Map<string, number[]>()
  const add = (k: string, m: number) => groups.set(k, [...(groups.get(k) || []), m])
  for (const u of units) {
    const m = minOf(u.listingId); if (m == null || !(m > 0)) continue
    const b = bedsOf(u), mk = (u.market || '').toLowerCase()
    if (b != null) { if (u.building && u.building !== 'Other') add('b|' + u.building.toLowerCase() + '|' + b, m); if (mk) add('m|' + mk + '|' + b, m); add('a|' + b, m) }
    if (mk) add('mk|' + mk, m)
    add('all', m)
  }
  const out = new Map<string, { min: number; from: string }>()
  for (const u of units) {
    if (minOf(u.listingId) != null) continue
    const b = bedsOf(u), mk = (u.market || '').toLowerCase()
    const tries: [string, string][] = b != null
      ? [['b|' + (u.building || '').toLowerCase() + '|' + b, 'same size at ' + u.building], ['m|' + mk + '|' + b, 'same size in ' + (u.market || 'the market')], ['a|' + b, 'same size, all markets']]
      : [['mk|' + mk, 'typical unit in ' + (u.market || 'the market')], ['all', 'typical unit, all markets']]
    for (const [k, label] of tries) {
      if (k.startsWith('b||') || k.startsWith('b|other|') || (k.startsWith('m||') || k.startsWith('mk|') && !mk)) continue
      const g = groups.get(k); if (!g || !g.length) continue
      out.set(u.listingId, { min: med(g), from: label + ' (' + (b != null ? size(b) + ', ' : '') + g.length + ' unit' + (g.length === 1 ? '' : 's') + ')' })
      break
    }
  }
  return out
}
/** ASSUMED UNITS (Jon 1-2 "notify me"): the first day each unit got an assumed time. The morning "Needs you" list names
 *  only units first seen since the last list, so a unit is raised once, not daily. A unit that gets Eric's own time drops
 *  out; if it loses it again later it is raised again. Pure: the store is app_settings eh_assumed_units. */
export const EH_ASSUMED_KEY = 'eh_assumed_units'
export type AssumedUnit = { unit: string; from: string; firstSeen: string }
export function mergeAssumed(prev: unknown, now: { listingId: string; unit: string; from: string }[], day: string): { units: Record<string, AssumedUnit>; added: string[] } {
  const old: Record<string, AssumedUnit> = prev && typeof prev === 'object' && (prev as any).units && typeof (prev as any).units === 'object' ? (prev as any).units : {}
  const units: Record<string, AssumedUnit> = {}, added: string[] = []
  for (const n of now) {
    if (!n.listingId) continue
    const o = old[n.listingId]
    units[n.listingId] = o && typeof o.firstSeen === 'string' ? { unit: n.unit, from: n.from, firstSeen: o.firstSeen } : { unit: n.unit, from: n.from, firstSeen: day }
    if (!o) added.push(n.listingId)
  }
  return { units, added }
}
/** When the combined listing departs that day, a departure clean on one of its parts with no booking of its own is the same
 *  turn: it leaves the counts (shown as a possible duplicate) and its people join the combined clean, so the hours split. */
export function foldLockOffs(cards: EhCard[], parentOf: Record<string, string>): { cards: EhCard[]; dups: { id: string; unit: string; listingId: string; keptId: string }[] } {
  const parentCard = new Map<string, EhCard>()
  for (const c of cards) if (c.kind === 'departures' && c.listingId && !parentOf[c.listingId] && !parentCard.has(c.listingId)) parentCard.set(c.listingId, c)
  const extra = new Map<string, string[]>()
  const keep: EhCard[] = [], dups: { id: string; unit: string; listingId: string; keptId: string }[] = []
  for (const c of cards) {
    const par = c.kind === 'departures' && c.listingId ? parentOf[c.listingId] : undefined
    const pc = par ? parentCard.get(par) : undefined
    if (pc && !c.linked) { dups.push({ id: c.id, unit: c.unit, listingId: c.listingId as string, keptId: pc.id }); extra.set(pc.id, [...(extra.get(pc.id) || []), ...c.assignees]); continue }
    keep.push(c)
  }
  const out = keep.map(c => { const x = extra.get(c.id); if (!x) return c; const seen = new Set(c.assignees.map(a => a.trim().toLowerCase())); return { ...c, assignees: [...c.assignees, ...x.filter(a => a && !seen.has(a.trim().toLowerCase()) && (seen.add(a.trim().toLowerCase()), true))] } })
  return { cards: out, dups }
}

/** One departure clean per unit per day (Bree 12-30, Rustic 5: two live cleans for one booking after an extension).
 *  Keeps the one with someone on it, then the finished one, then the older task id; the rest are returned as extras. */
export function dedupeDepartures(cards: EhCard[]): { keep: EhCard[]; dups: { id: string; unit: string; listingId: string; keptId: string }[] } {
  const rank = (c: EhCard) => [c.assignees.some(a => String(a || '').trim()) ? 0 : 1, c.done ? 0 : 1, Number(c.id) || Infinity]
  const best = new Map<string, EhCard>()
  for (const c of cards) {
    if (c.kind !== 'departures' || !c.listingId) continue
    const b = best.get(c.listingId)
    if (!b) { best.set(c.listingId, c); continue }
    const x = rank(c), y = rank(b), i = x.findIndex((v, k) => v !== y[k])
    if (i >= 0 && x[i] < y[i]) best.set(c.listingId, c)
  }
  const keep: EhCard[] = [], dups: { id: string; unit: string; listingId: string; keptId: string }[] = []
  for (const c of cards) {
    const b = c.kind === 'departures' && c.listingId ? best.get(c.listingId) : undefined
    if (b && b !== c) dups.push({ id: c.id, unit: c.unit, listingId: c.listingId as string, keptId: b.id })
    else keep.push(c)
  }
  return { keep, dups }
}

/**
 * The day per cleaner. `unitMin(listingId, unit)` = Eric's budget minutes for that unit, or null. `notField(name)` =
 * a supervisor, office person or off-Breezeway worker (shown on the task, never credited).
 */
export function expectedDay(cards0: EhCard[], unitMin: (listingId: string | null, unit: string) => number | null, notField: (name: string) => boolean, allow: number, parentOf: Record<string, string> = {}): EhDay {
  const lo = foldLockOffs(cards0, parentOf)
  const cards = lo.cards
  const by = new Map<string, EhPerson>()
  const un: EhClean[] = []
  const missing: { id: string; unit: string }[] = []
  let total = 0, n = 0
  const dd = dedupeDepartures(cards)
  const keep = dd.keep, dups = [...dd.dups, ...lo.dups]
  const dupOf = new Set(dups.map(d => d.keptId))
  for (const c of keep) {
    if (c.kind !== 'departures') continue
    n++
    const min = unitMin(c.listingId, c.unit)
    if (min == null) missing.push({ id: c.id, unit: c.unit })
    const seen = new Set<string>()
    const field = c.assignees.map(a => String(a || '').trim()).filter(a => a && !notField(a) && !seen.has(a) && (seen.add(a), true))
    if (min != null) total += min
    // Hazel 12-30: a clean held only by a supervisor reads "on supervisor (name)", not open; one unit with two
    // departure cleans on the day is counted once and flagged as a possible duplicate (Bree 12-30), so someone deletes the extra.
    const held = c.assignees.map(a => String(a || '').trim()).filter(Boolean)[0]
    const dup = dupOf.has(c.id)
    if (!field.length) { un.push({ id: c.id, unit: c.unit, min, share: 1, done: c.done, ...(held ? { held } : {}), ...(dup ? { dup } : {}) }); continue }
    for (const p of field) {
      const r = by.get(p) || { name: p, cleans: [], cleanMin: 0, expectedMin: 0 }
      const share = 1 / field.length
      r.cleans.push({ id: c.id, unit: c.unit, min, share, done: c.done, ...(dup ? { dup } : {}) })
      if (min != null) r.cleanMin += min * share
      by.set(p, r)
    }
  }
  const people = Array.from(by.values()).map(p => ({ ...p, cleanMin: Math.round(p.cleanMin), expectedMin: round15(withAllow(p.cleanMin, allow)) }))
    .sort((a, b) => b.expectedMin - a.expectedMin || a.name.localeCompare(b.name))
  const unMin = un.reduce((t, c) => t + (c.min || 0), 0)
  return {
    allow, people, missing, complete: un.length === 0,
    unassigned: { cleans: un, cleanMin: Math.round(unMin), expectedMin: round15(withAllow(unMin, allow)) },
    total: { cleans: n, cleanMin: Math.round(total), expectedMin: round15(withAllow(total, allow)) },
    dups,
  }
}

/** The supervisor's Slack line, English then Spanish (one message). `link` is the page. Names are first names only. */
export function slackText(d: EhDay, o: { market: string; dateLabelEn: string; dateLabelEs: string; link: string; agent: string }): string {
  const first = (s: string) => s.split(/\s+/)[0]
  const list = d.people.map(p => `${first(p.name)} ${hm(p.expectedMin)}`).join(', ') || 'nobody assigned yet'
  const listEs = d.people.map(p => `${first(p.name)} ${hm(p.expectedMin)}`).join(', ') || 'nadie asignado todavía'
  const unEn = d.unassigned.cleans.length ? ` Not assigned: ${d.unassigned.cleans.length} clean${d.unassigned.cleans.length === 1 ? '' : 's'}, ${hm(d.unassigned.expectedMin)}.` : ''
  const unEs = d.unassigned.cleans.length ? ` Sin asignar: ${d.unassigned.cleans.length} limpieza${d.unassigned.cleans.length === 1 ? '' : 's'}, ${hm(d.unassigned.expectedMin)}.` : ''
  return `Jon's AI assistant (${o.agent}): Expected hours, ${o.dateLabelEn}, ${o.market}: ${list}.${unEn} Each unit's time: ${o.link}\n` +
    `Horas esperadas, ${o.dateLabelEs}, ${o.market}: ${listEs}.${unEs} Tiempo por unidad: ${o.link}`
}

/** Has anyone's expected day moved by 30 minutes or more since the last post (new or dropped people included)? */
export function movedEnough(prev: Record<string, number>, d: EhDay, minMove = 30): boolean {
  const now: Record<string, number> = {}
  for (const p of d.people) now[p.name] = p.expectedMin
  now['__unassigned'] = d.unassigned.expectedMin
  const keys = Array.from(new Set(Object.keys(prev).concat(Object.keys(now))))
  for (const k of keys) if (Math.abs((now[k] || 0) - (prev[k] || 0)) >= minMove) return true
  return false
}

// ---- FIELD RUN (Jon 12-30 "This is great, build it"; Bree's spec team-briefs/expected-hours/spec.md) ---------------
// Time only in the brief: no dollars, no over/under, no red or amber. The brief names a cleaner by first name, so a chip
// is shown only when exactly one credited person on the day has that first name.
const firstTok = (n: string) => String(n || '').trim().split(/\s+/)[0].toLowerCase()
/** Expected minutes for the brief's cleaner (first name), or null when no one or more than one person matches. */
export function personMinFor(firstName: string, people: EhPerson[]): number | null {
  const f = firstTok(firstName)
  if (!f) return null
  const hit = people.filter(p => firstTok(p.name) === f)
  return hit.length === 1 ? hit[0].expectedMin : null
}
/** One clean row's expected minutes: Eric's unit minutes with the allowance, split over the field people on it (not rounded to 15). */
export function rowMinFor(listingId: string, assignees: string[], unitMin: Record<string, number>, allow: number, notField: (n: string) => boolean): number | null {
  const m = unitMin[listingId]
  if (m == null) return null
  const field = assignees.map(a => String(a || '').trim()).filter(a => a && !/UNASSIGNED/i.test(a) && !notField(a))
  return Math.round(withAllow(m, allow) / Math.max(1, field.length))
}
/** The cleans nobody holds: "about X", rounded to 15. Units with no DRR time add nothing. */
export function unassignedMinFor(listingIds: string[], unitMin: Record<string, number>, allow: number): number {
  let t = 0
  for (const l of listingIds) t += unitMin[l] ?? 0
  return round15(withAllow(t, allow))
}
/** The brief's total line across its market days (Broward = Broward + North): expected time and credited housekeepers. */
export function briefTotals(days: EhDay[]): { expectedMin: number; people: number; noTime: number } {
  const names = new Set<string>()
  let t = 0, noTime = 0
  for (const d of days) { t += d.total.expectedMin; noTime += d.missing.length; for (const p of d.people) names.add(p.name.toLowerCase()) }
  return { expectedMin: t, people: names.size, noTime }
}
/** Which expected-hours markets a Field Run covers. */
export const briefMarkets = (market: string): string[] => (market === 'Broward' ? ['Broward', 'North'] : [market])

// ---- BREEZEWAY TASK BLOCK (Jon 12-30: "the expected hours to clean that unit in the actual Breezeway task") -----------
// Its own envelope, so it is REPLACED on every write and never stacks; everything else in the description is kept.
// English then Spanish on each line, plain words for the crew, no codes.
export const ET_OPEN = '[EXPECTED TIME]', ET_CLOSE = '[/EXPECTED TIME]'
const ET_RE = /\s*\[EXPECTED TIME\][\s\S]*?\[\/EXPECTED TIME\]\s*/g
/** The block for one clean: Eric's unit minutes `min`, the allowance, and how many field people share it. */
export function expectedTaskBlock(min: number, allow: number, people: number): string {
  const n = Math.max(1, Math.min(3, Math.round(people) || 1))
  // One number only (Jon 12-30): Eric's time ÷ 0.8 already includes travel, so no "cleaning + travel" split is shown.
  const exp = Math.round(withAllow(min, allow))
  const lines = [
    `Expected time / Tiempo esperado: ${hm(exp)}`,
    ...(n > 1 ? [`Shared by ${n}: ${hm(exp / n)} each / Compartida entre ${n}: ${hm(exp / n)} cada una`] : []),
    'Start the task when you arrive and finish it when you leave. / Inicie la tarea al llegar y termínela al salir.',
  ]
  return ET_OPEN + '\n' + lines.join('\n') + '\n' + ET_CLOSE
}
/** The description with our block replaced (or removed when `block` is null). Text outside the envelope is untouched. */
export function withExpectedBlock(desc: unknown, block: string | null): string {
  const base = String(desc ?? '').replace(ET_RE, '\n\n').trim()
  return block ? (base ? base + '\n\n' : '') + block : base
}
/** Task id → { min, people } for every open departure clean on the day that has a DRR time (dedupe already applied). */
export function taskPlan(d: EhDay): Record<string, { min: number; people: number }> {
  const out: Record<string, { min: number; people: number }> = {}
  // Hazel 12-30: a sides-added estimate is ours, not Eric's, so it never goes into a Breezeway task.
  for (const p of d.people) for (const c of p.cleans) if (!c.done && c.min != null && !c.est) out[c.id] = { min: c.min, people: Math.round(1 / (c.share || 1)) }
  for (const c of d.unassigned.cleans) if (!c.done && c.min != null && !c.est) out[c.id] = { min: c.min, people: 1 }
  return out
}

// ---- CLEANS FIRST (Jon 12-30: turns are the number one priority every morning; rules Hazel 12-30) ------------------
// One staffing line per market: the day's departure cleans and same-day turns (this same calc, vendor buildings left
// out) against the scheduled Homebase hours of field cleaners only. Time only: no names, no dollars, never "over".

/** Minutes between a shift's start and end (0 when either is missing or the order is wrong). */
export function shiftMinutes(startAt: string | null | undefined, endAt: string | null | undefined): number {
  const a = Date.parse(String(startAt || '')), b = Date.parse(String(endAt || ''))
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? Math.round((b - a) / 60000) : 0
}

/** Which market a shift person works: where most of their departure cleans that day are, else their roster area. */
export function shiftMarket(cleansIn: Record<string, number>, area: string | null | undefined): string | null {
  const best = Object.entries(cleansIn).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
  if (best.length && (best.length === 1 || best[0][1] > best[1][1])) return best[0][0]
  const s = String(area || '').toLowerCase()
  if (/miami/.test(s)) return 'Miami'
  if (/north|palm|boynton|capri|lucerne|emirates/.test(s)) return 'North'
  if (/broward|lauderdale|hollywood|pompano|dania|hallandale/.test(s)) return 'Broward'
  return best.length ? best[0][0] : null
}

export type StaffingLine = { expectedH: number; shiftH: number; gapH: number; short: boolean; heads: number; noTime: number; en: string; es: string }
// 15-minute steps, the same as "Total hours allocated" (Bree 12-30: 0.5 h steps made Broward 38.5 + North 4 = 42.5 h read
// against a 42 h total). Whole hours print as "34 h", others as "38 h 15 m" (hm).
const half = (min: number) => round15(min) / 60
const hh = (h: number) => (h > 0 ? hm(h * 60) : '0 h')
/** Hazel's line. Each side in 15-minute steps; short when the gap is 1 h or more, counting 8 h per cleaner. */
export function staffingLine(x: { expectedMin: number; shiftMin: number; noTime: number }, label: { en: string; es: string } = { en: 'Turns today', es: 'Limpiezas hoy' }, perHeadH = 8): StaffingLine {
  const expectedH = half(x.expectedMin), shiftH = half(x.shiftMin)
  const gapH = Math.max(0, expectedH - shiftH)
  const short = gapH >= 1
  const heads = short ? Math.ceil(gapH / perHeadH) : 0
  const miss = x.noTime > 0 ? x.noTime : 0
  const en = `${label.en}: ${hh(expectedH)} expected · ${hh(shiftH)} on shift · ${short ? `short about ${hh(gapH)} (${heads} more ${heads === 1 ? 'cleaner' : 'cleaners'})` : 'covered'}${miss ? ` · ${miss} ${miss === 1 ? 'clean' : 'cleans'} missing time` : ''}`
  const es = `${label.es}: ${hh(expectedH)} esperadas · ${hh(shiftH)} en turno · ${short ? `faltan unas ${hh(gapH)} (${heads} ${heads === 1 ? 'persona más' : 'personas más'})` : 'cubierto'}${miss ? ` · ${miss} ${miss === 1 ? 'limpieza sin tiempo' : 'limpiezas sin tiempo'}` : ''}`
  return { expectedH, shiftH, gapH, short, heads, noTime: miss, en, es }
}

/** Board order (Hazel 12-30): (a) same-day turns, earliest next check-in first; (b) other departure cleans. Unassigned
 *  lead inside each group, cleans moved off the day trail. Stable: ties keep the order they came in. */
export function turnsFirst<T>(list: T[], f: { turn: (x: T) => boolean; checkIn: (x: T) => string | null | undefined; unassigned: (x: T) => boolean; moved: (x: T) => boolean }): T[] {
  const ci = (x: T) => (/^\d{1,2}:\d{2}/.test(String(f.checkIn(x) || '')) ? String(f.checkIn(x)).padStart(5, '0') : '16:00')
  const key = (x: T): [number, number, string, number] => [f.moved(x) ? 1 : 0, f.turn(x) ? 0 : 1, f.turn(x) ? ci(x) : '', f.unassigned(x) ? 0 : 1]
  return list.map((x, i) => ({ x, i, k: key(x) })).sort((a, b) => {
    for (let j = 0; j < 4; j++) { const p = a.k[j], q = b.k[j]; if (p !== q) return p < q ? -1 : 1 }
    return a.i - b.i
  }).map(r => r.x)
}

/** Mixed task lists (Hazel 12-30): urgent/safety keep their own flag on top, then (a) same-day turns, (b) other
 *  departures, (c) Ready Checks / inspections for today's arrivals, (d) everything else. Lower = sooner. */
export function cleansFirstRank(t: { urgent?: boolean; kind: string; sameDayTurn?: boolean; arrivalToday?: boolean }): number {
  if (t.urgent) return 0
  if (t.kind === 'departures') return t.sameDayTurn ? 1 : 2
  if (t.kind === 'inspections' && t.arrivalToday) return 3
  return 4
}

// ---- FIELD RUN COUNTS (Bree 12-31) -------------------------------------------------------------------------------------
/** Lock-off parts folded into their combined clean that day (Arya 1002-1 and 1002-2 under Arya 1002 Full): listingId of
 *  the part → the combined unit it is counted in. A same-unit duplicate (kept and extra on one unit) is not a fold. */
export function foldedParts(dups: { id: string; unit: string; listingId: string; keptId: string }[], kept: { id: string; unit: string }[]): Map<string, string> {
  const unitOf = new Map(kept.map(c => [c.id, c.unit]))
  const out = new Map<string, string>()
  for (const d of dups) { const u = unitOf.get(d.keptId); if (u && u !== d.unit && d.listingId) out.set(d.listingId, u) }
  return out
}
/** A person's expected-hours chip: none when nothing they hold has a time (Bree 12-31: never "0 m expected"). */
export const chipMin = (m: number | null): number | null => (m != null && m > 0 ? m : null)
