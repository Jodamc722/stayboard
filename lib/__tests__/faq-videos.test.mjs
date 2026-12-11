// node lib/__tests__/faq-videos.test.mjs
const R = await import('../faq-videos.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const U = 'https://example.slack.com/archives/C1/p123'
eq('video line', R.videoOf(`Video: Sofa bed open/close (2025-12-21) ${U}`), { title: 'Sofa bed open/close', date: '2025-12-21', url: U })
eq('video, title with parens', R.videoOf(`Video: Eden 2301 (videos) (2026-02-11) ${U}`), { title: 'Eden 2301 (videos)', date: '2026-02-11', url: U })
eq('video no date', R.videoOf(`video: Breakers ${U}`), { title: 'Breakers', date: '', url: U })
eq('not a video', R.videoOf(`AC is loud ${U}`), null)
eq('video without https', R.videoOf('Video: x http://a.test/b'), null)
eq('javascript refused', R.safeUrl('javascript:alert(1)'), '')
eq('trailing dot trimmed', R.safeUrl(U + '.'), U)
eq('linkify', R.linkify(`See ${U}. Then go`), [{ text: 'See ' }, { url: U }, { text: '. Then go' }])
eq('linkify plain', R.linkify('no links'), [{ text: 'no links' }])
eq('linkify skips http', R.linkify('a http://x.test b'), [{ text: 'a http://x.test b' }])
const s = R.splitUnitQuirks([{ text: `Video: Old (2025-01-01) ${U}` }, { text: 'Loud AC' }, { text: `Video: New (2026-01-01) ${U}2` }])
eq('unit split: newest first', s.videos.map(v => v.title), ['New', 'Old'])
eq('unit split: other', s.other.map(q => q.text), ['Loud AC'])
const b = R.splitBuildingQuirks(`Pool closes 10pm\nVideo: Doors (2026-05-16) ${U}\nGate sticks`)
eq('building split', [b.videos.length, b.rest], [1, 'Pool closes 10pm\nGate sticks'])
console.log(`faq-videos: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
