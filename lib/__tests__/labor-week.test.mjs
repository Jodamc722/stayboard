// node --experimental-strip-types lib/__tests__/labor-week.test.mjs
// THE KPI WEEK OPENED UP (Jon, 2026-12-28): the markets, the days and the people behind labor cost per clean add up to
// the same figure, a shared clean shows for both people and counts once, and dollars never reach somebody without them.
// Fake people and pay only.
const { register } = await import('node:module')
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { if (/^\\.\\.?\\//.test(s) && !/\\.[a-z]+$/.test(s)) { try { return await n(s + '.ts', c) } catch {} } return n(s, c) }"))
const R = await import('../labor-week-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const near = (a, b, e = 0.02) => Math.abs((a ?? NaN) - b) < e
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0)

ok('Capri and Lucerne are West Palm', R.kpiAreaOf('North', 'Capri', 'Capri 114 - Suite', 'Lake Worth Beach') === 'westpalm' && R.kpiAreaOf('North', '101', '101/2 Lucerne - STU', 'Lake Worth Beach') === 'westpalm')
ok('Boynton stands on its own', R.kpiAreaOf('North', 'Surfside', 'Surfside 4 - Studio', 'Boynton Beach') === 'boynton')
ok('another Palm Beach home is neither', R.kpiAreaOf('North', 'Amrit', 'Amrit 1205', 'Riviera Beach') === 'north')
ok('Miami and Broward stay as they are', R.kpiAreaOf('Miami', 'Elser') === 'miami' && R.kpiAreaOf('Broward', 'Eden') === 'broward')

const D = ['2026-12-20', '2026-12-21', '2026-12-22']
const cl = (id, day, who, area, byHk = true) => ({ id, day, who, byHk, area, unit: 'Unit ' + id, expCost: 40 })
const L = {
  cleans: [cl('1', D[0], 'Ana', 'boynton'), cl('2', D[1], 'Ana', 'westpalm'), cl('3', D[1], 'Ana', 'westpalm'), cl('4', D[0], 'Bo', 'miami'), cl('5', D[2], 'Tech', 'miami', false)],
  people: [
    { name: 'Ana', home: 'north', hours: 16, payroll: 400, agency: 'x', salaried: false, days: [{ day: D[0], hours: 8, wages: 160 }, { day: D[1], hours: 8, wages: 160 }] },
    { name: 'Bo', home: 'miami', hours: 20, payroll: 440, agency: null, salaried: false, days: [{ day: D[0], hours: 10, wages: 200 }, { day: D[2], hours: 10, wages: 200 }] },
  ],
}
const { areas, total } = R.weekAreas(L), days = R.weekDays(L, D), at = k => areas.find(a => a.key === k)
ok('the total is all housekeeping pay over every counted clean', total.cleans === 5 && near(total.pay, 840) && near(total.perClean, 168) && near(total.hoursPerClean, 7.2))
ok('each day goes to the market cleaned that day', near(at('boynton').pay, 200) && near(at('westpalm').perClean, 100) && near(at('miami').pay, 440))
ok('a clean by another crew counts and adds no pay', at('miami').cleans === 2 && at('miami').byOthers === 1)
ok('markets add up to the total', near(sum(areas, a => a.pay), 840) && sum(areas, a => a.cleans) === 5 && near(sum(areas, a => a.hours), 36))
ok('days add up to the total', near(sum(days, d => d.pay), 840) && sum(days, d => d.cleans) === 5 && near(sum(days, d => d.hours), 36))
ok('a day with hours and no own clean still lands in the market the person cleans', near(days[2].areas.find(a => a.key === 'miami').hours, 10))
ok('markets picked together read as one', near(R.sumAreas(areas, ['westpalm', 'boynton']).perClean, 133.33) && R.sumAreas(areas, null).cleans === 5 && R.sumAreas(areas, ['miami']).label === 'Miami')

const task = (id, day, people, minutes, more = {}) => ({ id, day, who: people[0] || null, people, team: people, name: 'Departure Clean', unit: 'Unit ' + id, clean: true, done: true, started: true, minutes, usualMin: 120, ...more })
const T = [task('1', D[0], ['Ana'], 120), task('2', D[1], ['Ana', 'Bo'], 60), task('3', D[1], ['Ana'], 2000), task('4', D[0], ['Bo'], 300), task('6', D[2], ['Ana'], 20), task('7', D[2], [], null, { done: false })]
const P = R.peopleWeek(L, T, D), ana = P.find(p => p.name === 'Ana'), bo = P.find(p => p.name === 'Bo')
ok('a shared clean shows for both and is half each', bo.cleans === 2 && bo.shared === 1 && near(bo.share, 1.5) && ana.shared === 1)
ok('a timer left on overnight is not work time', near(ana.timedH, (120 + 60 + 20) / 60))
ok('clocked time with no task is the gap', near(bo.gapH, (10 - 5) + 10) && bo.days.find(d => d.day === D[2]).tasks.length === 0)
ok('nobody is on a clean that has no one on it', !P.some(p => p.days.some(d => d.tasks.some(t => t.id === '7'))))

const look = R.lookInto(L, P, T, days, total, areas, { noFee: ['Agency One'], noCheckout: [{ unit: 'Unit 9', day: D[1], who: 'Ana' }] }), has = k => look.some(l => l.key === k)
ok('hours with hardly any cleans come up', has('few:Bo'))
ok('long, left-on and too-short timers come up', has('long:4') && has('run:3') && has('short'))
ok('open cleans, no-checkout cleans and a missing agency fee come up', has('open') && has('nocheckout') && has('nofee'))
ok('a clocked day with nothing assigned comes up', look.find(l => l.key === 'bare')?.detail.includes('Bo'))
ok('biggest first', look.every((l, i) => !i || look[i - 1].weight >= l.weight))
ok('a quiet week says nothing', R.lookInto({ cleans: [], people: [] }, [], [], [], { ...total, hoursPerClean: null }, []).length === 0)

const hid = R.hideMoney({ areas, total })
ok('without the money permission no dollar is left', hid.total.pay === null && hid.areas.every(a => a.pay === null && a.perClean === null && a.goal === null) && hid.total.cleans === 5)
ok('and a sum of hidden markets stays hidden', R.sumAreas(hid.areas, null).perClean === null && near(R.sumAreas(hid.areas, null).hoursPerClean, 7.2))

console.log(`labor week: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
