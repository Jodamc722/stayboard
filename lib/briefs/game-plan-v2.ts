// MORNING GAME PLAN v2 — phone-first (Jon, 2026-12-11: the 239 layout "sucks, not useful, hard to see"). Same data
// as 239; only the layout and the wording change. Spec: /mnt/project-files/team-briefs/game-plan-v2-spec.md
// (Team Briefs + Marketing's fixes + Hospitality's wording). Scannable on a phone in 30 seconds:
//   black masthead (market, day, 3 tiles) → DO FIRST (3 cards) → FROM YESTERDAY → WHO GOES WHERE (a card per person,
//   numbered chips) → COMING UP → one-line footer with the live board.
// Pure and import-free so node tests can load it (lib/__tests__/game-plan-v2.test.mjs). Text arrives already
// cleaned by the caller (cleanText + the door-code mask); this module only escapes it.

export type Tone = 'red' | 'blue' | 'amber'
export type DoFirst = { unit: string; action: string; who?: string; time?: string; tone: Tone; safety?: boolean }
export type Chip = { label: string; hot?: boolean; first?: boolean }
export type PersonCard = { name: string; role: string; chips: Chip[]; more?: number; note?: string }
export type OneLine = { lead: string; text: string; who?: string }
export type PlanModel = {
  market: string
  dayEs: string; dayEn: string
  tiles: { fixToday: number; hot: number; cleans: number; unassigned: number }
  doFirst: DoFirst[]
  yesterday: OneLine[]
  team: PersonCard[]
  coming: OneLine[]
  boardUrl: string
}

const C = {
  ink: '#101828', body: '#344054', muted: '#667085', line: '#EAECF0', page: '#EFEDE8', gold: '#D2B077',
  red: '#B42318', redBg: '#FEE4E2', amber: '#B54708', amberBg: '#FEF0C7', green: '#067647', greenBg: '#DCFAE6', blue: '#175CD3', grey: '#EAECF0',
}
const FONT = '-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif'

/** At most `n` words; a cut line ends with "…". */
export function short(s: string, n = 8): string {
  const w = String(s || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  return w.length <= n ? w.join(' ') : w.slice(0, n).join(' ').replace(/[,;:.\-–—]+$/, '') + '…'
}

/** DO FIRST: at most `cap`, one card per unit, red (safety / arrival at risk) before blue (owner, VIP) before amber. */
export function pickDoFirst(cands: DoFirst[], cap = 3): DoFirst[] {
  const out: DoFirst[] = []
  const seen = new Set<string>()
  for (const c of cands) {
    const k = c.unit.toLowerCase()
    if (!k || seen.has(k)) continue
    seen.add(k); out.push(c)
    if (out.length >= cap) break
  }
  return out
}

/** Units named in DO FIRST, lower case, split on "+" and "," so "Rustic 9 + Rustic 21" names both. */
export function doFirstUnits(d: DoFirst[]): Set<string> {
  const s = new Set<string>()
  for (const x of d) for (const p of x.unit.split(/\s*[+,]\s*/)) if (p.trim()) s.add(p.trim().toLowerCase())
  return s
}

/** Chips for one person: DO FIRST stops first, then ⚡, then the rest, in the given order; `cap` shown. */
export function chipsOf(stops: { unit: string; hot?: boolean }[], firstUnits: Set<string>, cap = 5): { chips: Chip[]; more: number } {
  const seen = new Set<string>()
  const all: Chip[] = []
  for (const s of stops) {
    const k = s.unit.toLowerCase()
    if (!k || seen.has(k)) continue
    seen.add(k)
    all.push({ label: s.unit, hot: !!s.hot, first: firstUnits.has(k) })
  }
  const rank = (c: Chip) => c.first ? 0 : c.hot ? 1 : 2
  const sorted = all.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map(x => x.c)
  return { chips: sorted.slice(0, cap), more: Math.max(0, sorted.length - cap) }
}

/** The subject: Plan · Market · Fri 11 · 9 ⚡ · Eden 1103 */
export function planSubject(m: Pick<PlanModel, 'market' | 'tiles' | 'doFirst'>, weekdayDay: string): string {
  return ['Plan', m.market, weekdayDay, `${m.tiles.hot} ⚡`, m.doFirst[0]?.unit || ''].filter(Boolean).join(' · ')
}

export function renderPlan(m: PlanModel, esc: (s: string) => string): string {
  const label = (txt: string) => `<tr><td style="padding:16px 2px 8px;font-size:12px;font-weight:800;letter-spacing:.1em;color:#475467">${txt}</td></tr>`
  const tile = (n: number, l1: string, l2: string, bg: string, fg: string) =>
    `<td width="33%" style="padding:3px"><table width="100%" cellspacing="0" cellpadding="0" style="background:${bg};border-radius:10px"><tr><td style="padding:10px 6px;text-align:center;color:${fg}"><div style="font-size:30px;font-weight:800;line-height:1">${n}</div><div style="font-size:12px;font-weight:700;margin-top:4px">${l1}<br>${l2}</div></td></tr></table></td>`
  const t = m.tiles
  const cleansBad = t.unassigned > 0
  const tiles = `<table width="100%" cellspacing="0" cellpadding="0" style="margin-top:10px"><tr>`
    + tile(t.fixToday, 'arreglar hoy', 'fix today', C.redBg, C.red)
    + tile(t.hot, '⚡ sale y entra', 'out &amp; in today', C.amberBg, C.amber)
    + tile(t.cleans, cleansBad ? `${t.unassigned} sin asignar` : 'limpiezas', cleansBad ? `${t.unassigned} no cleaner` : 'cleans', cleansBad ? C.redBg : C.greenBg, cleansBad ? C.red : C.green)
    + `</tr></table>`
  const masthead = `<tr><td style="padding:4px 2px 6px;font-size:11px;font-weight:800;letter-spacing:.1em;color:${C.gold}">MORNING GAME PLAN · PLAN DE LA MAÑANA</td></tr>`
    + `<tr><td style="background:#000;border-radius:12px;padding:14px 12px 12px"><div style="font-size:26px;font-weight:800;color:#fff">${esc(m.market)}</div><div style="font-size:15px;color:#D0D5DD;margin-top:2px">${esc(m.dayEs)} / ${esc(m.dayEn)} · Plan de la mañana / Morning plan</div>${tiles}</td></tr>`

  const bar = (tone: Tone) => tone === 'red' ? C.red : tone === 'blue' ? C.blue : C.amber
  const doFirst = m.doFirst.length
    ? label('🔴 PRIMERO · DO FIRST') + m.doFirst.map((d, i) => `<tr><td style="padding:0 0 8px"><table width="100%" cellspacing="0" cellpadding="0" style="border-left:6px solid ${bar(d.tone)};background:#fff;border-radius:8px"><tr><td style="padding:10px 12px">`
      + `<div style="font-size:18px;font-weight:800;color:${C.ink}">${i + 1}. ${d.safety ? '⚠️ ' : ''}${esc(d.unit)}</div>`
      + `<div style="font-size:15px;color:${C.body};margin-top:2px;line-height:1.35">${esc(d.action)}</div>`
      + (d.who || d.time ? `<div style="font-size:14px;font-weight:700;color:${bar(d.tone)};margin-top:4px">→ ${esc([d.who, d.time].filter(Boolean).join(' · '))}</div>` : '')
      + `</td></tr></table></td></tr>`).join('')
    : label('🟢 PRIMERO · DO FIRST') + `<tr><td style="background:#fff;border-radius:8px;padding:10px 12px;font-size:15px;color:${C.green};font-weight:700">Nada urgente. / Nothing urgent. Run the list.</td></tr>`

  const lines = (xs: OneLine[]) => `<tr><td style="background:#fff;border-radius:8px;padding:4px 12px">` + xs.map((x, i) => `<div style="font-size:15px;color:${C.ink};padding:7px 0;${i ? `border-top:1px solid ${C.line}` : ''}"><b>${esc(x.lead)}</b> · ${esc(x.text)}${x.who ? ` <span style="color:${C.blue};font-weight:700">→ ${esc(x.who)}</span>` : ''}</div>`).join('') + `</td></tr>`
  const yesterday = m.yesterday.length ? label('🕘 DE AYER · FROM YESTERDAY') + lines(m.yesterday) : ''

  const chip = (c: Chip, n: number) => {
    const [bg, fg] = c.first ? [C.redBg, C.red] : c.hot ? [C.amberBg, C.amber] : [C.grey, C.ink]
    return `<span style="display:inline-block;margin:0 4px 6px 0;padding:6px 10px;border-radius:16px;background:${bg};color:${fg};font-size:15px;font-weight:700">${n} ${c.hot ? '⚡' : ''}${esc(c.label)}</span>`
  }
  const team = m.team.length
    ? label(`👥 EL EQUIPO · WHO GOES WHERE <span style="font-weight:600;letter-spacing:0;color:${C.muted}">(⚡ sale y entra hoy / out &amp; in today)</span>`)
      + m.team.map(p => `<tr><td style="padding:0 0 8px"><table width="100%" cellspacing="0" cellpadding="0" style="background:#fff;border-radius:8px"><tr><td style="padding:10px 12px">`
        + `<div style="font-size:17px;font-weight:800;color:${C.ink}">${esc(p.name)} <span style="font-size:12px;font-weight:600;color:${C.muted}">${esc(p.role)}</span></div>`
        + (p.chips.length ? `<div style="margin-top:6px">${p.chips.map((c, i) => chip(c, i + 1)).join('')}${p.more ? `<span style="display:inline-block;margin:0 4px 6px 0;padding:6px 10px;font-size:14px;color:${C.muted}">+${p.more}</span>` : ''}</div>` : '')
        + (p.note ? `<div style="font-size:14px;color:${C.amber};margin-top:2px">Nota / Note: ${esc(p.note)}</div>` : '')
        + `</td></tr></table></td></tr>`).join('')
    : ''
  const coming = m.coming.length ? label('📅 PRÓXIMO · COMING UP') + lines(m.coming) : ''
  const footer = `<tr><td style="padding:16px 2px 4px"><a href="${esc(m.boardUrl)}" style="display:inline-block;background:#000;color:${C.gold};font-size:15px;font-weight:700;text-decoration:none;padding:10px 16px;border-radius:10px">Tablero en vivo / Live board →</a></td></tr>`
    + `<tr><td style="padding:8px 2px 14px;font-size:14px;color:${C.muted}">Sin códigos de puerta en este correo. No door codes here.</td></tr>`
  const pre = m.doFirst[0] ? `${m.doFirst[0].unit}: ${m.doFirst[0].action}` : `${t.cleans} cleans · ${t.hot} ⚡`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:${C.page}">`
    + `<div style="display:none;max-height:0;overflow:hidden">${esc(pre)}</div>`
    + `<div style="max-width:520px;margin:0 auto;padding:10px;font-family:${FONT}"><table width="100%" cellspacing="0" cellpadding="0">`
    + masthead + doFirst + yesterday + team + coming + footer
    + `</table></div></body></html>`
}
