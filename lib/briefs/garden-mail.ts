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

const C = {
  forest: '#0B3B21', lime: '#C8F169', onForest: '#DDEBDF',   // the hero and tomorrow bands, the same in light and dark
  page: '#E9F1E7', sheet: '#FFFFFF', tile: '#EEF5EB', ink: '#10261A', muted: '#4C5F52', rule: '#D3DFD0',
  coral: '#CF2F16', green: '#0B6B36', amber: '#8F4700', leaf: '#17733D',   // each also fills a band, with white on it
}
const F = 'Helvetica,Arial,sans-serif'
export const esc = (s: any): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Dark styles for the apps that read them (Apple Mail and others). The class names carry the light colour inline. */
const DARK = `:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){
.g-page{background:#07150D!important}
.g-sheet{background:#10231A!important;color:#F0F7EF!important}
.g-tile{background:#1A3326!important;color:#F0F7EF!important}
.g-ink{color:#F0F7EF!important}
.g-mut{color:#AFC4B4!important}
.g-rule{border-color:#2B4636!important}
.g-red{color:#FF9A85!important}
.g-green{color:#7FE0A2!important}
.g-amber{color:#FFC27A!important}
}`

const PAD = 'padding-left:20px;padding-right:20px'
const mut = (html: string) => `<span class="g-mut" style="color:${C.muted}">${html}</span>`
const word = (text: string, tone: 'red' | 'amber' | 'green') => `<span class="g-${tone}" style="color:${tone === 'red' ? C.coral : tone === 'amber' ? C.amber : C.green};font-weight:bold">${text}</span>`
const row = (inner: string, top = 26, bottom = 0) => `<tr><td class="g-sheet" bgcolor="${C.sheet}" style="background:${C.sheet};color:${C.ink};font-family:${F};text-align:left;${PAD};padding-top:${top}px;padding-bottom:${bottom}px">${inner}</td></tr>`
const table = (rows: string) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;border-spacing:0">${rows}</table>`
/** A section's heading: a solid band across the email, coloured by what it asks for (coral = act now, amber = watch, green = the day's work). */
const band = (text: string, count: number | null, color: string) => `<tr><td class="g-sheet" bgcolor="${C.sheet}" height="24" style="background:${C.sheet};height:24px;font-size:0;line-height:0">&nbsp;</td></tr><tr><td bgcolor="${color}" style="background:${color};color:#FFFFFF;font-family:${F};${PAD};padding-top:11px;padding-bottom:11px">${table(`<tr><td style="text-align:left;font-family:${F};font-size:20px;line-height:1.25;font-weight:bold;color:#FFFFFF">${esc(text)}</td>${count != null ? `<td align="right" style="font-family:${F};font-size:24px;line-height:1;font-weight:bold;color:#FFFFFF;text-align:right">${count}</td>` : ''}</tr>`)}</td></tr>`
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

export type GardenMailOpts = { dayLabel: string; tomorrowLabel: string; synced?: string; boardUrl: string; leafUrl: string }

/** The whole email from the model. Every fact the old layout carried is here. */
export function gardenMailHtml(m: GardenModel, o: GardenMailOpts): string {
  const c = m.counts
  const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

  const hero = `<tr><td bgcolor="${C.forest}" style="background:${C.forest};color:#FFFFFF;font-family:${F};${PAD};padding-top:24px;padding-bottom:24px">${table(`<tr>
<td valign="middle" style="font-family:${F};color:#FFFFFF;text-align:left">
<p style="margin:0;font-size:14px;line-height:1.4;font-weight:bold;color:${C.lime}">The Garden Hotel &amp; Resort</p>
<p style="margin:6px 0 0;font-size:30px;line-height:1.1;white-space:nowrap;font-weight:bold;color:#FFFFFF">${esc(o.dayLabel)}</p>
<p style="margin:8px 0 0;font-size:14px;line-height:1.4;color:${C.onForest}">Front desk and housekeeping</p>
</td><td width="69" align="right" valign="middle" style="width:69px;padding-left:12px"><img src="${esc(o.leafUrl)}" width="69" height="90" alt="" style="display:block;width:69px;height:90px;border:0"></td></tr>`)}</td></tr>`

  const big = (n: number, label: string, bg: string, fg: string) => `<td bgcolor="${bg}" align="center" width="33%" style="width:33%;background:${bg};color:${fg};font-family:${F};padding:14px 2px 13px;text-align:center"><div style="font-size:42px;line-height:1;font-weight:bold;color:${fg}">${n}</div><div style="margin-top:5px;font-size:14px;line-height:1.3;color:${fg}">${label}</div></td>`
  const gap = '<td width="6" style="width:6px;font-size:0;line-height:0">&nbsp;</td>'
  const flags = [
    c.noRoom ? word(`${pl(c.noRoom, 'arrival has', 'arrivals have')} no room`, 'red') : word('Every arrival has a room', 'green'),
    c.oos ? word(`${c.oos} out of service`, 'amber') : '',
  ].filter(Boolean).join('<br>')
  const score = row(table(`<tr>${big(c.arrivals, c.arrivals === 1 ? 'arrival' : 'arrivals', C.lime, C.forest)}${gap}${big(c.departures, c.departures === 1 ? 'departure' : 'departures', C.leaf, '#FFFFFF')}${gap}${big(c.stayovers, c.stayovers === 1 ? 'stayover' : 'stayovers', C.forest, '#FFFFFF')}</tr>`)
    + `<div style="height:6px;line-height:6px;font-size:0">&nbsp;</div>`
    + table(`<tr>${c.turns ? `<td bgcolor="${C.coral}" align="center" width="33%" style="width:33%;text-align:center;background:${C.coral};color:#FFFFFF;font-family:${F};padding:12px 4px"><div style="font-size:42px;line-height:1;font-weight:bold;color:#FFFFFF">${c.turns}</div><div style="margin-top:4px;font-size:14px;line-height:1.3;color:#FFFFFF">same-day ${c.turns === 1 ? 'turn' : 'turns'}</div></td>${gap}` : ''}<td class="g-tile" bgcolor="${C.tile}" valign="middle" style="background:${C.tile};color:${C.ink};font-family:${F};padding:12px 14px;font-size:16px;line-height:1.5;text-align:left">${flags}</td></tr>`)
    + `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin-top:14px"><tr><td align="center" bgcolor="${C.forest}" style="background:${C.forest};border-radius:8px"><a href="${esc(o.boardUrl)}" style="display:block;padding:14px 16px;font-family:${F};font-size:16px;line-height:1.25;font-weight:bold;color:#FFFFFF;text-align:center;text-decoration:none">Open the Garden board</a></td></tr></table>`, 20)

  const fix = m.fixFirst.length ? band('Fix first', m.fixFirst.length, C.coral) + row(table(m.fixFirst.slice(0, FIX_CAP).map((f, i) => {
    const tone = f.kind === 'oos' || f.kind === 'vacant' ? 'amber' : 'red'
    const html = `<tr>${cell(`${word(TAG[f.kind] || 'Check', tone)}<br>${f.room ? `<b style="font-size:19px">${esc(f.room)}</b> ` : ''}${esc(f.fact)}<br>${mut(esc(f.next))}`)}</tr>`
    return i ? html : noTopRule(html)
  }).join('')) + (m.fixFirst.length > FIX_CAP ? line(mut(`+${m.fixFirst.length - FIX_CAP} more on the board`), 4) : ''), 4) : ''

  // One table for all the floors, so the room numbers and names line up down the page.
  const floor = (a: string) => a === 'Other' ? 'Other rooms' : a
  const turns = m.turns.filter(t => t.kind === 'turn'), outs = m.turns.filter(t => t.kind === 'checkout')
  const turnsHtml = c.turns ? band('Same-day turns', c.turns, C.leaf) + row(table(byArea(turns).map(g =>
    `<tr><td colspan="2" class="g-mut" style="text-align:left;padding:14px 0 6px;font-family:${F};font-size:14px;line-height:1.3;font-weight:bold;color:${C.muted}">${esc(floor(g.area))}</td></tr>`
    + g.rows.map(t => {
      const meta = [t.party ? esc(t.party) : '', t.who ? 'cleaner ' + esc(t.who) : ''].filter(Boolean).join(', ')
      const st = stateWord(t.state)
      return `<tr>${cell(esc(t.room), ROOM)}${cell(`${esc(t.out || 'Guest')} out, <b>${esc(t.in || 'Guest')} in</b>${meta ? `<br>${mut(meta)}` : ''}${st ? `<br>${st}` : ''}`)}</tr>`
    }).join('')).join('')), 4) : ''

  const outsHtml = c.checkouts ? band('Checkouts, no arrival', c.checkouts, C.leaf) + row(table(byArea(outs).map((g, i) => (i ? (x: string) => x : noTopRule)(
    `<tr>${cell(mut(esc(floor(g.area))), 'width:62px;padding-right:12px;white-space:nowrap;line-height:1.7;padding-top:7px;padding-bottom:7px')}${cell(g.rows.map(t => esc(t.room)).join(' &nbsp; '), 'font-size:18px;line-height:1.45;font-weight:bold;padding-top:7px;padding-bottom:7px')}</tr>`)).join('')), 4) : ''

  const lost = c.virtualOut ? band('Find the room first', c.virtualOut, C.amber) + row(line(`${word(pl(c.virtualOut, 'checkout is', 'checkouts are') + ' on a virtual room', 'amber')}. Cloudbeds doesn't say which room, so find it before the crew goes up.${m.virtualOut.length ? ` <b>${m.virtualOut.map(esc).join(', ')}</b>` : ''}`, 0), 14) : ''

  const stay = (c.departures ? '' : band('No checkouts today', null, C.leaf)) + row(`<div class="g-tile" style="background:${C.tile};color:${C.ink};padding:13px 14px;font-size:15px;line-height:1.5"><b>${pl(c.stayovers, 'stayover', 'stayovers')} in house.</b>${c.stayoversSkipped ? ` ${pl(c.stayoversSkipped, 'skips', 'skip')} service today (DND or no HK).` : ''}</div>`, 20)

  const heldNote = m.held.length ? line(mut(`Held for a guest, not out of service: ${m.held.map(h => `${esc(h.room)} (until ${esc(h.until)})`).join(', ')}`)) : ''
  const oos = m.oos.length ? band('Out of service', m.oos.length, C.amber) + row(table(m.oos.slice(0, OOS_CAP).map((x, i) => (i ? (h: string) => h : noTopRule)(
    `<tr>${cell(esc(x.room), ROOM)}${cell(esc(x.reason.charAt(0).toUpperCase() + x.reason.slice(1)))}${cell(mut(x.until === 'no end date' ? 'No end date' : 'Until ' + esc(x.until)), 'text-align:right;white-space:nowrap;padding-left:8px')}</tr>`)).join(''))
    + (m.oos.length > OOS_CAP ? line(mut(`+${m.oos.length - OOS_CAP} more on the board`), 4) : '') + heldNote, 4) : heldNote ? row(heldNote, 10) : ''

  const t = m.tomorrow
  const tom = `<tr><td class="g-sheet" bgcolor="${C.sheet}" height="28" style="background:${C.sheet};height:28px;font-size:0;line-height:0">&nbsp;</td></tr><tr><td bgcolor="${C.forest}" style="background:${C.forest};color:#FFFFFF;font-family:${F};${PAD};padding-top:20px;padding-bottom:22px">${table(`<tr>
<td valign="middle" width="78" style="width:78px;text-align:left;font-family:${F};font-size:44px;line-height:1;font-weight:bold;color:${C.lime}">${t.arrivals}</td>
<td valign="middle" style="font-family:${F};color:#FFFFFF;text-align:left"><p style="margin:0;font-size:17px;line-height:1.3;font-weight:bold;color:#FFFFFF">${t.arrivals === 1 ? 'arrival' : 'arrivals'} tomorrow, ${esc(o.tomorrowLabel)}</p>${t.rooms.length || t.more ? `<p style="margin:4px 0 0;font-size:15px;line-height:1.45;color:${C.onForest}">${t.rooms.map(esc).join(', ')}${t.more ? `${t.rooms.length ? ' and ' : ''}${t.more} more on the board` : ''}</p>` : ''}</td></tr>`)}</td></tr>`

  const foot = row(`<p class="g-ink" style="margin:0;font-size:15px;line-height:1.5;font-weight:bold;color:${C.ink}">Confirm access before entering any room.</p>
<p class="g-mut" style="margin:6px 0 0;font-size:13px;line-height:1.55;color:${C.muted}">From Cloudbeds${o.synced ? `, synced ${esc(o.synced)} ET` : ''}. Sent every day at 7 AM by Lighthouse, Stay Hospitality.</p>`, 20, 24)

  // What the inbox list shows under the subject.
  const pre = [pl(c.arrivals, 'arrival', 'arrivals'), pl(c.departures, 'departure', 'departures'), pl(c.turns, 'same-day turn', 'same-day turns'), c.noRoom ? pl(c.noRoom, 'arrival has', 'arrivals have') + ' no room' : 'every arrival has a room'].join(', ')

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>Garden Hotel morning</title><style>${DARK}</style></head>
<body class="g-page" bgcolor="${C.page}" style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%;text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${C.page}">${esc(pre)}</div>
<table role="presentation" class="g-page" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${C.page}" style="width:100%;border-collapse:collapse;background:${C.page}"><tr><td align="center" style="padding:0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse">
${[hero, score, fix, turnsHtml, outsHtml, lost, stay, oos, tom, foot].filter(Boolean).join('\n')}
</table></td></tr></table></body></html>`
}
