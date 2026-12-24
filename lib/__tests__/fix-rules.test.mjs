// node --experimental-strip-types lib/__tests__/fix-rules.test.mjs
// The vault's own rules run first, so npm test covers both without another entry in package.json.
import './vault-rules.test.mjs'
import { sqlProblem, dataProposalProblem, codeProposalProblem, statusAfter, cleanApis, replayable, isMirror, isSealedPage } from '../fix/rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }

// Reads only
ok('select ok', sqlProblem('select count(*) from guesty_conversations where unread_count > 0') === null)
ok('with ok', sqlProblem('with a as (select 1) select * from a;') === null)
ok('updated_at column is fine', sqlProblem('select id, updated_at from glitches order by updated_at desc') === null)
ok('update refused', !!sqlProblem('update glitches set status = 1'))
ok('cte with delete refused', !!sqlProblem('with d as (delete from glitches returning *) select * from d'))
ok('two statements refused', !!sqlProblem('select 1; drop table x'))
ok('auth schema refused', !!sqlProblem('select email from auth.users'))
ok('secrets table refused', !!sqlProblem('select * from app_settings'))
ok('pg_sleep refused', !!sqlProblem('select pg_sleep(30)'))
ok('empty refused', !!sqlProblem('  '))

// The vault and the stored credentials are not the agent's to read or change
ok('vault tables refused', !!sqlProblem('select title from vault_items') && !!sqlProblem('select * from "vault_access"'))
ok('credentials refused', !!sqlProblem('select password from share_settings'))
ok('indirect query refused', !!sqlProblem("select query_to_xml('select 1', true, false, '')") && !!sqlProblem('select * from u&"x"'))
for (const table of ['vault_items', 'vault_access', 'vault_grants', 'share_settings']) ok(table + ' not changeable', !!dataProposalProblem({ table, match: { id: 'a' }, set: { level: 'x' } }))
ok('vault calls not replayed', !replayable('/api/vault') && !replayable('/api/vault/file?id=1') && cleanApis(['/api/vault', '/api/ops']).join() === '/api/ops')
ok('vault page sealed', isSealedPage('/vault') && isSealedPage('/vault?q=1') && !isSealedPage('/vaults') && !isSealedPage('/ops'))

// Data fixes
const good = { table: 'owner_todos', match: { id: 'abc' }, set: { status: 'done' } }
ok('good data fix', dataProposalProblem(good) === null)
ok('schema prefix refused', !!dataProposalProblem({ ...good, table: 'public.owner_todos' }))
ok('app_users refused', !!dataProposalProblem({ ...good, table: 'app_users' }))
ok('no match refused', !!dataProposalProblem({ ...good, match: {} }))
ok('null match refused', !!dataProposalProblem({ ...good, match: { id: null } }))
ok('no set refused', !!dataProposalProblem({ ...good, set: {} }))
ok('id change refused', !!dataProposalProblem({ ...good, set: { id: 'x' } }))
ok('bad column refused', !!dataProposalProblem({ ...good, set: { 'status; drop': 1 } }))
ok('jsonb value ok', dataProposalProblem({ ...good, set: { meta: { a: 1 } } }) === null)
ok('mirror', isMirror('guesty_reservations') && !isMirror('owner_todos'))

// Code fixes
ok('code fix ok', codeProposalProblem({ title: 'Count unread the same way', change: 'Use unread_count > 0 in both tiles in lib/x.ts', prompt: 'On /ops the top tile counts … change lib/x.ts:12 to … then check both show 20.' }) === null)
ok('thin code fix refused', !!codeProposalProblem({ title: 'x', change: 'fix it', prompt: 'fix it' }))

// Status
ok('open proposal waits', statusAfter([{ id: '1', kind: 'data', state: 'proposed' }], 'wrong') === 'needs_approval')
ok('approved code is building', statusAfter([{ id: '1', kind: 'code', state: 'approved' }], 'wrong') === 'building')
ok('applied is fixed', statusAfter([{ id: '1', kind: 'data', state: 'applied' }, { id: '2', kind: 'code', state: 'rejected' }], 'wrong') === 'fixed')
ok('nothing wrong', statusAfter([], 'not_wrong') === 'not_wrong')
ok('answered', statusAfter([{ id: '1', kind: 'data', state: 'rejected' }], 'wrong') === 'answered')

// Page APIs and replay
const apis = cleanApis(['https://lighthouse-stay.vercel.app/api/ops-today?d=1', '/api/ops-today?d=1', '/api/fix?id=1', '/_next/x', 'https://evil.com/api/x'])
ok('apis cleaned', apis.length === 2 && apis[0] === '/api/ops-today?d=1' && apis[1] === '/api/x', apis)
ok('replay ok', replayable('/api/ops-today?day=2026-12-19'))
ok('replay refresh refused', !replayable('/api/admin-desk?refresh=1'))
ok('replay cron refused', !replayable('/api/cron/agent-ops'))
ok('replay outside refused', !replayable('https://evil.com/api/x') && !replayable('/api/../x'))

console.log(`fix-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
