// node --experimental-strip-types --no-warnings lib/__tests__/cleaning-fee-op.test.mjs — guesty_cleaning_fee (fake ids only)
const R = await import('../agent-ops-rules.ts')
let pass = 0, fail = 0
const ok = (v, name) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const LID = 'a'.repeat(24)
const c = R.cleanArgs('guesty_cleaning_fee', { listingId: LID, cleaningFee: 350, expectNow: 300 })
ok(c.ok && c.args.cleaningFee === 350 && c.args.expectNow === 300, 'clean row')
ok(!R.cleanArgs('guesty_cleaning_fee', { listingId: LID, cleaningFee: 350 }).ok, 'expectNow required')
ok(!R.cleanArgs('guesty_cleaning_fee', { listingId: LID, cleaningFee: 350.5, expectNow: 300 }).ok, 'whole dollars')
ok(!R.cleanArgs('guesty_cleaning_fee', { listingId: LID, cleaningFee: 300, expectNow: 300 }).ok, 'no-op row refused')
ok(!R.cleanArgs('guesty_cleaning_fee', { listingId: LID, cleaningFee: 600, expectNow: 300 }).ok, 'step cap')
ok(!R.cleanArgs('guesty_cleaning_fee', { listingId: 'x', cleaningFee: 350, expectNow: 300 }).ok, 'bad id')
const a = { cleaningFee: 350, expectNow: 300 }
ok(R.cfRefusal({ _id: LID, prices: { cleaningFee: 300 } }, a) === null, 'at expected fee runs')
ok(R.cfRefusal({ _id: LID, prices: { cleaningFee: 350 } }, a) === null, 'already there is fine (unchanged)')
ok(/not the \$300/.test(R.cfRefusal({ _id: LID, prices: { cleaningFee: 325 } }, a) || ''), 'moved since approval refused')
ok(R.cfRefusal({ _id: LID, active: false, prices: { cleaningFee: 300 } }, a) === 'listing is archived', 'archived refused')
ok(R.cfRefusal(null, a) === 'no such Guesty listing', 'missing listing')
ok(R.LISTING_OPS.includes('guesty_cleaning_fee') && !R.STANDING_OPS.includes('guesty_cleaning_fee'), 'listing op, never standing')
const live = { id: 1, op: 'guesty_cleaning_fee', args: c.args, dry: false, approved_by: 'boss', approval_ref: 'cmsg_elsewhere', status: 'queued' }
ok(R.mayRun(live, 0, () => true).run === false, 'needs a yes from the project')
console.log(`cleaning-fee-op: ${pass} pass, ${fail} fail`)
if (fail) process.exit(1)
