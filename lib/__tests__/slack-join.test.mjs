// node lib/__tests__/slack-join.test.mjs — which Slack rooms Eve joins (Jon 2026-12-10).
const R = await import('../eve/slack-join-rules.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const LAURA = 'U01M7TQ8ACF', ERIC = 'U01N1ABRFG9'
const ch = (id, name, o = {}) => ({ id, name, isPrivate: false, isMember: false, creator: 'U0JON0000', ...o })
const list = [
  ch('C04JB4FG6JD', 'vr-gm'),
  ch('C01MURXK2QL', 'everybody', { creator: LAURA }),
  ch('CLAURA0001', 'laura-managers', { creator: LAURA }),
  ch('CERIC00001', 'eric-revenue', { creator: ERIC }),
  ch('CSOCIAL001', 'social-media'),
  ch('CINALREADY', 'ops', { isMember: true }),
  ch('CPRIV00001', 'leaders-private', { isPrivate: true }),
  ch('CSHARED001', 'vendor-connect', { isShared: true }),
  ch('CARCH00001', 'old', { isArchived: true }),
  ch('CSOCIAL001', 'social-media'),
]
const cfg = R.joinConfig(null)
const p = R.planJoins(list, cfg, { [LAURA]: 'Laura English' })
const joinIds = p.join.map(j => j.id)
const reason = id => (p.skip.find(s => s.id === id) || {}).reason
ok('defaults seed vr-gm, Laura+Eric, #everybody', cfg.exclude[0] === 'C04JB4FG6JD' && cfg.skipCreators.length === 2 && cfg.include[0] === 'C01MURXK2QL' && cfg.allowShared === false)
ok('GM room never joined', !joinIds.includes('C04JB4FG6JD') && reason('C04JB4FG6JD') === 'excluded')
ok('#everybody joins by override', joinIds.includes('C01MURXK2QL') && p.join.find(j => j.id === 'C01MURXK2QL').why === 'include_override')
ok('other Laura room skipped with name', reason('CLAURA0001') === 'creator' && /Laura English/.test(p.skip.find(s => s.id === 'CLAURA0001').detail))
ok('Eric room skipped', reason('CERIC00001') === 'creator')
ok('social media joins', joinIds.includes('CSOCIAL001'))
ok('duplicates collapse', joinIds.filter(i => i === 'CSOCIAL001').length === 1)
ok('already in counted, not joined', p.alreadyIn === 1 && !joinIds.includes('CINALREADY'))
ok('private listed, not joined', p.privateNotIn.some(x => x.id === 'CPRIV00001') && reason('CPRIV00001') === 'private')
ok('shared skipped by default', reason('CSHARED001') === 'shared')
ok('archived skipped', reason('CARCH00001') === 'archived')
ok('shared allowed when Jon turns it on', R.planJoins(list, { ...cfg, allowShared: true }).join.some(j => j.id === 'CSHARED001'))
ok('include never beats exclude', !R.planJoins(list, { ...cfg, include: ['C04JB4FG6JD'] }).join.some(j => j.id === 'C04JB4FG6JD'))
ok('include never beats shared', !R.planJoins([ch('CX0000001', 'x', { isShared: true, creator: LAURA })], { ...cfg, include: ['CX0000001'] }).join.length)
ok('stored empty include means none', !R.planJoins(list, R.joinConfig({ include: [] })).join.some(j => j.id === 'C01MURXK2QL'))
ok('junk ids dropped', R.joinConfig({ exclude: ['C04JB4FG6JD', '', 'x y', null] }).exclude.length === 1)
ok('real run only takes approved ids still on the plan', (() => { const a = R.approvedJoins(p, ['CSOCIAL001', 'C04JB4FG6JD', 'CLAURA0001']); return a.length === 1 && a[0].id === 'CSOCIAL001' })())
ok('no ids, nothing joined', R.approvedJoins(p, undefined).length === 0)
console.log(`slack-join: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
