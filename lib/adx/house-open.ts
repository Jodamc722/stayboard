// Whether a moment's house design is on offer (Mia's Ad Studio audit, 2026-12-11): it has one (ADX_HOUSE) and the
// moment has not ended. The everyday kinds never end. Client-safe.
import { ADX_HOUSE } from './composition'
import { momentEnded } from '../marketing-calendar'
export function houseOpen(key: string, today = new Date()): boolean {
  return ADX_HOUSE.indexOf(key) >= 0 && !momentEnded(key, today)
}
