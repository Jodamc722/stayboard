// node lib/__tests__/owner-onboard-entities.test.mjs
// SEVERAL LLCs, ONE PORTAL (Jon, 2026-12-08): each LLC its own Guesty email, its own homes, W-9 and ACH.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { cleanEntities, entityProblem, withOwnerEmail, assignHomes } = await import('../owner-onboard-entities.ts')
const O = await import('../owner-onboard.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }

const es = cleanEntities([{ id: 'eaaaa', name: ' Bunkhouse Holdings, LLC ', guestyEmail: '' }, { name: 'Bunkhouse Two LLC', guestyEmail: 'Two@Bunk.com' }, { name: '', guestyEmail: '' }])
ok('blank rows are dropped, ids kept or made', es.length === 2 && es[0].id === 'eaaaa' && /^e[a-z0-9]+$/.test(es[1].id))
ok('names trimmed, emails lower case', es[0].name === 'Bunkhouse Holdings, LLC' && es[1].guestyEmail === 'two@bunk.com')
ok('the first LLC may use the owner email', entityProblem(es, 'forbes7000@gmail.com') === '' && withOwnerEmail(es, 'Forbes7000@gmail.com')[0].guestyEmail === 'forbes7000@gmail.com')
ok('the same email twice is refused', /different email/.test(entityProblem(cleanEntities([{ name: 'A LLC', guestyEmail: 'x@y.com' }, { name: 'B LLC', guestyEmail: 'X@y.com' }]), '')))
ok('blank first email that matches the second LLC is refused', /different email/.test(entityProblem(cleanEntities([{ name: 'A LLC', guestyEmail: '' }, { name: 'B LLC', guestyEmail: 'own@er.com' }]), 'own@er.com')))
ok('a later LLC needs its own email', /needs its own email/.test(entityProblem(cleanEntities([{ name: 'A LLC', guestyEmail: 'a@a.com' }, { name: 'B LLC', guestyEmail: '' }]), 'o@o.com')))
ok('every LLC needs a name', /name of LLC 2/.test(entityProblem(cleanEntities([{ name: 'A LLC', guestyEmail: 'a@a.com' }, { name: '', guestyEmail: 'b@b.com' }]), '')))
ok('one LLC is not checked (single owner)', entityProblem(cleanEntities([{ name: '', guestyEmail: 'bad' }]), '') === '')
const pay = { w9: { tinHint: '1234' }, ach: {}, sign: { name: 'B', at: 'x' } }
ok('W-9 and ACH are never taken from the LLC list', cleanEntities([{ id: 'ebbbb', name: 'B', guestyEmail: 'b@b.com', payout: { w9: 'x' } }])[0].payout === null)
ok('W-9 and ACH already on file are kept', cleanEntities([{ id: 'ebbbb', name: 'B', guestyEmail: 'b@b.com' }], [{ id: 'ebbbb', name: 'B', guestyEmail: 'b@b.com', payout: pay }])[0].payout === pay)

const two = [{ id: 'eaaaa', name: 'A', guestyEmail: 'a@a.com' }, { id: 'ebbbb', name: 'B', guestyEmail: 'b@b.com' }]
const homes = assignHomes([{ address: '1', entity: 'ebbbb' }, { address: '2', entity: 'egone' }, { address: '3' }], two)
ok('homes keep their LLC; unknown or blank go to the first', homes.map(h => h.entity).join(',') === 'ebbbb,eaaaa,eaaaa')
ok('one LLC: homes carry none', assignHomes([{ address: '1', entity: 'ebbbb' }], []).every(h => !('entity' in h)))

const rec = { payout: pay, entities: [{ ...two[0], payout: null }, { ...two[1], payout: null }], custom: { askPayout: true }, marks: {}, steps: [] }
const ep = O.entityPayouts(rec)
ok("the first LLC's forms are the record's payout", ep[0].payout === pay && ep[1].payout === null)
ok('paperwork is not done until every LLC sends theirs', O.trackOf(rec).w9 === false)
ok('done once both are in', O.trackOf({ ...rec, entities: [rec.entities[0], { ...two[1], payout: pay }] }).w9 === true)
ok('a single owner works as before', O.entityPayouts({ payout: pay }).length === 1 && O.trackOf({ payout: pay, custom: {}, marks: {}, steps: [] }).w9 === true)
ok('which LLC owns a home', O.entityOfHome(rec, { entity: 'ebbbb' }).name === 'B' && O.entityOfHome(rec, {}).name === 'A')

console.log(`owner-onboard entities: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
