// MORNING PLAN — Option A, "Command card" (Jon picked it 2026-12-10 9:20 PM ET after calling the 239 layout "not
// useful, hard to see"). Same data as 239; only the layout and the wording change. Template, matched exactly:
// /mnt/project-files/team-briefs/redesign/options/broward-option-A-command-card.html; content rules:
// /mnt/project-files/team-briefs/game-plan-v2-spec.md.
//   black masthead (market, day, 3 tiles) → DO FIRST (3 cards) → CLEANS (a numbered table per cleaner) →
//   MAINTENANCE (one run line per person) → FROM YESTERDAY → COMING UP → live board button.
// INLINE STYLES ONLY (the Gmail app drops <style> blocks). Pure and import-free so node tests load it
// (lib/__tests__/game-plan-v2.test.mjs). Text arrives already cleaned (cleanText + the door-code mask); this
// module only escapes it.

export type Tone = 'red' | 'blue' | 'amber'
export type DoFirst = { unit: string; action: string; tag: string; who?: string; time?: string; tone: Tone; fix?: boolean }
export type CleanRow = { unit: string; hot?: boolean; time?: string }
export type CleanCard = { name: string; rows: CleanRow[]; more?: number; note?: string; flag?: boolean }
export type RunStop = { label: string; red?: boolean }
export type OtherCard = { name: string; role: string; stops: RunStop[]; more?: number; note?: string; flag?: boolean }
export type OneLine = { lead: string; text: string; who?: string }
export type PlanModel = {
  market: string
  lang?: 'en' | 'es'
  dayEn: string; dayEs: string
  tiles: { fixToday: number; hot: number; cleans: number; unassigned: number }
  doFirst: DoFirst[]
  cleans: CleanCard[]
  others: OtherCard[]
  yesterday: OneLine[]
  coming: OneLine[]
  boardUrl: string
  preheader?: string
}

const C = {
  ink: '#101010', body: '#344054', muted: '#667085', faint: '#98A2B3', line: '#EAECF0', page: '#F2F1ED', gold: '#D2B077', sub: '#475467',
  red: '#B42318', redBg: '#FEE4E2', amber: '#B54708', amberBg: '#FEF0C7', green: '#067647', greenBg: '#DCFAE6', blue: '#175CD3',
}
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const T = 'role="presentation" width="100%" cellspacing="0" cellpadding="0"'

/** At most `n` words; a cut line ends with "…". */
export function short(s: string, n = 8): string {
  const w = String(s || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  return w.length <= n ? w.join(' ') : w.slice(0, n).join(' ').replace(/[,;:.\-–—]+$/, '') + '…'
}
/** Drop a masked code and the words that name it ("…is broken, code [redacted]." → "…is broken."). Mia 12-11: never
 * print "[redacted]" or dots in a staff brief; the line reads fine without the code. */
export function dropMasked(s: string): string {
  const M = '(?:\\[redacted\\]|•{3,}#?)'
  let t = String(s || '')
  t = t.replace(new RegExp('\\s*[,;:(]?\\s*(?:(?:(?:the|new|la|el)\\s+)?(?:(?:door|gate|lockbox|front|access|entry|wifi|wi-fi)\\s+)?(?:codes?|c[oó]digos?|clave|pin|combo|password|contraseña)\\s*(?:is|es|=|:)?\\s*)?' + M + '\\)?', 'gi'), '')
  return t.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:!?])/g, '$1').replace(/([,;:])(?=[.!?]|$)/g, '').replace(/^[\s,;:]+/, '').trim()
}
/** Up to about `n` characters, cut at a word, with no ellipsis (Mia 12-11: two lines, not a clipped half line). */
export function clip(s: string, n = 110): string {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  if (t.length <= n) return t
  const cut = t.slice(0, n + 1)
  const sp = cut.lastIndexOf(' ')
  return (sp > n * 0.6 ? cut.slice(0, sp) : t.slice(0, n)).replace(/[,;:\-–—]+$/, '').trim()
}
/** "4:00 PM" → "4 PM"; "3:30 PM" stays. */
export function hourOf(t: string): string {
  return String(t || '').trim().replace(/:00(?=\s*[AP]M)/i, '').replace(/\s+/g, ' ')
}

/** DO FIRST: at most `cap`, one card per unit, in the order given (the caller ranks). */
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

/** One person's run line: the stops in DO FIRST first (red), then the rest, in order; `cap` shown. */
export function runOf(stops: { unit: string; what?: string }[], firstUnits: Set<string>, cap = 5): { stops: RunStop[]; more: number } {
  const seen = new Set<string>()
  const all: RunStop[] = []
  for (const s of stops) {
    const label = [s.unit, s.what].filter(Boolean).join(' · ')
    const k = label.toLowerCase()
    if (!k || seen.has(k)) continue
    seen.add(k)
    all.push({ label, red: firstUnits.has(s.unit.toLowerCase()) })
  }
  const sorted = all.map((c, i) => ({ c, i })).sort((a, b) => (a.c.red ? 0 : 1) - (b.c.red ? 0 : 1) || a.i - b.i).map(x => x.c)
  return { stops: sorted.slice(0, cap), more: Math.max(0, sorted.length - cap) }
}

/** The subject: Plan · Broward · Fri 11 · 9 ⚡ · Eden 1103 */
export function planSubject(m: Pick<PlanModel, 'market' | 'tiles' | 'doFirst'>, weekdayDay: string): string {
  return ['Plan', m.market, weekdayDay, `${m.tiles.hot} ⚡`, m.doFirst[0]?.unit || ''].filter(Boolean).join(' · ')
}

export function renderPlan(m: PlanModel, esc: (s: string) => string): string {
  const t = m.tiles
  const es = m.lang === 'es'
  const tile = (n: number, l1: string, l2: string, bg: string, fg: string, l3 = '') =>
    `<td width="33%" valign="top" style="background:${bg};border-radius:12px;padding:12px 6px 10px;text-align:center"><div style="font-size:30px;line-height:32px;font-weight:800;color:${fg}">${n}</div><div style="font-size:13px;line-height:16px;font-weight:700;color:${fg};padding-top:4px">${l1}</div><div style="font-size:12px;line-height:15px;color:${fg};opacity:.8">${l2}</div>${l3 ? `<div style="font-size:11px;line-height:14px;color:${fg};opacity:.8;padding-top:3px;white-space:nowrap">${l3}</div>` : ''}</td>`
  // Colour follows the value (Mia 12-11): grey at 0, red/amber only when there is something to do.
  const GREY = ['#F2F4F7', '#475467']
  const cleansBad = t.unassigned > 0
  const masthead = `<tr><td style="padding:0"><table ${T} style="background:#000;border-radius:16px"><tr><td style="padding:18px 18px 6px">`
    + `<div style="font-size:11px;line-height:14px;letter-spacing:.14em;font-weight:700;color:${C.gold}">MORNING PLAN · PLAN DE LA MAÑANA</div>`
    + `<div style="font-size:28px;line-height:32px;font-weight:800;color:#fff;padding-top:4px">${esc(m.market)}</div>`
    + `<div style="font-size:14px;line-height:18px;color:#B8B8B8;padding-top:2px">${esc(m.dayEn)} · ${esc(m.dayEs)}</div>`
    + `</td></tr><tr><td style="padding:10px 10px 12px"><table role="presentation" width="100%" cellspacing="6" cellpadding="0"><tr>`
    + (t.fixToday ? tile(t.fixToday, 'fix today', 'arreglar hoy', C.redBg, C.red) : tile(0, 'fix today', 'arreglar hoy', GREY[0], GREY[1]))
    + (t.hot ? tile(t.hot, '⚡ out &amp; in', 'sale y entra', C.amberBg, C.amber) : tile(0, '⚡ out &amp; in', 'sale y entra', GREY[0], GREY[1]))
    + (cleansBad
      ? tile(t.unassigned, 'no cleaner', 'sin asignar', C.redBg, C.red, `of ${t.cleans} cleans · de ${t.cleans}`)
      : tile(t.cleans, 'cleans, all set', 'limpiezas listas', C.greenBg, C.green))
    + `</tr></table></td></tr></table></td></tr>`

  const label = (txt: string, sub = '') => `<tr><td style="padding:22px 4px 8px"><div style="font-size:12px;line-height:16px;font-weight:800;letter-spacing:.1em;color:${C.ink}">${txt}</div>${sub ? `<div style="font-size:13px;line-height:18px;color:${C.muted}">${sub}</div>` : ''}</td></tr>`
  const card = (inner: string) => `<tr><td style="padding:0 0 8px"><table ${T} style="background:#fff;border-radius:12px"><tr>${inner}</tr></table></td></tr>`
  // "No cleaner yet" / "No tech yet": amber bar + amber header so unassigned work stands out (Mia 12-11).
  const flagBar = `<td width="4" style="background:${C.amber};border-radius:12px 0 0 12px">&nbsp;</td>`
  const head = (name: string, right: string, flag?: boolean) => flag
    ? `<table ${T} style="background:${C.amberBg};border-radius:8px;margin-bottom:6px"><tr><td style="color:${C.amber};font-size:17px;line-height:22px;font-weight:800;padding:6px 10px">${name}</td>${right ? `<td align="right" style="color:${C.amber};font-size:13px;font-weight:600;padding:6px 10px;white-space:nowrap">${right}</td>` : ''}</tr></table>`
    : ''
  const toneOf = (x: Tone) => x === 'red' ? C.red : x === 'blue' ? C.blue : C.amber

  const doFirst = label('DO FIRST · PRIMERO') + (m.doFirst.length
    ? m.doFirst.map(d => card(`<td width="6" style="background:${toneOf(d.tone)};border-radius:12px 0 0 12px">&nbsp;</td><td style="padding:12px 14px">`
      + `<div style="font-size:11px;line-height:14px;font-weight:800;letter-spacing:.08em;color:${toneOf(d.tone)}">${esc(d.tag)}</div>`
      + `<div style="font-size:18px;line-height:23px;font-weight:800;padding-top:3px">${esc(d.unit)}</div>`
      + `<div style="font-size:15px;line-height:20px;color:${C.body};padding-top:2px">${esc(clip(d.action))}</div>`
      + (d.who || d.time ? `<div style="font-size:14px;line-height:19px;font-weight:700;color:${toneOf(d.tone)};padding-top:6px">→ ${esc([d.who, d.time].filter(Boolean).join(' · '))}</div>` : '')
      + `</td>`)).join('')
    : card(`<td width="6" style="background:${C.green};border-radius:12px 0 0 12px">&nbsp;</td><td style="padding:12px 14px"><div style="font-size:15px;line-height:20px;font-weight:700;color:${C.green}">Nothing urgent. Run the list. · Nada urgente.</div></td>`))

  const row = (n: number, r: CleanRow) => `<tr><td width="22" style="padding:9px 0;border-top:1px solid ${C.line};font-size:13px;color:${C.muted};font-weight:700">${n}</td>`
    + `<td style="padding:9px 0;border-top:1px solid ${C.line};font-size:16px;line-height:20px;font-weight:600;color:${C.ink}">${esc(r.unit)}</td>`
    + `<td align="right" style="padding:9px 0;border-top:1px solid ${C.line}">${r.hot
      ? `<span style="display:inline-block;background:${C.amberBg};color:${C.amber};font-size:13px;font-weight:800;padding:3px 9px;border-radius:999px">⚡ ${esc(hourOf(r.time || '4:00 PM'))}</span>`
      : `<span style="font-size:13px;color:${C.faint}">${es ? 'después' : 'later'}</span>`}</td></tr>`
  const cleans = m.cleans.length
    ? label('CLEANS · LIMPIEZAS', es ? 'En orden. ⚡ = llega huésped hoy, limpiar primero.' : 'In order. ⚡ = guest arrives today, clean it first.')
      + m.cleans.map(c => {
        const hot = c.rows.filter(r => r.hot).length
        const total = c.rows.length + (c.more || 0)
        const right = `${total}${hot ? ` · <b style="color:${C.amber}">${hot} ⚡</b>` : ''}`
        return card((c.flag ? flagBar : '') + `<td style="padding:12px 14px">` + (c.flag ? head(esc(c.name), right, true) : `<table ${T}><tr><td style="font-size:17px;line-height:22px;font-weight:800;padding-bottom:6px">${esc(c.name)}</td><td align="right" style="font-size:13px;color:${C.muted};padding-bottom:6px">${right}</td></tr></table>`)
          + `<table ${T}>${c.rows.map((r, i) => row(i + 1, r)).join('')}</table>`
          + (c.more ? `<div style="font-size:14px;line-height:19px;color:${C.muted};padding-top:8px">+${c.more} more on the live board</div>` : '')
          + (c.note ? `<div style="font-size:14px;line-height:19px;color:${C.amber};padding-top:8px">📝 ${esc(c.note)}</div>` : '')
          + `</td>`)
      }).join('')
    : ''

  const others = m.others.length
    ? label('MAINTENANCE · MANTENIMIENTO')
      + m.others.map(p => card((p.flag ? flagBar : '') + `<td style="padding:12px 14px">` + (p.flag ? head(esc(p.name), esc(p.role), true) : `<div style="font-size:17px;line-height:22px;font-weight:800">${esc(p.name)} <span style="font-size:12px;font-weight:600;color:${C.muted}">${esc(p.role)}</span></div>`)
        + (p.stops.length ? `<div style="font-size:15px;line-height:23px;padding-top:4px">${p.stops.map(s => s.red ? `<span style="color:${C.red};font-weight:800">${esc(s.label)}</span>` : esc(s.label)).join(' → ')}${p.more ? ` <span style="color:${C.muted}">+${p.more}</span>` : ''}</div>` : '')
        + (p.note ? `<div style="font-size:14px;line-height:19px;color:${C.amber};padding-top:6px">📝 ${esc(p.note)}</div>` : '')
        + `</td>`)).join('')
    : ''

  const yesterday = m.yesterday.length
    ? label('FROM YESTERDAY · DE AYER')
      + `<tr><td style="padding:0"><table ${T} style="background:#fff;border-radius:12px"><tr><td style="padding:2px 14px"><table ${T}>`
      + m.yesterday.map((x, i) => `<tr><td style="padding:10px 0;${i ? `border-top:1px solid ${C.line};` : ''}font-size:15px;line-height:20px"><b>${esc(x.lead)}</b> · ${esc(x.text)}${x.who ? ` <span style="color:${C.muted};white-space:nowrap">→ ${esc(x.who)}</span>` : ''}</td></tr>`).join('')
      + `</table></td></tr></table></td></tr>`
    : ''

  const coming = m.coming.length
    ? label('COMING UP · PRÓXIMO')
      + `<tr><td style="padding:0 4px">${m.coming.map(x => `<div style="font-size:14px;line-height:21px;color:${C.sub};padding:2px 0"><b style="color:${C.ink}">${esc(x.lead)}</b> · ${esc(x.text)}${x.who ? ` → ${esc(x.who)}` : ''}</div>`).join('')}</td></tr>`
    : ''

  const footer = `<tr><td style="padding:22px 0 10px"><a href="${esc(m.boardUrl)}" style="display:block;background:#000;color:${C.gold};text-align:center;font-size:16px;font-weight:800;text-decoration:none;padding:15px;border-radius:12px">Live board · Tablero en vivo</a></td></tr>`
    + `<tr><td style="padding:0"><div style="font-size:12px;line-height:17px;color:${C.faint};text-align:center">No door codes here · Sin códigos de puerta</div></td></tr>`

  const pre = m.preheader || (m.doFirst[0] ? `${m.doFirst[0].unit}: ${m.doFirst[0].action}` : `${t.cleans} cleans · ${t.hot} ⚡`)
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`
    + `<body style="margin:0;padding:0;background:${C.page};font-family:${FONT};color:${C.ink};-webkit-text-size-adjust:100%">`
    + `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(pre)}</div>`
    + `<table ${T} style="background:${C.page}"><tr><td align="center" style="padding:12px 10px 28px"><table ${T} style="max-width:480px">`
    + masthead + doFirst + cleans + others + yesterday + coming + footer
    + `</table></td></tr></table></body></html>`
}
