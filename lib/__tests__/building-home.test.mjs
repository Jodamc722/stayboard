// node --experimental-strip-types lib/__tests__/building-home.test.mjs
import { isBuildingHome } from '../building-home.ts'
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.error('FAIL', n) } }
ok('17WEST finds "17 West Property"', isBuildingHome('17 West Property', '17WEST', '17WEST'))
ok('Exterior home still found', isBuildingHome('Eden Exterior', 'Eden', 'Eden'))
ok('Common area still found', isBuildingHome('Rustic Common Area', 'Rustic'))
ok('a unit is not the building', !isBuildingHome('17 West 503', '17WEST', '17WEST'))
ok('another building is not it', !isBuildingHome('Eden Property', '17WEST', '17WEST'))
ok('no partial word', !isBuildingHome('117 West Property', '17WEST'))
ok('label can match', isBuildingHome('Waves Building', 'POMPANO', 'Waves'))
console.log(`building-home: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
