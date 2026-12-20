import assert from 'node:assert/strict'
import { portalUnits, channelName, blockKind, buildRows, daysFrom, isLiveOwner, workLabel, isOpenJob } from '../owner-portal-calendar-rules.ts'

let n = 0
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa', B = 'bbbbbbbbbbbbbbbbbbbbbbbb', C = 'cccccccccccccccccccccccc'

// one unit, listing only on the link
assert.deepEqual(portalUnits({ attach: { listingId: A, unitLabel: '2201' }, home: { unit: '2201' } }), [{ label: '2201', listingId: A }]); n++
// several units, each its own listing; "6 units (…)" is not a unit name
assert.deepEqual(portalUnits({ attach: { listingId: A, unitLabel: '2 units' }, home: { unit: '', listingId: A }, more: [{ unit: '2', listingId: B }] }), [{ label: 'Unit 1', listingId: A }, { label: '2', listingId: B }]); n++
// not linked yet, no home saved
assert.deepEqual(portalUnits({ attach: { listingId: '', unitLabel: 'Unit 1801' } }), [{ label: 'Unit 1801', listingId: '' }]); n++
// a second unit with no listing is flagged, never borrows the link's
assert.deepEqual(portalUnits({ attach: { listingId: A }, home: { unit: '1' }, more: [{ unit: '2' }] }), [{ label: '1', listingId: A }, { label: '2', listingId: '' }]); n++
// junk ids are dropped
assert.equal(portalUnits({ attach: { listingId: 'x' } })[0].listingId, ''); n++

assert.equal(channelName('airbnb2'), 'Airbnb'); n++
assert.equal(channelName('Booking.com'), 'Booking.com'); n++
assert.equal(channelName('homeaway2'), 'Vrbo'); n++
assert.equal(channelName('manual'), 'Direct'); n++

assert.equal(blockKind(['Owner stay'], ['m']), 'owner'); n++
assert.equal(blockKind(['Maintenance'], ['m']), 'maintenance'); n++
assert.equal(blockKind([], ['r']), null); n++
assert.equal(blockKind([], ['bw']), null); n++
assert.equal(blockKind(['Offboarded'], ['m']), 'blocked'); n++

assert.deepEqual(daysFrom('2026-12-30', 3), ['2026-12-30', '2026-12-31', '2027-01-01']); n++

const rows = buildRows(
  [{ label: '1', listingId: A }, { label: '2', listingId: '' }],
  [{ listingId: A, checkIn: '2027-01-01', checkOut: '2027-01-03', nights: 2, channel: 'Airbnb' }, { listingId: C, checkIn: '2027-01-01', checkOut: '2027-01-05', nights: 4, channel: 'Airbnb' }],
  [{ listingId: A, date: '2027-01-02', kind: 'maintenance' }, { listingId: A, date: '2027-01-04', kind: 'owner' }],
  '2027-01-01', 5)
assert.deepEqual(rows[0].nights.map(x => x.kind), ['booked', 'booked', 'open', 'owner', 'open']); n++   // the stay wins over the block
assert.equal(rows[0].nights[0].arrive, true); n++
assert.equal(rows[0].nights[2].depart, true); n++
assert.deepEqual([rows[0].booked, rows[0].owner, rows[0].held, rows[0].open], [2, 1, 0, 2]); n++
assert.equal(rows[1].nights.every(x => x.kind === 'open'), true); n++                                    // unlinked: nothing borrowed
// nothing private rides on a night
assert.deepEqual(Object.keys(rows[0].nights[0]).sort(), ['arrive', 'channel', 'date', 'kind']); n++

assert.equal(isLiveOwner({ steps: [{ key: 'live', status: 'done' }] }), true); n++
assert.equal(isLiveOwner({ steps: [{ key: 'live', status: 'doing' }] }), false); n++
assert.equal(isLiveOwner({ steps: [], completedAt: '2026-12-17T00:00:00Z' }), true); n++
assert.equal(workLabel('housekeeping', 'Departure Clean'), null); n++
assert.equal(workLabel('housekeeping', 'Deep Clean 2.0'), 'Deep clean'); n++
assert.equal(workLabel('inspection', 'Inspección de Llegada de HK || Arrival Inspection HK'), null); n++
assert.equal(workLabel('inspection', 'Unit Check'), 'Unit inspection'); n++
assert.equal(workLabel('maintenance', 'Guest Reported / Glitch - The door lock is not working'), 'Maintenance visit'); n++   // never the team's words
assert.equal(workLabel('maintenance', 'Lock & smoke batteries — 2023/1'), 'Lock and smoke detector batteries'); n++
assert.equal(workLabel('maintenance', 'AC coil clean'), 'A/C service'); n++
assert.equal(isOpenJob('created'), true); n++
assert.equal(isOpenJob('deleted'), false); n++
assert.equal(isOpenJob('finished'), false); n++
console.log('owner-portal-calendar: ' + n + ' checks passed')
