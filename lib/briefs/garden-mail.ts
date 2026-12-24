// THE GARDEN HOTEL MORNING EMAIL — the look (2026-12-23: it read badly in a phone mail app; asked for a rebrand,
// new colours and a bolder design). The hotel's own green and palm instead of the Stay navy, big
// numbers, and nothing smaller than 13px. Only this email uses it; every other brief keeps lib/briefs/ui.ts.
//
// WHY IT READ BADLY ON A PHONE. The old layout never said it could be shown dark, so a phone mail app in dark mode
// recoloured it by its own rules, and most of its text was 10 to 12.5px. Here each block sets its own background
// AND text colour together (inline plus bgcolor), so an app that recolours has both to work with, and an app that
// reads the dark styles gets a palette made for it.
//
// Pure and import-free at run time (types only), so lib/__tests__/garden-mail.test.mjs renders it in plain node.
import type { GardenModel, TurnLine } from './garden-morning-rules'
<<<<<<< HEAD
import type { Pace, PaceMonth, PaceWeek } from './garden-pace'
=======
import type { Pace, PaceMonth } from './garden-pace'
>>>>>>> origin/main

// White first, with the forest green of the hotel's own site (thegardenhotelandresort.com). Green fills only the
// header, the turns tile and the button; red and amber are quiet words, never a filled block.
const C = {
  forest: '#364936', onForest: '#E3EBE2',
  page: '#F4F7F3', sheet: '#FFFFFF', tile: '#EFF4EE', ink: '#1C201E', muted: '#566057', rule: '#DDE4DC',
  red: '#A63A28', green: '#36693F', amber: '#83551A',
}
const F = 'Helvetica,Arial,sans-serif'
export const esc = (s: any): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Dark styles for the apps that read them (Apple Mail and others). The class names carry the light colour inline. */
const DARK = `:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){
.g-page{background:#101511!important}
.g-sheet{background:#181F19!important;color:#F2F5F1!important}
.g-tile{background:#253027!important;color:#F2F5F1!important}
.g-ink{color:#F2F5F1!important}
.g-num{color:#C9DDCB!important}
.g-mut{color:#B3BFB4!important}
.g-rule{border-color:#38453A!important}
.g-line{border-color:#7C9A7F!important}
.g-red{color:#F2A493!important}
.g-green{color:#A9D1AF!important}
.g-amber{color:#E6C08B!important}
}`

const PAD = 'padding-left:20px;padding-right:20px'
const mut = (html: string) => `<span class="g-mut" style="color:${C.muted}">${html}</span>`
const word = (text: string, tone: 'red' | 'amber' | 'green') => `<span class="g-${tone}" style="color:${tone === 'red' ? C.red : tone === 'amber' ? C.amber : C.green};font-weight:bold">${text}</span>`
const row = (inner: string, top = 26, bottom = 0) => `<tr><td class="g-sheet" bgcolor="${C.sheet}" style="background:${C.sheet};color:${C.ink};font-family:${F};text-align:left;${PAD};padding-top:${top}px;padding-bottom:${bottom}px">${inner}</td></tr>`
const table = (rows: string) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;border-spacing:0">${rows}</table>`
/** A section's heading: big and bold on white, over a solid green line. Red words mean act now, amber means watch. */
const band = (text: string, count: number | null, tone: 'ink' | 'red' | 'amber' = 'ink') => {
  const [cls, col] = tone === 'red' ? ['g-red', C.red] : tone === 'amber' ? ['g-amber', C.amber] : ['g-num', C.forest]
  const td = (html: string, extra: string) => `<td class="${cls} g-line" style="font-family:${F};font-size:22px;line-height:1.2;font-weight:bold;color:${col};padding:0 0 9px;border-bottom:3px solid ${C.forest};${extra}">${html}</td>`
  return row(table(`<tr>${td(esc(text), 'text-align:left')}${count != null ? td(String(count), 'text-align:right') : ''}</tr>`), 30)
}
const line = (html: string, top = 10) => `<p class="g-ink" style="margin:${top}px 0 0;font-size:15px;line-height:1.5;color:${C.ink}">${html}</p>`
const cell = (html: string, extra = '') => `<td class="g-ink g-rule" valign="top" style="padding:11px 0;border-top:1px solid ${C.rule};font-family:${F};font-size:15px;line-height:1.4;color:${C.ink};text-align:left;${extra}">${html}</td>`
/** The first line of a list sits right under its band, so it needs no hairline of its own. */
const noTopRule = (rows: string) => rows.replace(/border-top:1px solid #[0-9A-F]{6}/g, 'border-top:0')
const ROOM = 'width:62px;font-size:19px;line-height:1.15;font-weight:bold;white-space:nowrap;padding-right:12px'

const TAG: Record<string, string> = { noroom: 'No room', double: 'Double booked', vacant: 'Check room', oos: 'Out of service' }
const FIX_CAP = 10, OOS_CAP = 12

const byArea = (list: TurnLine[]) => Array.from(new Set(list.map(t => t.area))).map(a => ({ area: a, rows: list.filter(t => t.area === a) }))
// "Not out yet" is the silent default; a word only where the crew acts.
const stateWord = (st: string) => st === 'todo' ? word('Out, clean now', 'green') : st === 'cleaning' ? word('Cleaning', 'amber') : st === 'inspect' ? word('To inspect', 'amber') : ''

export type GardenMailOpts = { dayLabel: string; tomorrowLabel: string; synced?: string; boardUrl: string; leafUrl: string; /** Only for the people allowed to see revenue. */ pace?: Pace | null }

const usd = (n: number) => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US')
const pct = (n: number) => Math.round(n * 100) + '%'
/** Revenue and pace: last on the page, after the day's work. One small table a month, whole property in bold. */
function paceHtml(p: Pace): string {
  const td = (html: string, i: number, bold: boolean, head = false) => `<td class="${head ? 'g-mut' : 'g-ink'} g-rule" style="padding:${head ? '0 0 6px' : '9px 0'};${head ? '' : `border-top:1px solid ${C.rule};`}font-family:${F};font-size:${head ? 13 : 15}px;line-height:1.3;${bold ? 'font-weight:bold;' : ''}color:${head ? C.muted : C.ink};text-align:${i ? 'right' : 'left'};${i ? 'white-space:nowrap;padding-left:8px' : ''}">${html}</td>`
  const month = (m: PaceMonth, sub: string) => `<p class="g-ink" style="margin:16px 0 10px;font-size:17px;line-height:1.35;font-weight:bold;color:${C.ink}">${esc(m.name)} <span class="g-mut" style="font-size:14px;font-weight:normal;color:${C.muted}">${sub}</span></p>`
    + table(`<tr>${['', 'Revenue', 'Occupied', 'New, 7 days'].map((h, i) => td(h, i, false, true)).join('')}</tr>` + m.rows.map((r, k) => `<tr>${[esc(r.label), usd(r.revenue), pct(r.occ), (r.added > 0 ? '+' : '') + usd(r.added)].map((x, i) => td(x, i, k === m.rows.length - 1)).join('')}</tr>`).join(''))
  const facts = [p.earned > 0 ? `${usd(p.earned)} is from nights already stayed.` : '', p.last ? `${esc(p.last.name)} ended at ${usd(p.last.revenue)}, ${pct(p.last.occ)} occupied.` : ''].filter(Boolean).join(' ')
  return band('Revenue and pace', null) + row(
    month(p.month, `booked so far, ${p.nightsLeft} ${p.nightsLeft === 1 ? 'night' : 'nights'} to go`) + (facts ? line(mut(facts), 8) : '')
    + month(p.next, 'booked so far')
    + `<p class="g-mut" style="margin:12px 0 0;font-size:13px;line-height:1.5;color:${C.muted}">Before taxes. Airbnb includes its cleaning fee, and Garden is every other channel. New is what bookings made in the past 7 days added to that month.</p>`, 0)
}

<<<<<<< HEAD
const shortDay = (ymd: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(ymd + 'T12:00:00Z'))
/** The next 7 nights, right under the day's own counts: one outlined box, smaller than the tiles above it so the day's work still leads. */
function weekHtml(w: PaceWeek): string {
  const figs: [string, string][] = [[usd(w.revenue), 'booked revenue'], [pct(w.occ), 'occupied'], ...(w.rate != null ? [[usd(w.rate), 'average rate'] as [string, string]] : [])]
  const fig = ([v, label]: [string, string], i: number) => `<td valign="top" style="padding:10px 0 0 ${i ? 10 : 0}px;font-family:${F};text-align:left"><div class="g-num" style="font-size:24px;line-height:1.1;font-weight:bold;white-space:nowrap;color:${C.forest}">${v}</div><div class="g-mut" style="margin-top:4px;font-size:13px;line-height:1.3;color:${C.muted}">${label}</div></td>`
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin-top:6px"><tr><td class="g-sheet g-line" bgcolor="${C.sheet}" style="background:${C.sheet};color:${C.ink};border:2px solid ${C.forest};padding:13px 14px;font-family:${F};text-align:left">
<div class="g-ink" style="font-size:16px;line-height:1.35;font-weight:bold;color:${C.ink}">Next 7 nights <span class="g-mut" style="font-size:14px;font-weight:normal;color:${C.muted}">tonight to ${shortDay(w.to)}</span></div>
${table(`<tr>${figs.map(fig).join('')}</tr>`)}
<div class="g-mut" style="margin-top:10px;font-size:14px;line-height:1.4;color:${C.muted}">Airbnb ${usd(w.airbnb)}, Garden ${usd(w.garden)}</div></td></tr></table>`
}

=======
>>>>>>> origin/main
/** The whole email from the model. Every fact the old layout carried is here. */
export function gardenMailHtml(m: GardenModel, o: GardenMailOpts): string {
  const c = m.counts
  const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

  const hero = `<tr><td bgcolor="${C.forest}" style="background:${C.forest};color:#FFFFFF;font-family:${F};${PAD};padding-top:24px;padding-bottom:24px">${table(`<tr>
<td valign="middle" style="font-family:${F};color:#FFFFFF;text-align:left">
<p style="margin:0;font-size:14px;line-height:1.4;font-weight:bold;color:${C.onForest}">The Garden Hotel &amp; Resort</p>
<p style="margin:6px 0 0;font-size:30px;line-height:1.1;white-space:nowrap;font-weight:bold;color:#FFFFFF">${esc(o.dayLabel)}</p>
<p style="margin:8px 0 0;font-size:14px;line-height:1.4;color:${C.onForest}">Front desk and housekeeping</p>
</td><td width="69" align="right" valign="middle" style="width:69px;padding-left:12px"><img src="${esc(o.leafUrl)}" width="69" height="90" alt="" style="display:block;width:69px;height:90px;border:0"></td></tr>`)}</td></tr>`

  const big = (n: number, label: string) => `<td class="g-tile" bgcolor="${C.tile}" align="center" width="33%" style="width:33%;background:${C.tile};color:${C.ink};font-family:${F};padding:14px 2px 13px;text-align:center"><div class="g-num" style="font-size:42px;line-height:1;font-weight:bold;color:${C.forest}">${n}</div><div class="g-mut" style="margin-top:5px;font-size:14px;line-height:1.3;color:${C.muted}">${label}</div></td>`
  const gap = '<td width="6" style="width:6px;font-size:0;line-height:0">&nbsp;</td>'
  const flags = [
    c.noRoom ? word(`${pl(c.noRoom, 'arrival has', 'arrivals have')} no room`, 'red') : word('Every arrival has a room', 'green'),
    c.oos ? word(`${c.oos} out of service`, 'amber') : '',
  ].filter(Boolean).join('<br>')
  const score = row(table(`<tr>${big(c.arrivals, c.arrivals === 1 ? 'arrival' : 'arrivals')}${gap}${big(c.departures, c.departures === 1 ? 'departure' : 'departures')}${gap}${big(c.stayovers, c.stayovers === 1 ? 'stayover' : 'stayovers')}</tr>`)
    + `<div style="height:6px;line-height:6px;font-size:0">&nbsp;</div>`
    + table(`<tr>${c.turns ? `<td bgcolor="${C.forest}" align="center" width="33%" style="width:33%;text-align:center;background:${C.forest};color:#FFFFFF;font-family:${F};padding:12px 4px"><div style="font-size:42px;line-height:1;font-weight:bold;color:#FFFFFF">${c.turns}</div><div style="margin-top:4px;font-size:14px;line-height:1.3;color:#FFFFFF">same-day ${c.turns === 1 ? 'turn' : 'turns'}</div></td>${gap}` : ''}<td class="g-tile" bgcolor="${C.tile}" valign="middle" style="background:${C.tile};color:${C.ink};font-family:${F};padding:12px 14px;font-size:16px;line-height:1.5;text-align:left">${flags}</td></tr>`)
<<<<<<< HEAD
    + (o.pace?.week ? weekHtml(o.pace.week) : '')
=======
>>>>>>> origin/main
    + `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin-top:14px"><tr><td align="center" bgcolor="${C.forest}" style="background:${C.forest};border-radius:8px"><a href="${esc(o.boardUrl)}" style="display:block;padding:14px 16px;font-family:${F};font-size:16px;line-height:1.25;font-weight:bold;color:#FFFFFF;text-align:center;text-decoration:none">Open the Garden board</a></td></tr></table>`, 20)

  const fix = m.fixFirst.length ? band('Fix first', m.fixFirst.length, 'red') + row(table(m.fixFirst.slice(0, FIX_CAP).map((f, i) => {
    const tone = f.kind === 'oos' || f.kind === 'vacant' ? 'amber' : 'red'
    const html = `<tr>${cell(`${word(TAG[f.kind] || 'Check', tone)}<br>${f.room ? `<b style="font-size:19px">${esc(f.room)}</b> ` : ''}${esc(f.fact)}<br>${mut(esc(f.next))}`)}</tr>`
    return i ? html : noTopRule(html)
  }).join('')) + (m.fixFirst.length > FIX_CAP ? line(mut(`+${m.fixFirst.length - FIX_CAP} more on the board`), 4) : ''), 4) : ''

  // One table for all the floors, so the room numbers and names line up down the page.
  const floor = (a: string) => a === 'Other' ? 'Other rooms' : a
  const turns = m.turns.filter(t => t.kind === 'turn'), outs = m.turns.filter(t => t.kind === 'checkout')
  const turnsHtml = c.turns ? band('Same-day turns', c.turns) + row(table(byArea(turns).map(g =>
    `<tr><td colspan="2" class="g-mut" style="text-align:left;padding:14px 0 6px;font-family:${F};font-size:14px;line-height:1.3;font-weight:bold;color:${C.muted}">${esc(floor(g.area))}</td></tr>`
    + g.rows.map(t => {
      const meta = [t.party ? esc(t.party) : '', t.who ? 'cleaner ' + esc(t.who) : ''].filter(Boolean).join(', ')
      const st = stateWord(t.state)
      return `<tr>${cell(esc(t.room), ROOM)}${cell(`${esc(t.out || 'Guest')} out, <b>${esc(t.in || 'Guest')} in</b>${meta ? `<br>${mut(meta)}` : ''}${st ? `<br>${st}` : ''}`)}</tr>`
    }).join('')).join('')), 4) : ''

  const outsHtml = c.checkouts ? band('Checkouts, no arrival', c.checkouts) + row(table(byArea(outs).map((g, i) => (i ? (x: string) => x : noTopRule)(
    `<tr>${cell(mut(esc(floor(g.area))), 'width:62px;padding-right:12px;white-space:nowrap;line-height:1.7;padding-top:7px;padding-bottom:7px')}${cell(g.rows.map(t => esc(t.room)).join(' &nbsp; '), 'font-size:18px;line-height:1.45;font-weight:bold;padding-top:7px;padding-bottom:7px')}</tr>`)).join('')), 4) : ''

  const lost = c.virtualOut ? band('Find the room first', c.virtualOut, 'amber') + row(line(`${word(pl(c.virtualOut, 'checkout is', 'checkouts are') + ' on a virtual room', 'amber')}. Cloudbeds doesn't say which room, so find it before the crew goes up.${m.virtualOut.length ? ` <b>${m.virtualOut.map(esc).join(', ')}</b>` : ''}`, 0), 14) : ''

  const stay = (c.departures ? '' : band('No checkouts today', null)) + row(`<div class="g-tile" style="background:${C.tile};color:${C.ink};padding:13px 14px;font-size:15px;line-height:1.5"><b>${pl(c.stayovers, 'stayover', 'stayovers')} in house.</b>${c.stayoversSkipped ? ` ${pl(c.stayoversSkipped, 'skips', 'skip')} service today (DND or no HK).` : ''}</div>`, 20)

  const heldNote = m.held.length ? line(mut(`Held for a guest, not out of service: ${m.held.map(h => `${esc(h.room)} (until ${esc(h.until)})`).join(', ')}`)) : ''
  const oos = m.oos.length ? band('Out of service', m.oos.length, 'amber') + row(table(m.oos.slice(0, OOS_CAP).map((x, i) => (i ? (h: string) => h : noTopRule)(
    `<tr>${cell(esc(x.room), ROOM)}${cell(esc(x.reason.charAt(0).toUpperCase() + x.reason.slice(1)))}${cell(mut(x.until === 'no end date' ? 'No end date' : 'Until ' + esc(x.until)), 'text-align:right;white-space:nowrap;padding-left:8px')}</tr>`)).join(''))
    + (m.oos.length > OOS_CAP ? line(mut(`+${m.oos.length - OOS_CAP} more on the board`), 4) : '') + heldNote, 4) : heldNote ? row(heldNote, 10) : ''

  const t = m.tomorrow
  const tom = band(`Tomorrow, ${o.tomorrowLabel}`, null) + row(table(`<tr><td class="g-tile" bgcolor="${C.tile}" valign="middle" width="84" style="width:84px;background:${C.tile};color:${C.ink};text-align:center;font-family:${F};padding:14px 0"><div class="g-num" style="font-size:42px;line-height:1;font-weight:bold;color:${C.forest}">${t.arrivals}</div></td>
<td class="g-tile" bgcolor="${C.tile}" valign="middle" style="background:${C.tile};color:${C.ink};text-align:left;font-family:${F};padding:14px 14px 14px 0;font-size:15px;line-height:1.45"><b>${t.arrivals === 1 ? 'arrival' : 'arrivals'}</b>${t.rooms.length || t.more ? `<br>${t.rooms.map(esc).join(', ')}${t.more ? `${t.rooms.length ? ' and ' : ''}${t.more} more on the board` : ''}` : ''}</td></tr>`), 14)

  const foot = row(`<p class="g-ink" style="margin:0;font-size:15px;line-height:1.5;font-weight:bold;color:${C.ink}">Confirm access before entering any room.</p>
<p class="g-mut" style="margin:6px 0 0;font-size:13px;line-height:1.55;color:${C.muted}">From Cloudbeds${o.synced ? `, synced ${esc(o.synced)} ET` : ''}. Sent every day at 7 AM by Lighthouse, Stay Hospitality.</p>`, 20, 24)

  // What the inbox list shows under the subject.
  const pre = [pl(c.arrivals, 'arrival', 'arrivals'), pl(c.departures, 'departure', 'departures'), pl(c.turns, 'same-day turn', 'same-day turns'), c.noRoom ? pl(c.noRoom, 'arrival has', 'arrivals have') + ' no room' : 'every arrival has a room'].join(', ')

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>Garden Hotel morning</title><style>${DARK}</style></head>
<body class="g-page" bgcolor="${C.page}" style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%;text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${C.page}">${esc(pre)}</div>
<table role="presentation" class="g-page" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${C.page}" style="width:100%;border-collapse:collapse;background:${C.page}"><tr><td align="center" style="padding:0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse">
${[hero, score, fix, turnsHtml, outsHtml, lost, stay, oos, tom, o.pace ? paceHtml(o.pace) : '', foot].filter(Boolean).join('\n')}
</table></td></tr></table></body></html>`
}
