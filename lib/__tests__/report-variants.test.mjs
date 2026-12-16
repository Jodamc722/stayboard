// node lib/__tests__/report-variants.test.mjs
// Slide style variants, optional slides and their arithmetic (lib/report-variants.ts). Figures made up.
const V = await import('../report-variants.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

// ---- Selection and fallback ----
eq('an old report (no content.variant) is Classic everywhere', V.VARIANT_SLIDES.map(k => V.chosenVariant({}, k)), ['classic', 'classic', 'classic', 'classic', 'classic', 'classic'])
eq('null content is Classic', V.chosenVariant(null, 'snapshot'), 'classic')
eq('a stored choice is read', V.chosenVariant({ variant: { snapshot: 'a', voices: 'b' } }, 'voices'), 'b')
eq('garbage is Classic', V.chosenVariant({ variant: { snapshot: 'x' } }, 'snapshot'), 'classic')
eq('chosen A with its data: A', V.effectiveVariant({ variant: { ahead: 'a' } }, 'ahead', { a: true, b: false }), 'a')
eq('chosen A without its data: falls back to Classic', V.effectiveVariant({ variant: { ahead: 'a' } }, 'ahead', { a: false, b: true }), 'classic')
eq('chosen B without its data: Classic, never A', V.effectiveVariant({ variant: { voices: 'b' } }, 'voices', { a: true, b: false }), 'classic')
eq('Classic stays Classic whatever is available', V.effectiveVariant({}, 'hero', { a: true, b: true }), 'classic')
ok('every variant slide has help for A and B', V.VARIANT_SLIDES.every(k => V.VARIANT_HELP[k].a && V.VARIANT_HELP[k].b))

// ---- Optional slides: off by default ----
ok('optional slides are off by default', V.EXTRA_SLIDES.every(k => !V.extraOn({}, k)))
eq('toggle on', V.toggleExtra(undefined, 'waterfall'), ['waterfall'])
eq('toggle off', V.toggleExtra(['waterfall', 'compare'], 'waterfall'), ['compare'])
ok('on when listed', V.extraOn({ extraSlides: ['decisions'] }, 'decisions') && !V.extraOn({ extraSlides: ['decisions'] }, 'compare'))

// ---- The waterfall ties to the statement ----
// gross 24,000 (accom 21,000 + cleaning 3,000); channel fees 2,100. Statement: rental 18,500,
// commission 3,700 (20%), net 14,300 -> charges 500.
const w = V.waterfallSteps({ gross: 24000, fees: 2100, cleaning: 3000, statement: { rental: 18500, commission: 3700, net: 14300 } })
ok('it ties', w.ties)
eq('the steps', w.steps.map(s => [s.key, s.value]), [['gross', 24000], ['fees', -2100], ['cleaning', -3000], ['adjust', -400], ['rental', 18500], ['commission', -3700], ['charges', -500], ['net', 14300]])
const sum = w.steps.filter(s => s.kind !== 'total').reduce((a, s) => a + s.value, 24000)
eq('gross - fees - cleaning ± adjustment - commission - expenses = statement net', Math.round(sum * 100) / 100, 14300)
eq('the last bar ends exactly on the statement net', w.steps[w.steps.length - 1].to, 14300)
ok('totals are drawn from zero', w.steps.filter(s => s.kind === 'total').every(s => s.from === 0))
ok('each running step starts where the last ended', w.steps.every((s, i) => s.kind === 'total' || i === 0 || s.from === w.steps[i - 1].to))
const cents = V.waterfallSteps({ gross: 1000.1, fees: 100.05, cleaning: 0, statement: { rental: 900.05, commission: 180.01, net: 720.04 } })
ok('ties to the cent; a zero line is left out', cents.ties && !cents.steps.some(s => s.key === 'cleaning' || s.key === 'adjust' || s.key === 'charges'))
const credit = V.waterfallSteps({ gross: 5000, fees: 500, cleaning: 600, statement: { rental: 3900, commission: 780, net: 3200 } })
ok('a credit on the statement shows as an UP step and still ties', credit.ties && credit.steps.find(s => s.key === 'charges').kind === 'up')

// ---- Sparklines from zero ----
eq('points from a zero baseline', V.sparkPoints([0, 50, 100], 100, 20), '0,20 50,10 100,0')
eq('a flat series sits at the top, not on a stretched axis', V.sparkPoints([40, 40], 10, 10), '0,0 10,0')
eq('negative and junk read as zero', V.sparkPoints([-5, 'x', 10], 20, 10), '0,10 10,10 20,0')
eq('no points: empty', V.sparkPoints([], 10, 10), '')
eq('last six months', V.lastMonths([1, 2, 3, 4, 5, 6, 7, 8], 6), [3, 4, 5, 6, 7, 8])
eq('fewer than six', V.lastMonths([1, 2], 6), [1, 2])

// ---- Heat strip ----
const cal = { units: [{ liveFrom: null }, { liveFrom: null }, { liveFrom: '2026-11-03' }], stays: [
  { u: 0, ci: '2026-11-01', co: '2026-11-03' }, { u: 1, ci: '2026-11-02', co: '2026-11-04', own: true }, { u: 2, ci: '2026-11-03', co: '2026-11-05' },
] }
eq('booked over live units, owner stays left out', V.heatDays(cal, '2026-11-01', '2026-11-04').map(d => [d.date.slice(8), d.booked, d.units, d.pct]),
  [['01', 1, 2, 50], ['02', 1, 2, 50], ['03', 1, 3, 33], ['04', 1, 3, 33]])
eq('no calendar: no strip', V.heatDays(null, '2026-11-01', '2026-11-04'), [])

console.log(`report-variants: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
