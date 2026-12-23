// node lib/__tests__/garden-mail.test.mjs
// THE GARDEN HOTEL MORNING EMAIL (lib/briefs/garden-mail.ts): every fact is on it, it reads on a phone in light and
// dark, and it stays under Gmail's clip line. Names are made up.
const { gardenMailHtml } = await import('../briefs/garden-mail.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const T = (room, area, kind, out, inn, party, state, who) => ({ room, area, kind, out, in: inn, party, state, who })
const model = (over = {}) => ({
  date: '2026-12-11',
  counts: { arrivals: 24, departures: 5, turns: 2, checkouts: 2, virtualOut: 1, stayovers: 29, stayoversSkipped: 3, oos: 1, held: 1, noRoom: 1 },
  fixFirst: [{ kind: 'noroom', room: '', fact: 'Fay (3 guests) arrives today, 3 nights, with no room assigned', next: 'Assign a room in Cloudbeds before check-in.' }, { kind: 'vacant', room: '118', fact: 'guest checked in but the room shows vacant in Cloudbeds', next: 'Confirm the guest is in this room and fix the status.' }],
  turns: [T('210', '200s', 'turn', 'Ann', 'Bo & Co', '2 guests', 'todo', 'Maria'), T('1105', '1000s', 'turn', 'Di', 'Ed', '1 guest', 'waiting', ''), T('207', '200s', 'checkout', 'Zed', '', '', 'waiting', ''), T('306', '300s', 'checkout', 'Yan', '', '', 'waiting', '')],
  virtualOut: ['Vera'], oos: [{ room: '1207', reason: 'maintenance', until: 'Dec 31' }], held: [{ room: '1203', reason: 'held for a guest', until: 'Dec 25' }],
  tomorrow: { arrivals: 32, rooms: ['203', '211'], more: 30 }, ...over,
})
const o = { dayLabel: 'Fri, Dec 11', tomorrowLabel: 'Dec 12', synced: '6:35 AM', boardUrl: 'https://lh.test/garden', leafUrl: 'https://lh.test/garden-leaf-lime.png' }
const html = gardenMailHtml(model(), o)
const text = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<br>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')
for (const want of ['Fri, Dec 11', '24 arrivals', '5 departures', '29 stayovers', '2 same-day turns', '1 arrival has no room', '1 out of service', 'Fay (3 guests) arrives today', 'Assign a room in Cloudbeds', 'No room', 'Check room', '118 guest checked in',
  '210 Ann out, Bo &amp; Co in', '2 guests, cleaner Maria', 'Out, clean now', '1105 Di out, Ed in', '200s 207', '300s 306', 'Vera', "doesn't say which room", '3 skip service today', '1207 Maintenance Until Dec 31', '1203 (until Dec 25)', '32 arrivals tomorrow, Dec 12', '203, 211 and 30 more on the board', 'Confirm access before entering any room.', 'synced 6:35 AM ET']) ok('says: ' + want, text.includes(want))
ok('links the board', html.includes('href="https://lh.test/garden"'))
ok('no text under 13px (hidden preview line and spacers aside)', [...html.replace(/display:none[^>]*/g, '').matchAll(/font-size:(\d+(?:\.\d+)?)px/g)].every(m => Number(m[1]) >= 13))
ok('declares light and dark', html.includes('name="color-scheme" content="light dark"') && html.includes('prefers-color-scheme:dark'))
ok('every filled cell sets its text colour too', [...html.matchAll(/<td[^>]*bgcolor="[^"]+"[^>]*style="([^"]*)"/g)].every(m => /font-size:0/.test(m[1]) || /border-radius/.test(m[1]) || /(^|;)color:/.test(m[1])))

// Contrast, WCAG AA for body text, in both palettes.
const lum = h => { const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2] }
const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
const dark = cls => (html.match(new RegExp('\\.' + cls + '\\{[^}]*?(?:background|color):(#[0-9A-F]{6})', 'i')) || [])[1]
for (const bg of ['#FFFFFF', '#EEF5EB']) for (const fg of ['#10261A', '#4C5F52', '#CF2F16', '#0B6B36', '#8F4700']) { ok(`light ${fg} on ${bg}`, cr(fg, bg) >= 4.5); ok(`light ${fg} is in the email`, html.includes(fg)) }
for (const bg of ['g-sheet', 'g-tile']) for (const fg of ['g-ink', 'g-mut', 'g-red', 'g-green', 'g-amber']) ok(`dark ${fg} on ${bg}`, cr(dark(fg), dark(bg)) >= 4.5)
for (const [fg, bg] of [['#C8F169', '#0B3B21'], ['#DDEBDF', '#0B3B21'], ['#FFFFFF', '#CF2F16'], ['#FFFFFF', '#17733D'], ['#FFFFFF', '#8F4700'], ['#FFFFFF', '#0B3B21'], ['#0B3B21', '#C8F169']]) ok(`band ${fg} on ${bg}`, cr(fg, bg) >= 4.5)

// Quiet day: empty sections go away and nothing prints as undefined.
const quiet = gardenMailHtml(model({ counts: { arrivals: 1, departures: 0, turns: 0, checkouts: 0, virtualOut: 0, stayovers: 1, stayoversSkipped: 0, oos: 0, held: 0, noRoom: 0 }, fixFirst: [], turns: [], virtualOut: [], oos: [], held: [], tomorrow: { arrivals: 0, rooms: [], more: 0 } }), { ...o, synced: undefined })
ok('quiet day drops empty sections', !/Fix first|Out of service|Same-day turns|undefined|NaN/.test(quiet) && quiet.includes('No checkouts today') && quiet.includes('Every arrival has a room'))
// A full house: 60 turns and 95 checkouts stay under Gmail's clip line (about 102 KB).
const many = []
for (let i = 0; i < 155; i++) many.push(T(String(200 + i), `${2 + Math.floor(i / 25)}00s`, i < 60 ? 'turn' : 'checkout', 'Alexandria', i < 60 ? 'Maximiliano' : '', i < 60 ? '2 guests' : '', 'todo', 'Jeanette'))
const full = gardenMailHtml(model({ counts: { ...model().counts, turns: 60, checkouts: 95 }, turns: many }), o)
ok(`full house under the clip line (${Buffer.byteLength(full)} bytes)`, Buffer.byteLength(full) < 100_000)
ok('full house lists every room', many.every(t => full.includes('>' + t.room + '<') || full.includes(t.room)))
console.log(`garden-mail: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
