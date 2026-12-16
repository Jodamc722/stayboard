// node lib/__tests__/owner-onboard-internal.test.mjs
// THE INTERNAL CHECKLIST (Jon, 2026-12-16: "an internal checklist, not a guest- or owner-facing checklist… setting up the
// business model in Guesty for all new owners, setting up their Guesty owner portal, and assigning their listings").
// lib/owner-onboard-internal: the items, the tick, the Guesty-step gate, the two-week live rule, the Guesty hints; and
// that the owner's view (lib/owner-onboard ownerView) never carries it.
import { register } from 'node:module'
import { readFileSync } from 'node:fs'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const I = await import('../owner-onboard-internal.ts')
const O = await import('../owner-onboard.ts')
const A = await import('../owner-onboard-autolive.ts')

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
const NOW = '2026-12-16T15:00:00.000Z'

// the three items, in Jon's words
ok('three items', I.OO_INTERNAL_ITEMS.map(i => i.label).join('|') === 'Business model set up in Guesty|Guesty owner portal set up|Listings assigned to owner in Guesty')

// ticking stamps who and when; unticking clears them, the note stays; junk is ignored
{ let x = I.cleanInternal({ bizModel: { done: true, note: '  Standard 15%  ' }, nope: { done: true } }, null, 'bethany@stay-hospitality.com', NOW)
  ok('tick: done, by, at, note', x.bizModel.done && x.bizModel.by === 'bethany@stay-hospitality.com' && x.bizModel.at === NOW && x.bizModel.note === 'Standard 15%', x)
  ok('unknown key dropped', !('nope' in x))
  ok('untouched items absent', !x.guestyPortal && !x.listingsAssigned)
  const again = I.cleanInternal({ bizModel: { done: true } }, x, 'jon@stay-hospitality.com', '2026-12-17T00:00:00Z')
  ok('ticking a ticked item keeps the first who/when', again.bizModel.by === 'bethany@stay-hospitality.com' && again.bizModel.at === NOW)
  x = I.cleanInternal({ bizModel: { done: false } }, x, 'jon@stay-hospitality.com', NOW)
  ok('untick: cleared, note kept', !x.bizModel.done && x.bizModel.by === '' && x.bizModel.at === '' && x.bizModel.note === 'Standard 15%', x)
  ok('a note only is kept', I.cleanInternal({ guestyPortal: { note: 'invited 12/15' } }, null, 'x', NOW).guestyPortal.note === 'invited 12/15')
  ok('internalDone counts', I.internalDone(I.cleanInternal({ bizModel: { done: true }, guestyPortal: { done: true } }, null, 'x', NOW)) === 2) }

// the Guesty step cannot go to done by hand until all three are ticked
{ const steps = (g) => [{ key: 'listing', status: 'done' }, { key: 'guesty', status: g }]
  const all = I.cleanInternal({ bizModel: { done: true }, guestyPortal: { done: true }, listingsAssigned: { done: true } }, null, 'x', NOW)
  const two = I.cleanInternal({ bizModel: { done: true }, guestyPortal: { done: true } }, null, 'x', NOW)
  const msg = I.guestyDoneBlocked(steps('doing'), steps('done'), two)
  ok('blocked with two of three, naming what is left', msg.includes('Listings assigned to owner in Guesty') && !msg.includes('Business model'), msg)
  ok('blocked with none', !!I.guestyDoneBlocked(steps('todo'), steps('done'), null))
  ok('allowed with all three', I.guestyDoneBlocked(steps('doing'), steps('done'), all) === '')
  ok('already done before: left alone (no retroactive block)', I.guestyDoneBlocked(steps('done'), steps('done'), null) === '')
  ok('other changes never blocked', I.guestyDoneBlocked(steps('todo'), steps('doing'), null) === '')
  // the route applies it to the team's PATCH, before saving
  const src = readFileSync(new URL('../../app/api/owner-onboarding/[code]/route.ts', import.meta.url), 'utf8')
  ok('PATCH checks guestyDoneBlocked and refuses with 409', /guestyDoneBlocked\(r\.steps, next, r\.internal\)/.test(src) && /status: 409/.test(src)) }

// the two-week live rule (#404) closes the checklist with the step, with its own note; a person's ticks are kept
{ const steps = ['details', 'supplies', 'paperwork', 'photos', 'listing', 'guesty', 'call', 'live'].map(k => ({ key: k, status: 'todo', date: '', note: '' }))
  const r = A.autoLiveSteps(steps, '2026-12-01', '2026-12-16')
  ok('rule closes guesty', r.changed.includes('guesty'))
  const mine = I.cleanInternal({ guestyPortal: { done: true, note: 'by hand' } }, null, 'karla@stay-hospitality.com', NOW)
  const x = I.autoLiveInternal(mine, r.changed, A.autoLiveNote('2026-12-01'), NOW)
  ok('all three done after the rule', I.internalAllDone(x))
  ok('auto ones by auto-live with the rule note', x.bizModel.by === 'auto-live' && x.bizModel.note === 'Auto: live since 2026-12-01, 2+ weeks' && x.listingsAssigned.by === 'auto-live')
  ok('a person’s tick kept', x.guestyPortal.by === 'karla@stay-hospitality.com' && x.guestyPortal.note === 'by hand')
  ok('guesty not changed by the rule: same object', I.autoLiveInternal(mine, ['call', 'live'], 'n', NOW) === mine)
  const run = readFileSync(new URL('../owner-onboard-autolive-run.ts', import.meta.url), 'utf8')
  ok('the daily pass applies it', /r\.internal = autoLiveInternal\(r\.internal, next\.changed, autoLiveNote\(since\)/.test(run)) }

// what Guesty shows
{ const rec = { custom: { ownerName: 'Maria Lopez', ownerEmail: 'Maria@Example.com' }, attach: { listingId: 'aaaaaaaaaaaa' }, home: { listingId: 'aaaaaaaaaaaa' }, more: [{ listingId: 'bbbbbbbbbbbb' }], deal: { fee: 15 } }
  const owners = [{ id: 'o1', name: 'Maria Lopez', email: 'maria@example.com', listingIds: ['aaaaaaaaaaaa'], active: true, loggedIn: false }]
  const listings = [{ id: 'aaaaaaaaaaaa', name: 'A', businessModel: 'Standard 15%', ownerIds: ['o1'] }, { id: 'bbbbbbbbbbbb', name: 'B', businessModel: '', ownerIds: [] }]
  ok('listing ids: link + units, no repeats', I.recordListingIds(rec).join() === 'aaaaaaaaaaaa,bbbbbbbbbbbb')
  let g = I.guestyShows(rec, owners, listings)
  ok('portal ✓ (active), not signed in said', g.guestyPortal.ok === true && /not signed in/.test(g.guestyPortal.text), g.guestyPortal)
  ok('listings 1 of 2 ✗', g.listingsAssigned.ok === false && g.listingsAssigned.text.startsWith('1 of 2'), g.listingsAssigned)
  ok('business model on 1 of 2 ✗', g.bizModel.ok === false && /Standard 15%/.test(g.bizModel.text) && /1 of 2/.test(g.bizModel.text), g.bizModel)
  listings[1] = { id: 'bbbbbbbbbbbb', name: 'B', businessModel: '10% Commission', ownerIds: ['o1'] }
  g = I.guestyShows(rec, owners, listings)
  ok('listings 2 of 2 ✓ (via the listing’s owners)', g.listingsAssigned.ok === true, g.listingsAssigned)
  ok('model ✓ but the fee mismatch is flagged', g.bizModel.ok === true && /deal says 15%/i.test(g.bizModel.warn || ''), g.bizModel)
  g = I.guestyShows({ ...rec, custom: { ownerName: 'Nobody', ownerEmail: 'no@x.com' } }, owners, listings)
  ok('no owner: portal ✗ naming the email', g.guestyPortal.ok === false && /no@x\.com/.test(g.guestyPortal.text))
  g = I.guestyShows({ custom: { ownerName: 'Maria Lopez', ownerEmail: 'other@x.com' }, attach: {}, home: null }, owners, listings)
  ok('matched by name is said', /matched by name/.test(g.guestyPortal.text) && g.listingsAssigned.ok === null && g.bizModel.ok === null)
  g = I.guestyShows(rec, [{ ...owners[0], active: false }], listings)
  ok('inactive owner ✗', g.guestyPortal.ok === false)
  ok('modelPct', I.modelPct('Standard 15%') === 15 && I.modelPct('0% Commission-master leases') === 0 && I.modelPct('Custom') === null)
  ok('LLC guesty email counts', I.recordOwnerEmails({ custom: { ownerEmail: 'a@x.com' }, entities: [{ guestyEmail: 'LLC@x.com' }] }).join() === 'a@x.com,llc@x.com') }

// NEVER OWNER-FACING: the real ownerView drops `internal` and `payoutChanges`
{ const r = { code: 'abc1234567', createdAt: '', createdBy: 'x', updatedAt: '', custom: { ownerName: 'M', ownerEmail: 'm@x.com', ownerPhone: '', greeting: '', contact: {}, from: 'gm', sales: {}, gm: {}, askHome: true, askSupplies: true, askLinen: true, askPayout: true },
    attach: { property: '', listingId: '', unitLabel: '' }, home: null, marks: {}, ownerNotes: '', teamNotes: 'secret', steps: O.freshSteps(), call: { at: '', link: '', note: '' }, submittedAt: '',
    internal: { bizModel: { done: true, by: 'bethany@stay-hospitality.com', at: NOW, note: 'Standard 15%' } }, payoutChanges: [{ at: NOW, entity: '', w9: true, ach: false }] }
  const v = O.ownerView(r)
  ok('ownerView has no internal', !('internal' in v))
  ok('ownerView has no payoutChanges', !('payoutChanges' in v))
  ok('nothing of it in the owner JSON', !/Standard 15%|bethany@|payoutChanges|bizModel/.test(JSON.stringify(v)))
  const t = O.teamView(r)
  ok('teamView keeps it', t.internal?.bizModel?.done === true)
  // the owner portal routes only ever send ownerView (or their own small objects)
  const join = readFileSync(new URL('../../app/api/join/[code]/route.ts', import.meta.url), 'utf8')
  ok('/join sends ownerView only', !/teamView|\.internal\b/.test(join))
  for (const f of ['../owner-onboard-remind.ts', '../owner-onboard-callinvite.ts', '../owner-welcome-email.ts', '../owner-onboard-auth.ts']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8')
    ok('owner email code never reads the internal checklist: ' + f, !/\.internal\b|owner-onboard-internal/.test(src)) } }

console.log(`owner-onboard-internal: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
