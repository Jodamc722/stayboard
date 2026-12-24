// node lib/__tests__/garden-pace.test.mjs — revenue and pace on the Garden Hotel morning email. Made-up numbers.
const P = await import('../briefs/garden-pace.ts')
const { gardenMailHtml } = await import('../briefs/garden-mail.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name} (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`) } }
eq('month span', P.monthSpan('2026-12-23'), { from: '2026-12-01', to: '2026-12-31' })
eq('next month crosses the year', P.monthSpan('2026-12-23', 1), { from: '2027-01-01', to: '2027-01-31' })
eq('last month crosses the year', P.monthSpan('2027-01-05', -1), { from: '2026-12-01', to: '2026-12-31' })
const nights = (rns, rev) => { const out = []; for (let t = Date.parse('2026-11-01T00:00:00Z'); t <= Date.parse('2027-01-31T00:00:00Z'); t += 86400000) { const date = new Date(t).toISOString().slice(0, 10), k = date < '2026-12-01' ? 0 : date < '2027-01-01' ? 1 : 2; out.push({ date, inv: 100, rns: rns[k], rev: rev[k] }) } return out }
const days = { botanica: nights([20, 10, 2], [2000, 1000, 200]), garden: nights([30, 40, 8], [3000, 4000, 800]), all: nights([50, 50, 10], [5000, 5000, 1000]) }
const booked = [
  { side: 'garden', status: 'confirmed', checkIn: '2026-12-30', checkOut: '2027-01-03', nights: 4, total: 400 },   // 2 nights each side of the year
  { side: 'botanica', status: 'confirmed', checkIn: '2026-12-24', checkOut: '2026-12-26', nights: 2, total: 300 },
  { side: 'garden', status: 'canceled', checkIn: '2026-12-24', checkOut: '2026-12-26', nights: 2, total: 9999 },
]
const m = P.paceModel({ today: '2026-12-23', days, booked })
eq('this month', m.month.rows.map(r => [r.label, r.revenue, Math.round(r.occ * 100), r.added]), [['Airbnb', 31000, 10, 300], ['Garden', 124000, 40, 200], ['Whole property', 155000, 50, 500]])
eq('next month', [m.next.name, ...m.next.rows.map(r => [r.revenue, r.added])], ['January', [6200, 0], [24800, 200], [31000, 200]])
eq('whole property equals the report', m.month.rows[2].revenue, 31 * 5000)
eq('nights already stayed, tonight not included', [m.earned, m.nightsLeft], [22 * 5000, 9])
eq('last month', [m.last.name, m.last.revenue, m.last.occ], ['November', 150000, .5])
eq('first of the month', (({ earned, nightsLeft }) => [earned, nightsLeft])(P.paceModel({ today: '2027-01-01', days, booked: [] })), [0, 31])
const g = { date: '2026-12-23', counts: { arrivals: 1, departures: 1, turns: 0, checkouts: 1, virtualOut: 0, stayovers: 1, stayoversSkipped: 0, oos: 0, held: 0, noRoom: 0 }, fixFirst: [], turns: [], virtualOut: [], oos: [], held: [], tomorrow: { arrivals: 0, rooms: [], more: 0 } }
const o = { dayLabel: 'Wed, Dec 23', tomorrowLabel: 'Dec 24', boardUrl: 'https://lh.test', leafUrl: 'https://lh.test/x.png' }
const html = gardenMailHtml(g, { ...o, pace: m }), text = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
for (const w of ['December booked so far, 9 nights to go', 'Airbnb $31,000 10% +$300', 'Garden $124,000 40% +$200', 'Whole property $155,000 50% +$500', '$110,000 is from nights already stayed.', 'November ended at $150,000, 50% occupied.', 'January booked so far']) eq('email says: ' + w, text.includes(w), true)
eq('revenue comes after the day\'s work', html.indexOf('Revenue and pace') > html.indexOf('Tomorrow, Dec 24'), true)
eq('no money at all without it', /\$|Revenue/.test(gardenMailHtml(g, o).replace(/<style>[\s\S]*?<\/style>/, '')), false)
eq('nothing under 13px', [...html.replace(/display:none[^>]*/g, '').matchAll(/font-size:(\d+)px/g)].every(x => +x[1] >= 13 || x[1] === '0'), true)
console.log(`garden-pace: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
