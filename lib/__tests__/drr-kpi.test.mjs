import assert from 'node:assert/strict'
import { kpiSourceLine, drrUnitMinutes, kpiMinutesFor, drrMarket, drrTeam, srcSummary, shortName } from '../drr-kpi-rules.ts'
let n = 0; const ok = (f) => { f(); n++ }
const m = drrUnitMinutes([{ unit: 'Elser 4506', budgetMinutes: 118.4 }, { unit: 'Pelican 3', budgetMinutes: null }, { unit: '  Arya  906 ', budgetMinutes: '90' }])
ok(() => assert.equal(m.get('elser 4506'), 118))
ok(() => assert.equal(m.has('pelican 3'), false))
ok(() => assert.equal(m.get('arya 906'), 90))
ok(() => assert.equal(drrUnitMinutes(JSON.stringify([{ unit: 'A 1', budgetMinutes: 60 }])).get('a 1'), 60))
ok(() => assert.deepEqual(kpiMinutesFor('Elser 4506', m, { minutes: 120, skip: false }), { min: 118, src: 'drr' }))
ok(() => assert.deepEqual(kpiMinutesFor('Pelican 3', m, { minutes: 120, skip: false }), { min: 120, src: 'estimate' }))
ok(() => assert.deepEqual(kpiMinutesFor('Elser 4506', m, { minutes: 120, skip: true }), { min: 0, src: 'none' }))
ok(() => assert.deepEqual(kpiMinutesFor('Nowhere 1', m, { minutes: null, skip: false }), { min: 0, src: 'none' }))
ok(() => assert.equal(drrMarket('PALMBEACH'), 'North'))
ok(() => assert.equal(drrMarket('Miami'), 'Miami'))
ok(() => assert.equal(shortName('Ana Maria Ruiz'), 'Ana R.'))
const hk = [
  { name: 'Ana Ruiz', region: 'BROWARD', cleans: 10, budgetCleans: 10, hoursClocked: 20, minutesPerClean: 100, vsBudget: 1.2, score: 70.4, ranked: true },
  { name: 'Bea Soto', region: 'PALMBEACH', cleans: 30, budgetCleans: 30, hoursClocked: 0, minutesPerClean: 80, vsBudget: 0.9, score: 60, ranked: true },
  { name: 'Agency Crew', region: 'BROWARD', cleans: 5, shared: true, score: 99 },
  { name: 'Cora Diaz', region: 'MIAMI', cleans: 4, hoursClocked: 8 },
]
const t = drrTeam(hk, ['Broward', 'North'])
ok(() => assert.equal(t.people.length, 3))
ok(() => assert.equal(t.team.cleans, 45))
ok(() => assert.equal(t.team.hoursClocked, 20))
ok(() => assert.equal(t.team.minPerClean, 85))
ok(() => assert.equal(t.team.vsBudget, 0.98))
ok(() => assert.equal(t.team.score, 63))
ok(() => assert.equal(t.people[0].name, 'Ana R.'))
ok(() => assert.equal(t.people[0].slow, true))
ok(() => assert.equal(t.people.find(p => p.shared).score, null))
ok(() => assert.equal(t.people.find(p => p.name === 'Bea S.').hoursClocked, null))
ok(() => assert.equal(drrTeam(hk, null).people.length, 4))
ok(() => assert.equal(drrTeam('nope', null).team.cleans, 0))
ok(() => assert.equal(srcSummary(['drr', 'none']), 'drr'))
ok(() => assert.equal(srcSummary(['drr', 'estimate']), 'mixed'))
ok(() => assert.equal(srcSummary(['none']), null))
ok(() => assert.equal(kpiSourceLine('mixed').includes('Lighthouse estimate'), true))
ok(() => assert.equal(kpiSourceLine(null), ''))
const c = drrTeam(hk, ['Broward', 'North'], (name) => name !== 'Bea Soto')
ok(() => assert.equal(c.team.cleans, 15))
ok(() => assert.equal(c.people.find(p => p.name === 'Bea S.').counted, false))
console.log(`drr-kpi: ${n} pass`)
