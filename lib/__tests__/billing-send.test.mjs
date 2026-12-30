import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const S = await import('../billing-send.ts')
let pass = 0, fail = 0
const eq = (a, b, m) => { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.log('FAIL', m, JSON.stringify(a), '!=', JSON.stringify(b)) } }
const T = (o) => ({ excluded: false, billedAmount: 80, status: 'completed', finishedAt: '2026-12-20T15:00:00Z', overrideAmount: null, reviewState: 'open', rule: { bucket: 'ready' }, ...o })

eq(S.onStatement(T({})), true, 'open, ready, finished goes on the statement')
eq(S.onStatement(T({ reviewState: 'ops_approved' })), true, 'ops-approved goes too')
eq(S.onStatement(T({ reviewState: 'gm_approved' })), true, 'audited goes')
eq(S.onStatement(T({ excluded: true })), false, 'excluded stays home')
eq(S.onStatement(T({ billedAmount: 0 })), false, '$0 stays home')
eq(S.onStatement(T({ rule: { bucket: 'needs_team' } })), false, 'Needs team stays home')
eq(S.onStatement(T({ rule: { bucket: 'not_billed' } })), false, 'Not billed stays home')
eq(S.onStatement(T({ rule: null })), true, 'before the rules: no bucket, still goes')
eq(S.onStatement(T({ status: 'in progress', finishedAt: null })), false, 'unfinished stays home')
eq(S.onStatement(T({ status: 'scheduled', finishedAt: null, overrideAmount: 120 })), true, 'priced by hand counts as finished')
eq(S.auditedLabel(T({ reviewState: 'gm_approved' })), 'yes', 'audited yes')
eq(S.auditedLabel(T({ reviewState: 'ops_approved' })), 'no', 'audited no')

const c = S.statementCounts([T({ billedAmount: 100, reviewState: 'gm_approved' }), T({ billedAmount: 40.5 }), T({ billedAmount: 60, rule: { bucket: 'needs_team' } }), T({ excluded: true })])
eq([c.lines.length, c.total, c.audited, c.auditedAmt, c.notAudited, c.notAuditedAmt], [2, 140.5, 1, 100, 1, 40.5], 'counts')

// Reimburse
eq(S.nextMonth('2026-12'), '2027-01', 'next month across the year')
eq(S.creditMonth('2026-11', { '2026-11': 1, '2026-12': 1 }), '2027-01', 'skips sent months')
eq(S.creditMonth('2026-12', {}), '2027-01', 'next month when nothing sent')
const A = T({ reviewState: 'gm_approved', billedAmount: 120 })
eq(S.creditProblem(A, '2026-12', 50, 'wrong unit', {}, 0), '', 'audited line can be credited')
eq(S.creditProblem(T({ billedAmount: 120 }), '2026-12', 50, 'wrong unit', { '2026-12': 1 }, 0), '', 'sent month line can be credited')
eq(S.creditProblem(T({ billedAmount: 120 }), '2026-12', 50, 'wrong unit', {}, 0).startsWith('Only an audited'), true, 'unaudited unsent: change the price instead')
eq(S.creditProblem(A, '2026-12', 0, 'wrong unit', {}, 0).startsWith('The credit must'), true, 'zero refused')
eq(S.creditProblem(A, '2026-12', 80, 'wrong unit', {}, 50).startsWith('That is more'), true, 'over what is left refused')
eq(S.creditProblem(A, '2026-12', 70, 'wrong unit', {}, 50), '', 'exactly what is left ok')
eq(S.creditProblem(A, '2026-12', 10, '', {}, 0).startsWith('Say why'), true, 'reason needed')
eq(S.creditProblem(T({ excluded: true, reviewState: 'gm_approved' }), '2026-12', 10, 'x y z', {}, 0).startsWith('That job is not on'), true, 'excluded refused')
eq(S.creditsFor([{ toMonth: '2027-01', ownerId: 'a' }, { toMonth: '2027-01', ownerId: 'b' }, { toMonth: '2027-02', ownerId: 'a' }], '2027-01', 'a').length, 1, 'credits for owner and month')

// The emailed CSV masks codes (fake values)
eq(S.maskOut('Fix lock, door code 4821 not working').includes('4821'), false, 'code in a name is masked')
eq(S.maskOut('Guest left, gate pin 5555# reset').includes('5555'), false, 'code in a note is masked')
eq(S.maskOut('Replace AC filter in unit 1204'), 'Replace AC filter in unit 1204', 'ordinary text untouched')
console.log('billing-send: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
