// DOOR CODES LEAVE ONLY WITH THE PERMISSION (Security audit 2026-12-11, Jon: "yes fix"). The schedule and day-sheet
// feeds carried every unit's door code to any vacation-rental login, past doorCodePolicy (lib/access.ts). A feed now
// keeps codes only for 'direct'; for everyone else every `doorCode` / `door_code` field in the payload becomes null,
// however deep. Pure, so it is tested (lib/__tests__/door-code-strip.test.mjs).
const KEYS = new Set(['doorCode', 'door_code', 'doorcode'])

/** A copy of `payload` with every door-code field set to null. Arrays and plain objects are walked; other values kept. */
export function stripDoorCodes<T>(payload: T, depth = 0): T {
  if (depth > 12 || payload == null || typeof payload !== 'object') return payload
  if (Array.isArray(payload)) return payload.map(x => stripDoorCodes(x, depth + 1)) as any
  const proto = Object.getPrototypeOf(payload)
  if (proto !== Object.prototype && proto !== null) return payload
  const out: any = {}
  for (const k of Object.keys(payload as any)) out[k] = KEYS.has(k) ? null : stripDoorCodes((payload as any)[k], depth + 1)
  return out
}

/** Codes stay only for the 'direct' policy. */
export function codesFor<T>(payload: T, policy: 'off' | 'ask' | 'direct'): T {
  return policy === 'direct' ? payload : stripDoorCodes(payload)
}
