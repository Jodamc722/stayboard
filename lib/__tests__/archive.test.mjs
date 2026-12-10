// node lib/__tests__/archive.test.mjs — Lighthouse revamp PR 7: an archived page is still a page.
import { DESKS, ARCHIVE, isArchived, deskForPath, menuViews } from '../desks.ts'
import { FEATURES, UNGATED_PAGES } from '../features.ts'
let pass = 0, fail = 0
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.error('FAIL ' + name) } }
const menu = new Set(DESKS.flatMap(d => menuViews(d).map(v => v.to)))
const featPaths = new Set(FEATURES.map(f => f.path))
ok('nine archived pages', ARCHIVE.length === 9)
for (const a of ARCHIVE) {
  ok(a.to + ' still belongs to a desk', !!deskForPath(a.to))
  ok(a.to + ' is not a sidebar row', !menu.has(a.to))
  ok(a.to + ' keeps its feature key or stays ungated', featPaths.has(a.to) || UNGATED_PAGES.includes(a.to))
  ok(a.to + ' has a label and a hint', !!a.label && !!a.hint)
}
ok('isArchived sub-path', isArchived('/kpi/anything')?.to === '/kpi')
ok('isArchived other page', isArchived('/kpis') === null && isArchived('/claims') === null)
ok('staff questions stays a row', menu.has('/task-questions') && !isArchived('/task-questions'))
console.log('archive: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
