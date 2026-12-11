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
/** hours = KPI hours of this card's cleans (P&L labor cost per clean ÷ pay per hour, lib/clean-rates priceClean); cap = shift hours × people. */
export type CleanCard = { name: string; rows: CleanRow[]; more?: number; note?: string; flag?: boolean; hours?: number; cap?: number }
export type RunStop = { label: string; red?: boolean; tone?: Tone; time?: string }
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
  /** TEAM KPI (Jon 12-11): planned KPI hours of today's cleans vs the team working today (people × shift hours). */
  kpi?: { hours: number; people: number; unassignedHours?: number; otherTracked?: number; shiftHours: number; source?: string }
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

/** Each DO FIRST unit → its card's tone and time, so a run stop shows "8 AM" in the card's colour (Mia 12-11). */
export function doFirstIndex(d: DoFirst[]): Map<string, { tone: Tone; time?: string }> {
  const m = new Map<string, { tone: Tone; time?: string }>()
  for (const x of d) for (const p of x.unit.split(/\s*[+,]\s*/)) { const k = p.trim().toLowerCase(); if (k && !m.has(k)) m.set(k, { tone: x.tone, time: x.time ? hourOf(x.time) : undefined }) }
  return m
}

/** One person's run line: the stops in DO FIRST first, then the rest, in order; `cap` shown. */
export function runOf(stops: { unit: string; what?: string }[], firstUnits: Set<string>, cap = 5, idx?: Map<string, { tone: Tone; time?: string }>): { stops: RunStop[]; more: number } {
  const seen = new Set<string>()
  const all: RunStop[] = []
  for (const s of stops) {
    const label = [s.unit, s.what].filter(Boolean).join(' · ')
    const k = label.toLowerCase()
    if (!k || seen.has(k)) continue
    seen.add(k)
    const k2 = s.unit.toLowerCase()
    const hit = idx?.get(k2)
    all.push(hit ? { label, red: true, tone: hit.tone, ...(hit.time ? { time: hit.time } : {}) } : { label, red: firstUnits.has(k2) })
  }
  const sorted = all.map((c, i) => ({ c, i })).sort((a, b) => (a.c.red ? 0 : 1) - (b.c.red ? 0 : 1) || a.i - b.i).map(x => x.c)
  return { stops: sorted.slice(0, cap), more: Math.max(0, sorted.length - cap) }
}

/** The subject: Plan · Broward · Fri 11 · 9 ⚡ · Eden 1103 */
export function planSubject(m: Pick<PlanModel, 'market' | 'tiles' | 'doFirst'>, weekdayDay: string): string {
  return ['Plan', m.market, weekdayDay, `${m.tiles.hot} ⚡`, m.doFirst[0]?.unit || ''].filter(Boolean).join(' · ')
}

// CARDS LAYOUT (Jon 12-11 on the 247 test: "looks good but should be cards and better color"). Every section opens
// with a coloured band, and every person is a card with their own header strip. Brand black + gold for the team,
// urgency colours (red / amber / blue) only where there is something to act on.
const K = {
  page: '#ECEAE4', cardLine: '#E2DFD8', black: '#0B0B0B', gold: '#D2B077', goldBg: '#F7EFDF', goldInk: '#8A6A2F',
  navy: '#12355B', navyBg: '#E8EEF6', slate: '#475467', hotRow: '#FFFAEB', blueBg: '#D1E9FF',
}
export function renderPlan(m: PlanModel, esc: (s: string) => string): string {
  const t = m.tiles
  const es = m.lang === 'es'
  const tile = (n: number, l1: string, l2: string, bg: string, fg: string, l3 = '') =>
    `<td width="33%" valign="top" style="background:${bg};border-radius:12px;padding:9px 6px 8px;text-align:center"><div style="font-size:28px;line-height:30px;font-weight:800;color:${fg}">${n}</div><div style="font-size:13px;line-height:16px;font-weight:700;color:${fg};padding-top:4px">${l1}</div><div style="font-size:12px;line-height:15px;color:${fg};opacity:.8">${l2}</div>${l3 ? `<div style="font-size:11px;line-height:14px;color:${fg};opacity:.8;padding-top:3px;white-space:nowrap">${l3}</div>` : ''}</td>`
  const GREY = ['#F2F4F7', '#475467']
  const hrs = (n: number) => (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, '')
  const cleansBad = t.unassigned > 0
  const masthead = `<tr><td style="padding:0"><table ${T} style="background:${K.black};border-radius:16px;border-bottom:4px solid ${K.gold}"><tr><td style="padding:14px 16px 4px">`
    + `<div style="font-size:11px;line-height:14px;letter-spacing:.14em;font-weight:700;color:${K.gold}">MORNING PLAN · PLAN DE LA MAÑANA</div>`
    + `<div style="font-size:28px;line-height:32px;font-weight:800;color:#fff;padding-top:4px">${esc(m.market)}</div>`
    + `<div style="font-size:14px;line-height:18px;color:#B8B8B8;padding-top:2px">${esc(m.dayEn)} · ${esc(m.dayEs)}</div>`
    + `</td></tr><tr><td style="padding:6px 10px 10px"><table role="presentation" width="100%" cellspacing="6" cellpadding="0"><tr>`
    + (t.fixToday ? tile(t.fixToday, 'fix today', 'arreglar hoy', C.redBg, C.red) : tile(0, 'fix today', 'arreglar hoy', GREY[0], GREY[1]))
    + (t.hot ? tile(t.hot, '⚡ out &amp; in', 'sale y entra', C.amberBg, C.amber) : tile(0, '⚡ out &amp; in', 'sale y entra', GREY[0], GREY[1]))
    + (cleansBad
      ? tile(t.unassigned, 'no cleaner', 'sin asignar', C.redBg, C.red, `of ${t.cleans} cleans · de ${t.cleans}`)
      : tile(t.cleans, 'cleans, all set', 'limpiezas listas', C.greenBg, C.green))
    + `</tr></table></td></tr>`
    + (m.kpi ? (() => {
      // TEAM KPI (Jon 12-11): planned work vs the team's capacity. People help each other, so nobody is "over" alone,
      // and these are planned hours, never hours worked.
      const k = m.kpi, cap = k.people * k.shiftHours, pct = cap ? Math.round(k.hours / cap * 100) : 0
      const col = pct > 100 ? '#FDA29B' : pct >= 85 ? '#FEC84B' : '#75E0A7'
      const short = Math.round((k.hours - cap) * 10) / 10, more = Math.ceil(short / k.shiftHours - 1e-9)
      return `<tr><td style="padding:0 16px 12px"><table ${T} style="border-top:1px solid #2A2A2A"><tr><td style="padding-top:8px;font-size:11px;line-height:14px;letter-spacing:.12em;font-weight:700;color:${K.gold}">PLANNED WORK VS TEAM · KPI</td></tr>`
        + `<tr><td style="padding-top:3px;font-size:15px;line-height:21px;color:#fff"><b style="font-size:20px">${hrs(k.hours)} h</b> <span style="color:#B8B8B8">planned / ${cap} h team</span> <b style="font-size:20px;color:${col}">${pct}%</b>`
        + `<div style="font-size:13px;line-height:18px;color:#B8B8B8">${k.people} ${k.people === 1 ? 'cleaner' : 'cleaners'} × ${k.shiftHours} h · trabajo planeado vs equipo</div>`
        + (short > 0 ? `<div style="color:${col};font-weight:700;font-size:14px;line-height:19px;padding-top:2px">Short ${hrs(short)} h: about ${more} more ${more === 1 ? 'cleaner' : 'cleaners'} · faltan ${hrs(short)} h</div>` : '')
        + (k.unassignedHours ? `<div style="color:#FDA29B;font-weight:700;font-size:14px;line-height:19px">${hrs(k.unassignedHours)} h not assigned yet · sin asignar</div>` : '')
        + (k.otherTracked ? `<div style="font-size:12px;line-height:16px;color:#8A8A8A;padding-top:3px">+${k.otherTracked} other ${k.otherTracked === 1 ? 'task' : 'tasks'} tracked, not counted · ${k.otherTracked === 1 ? 'otra tarea' : 'otras tareas'} sin contar</div>` : '')
        + (k.source ? `<div style="font-size:11px;line-height:15px;color:#8A8A8A;padding-top:3px">${esc(k.source)}</div>` : '')
        + `</td></tr></table></td></tr>`
    })() : '')
    + `</table></td></tr>`

  // Section band: a solid coloured bar that opens each section.
  const band = (txt: string, bg: string, fg: string, sub = '') => `<tr><td style="padding:20px 0 8px"><table ${T} style="background:${bg};border-radius:10px"><tr><td style="padding:8px 12px"><div style="font-size:13px;line-height:17px;font-weight:800;letter-spacing:.1em;color:${fg}">${txt}</div>${sub ? `<div style="font-size:13px;line-height:17px;color:${fg};opacity:.85;padding-top:2px">${sub}</div>` : ''}</td></tr></table></td></tr>`
  const wrap = (inner: string, bg = '#fff') => `<tr><td style="padding:0 0 10px"><table ${T} style="background:${bg};border-radius:14px;border:1px solid ${K.cardLine}">${inner}</table></td></tr>`
  // Person card header strip.
  // "Palm Beach · Leana, Diana" puts the names on a smaller second line (Mia 12-11); "No cleaner yet · Sin asignar" stays on one.
  const strip = (name: string, right: string, bg: string, fg: string) => { const [n1, ...n2] = name.split(' · '); const sub = n2.join(' · '); return `<tr><td style="background:${bg};border-radius:13px 13px 0 0;padding:7px 12px"><table ${T}><tr><td style="font-size:16px;line-height:20px;font-weight:800;color:${fg}">${n1}${sub && !/sin asignar|no cleaner/i.test(sub) ? `<div style="font-size:13px;line-height:17px;font-weight:600;opacity:.8">${sub}</div>` : sub ? ` · ${sub}` : ''}</td>${right ? `<td align="right" valign="top" style="white-space:nowrap">${right}</td>` : ''}</tr></table></td></tr>` }
  const chip = (txt: string, bg: string, fg: string) => `<span style="display:inline-block;background:${bg};color:${fg};font-size:13px;line-height:16px;font-weight:800;padding:3px 9px;border-radius:999px">${txt}</span>`
  const toneOf = (x: Tone) => x === 'red' ? C.red : x === 'blue' ? C.blue : C.amber
  const toneBg = (x: Tone) => x === 'red' ? C.redBg : x === 'blue' ? K.blueBg : C.amberBg

  const doFirst = band('DO FIRST · PRIMERO', C.red, '#fff') + (m.doFirst.length
    ? m.doFirst.map(d => `<tr><td style="padding:0 0 10px"><table ${T} style="background:${toneBg(d.tone)};border-radius:14px"><tr><td width="8" style="background:${toneOf(d.tone)};border-radius:14px 0 0 14px">&nbsp;</td><td style="padding:10px 12px">`
      + `<div style="font-size:11px;line-height:14px;font-weight:800;letter-spacing:.08em;color:${toneOf(d.tone)}">${esc(d.tag)}</div>`
      + `<div style="font-size:17px;line-height:22px;font-weight:800;color:${C.ink};padding-top:2px">${esc(d.unit)}</div>`
      + `<div style="font-size:15px;line-height:20px;color:${C.body};padding-top:2px">${esc(clip(d.action))}</div>`
      + (d.who || d.time ? `<div style="padding-top:6px">${chip('→ ' + esc([d.who, d.time].filter(Boolean).join(' · ')), toneOf(d.tone), '#fff')}</div>` : '')
      + `</td></tr></table></td></tr>`).join('')
    : `<tr><td style="padding:0 0 10px"><table ${T} style="background:${C.greenBg};border-radius:14px"><tr><td style="padding:13px 14px;font-size:15px;line-height:20px;font-weight:700;color:${C.green}">Nothing urgent. Run the list. · Nada urgente.</td></tr></table></td></tr>`)

  const row = (n: number, unit: string, right: string, hot: boolean, first: boolean) => `<tr><td style="padding:0 6px"><table ${T} style="background:${hot ? K.hotRow : '#fff'};border-radius:8px"><tr>`
    + `<td width="28" style="padding:6px 0 6px 8px;${first ? '' : `border-top:1px solid ${C.line};`}font-size:13px;color:${C.muted};font-weight:800">${n}</td>`
    + `<td style="padding:6px 0;${first ? '' : `border-top:1px solid ${C.line};`}font-size:16px;line-height:20px;font-weight:700;color:${C.ink}">${unit}</td>`
    + `<td align="right" style="padding:6px 8px 6px 0;${first ? '' : `border-top:1px solid ${C.line};`}white-space:nowrap">${right}</td></tr></table></td></tr>`
  const note = (s: string) => `<tr><td style="padding:2px 14px 0"><div style="background:${C.amberBg};color:${C.amber};border-radius:8px;padding:8px 10px;font-size:14px;line-height:19px;font-weight:600">📝 ${esc(s)}</div></td></tr>`
  const more = (n: number) => `<tr><td style="padding:6px 14px 0;font-size:14px;line-height:19px;color:${C.muted}">+${n} more on the live board</td></tr>`

  // Rebalance hint: only when the team has room (≤ 100%) and this card's hours per head are ≥ 1.4 × the team average and ≥ 6 h.
  const kk = m.kpi
  const avg = kk && kk.people ? (kk.hours - (kk.unassignedHours || 0)) / kk.people : 0
  const room = kk ? kk.hours <= kk.people * kk.shiftHours : false
  const rebalance = (c: CleanCard) => {
    if (!kk || !room || c.flag || c.hours == null || !avg) return ''
    const per = c.hours / Math.max(1, c.cap ? c.cap / (kk.shiftHours || 8) : 1)
    return per >= avg * 1.4 && per >= 6 ? `Most work on the team (${hrs(per)} h vs ${hrs(avg)} h avg). Team can help · El equipo puede ayudar` : ''
  }
  const cleans = m.cleans.length
    ? band('CLEANS · LIMPIEZAS', K.black, K.gold, es ? 'En orden. ⚡ = llega huésped hoy, limpiar primero.' : 'In order. ⚡ = guest arrives today, clean it first.')
      + m.cleans.map(c => {
        const hot = c.rows.filter(r => r.hot).length
        const total = c.rows.length + (c.more || 0)
        // Planned hours, information only (Jon 12-11: "how can they be over if they didn't work?"); the team line judges load.
        const load = c.hours != null ? chip(c.flag ? `${hrs(c.hours)} h to assign` : `${hrs(c.hours)} h planned`, c.flag ? '#fff' : K.goldBg, c.flag ? C.amber : K.goldInk) : ''
        const reb = rebalance(c)
        const right = `<span style="font-size:13px;font-weight:700;color:${c.flag ? '#fff' : K.gold}">${total}${hot ? ` · ${hot} ⚡` : ''}</span>` + (load ? `<div style="padding-top:3px">${load}</div>` : '')
        return wrap(strip(esc(c.name), right, c.flag ? C.amber : K.black, '#fff')
          // ⚡ rows stay as rows; the rest fold into one numbered line (Mia 12-11: no "+N" cap, nothing hidden).
          + (() => {
            const hotRows = c.rows.map((r, i) => ({ r, n: i + 1 })).filter(x => x.r.hot)
            const rest = c.rows.map((r, i) => ({ r, n: i + 1 })).filter(x => !x.r.hot)
            return (hotRows.length ? `<tr><td style="padding:4px 0 0"><table ${T}>${hotRows.map((x, i) => row(x.n, esc(x.r.unit), chip('⚡ ' + esc(hourOf(x.r.time || '4:00 PM')), C.amber, '#fff'), true, i === 0)).join('')}</table></td></tr>` : '')
              + (rest.length ? `<tr><td style="padding:${hotRows.length ? 4 : 8}px 14px 4px;font-size:15px;line-height:22px;color:${C.ink}"><span style="font-size:12px;font-weight:800;letter-spacing:.06em;color:${C.muted}">${hotRows.length ? 'THEN · DESPUÉS' : 'ORDER · ORDEN'}:</span>&nbsp; ${rest.map(x => `<span style="white-space:nowrap"><span style="font-size:12px;font-weight:800;color:${C.muted}">${x.n}</span>&nbsp;<b>${esc(x.r.unit)}</b></span>`).join(' · ')}</td></tr>` : '')
          })()
          + (c.more ? more(c.more) : '') + (c.note ? note(c.note) : '') + (reb ? note(reb) : '')
          + `<tr><td style="padding:0 0 4px;font-size:1px;line-height:1px">&nbsp;</td></tr>`)
      }).join('')
    : ''

  const others = m.others.length
    ? band('MAINTENANCE · MANTENIMIENTO', K.navy, '#fff')
      + m.others.map(p => wrap(strip(esc(p.name), `<span style="font-size:12px;font-weight:700;color:${p.flag ? '#fff' : K.gold}">${esc(p.role)}</span>`, p.flag ? C.amber : K.navy, '#fff')
        + (p.stops.length ? `<tr><td style="padding:6px 0 0"><table ${T}>${p.stops.map((s, i) => row(i + 1, s.red ? `<span style="color:${toneOf(s.tone || 'amber')}">${esc(s.label)}</span>` : esc(s.label), s.red ? chip(esc(s.time || (es ? 'primero' : 'first')), toneOf(s.tone || 'amber'), '#fff') : '', false, i === 0)).join('')}</table></td></tr>` : '')
        + (p.more ? more(p.more) : '') + (p.note ? note(p.note) : '')
        + `<tr><td style="padding:0 0 4px;font-size:1px;line-height:1px">&nbsp;</td></tr>`)).join('')
    : ''

  const yesterday = m.yesterday.length
    ? band('FROM YESTERDAY · DE AYER', K.gold, K.black)
      + m.yesterday.map(x => `<tr><td style="padding:0 0 6px"><table ${T} style="background:#fff;border-radius:12px;border:1px solid ${K.cardLine}"><tr><td width="6" style="background:${K.gold};border-radius:12px 0 0 12px">&nbsp;</td><td style="padding:7px 12px;font-size:15px;line-height:20px;color:${C.body}"><b style="color:${C.ink}">${esc(x.lead)}</b> · ${esc(x.text)}</td>${x.who ? `<td align="right" valign="middle" style="padding:10px 12px 10px 0;white-space:nowrap">${chip(esc(x.who), K.goldBg, K.goldInk)}</td>` : ''}</tr></table></td></tr>`).join('')
    : ''

  const coming = m.coming.length
    ? band('COMING UP · PRÓXIMO', K.slate, '#fff')
      + wrap(`<tr><td style="padding:2px 12px">${m.coming.map((x, i) => `<table ${T}><tr><td width="64" valign="top" style="padding:6px 0;${i ? `border-top:1px solid ${C.line};` : ''}">${chip(esc(x.lead), '#F2F4F7', C.sub)}</td><td style="padding:6px 0;${i ? `border-top:1px solid ${C.line};` : ''}font-size:15px;line-height:20px;color:${C.body}">${esc(x.text)}${x.who ? ` → ${esc(x.who)}` : ''}</td></tr></table>`).join('')}</td></tr>`)
    : ''

  const footer = `<tr><td style="padding:16px 0 10px"><a href="${esc(m.boardUrl)}" style="display:block;background:${K.black};color:${K.gold};text-align:center;font-size:16px;font-weight:800;text-decoration:none;padding:15px;border-radius:12px;border-bottom:3px solid ${K.gold}">Live board · Tablero en vivo</a></td></tr>`
    + `<tr><td style="padding:0"><div style="font-size:12px;line-height:17px;color:${C.faint};text-align:center">No door codes here · Sin códigos de puerta</div></td></tr>`

  const pre = m.preheader || (m.doFirst[0] ? `${m.doFirst[0].unit}: ${m.doFirst[0].action}` : `${t.cleans} cleans · ${t.hot} ⚡`)
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`
    + `<body style="margin:0;padding:0;background:${K.page};font-family:${FONT};color:${C.ink};-webkit-text-size-adjust:100%">`
    + `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(pre)}</div>`
    + `<table ${T} style="background:${K.page}"><tr><td align="center" style="padding:12px 10px 28px"><table ${T} style="max-width:480px">`
    + masthead + doFirst + cleans + others + yesterday + coming + footer
    + `</table></td></tr></table></body></html>`
}
