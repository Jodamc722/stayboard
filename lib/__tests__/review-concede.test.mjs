// node --test lib/__tests__/review-concede.test.mjs
import { test } from 'node:test'
import assert from 'node:assert'
const { concedesDefect: k } = await import('../review-concede.ts')
test('flags replies that agree a defect existed', () => {
  assert.ok(k("You're right to mention the mattress, and we're looking at it."))
  assert.ok(k('You’re right that the pots were worn.'))
  assert.ok(k('you are right about the parking'))
  assert.ok(k("Youre absolutely right to point out the noise."))
})
test('leaves plain acknowledgement alone', () => {
  assert.ok(!k("We're sorry the kitchen setup fell short. Our team is looking into it."))
  assert.ok(!k('Right by the beach, glad you loved it.'))
  assert.ok(!k("Thank you for flagging the parking; we're looking at it."))
})
