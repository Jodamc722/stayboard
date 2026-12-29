// node --experimental-strip-types lib/__tests__/call-notes-stuck.test.mjs
// STUCK CALLS (2026-12-28): an empty transcript is "nothing heard", not "not transcribed yet",
// and a finished call (read + line on the booking) must leave the queue.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { noSpeech, callFinished } = await import('../transcribe-rules.ts')

let pass = 0, fail = 0
const ok = (cond, name) => { if (cond) pass++; else { fail++; console.error('FAIL', name) } }

ok(noSpeech({ transcript: '' }) === true, 'empty string is no speech')
ok(noSpeech({ transcript: '   \n' }) === true, 'whitespace is no speech')
ok(noSpeech({ transcript: null }) === false, 'null = never sent, not no speech')
ok(noSpeech({}) === false, 'missing = never sent')
ok(noSpeech({ transcript: 'Speaker 0: Hello' }) === false, 'words are speech')
ok(noSpeech(null) === false, 'no row')

const done = { transcript: 'Speaker 0: Hi', intel: { summary: 'x' }, note_pushed_at: '2026-12-28T00:00:00Z' }
ok(callFinished(done) === true, 'read + pushed is finished')
ok(callFinished({ ...done, note_pushed_at: null }) === false, 'line not pushed yet')
ok(callFinished({ ...done, intel: null }) === false, 'not read yet')
ok(callFinished({ ...done, transcript: '' }) === false, 'no transcript')
ok(callFinished({ ...done, intel: 'text' }) === false, 'intel must be an object')
ok(callFinished(null) === false, 'no row')

console.log(`${pass} pass, ${fail} fail`)
if (fail) process.exit(1)
