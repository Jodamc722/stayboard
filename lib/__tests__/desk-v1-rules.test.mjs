// node lib/__tests__/desk-v1-rules.test.mjs
// THE AGENT DESK OVER A KEY (Jon, 2026-12-17). Every title and id is made up.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../desk-v1-rules.ts')
const S = await import('../api-key-scope.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL', name, '\n  got ', a, '\n  want', b) } }

const add = R.cleanDeskAdd({ title: '  Check the pool heater at Tower A ', agent: 'maintenance', area: 'nope', priority: 'now', due: '2026-12-20', link: 'https://example.test/x' })
eq('add ok', add.ok, true)
eq('add row', add.row, { title: 'Check the pool heater at Tower A', detail: null, agent: 'maintenance', state: 'next', area: 'other', priority: 'now', due: '2026-12-20', link: 'https://example.test/x', source: 'claude-2' })
eq('unknown agent -> eve', R.cleanDeskAdd({ title: 'x', agent: 'zed' }).row.agent, 'eve')
eq('jon is not a target', R.cleanDeskAdd({ title: 'x', agent: 'jon' }).row.agent, 'eve')
eq('no title', R.cleanDeskAdd({ agent: 'eve' }).ok, false)
eq('state is always next', R.cleanDeskAdd({ title: 'x', state: 'done' }).row.state, 'next')
eq('source cannot be set', R.cleanDeskAdd({ title: 'x', source: 'jon' }).row.source, 'claude-2')
eq('bad date dropped', R.cleanDeskAdd({ title: 'x', due: 'tomorrow' }).row.due, null)
eq('http link dropped', R.cleanDeskAdd({ title: 'x', link: 'http://example.test' }).row.link, null)
eq('bad priority -> week', R.cleanDeskAdd({ title: 'x', priority: 'asap' }).row.priority, 'week')
eq('title capped', R.cleanDeskAdd({ title: 'a'.repeat(400) }).row.title.length, 300)

const note = R.cleanDeskNote({ kind: 'found', title: 'Two units have no hub', task_id: '00000000-0000-4000-8000-000000000001' })
eq('note row', note.row, { agent: 'claude-2', kind: 'update', area: null, title: 'Two units have no hub', detail: null, link: null, task_id: '00000000-0000-4000-8000-000000000001' })
eq('did -> result', R.cleanDeskNote({ title: 'x' }).row.kind, 'result')
eq('ask -> decision', R.cleanDeskNote({ title: 'x', kind: 'ask' }).row.kind, 'decision')
eq('bad kind', R.cleanDeskNote({ title: 'x', kind: 'approve' }).ok, false)
eq('agent always claude-2', R.cleanDeskNote({ title: 'x', agent: 'eve' }).row.agent, 'claude-2')
eq('bad task id', R.cleanDeskNote({ title: 'x', task_id: '1; drop' }).ok, false)
eq('note needs title', R.cleanDeskNote({ kind: 'did' }).ok, false)

// scope: named only
eq('desk is a known scope', S.cleanFeatures(['desk', 'junk']), ['desk'])
eq('old key with no list cannot reach desk', S.scopeAllows(null, 'desk'), false)
eq('key without desk', S.scopeAllows(['rules', 'boards'], 'desk'), false)
eq('key with desk', S.scopeAllows(['desk'], 'desk'), true)

console.log(`desk-v1-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
