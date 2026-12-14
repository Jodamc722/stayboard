// Agent scoreboard (lib/learning/agents-score.ts) and the work-log rules in lib/agent-ops-rules.ts.
const S = await import('../learning/agents-score.ts')
const R = await import('../agent-ops-rules.ts')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }

ok(S.mondayOf('2026-12-14') === '2026-12-14', 'monday is monday')
ok(S.mondayOf('2026-12-20') === '2026-12-14', 'sunday goes back')
ok(S.mondayOf('2026-12-15') === '2026-12-14', 'tuesday')
const w = (agent, kind, points, at = '2026-12-15', link = 'x') => ({ agent, kind, points, at, link })
const many = Array.from({ length: 8 }, () => w('max', 'pr', 5))
const b = S.scoreWeek('2026-12-14', [...many, w('max', 'slack', 1), w('lola', 'catch', 3), w('lola', 'audit', 2, '2026-12-13'), w('ray', 'listing', 0, '2026-12-16', null)],
  [{ agent: 'lola', week: '2026-12-14', grade: 'pass' }, { agent: 'lola', week: '2026-12-14', grade: 'miss' }, { agent: 'lola', week: '2026-12-07', grade: 'pass' }],
  [{ agent: 'max', at: '2026-12-16', source: 'jon' }, { agent: 'max', at: '2026-12-16', source: 'test' }])
const max = b.find(x => x.agent === 'max'), lola = b.find(x => x.agent === 'lola'), ray = b.find(x => x.agent === 'ray')
ok(max.byKind.pr.pts === 30 && max.capped.includes('pr'), 'pr capped at 30')
ok(max.raw === 41, 'raw kept')
ok(max.points === 30 + 1 - 3, 'jon miss costs 3, test miss nothing')
ok(lola.items === 1 && lola.points === 3 + 1, 'last week audit out, test pass +1')
ok(lola.tests.pass === 1 && lola.tests.total === 2 && lola.catches === 1, 'tests and catches')
ok(ray.points === 0 && ray.noLink === 1, 'no link, no points')
ok(b[0].agent === 'max', 'sorted by points')

// work-log lines
const p = R.parseWorkLine('Max | pr | Address op fix (PR 366) | https://github.com/Jodamc722/stayboard/pull/366', '2026-12-14')
ok(p.ok && p.row.agent === 'max' && p.row.kind === 'pr' && p.row.link === 'https://github.com/Jodamc722/stayboard/pull/366', 'line parsed')
ok(R.parseWorkLine('', '2026-12-14') === null, 'blank skipped')
ok(R.parseWorkLine('# Work log', '2026-12-14') === null, 'heading skipped')
ok(!R.parseWorkLine('garbled line', '2026-12-14').ok, 'garbled refused')
ok(R.parseWorkLine('Tess | weird kind | did a thing | /mnt/project-files/x.md', '2026-12-14').row.kind === 'other', 'unknown kind = other')
ok(R.parseWorkLine('Penny | other | a | b | Tess thread', '2026-12-14').row.what === 'a | b', 'pipes in what kept')
ok(R.parseWorkLine('Penny | other | answered Tess', '2026-12-14').row.link === null, 'three parts = no link')
// links
ok(R.workLink('https://stayhospitality.slack.com/archives/C0B1H079CF3/p1797250996401019?thread_ts=1797249604.415069&cid=C0B1H079CF3') === 'https://stayhospitality.slack.com/archives/C0B1H079CF3/p1797250996401019', 'slack query dropped')
ok(R.workLink('https://claude.ai/artifact/DDGbnyjoqYUSV8VKrzhYBY') === 'https://claude.ai/artifact/DDGbnyjoqYUSV8VKrzhYBY', 'artifact')
ok(R.workLink('https://www.airbnb.com/rooms/1837872819167643437?check_in=x') === 'https://www.airbnb.com/rooms/1837872819167643437', 'airbnb room')
ok(R.workLink('agent_ops 229-239') === 'agent_ops 229-239', 'agent ops range')
ok(R.workLink('cmsg_01TLkxVSaMyT8E9pjAAXLsWqQ1ctvXja6vVijyBbD7x3bz') !== null, 'thread id')
ok(R.workLink('/mnt/project-files/sales/crosby-nick-2026-12-14/') === '/mnt/project-files/sales/crosby-nick-2026-12-14/', 'project path')
ok(R.workLink('/mnt/project-files/../etc/passwd') === null, 'no dot-dot')
ok(R.workLink('https://evil.example.com/x?token=abc') === null, 'other host refused')
ok(R.workLink('https://github.com/someone/else/pull/1') === null, 'other repo refused')
ok(R.workLink('https://docs.google.com/spreadsheets/d/abc') === null, 'google docs refused')
ok(R.workLink('Tess thread') === null, 'words are not a link')
ok(R.workLink('https://lighthouse-stay.vercel.app/learning?tab=agents') === 'https://lighthouse-stay.vercel.app/learning', 'lighthouse path')
// keys
ok(R.workKey('max', '2026-12-14', 'A  thing', null) === R.workKey('max', '2026-12-14', 'a thing', null), 'key ignores case and spaces')
ok(R.workKey('max', '2026-12-14', 'a thing', null) !== R.workKey('max', '2026-12-15', 'a thing', null), 'key has the day')
// cleanTs work
const c = R.cleanTs({ work: [{ agent: 'Max', kind: 'pr', what: 'Merged the fix', link: 'https://github.com/Jodamc722/stayboard/pull/9', at: '2026-12-14', points: 99 }, { agent: 'max', kind: 'pr', what: 'merged the  fix', link: 'https://github.com/Jodamc722/stayboard/pull/9?x=1', at: '2026-12-14' }, { agent: 'ray', kind: 'listing', what: 'No link item', at: '2026-12-14' }] })
ok(c.ok && c.args.work.length === 2, 'work ok, duplicate dropped')
ok(c.ok && c.args.work[0].points === 5, 'points from kind, payload ignored')
ok(c.ok && c.args.work[1].points === 0 && c.args.work[1].link === null, 'no link 0 points')
ok(!R.cleanTs({ work: [{ agent: 'max', kind: 'bogus', what: 'x', at: '2026-12-14' }] }).ok, 'bad kind refused')
ok(!R.cleanTs({ work: [{ agent: 'max', kind: 'pr', what: 'x', link: 'https://evil.example.com/a', at: '2026-12-14' }] }).ok, 'bad link refused')
ok(!R.cleanTs({ work: [{ agent: 'max', kind: 'email', what: 'Paid the vendor $400', at: '2026-12-14' }] }).ok, 'money refused')
ok(!R.cleanTs({ work: [{ agent: 'max', kind: 'email', what: 'Called 305-555-1234', at: '2026-12-14' }] }).ok, 'phone refused')
ok(!R.cleanTs({ work: [{ agent: 'max', kind: 'other', what: 'door code 4821 set', at: '2026-12-14' }] }).ok, 'code refused')
ok(!R.cleanTs({ work: Array.from({ length: 401 }, (_, i) => ({ agent: 'max', kind: 'other', what: 'x' + i, at: '2026-12-14' })) }).ok, 'cap 400')
ok(R.tsStandingRefusal(c.args, []) === null, 'standing yes covers work rows')

console.log(`agents-score: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
