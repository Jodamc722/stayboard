// node --experimental-strip-types lib/__tests__/botanica-cleaning.test.mjs
// Botanica's cleaning fee is always in ADR and gross revenue (Jon 2026-12-30; lib/garden/botanica-rule splitCleaning). Fake data only.
const { register } = await import('node:module')
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { if (s.startsWith('@/')) s = new URL('../../' + s.slice(2), '" + import.meta.url + "').href; if (/^(\\.\\.?\\/|file:)/.test(s) && !/\\.[a-z]+$/.test(s)) { try { return await n(s + '.ts', c) } catch {} } return n(s, c) }"))
const { readFileSync } = await import('node:fs')
const R = await import('../garden/botanica-rule.ts')
const S = await import('../garden/segment-stays.ts')
const B = await import('../basis.ts')
const RC = await import('../brain/rc-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const src = f => readFileSync(new URL('../../' + f, import.meta.url), 'utf8')

// The rule
eq('Botanica: the whole fee is room revenue', R.splitCleaning('60', true), { rent: 60, cleaning: 0 })
eq('any other unit: the fee keeps its own line', R.splitCleaning('60', false), { rent: 0, cleaning: 60 })
eq('no fee on the booking: nothing is made up', [null, '', undefined, 'x'].map(v => R.splitCleaning(v, true).rent), [0, 0, 0, 0])
ok('counted once: the two sides always add back to the fee', [true, false].every(b => { const x = R.splitCleaning(75.5, b); return x.rent + x.cleaning === 75.5 }))
eq('which listings are Botanica', [{ building: 'Botanica' }, { nickname: 'Botanica 101' }, { title: 'x', name: 'BOTANICA' }, { building: 'Arya', nickname: 'Arya 101' }, null].map(R.isBotanicaListing), [true, true, true, false, false])

// Every basis carries it: 3 nights, $300 rent, $45 channel fee, $60 cleaning
const raw = bot => { const f = R.splitCleaning(60, bot); return { accomNum: 300 + f.rent, accomGrossNum: 300 + f.rent, cleaningNum: f.cleaning, feeNum: 45, occNights: 3, availNights: 30 } }
eq('Botanica ADR on net, before fees and gross', B.BASES.map(b => B.basisTriple(raw(true), b).adr), [105, 120, 120])
eq('Botanica revenue: gross is not counted twice', B.BASES.map(b => B.basisTriple(raw(true), b).revenue), [315, 360, 360])
eq('other units are unchanged', B.BASES.map(b => B.basisTriple(raw(false), b).revenue), [255, 300, 360])

// The nightly figures use the same rule, after the Expedia split
const stay = (listingId, source, grossAccom, cleaning) => ({ listingId, source, grossAccom, netAccom: grossAccom - 45, cleaning })
const list = [stay('bot', 'airbnb2', 300, 60), stay('bot', 'expedia', 360, 0), stay('other', 'airbnb2', 300, 60)]
RC.rcExpediaSplit(list); RC.rcBotanicaCleaning(list, id => id === 'bot')
eq('accommodation and cleaning, per stay', list.map(x => [x.grossAccom, x.netAccom, x.cleaning]), [[360, 315, 0], [360, 315, 0], [300, 255, 60]])

// From Cloudbeds the stay's total carries it, even when the room rate is close to nothing
const cb = { id: 'C1', status: 'confirmed', guest_name: 'Pat Fake', check_in: '2026-12-10', check_out: '2026-12-13', nights: 3, total: 360, room_revenue: 300, taxes_fees: 60, source: 'Airbnb (API)', room_names: ['4109'], lines: [], tpi: 'HMFAKE1' }
eq('Cloudbeds: revenue = room + fee', S.fromCb(cb).total, 360)
eq('Cloudbeds: a stay with no fee adds none', S.fromCb({ ...cb, taxes_fees: 0, total: 300 }).total, 300)

// No report can take it out again
for (const f of ['lib/garden/segments.ts', 'lib/garden/revenue.ts', 'lib/garden/report-depth.ts', 'components/GardenRevenue.tsx', 'components/GardenDepth.tsx', 'components/GardenViews.tsx'])
  ok(f + ' has no rent-only option', !/rentOnly|adrRent|'Rent only'|get\('rev'\)/.test(src(f)))
for (const f of ['lib/unit-revenue.ts', 'app/revenue/page.tsx', 'lib/owner-report.ts', 'lib/sales-report.ts', 'lib/eve/metrics.ts', 'lib/brain/rc-rules.ts'])
  ok(f + ' uses the one rule', /splitCleaning\(/.test(src(f)))
for (const f of ['lib/brain/unit-day.ts', 'lib/brain/reconcile.ts'])
  ok(f + ' uses the one rule', /rcBotanicaCleaning\(stays/.test(src(f)))

console.log(`botanica-cleaning: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
