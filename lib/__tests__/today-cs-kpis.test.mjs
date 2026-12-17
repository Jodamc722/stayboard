// Today "How we're doing" numbers: pure rules (node --experimental-strip-types).
import { waitsToday, missedToday, medianOf } from '../today-cs-kpis.ts'
let pass = 0, fail = 0
const eq = (name, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
const t0 = Date.parse('2026-12-17T05:00:00Z')
const M = [
  { conversation_id: 'a', sender: 'guest', sent_at: '2026-12-17T03:00:00Z' },            // opened last night
  { conversation_id: 'a', sender: 'host', is_automated: false, sent_at: '2026-12-17T13:00:00Z' }, // answered today: not today's wait
  { conversation_id: 'b', sender: 'guest', sent_at: '2026-12-17T14:00:00Z' },
  { conversation_id: 'b', sender: 'host', is_automated: true, sent_at: '2026-12-17T14:01:00Z' },  // template is not an answer
  { conversation_id: 'b', sender: 'guest', sent_at: '2026-12-17T14:05:00Z' },
  { conversation_id: 'b', sender: 'host', is_automated: false, sent_at: '2026-12-17T14:10:00Z' },
  { conversation_id: 'c', sender: 'guest', sent_at: '2026-12-17T15:00:00Z' },            // still waiting
]
const w = waitsToday(M, t0)
eq('opened', w.opened, 2); eq('answered', w.answered, 1); eq('gap 10 min', w.gapsMs, [600000])
eq('median even', medianOf([1, 3]), 2); eq('median empty', medianOf([]), null)
const C = [
  { direction: 'inbound', result: 'missed', call_at: '2026-12-17T14:00:00Z', external_number: '+1 (305) 555-1234' },
  { direction: 'outbound', result: 'answered', call_at: '2026-12-17T14:20:00Z', external_number: '3055551234' },
  { direction: 'inbound', result: 'hangup', call_at: '2026-12-17T15:00:00Z', external_number: '9545550000' },
  { direction: 'inbound', result: 'missed', call_at: '2026-12-17T15:05:00Z', external_number: '9545550000' },
  { direction: 'inbound', result: 'missed', call_at: '2026-12-16T15:05:00Z', external_number: '7865550000' },   // yesterday
]
eq('missed', missedToday(C, t0), { missed: 2, returned: 1 })
console.log(`today-cs-kpis: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
