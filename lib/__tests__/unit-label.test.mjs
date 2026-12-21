import assert from 'node:assert/strict'
import { unitLabel, buildingDisplay } from '../segments.ts'
const cases = [
  ['906/3 - Studio', '906', 'Pompano 906 · 3 - Studio'],
  ['Arya 906/1 - Studio', 'Arya 906', 'Arya 906/1 - Studio'],
  ['101/1 Lucerne - STU', '101', 'Lucerne 101/1 - STU'],
  ['17WEST - 401 - 3BR', '17WEST', '17 West 401 - 3BR'],
  ['Elser 4715 - 1BR', 'Elser', 'Elser 4715 - 1BR'],
  ['Eden 1101 - Suite', 'Eden', 'Eden 1101 - Suite'],
  ['PT 205 - Studio', 'PT', 'Park Towers 205 - Studio'],
  ['1587 - 3BR', '1587', 'Pompano 1587 - 3BR'],
  ['2023/4', '2023', 'Miami Rd 2023 · 4'],
  ['3316/1 - 2BR', '3316', 'Pompano 3316 · 1 - 2BR'],
  ['Elser 906 - Studio', 'Elser', 'Elser 906 - Studio'],
  ['The Crosby 912', 'The Crosby 912', 'The Crosby 912'],
  ['', null, ''],
]
let n = 0
for (const [name, b, want] of cases) { assert.equal(unitLabel(name, b), want, name); n++ }
assert.equal(unitLabel('906/3 - Studio'), 'Pompano 906 · 3 - Studio'); n++
assert.equal(buildingDisplay('906', '906/3'), 'Pompano 906'); n++
console.log(n + ' passed')
