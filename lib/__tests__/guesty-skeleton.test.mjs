// Guesty skeleton mark on the onboarding record (Jon 2026-12-17).
import { markGuestySkeleton, skeletonLabel, listingOptimized } from '../owner-onboard-skeleton.ts'
import { readFileSync } from 'node:fs'
let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.error('FAIL', name, a, '!=', b) } }
const steps = () => [{ key: 'listing', status: 'done', date: '', note: '' }, { key: 'guesty', status: 'todo', date: '', note: '' }]
const r = { steps: steps() }
eq('first mark', markGuestySkeleton(r, { listingId: 'a'.repeat(24), nickname: 'Test Tower 101', at: '2026-12-17T19:50:00Z', via: 'agent-op' }), true)
eq('step in progress', [r.steps[1].status, r.steps[1].date, r.steps[1].note], ['doing', '2026-12-17', ''])
eq('same listing twice', markGuestySkeleton(r, { listingId: 'a'.repeat(24), nickname: 'x', at: '2026-12-18T10:00:00Z', via: 'intake' }), false)
eq('one entry', r.guestySkeletons.length, 1)
eq('label', skeletonLabel(r.guestySkeletons), 'Dec 17: Test Tower 101')
markGuestySkeleton(r, { listingId: 'b'.repeat(24), nickname: 'Test Tower 102', at: '2026-12-18T15:00:00Z', via: 'intake' })
eq('label newest + more', skeletonLabel(r.guestySkeletons), 'Dec 18: Test Tower 102 +1 more')
const done = { steps: steps() }; done.steps[1].status = 'done'; done.steps[1].date = '2026-12-01'
markGuestySkeleton(done, { listingId: 'c'.repeat(24), nickname: '', at: '2026-12-17T12:00:00Z', via: 'intake' })
eq('done step untouched', [done.steps[1].status, done.steps[1].date], ['done', '2026-12-01'])
eq('nickname falls back to id', skeletonLabel(done.guestySkeletons), 'Dec 17: ' + 'c'.repeat(24))
// ownerView drops the mark (the owner never sees it): checked in the source, since owner-onboard pulls in other modules.
eq('owner never sees it', /const \{ teamNotes, createdBy, guestySkeletons,/.test(readFileSync(new URL('../owner-onboard.ts', import.meta.url), 'utf8')), true)
eq('owner never sees who marked it complete', /const \{[^}]*\bcompletedAt, completedBy\b[^}]*\} = r/.test(readFileSync(new URL('../owner-onboard.ts', import.meta.url), 'utf8')), true)
eq('optimized needs both', [listingOptimized('2026-12-18T00:00:00Z', 12), listingOptimized('2026-12-18T00:00:00Z', 3), listingOptimized(null, 20)], ['2026-12-18T00:00:00Z', null, null])
console.log(`guesty skeleton: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
